const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');

function worker() {
  const event = () => ({ addListener(fn) { this.listener = fn; } });
  const stored = { exportInProgress: true }; // Abandoned by an older worker.
  let receive;
  const Ext = {
    runtime: {
      id: 'test', getURL: path => 'chrome-extension://test/' + path,
      onMessage: { addListener(fn) { receive = fn; } }, onStartup: event(), onInstalled: event(),
      getManifest: () => ({ content_scripts: [{ js: ['content.js'] }] }),
    },
    contextMenus: { onClicked: event() },
    scripting: { executeScript: async () => {} },
    tabs: { onRemoved: event(), get: async () => tab },
    windows: { create: async () => ({ tabs: [{ id: 8 }] }) },
    storage: { onChanged: event(), sync: { get: async defaults => defaults }, local: {
      get: async () => stored, set: async values => Object.assign(stored, values),
      remove: async keys => { for (const key of [keys].flat()) delete stored[key]; },
    } },
  };
  const source = readFileSync(require.resolve('../background.js'), 'utf8').replace(/^import .*;\r?\n/gm, '');
  const context = vm.createContext({
    Ext, crypto, console, URL, setTimeout,
    PlatformManager: {
      getAllPatterns: () => [], getPlatform: () => ({ id: 'chatgpt', name: 'ChatGPT' }),
      isLikelyChatUrl: (id, url) => id === 'chatgpt' && url.startsWith('https://chatgpt.com/c/'),
    },
  });
  vm.runInContext(readFileSync(require.resolve('../shared/settings.js'), 'utf8'), context);
  vm.runInContext(source, context);
  const send = (msg, tabId) => new Promise(resolve => receive(msg, tabId ?
    { id: 'test', tab: { id: tabId }, url: 'https://chatgpt.com/c/example' } :
    { id: 'test', url: Ext.runtime.getURL('popup/popup.html') }, resolve));
  return { Ext, send, stored, status: () => send({ action: 'GET_EXPORT_STATUS' }) };
}

const request = { action: 'RUN_FULL_EXPORT', scope: 'current', format: 'pdf', tabId: 3, siteInfo: { id: 'chatgpt', name: 'ChatGPT' } };
const tab = { id: 3, url: 'https://chatgpt.com/c/example' };
const example = { data: { currentUrl: tab.url, messages: [{ role: 'user', html: 'Question' }] } };

test('popup status follows the active tab and clears on a failed or completed export', async () => {
  const f = worker();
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
  f.Ext.tabs.sendMessage = async () => example;
  assert.equal((await f.send(request)).ok, true);
  assert.equal((await f.status()).active, false);
  const preview = Object.keys(f.stored).find(key => key.startsWith('preview_payload_'));
  assert.equal(f.stored[preview].previewChats[0].messages[0].html, 'Question');
  assert.equal(f.stored[preview].exportData, undefined);
  await f.Ext.tabs.onRemoved.listener(8);
  assert.equal(f.stored[preview], undefined);
  assert.equal(f.stored.preview_tab_8, undefined);
});

test('context menu uses the same progress lock as popup and displays the same failure', async () => {
  const f = worker();
  const pending = Promise.withResolvers();
  const errors = [];
  f.Ext.scripting.executeScript = async opts => errors.push(opts.args[0]);
  f.Ext.tabs.sendMessage = () => pending.promise;
  const first = f.Ext.contextMenus.onClicked.listener({ menuItemId: 'ai_chat_export_pdf' }, tab);
  assert.equal((await f.send(request)).ok, false);
  await f.send({ action: 'HISTORY_PROGRESS', phase: 'reading', count: 100 }, 3);
  assert.deepEqual({ ...await f.status() }, { active: true, phase: 'reading', count: 100 });
  pending.resolve({ error: 'Incomplete' });
  await first;
  assert.deepEqual(errors, [(await f.send(request)).error]);
  assert.equal((await f.status()).active, false);
});

test('pre-install tabs receive scripts once and preview creation failures leave no stale data', async () => {
  const f = worker();
  let injections = 0;
  f.Ext.scripting.executeScript = async opts => {
    injections++;
    assert.deepEqual(Array.from(opts.files), ['content.js']);
  };
  f.Ext.tabs.sendMessage = async () => {
    if (!injections) throw new Error('Could not establish connection. Receiving end does not exist.');
    return example;
  };
  f.Ext.windows.create = async () => { throw new Error('No window'); };
  assert.equal((await f.send(request)).error, 'No window');
  assert.equal(injections, 1);
  assert.deepEqual(Object.keys(f.stored), ['exportInProgress']);
  assert.equal((await f.status()).active, false);
});

test('clipboard and download use the same date filter and message options', async () => {
  const f = worker();
  f.Ext.tabs.sendMessage = async () => ({ data: { currentUrl: tab.url, messages: [
    { role: 'user', html: 'Before', timestamp: '2025-12-31T12:00:00' },
    { role: 'assistant', html: 'Inside', timestamp: '2026-01-01T15:00:00' },
    { role: 'assistant', html: 'After', timestamp: '2026-01-02T12:00:00' },
  ] } });
  const msg = { ...request, format: 'markdown', exportOptions: {
    messageFilter: 'assistant', dateRangeStart: '2026-01-01', dateRangeEnd: '2026-01-01',
  } };
  const { payload } = await f.send({ ...msg, target: 'clipboard' });
  assert.deepEqual(Object.keys(f.stored), ['exportInProgress']);
  assert.equal((await f.send(msg)).ok, true);
  const preview = f.stored['preview_payload_' + f.stored.preview_tab_8];
  assert.deepEqual(preview.previewChats, payload.previewChats);
  assert.equal(preview.exportOptions.messageFilter, payload.exportOptions.messageFilter);
  assert.deepEqual(preview.previewChats[0].messages.map(m => m.html), ['Inside']);
});

test('same-tab navigation rejects old or unverified responses and accepts a fresh export', async () => {
  const f = worker();
  const next = 'https://chatgpt.com/g/project/c/next';
  f.Ext.tabs.get = async () => ({ url: next + '?model=test' });
  for (const currentUrl of [tab.url, undefined, next + '#message']) {
    f.Ext.tabs.sendMessage = async (id, msg) => {
      assert.equal(msg.expectedUrl, next);
      return { data: { ...example.data, currentUrl } };
    };
    const result = await f.send(request);
    if (currentUrl?.startsWith(next)) {
      assert.equal(result.ok, true);
      assert.ok(f.stored.preview_tab_8);
    } else {
      assert.match(result.error, /Sohbet değişti/);
      assert.deepEqual(Object.keys(f.stored), ['exportInProgress']);
    }
  }
});

test('navigation while saving a preview or preparing clipboard output discards the result', async () => {
  const f = worker();
  const next = 'https://chatgpt.com/c/next';
  let url = tab.url;
  f.Ext.tabs.get = async () => ({ url });
  f.Ext.tabs.sendMessage = async () => example;
  f.Ext.storage.local.set = async values => {
    Object.assign(f.stored, values);
    url = next;
  };
  const result = await f.send(request);
  assert.match(result.error, /Sohbet değişti/);
  assert.deepEqual(Object.keys(f.stored), ['exportInProgress']);
  url = tab.url;
  f.Ext.tabs.sendMessage = async () => {
    url = next;
    return example;
  };
  const clipboard = await f.send({ ...request, target: 'clipboard', format: 'markdown' });
  assert.match(clipboard.error, /Sohbet değişti/);
  assert.equal(clipboard.payload, undefined);
  assert.equal((await f.status()).active, false);
});

test('all and selected chat exports deduplicate URLs, avoid reloading the current chat and restore it', async () => {
  const f = worker();
  const next = 'https://chatgpt.com/c/next';
  const urls = [tab.url, next, next + '?a=1', 'https://example.org/c/other'];
  const visits = [];
  let url = tab.url;
  f.Ext.tabs.get = async () => ({ url, status: 'complete' });
  f.Ext.tabs.update = async (id, change) => visits.push(url = change.url);
  f.Ext.tabs.sendMessage = async (id, msg) => {
    if (msg.action === 'EXTRACT_CHAT_LINKS') return { links: urls };
    assert.equal(msg.expectedUrl, url);
    return { data: { ...example.data, currentUrl: url } };
  };
  const { links } = await f.send({ action: 'GET_CHAT_LINKS', siteId: 'chatgpt', tabId: 3, originalUrl: tab.url });
  assert.deepEqual(Array.from(links), [tab.url, next]);
  for (const scope of ['selected', 'all']) {
    const result = await f.send({ ...request, scope, selectedBatchItems: urls.map(href => ({ href })) });
    assert.equal(result.ok, true);
    const payload = f.stored['preview_payload_' + f.stored.preview_tab_8];
    assert.deepEqual(Array.from(payload.previewChats, chat => chat.sourceUrl), [tab.url, next]);
    assert.deepEqual(visits.splice(0), [next, tab.url]);
  }
});
