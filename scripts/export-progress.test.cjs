const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');

function worker() {
  const event = { addListener() {} };
  const stored = { exportInProgress: true }; // Abandoned by an older worker.
  let receive;
  const Ext = {
    runtime: {
      id: 'test', getURL: path => 'chrome-extension://test/' + path,
      onMessage: { addListener(fn) { receive = fn; } }, onStartup: event, onInstalled: event,
    },
    contextMenus: { onClicked: event },
    scripting: { executeScript: async () => {} },
    tabs: { onRemoved: event },
    windows: { create: async () => ({ tabs: [{ id: 8 }] }) },
    storage: { onChanged: event, local: {
      get: async () => stored, set: async values => Object.assign(stored, values),
    } },
  };
  const source = readFileSync(require.resolve('../background.js'), 'utf8').replace(/^import .*;\r?\n/gm, '');
  vm.runInNewContext(source, {
    Ext, crypto, console: { error() {} },
    PlatformManager: { getAllPatterns: () => [], getPlatform: () => ({ id: 'chatgpt' }) },
  });
  const send = (msg, tabId) => new Promise(resolve => receive(msg, tabId ?
    { id: 'test', tab: { id: tabId }, url: 'https://chatgpt.com/c/example' } :
    { id: 'test', url: Ext.runtime.getURL('popup/popup.html') }, resolve));
  return { Ext, send, stored, status: () => send({ action: 'GET_EXPORT_STATUS' }) };
}

test('popup status follows the active tab and clears on a failed or completed export', async () => {
  const f = worker();
  const request = { action: 'RUN_FULL_EXPORT', scope: 'current', format: 'pdf', tabId: 3, siteInfo: { id: 'chatgpt', name: 'ChatGPT' } };
  assert.equal((await f.status()).active, false);
  const pending = Promise.withResolvers();
  f.Ext.tabs.sendMessage = () => pending.promise;
  const first = f.send(request);
  await f.send({ action: 'HISTORY_PROGRESS', phase: 'up', count: 12 }, 3);
  await f.send({ action: 'HISTORY_PROGRESS', phase: 'down', count: 2 }, 4);
  assert.deepEqual({ ...await f.status() }, { active: true, phase: 'up', count: 12 });
  pending.resolve({ code: 'HISTORY_INCOMPLETE', error: 'Incomplete' });
  assert.equal((await first).error, 'Incomplete');
  assert.equal((await f.status()).active, false);
  f.Ext.tabs.sendMessage = async () => ({ data: { messages: [{ role: 'user', html: 'Question' }] } });
  assert.equal((await f.send(request)).ok, true);
  assert.equal((await f.status()).active, false);
  const preview = Object.keys(f.stored).find(key => key.startsWith('preview_payload_'));
  assert.equal(f.stored[preview].exportData.messages[0].html, 'Question');
});
