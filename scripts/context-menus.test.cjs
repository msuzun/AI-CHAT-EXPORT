const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function loadEntry(context, entry) {
  const run = path => vm.runInContext(fs.readFileSync(require.resolve(path), 'utf8').replace(/^(?:import|export) .*;\r?$/gm, ''), context);
  run('../platforms/platformManager.js');
  run('../shared/settings.js');
  return run(entry);
}

function fixture() {
  let language = 'tr';
  let removals = 0;
  let fail = false;
  const menus = new Map();
  const event = () => ({ addListener(fn) { this.listener = fn; } });
  const Ext = {
    runtime: { onInstalled: event(), onStartup: event(), onMessage: event() },
    storage: { onChanged: event(), local: { get: async () => ({}), remove: async () => {} }, sync: { get: async (defaults) => ({ ...defaults, language }) } },
    tabs: { onRemoved: event() },
    contextMenus: { onClicked: event(), removeAll: async () => { removals++; menus.clear(); }, create(details, callback) {
      setImmediate(() => {
        if (fail) { fail = false; Ext.runtime.lastError = { message: 'Temporary failure' }; }
        else { assert(!menus.has(details.id), 'duplicate menu ID'); menus.set(details.id, details); }
        callback(); delete Ext.runtime.lastError;
      });
    } },
  };
  const ctx = vm.createContext({ Ext, console, crypto, URL });
  loadEntry(ctx, '../background.js');
  return { Ext, menus, setLanguage: value => { language = value; }, failNext: () => { fail = true; }, count: () => removals, idle: () => vm.runInContext('menuUpdate', ctx), refresh: () => vm.runInContext('createContextMenus()', ctx) };
}

test('menus follow saved language on install, change, startup and reset', async () => {
  const f = fixture();
  f.Ext.runtime.onInstalled.listener(); await f.idle();
  assert.equal(f.menus.get('ai_chat_export_pdf').title, "PDF'e aktar");
  assert.equal(f.menus.get('ai_chat_export_html').title, "Etkileşimli HTML'e aktar");
  f.setLanguage('en'); f.Ext.storage.onChanged.listener({ language: { newValue: 'en' } }, 'sync'); await f.idle();
  assert.deepEqual([...f.menus.values()].slice(1).map(m => m.title), ['Export to PDF','Export to Markdown','Export to Word','Export to interactive HTML','Export to plain text']);
  f.Ext.runtime.onStartup.listener(); await f.idle();
  assert.equal(f.menus.get('ai_chat_export_pdf').title, 'Export to PDF');
  const count = f.count();
  f.Ext.storage.onChanged.listener({ theme: {} }, 'sync');
  f.Ext.storage.onChanged.listener({ language: {} }, 'local'); await f.idle();
  assert.equal(f.count(), count);
  f.setLanguage(undefined); f.Ext.storage.onChanged.listener({ language: { oldValue: 'en' } }, 'sync'); await f.idle();
  assert.equal(f.menus.get('ai_chat_export_pdf').title, "PDF'e aktar");
});

// Exercise the popup click handler itself, including the default options it
// reads from popup.html and sync storage. Route runtime messages to the worker.
async function openPopup(Ext, tab) {
  const html = fs.readFileSync(require.resolve('../popup/popup.html'), 'utf8');
  const node = () => ({
    classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {},
    querySelector() { return this; }, setAttribute() {}, value: '',
  });
  const fields = Object.fromEntries(Array.from(html.matchAll(/ id="([^"]+)"/g), ([, id]) => [id, node()]));
  for (const [, id, options] of html.matchAll(/<select id="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
    fields[id].options = Array.from(options.matchAll(/<option[^>]+value="([^"]+)"/g), ([, value]) => ({ value }));
    fields[id].value = fields[id].options[0].value;
  }
  const sender = { id: Ext.runtime.id, url: Ext.runtime.getURL('popup/popup.html') };
  const runtime = {
    onMessage: { addListener() {}, removeListener() {} },
    sendMessage: msg => new Promise(resolve => Ext.runtime.onMessage.listener(msg, sender, resolve)),
  };
  const popup = vm.createContext({
    window: {}, document: { body: node(), documentElement: node(), querySelector: node, getElementById: id => fields[id] },
    setTimeout() {}, URL, Ext: { runtime, storage: Ext.storage, tabs: { query: async () => [tab] } },
  });
  await loadEntry(popup, '../popup/popup.js');
  assert.equal(typeof fields.exportBtn.onclick, 'function', fields.error.textContent);
  return fields;
}

test('all five right-click and popup formats use identical extraction and preview options', async () => {
  const { Ext } = fixture();
  const stored = {};
  const previews = [];
  const reads = [];
  const tab = { id: 1, url: 'https://chatgpt.com/c/example' };
  let current = tab;
  const saved = { defaultFormat: 'interactive', defaultMessageFilter: 'assistant', defaultLabelLanguage: 'en',
    defaultDateStampMode: 'both', defaultSyntaxHighlight: false };
  Ext.storage.sync.get = async defaults => ({ ...defaults, ...saved });
  Ext.scripting = { executeScript: async () => assert.fail('already loaded scripts were re-injected') };
  Ext.tabs.get = async id => {
    assert.equal(id, tab.id);
    return current;
  };
  Ext.tabs.sendMessage = async (id, msg) => {
    reads.push({ id, ...msg });
    return { data: { currentUrl: current.url, messages: [{ role: 'assistant', html: current.url }] } };
  };
  Ext.storage.local.set = async values => Object.assign(stored, values);
  Ext.runtime.getURL = path => 'chrome-extension://test/' + path;
  Ext.windows = { create: async ({ url }) => {
    const token = new URL(url).searchParams.get('token');
    const { _savedAt, ...payload } = stored['preview_payload_' + token];
    const { exportedAt, ...options } = payload.exportOptions;
    assert.ok(_savedAt && Date.parse(exportedAt));
    previews.push({ ...payload, exportOptions: options });
    return { tabs: [{ id: 8 }] };
  } };
  const exportOptions = { messageFilter: 'assistant', labelLanguage: 'en', dateStampMode: 'both',
    syntaxHighlight: false, dateRangeStart: '', dateRangeEnd: '' };
  const popup = await openPopup(Ext, tab);
  assert.equal(popup.formatSelect.value, 'html');
  assert.equal(popup.interactiveHint.hidden, false);
  for (const format of ['pdf', 'markdown', 'word', 'html', 'txt']) {
    // The popup still holds the tab snapshot from before the route change.
    const expectedUrl = 'https://chatgpt.com/c/' + format;
    current = { id: tab.id, url: expectedUrl + '?model=test#message' };
    await Ext.contextMenus.onClicked.listener({ menuItemId: 'ai_chat_export_' + format }, current);
    popup.formatSelect.value = format;
    await popup.exportBtn.onclick();
    assert.equal(popup.success.textContent, 'Önizleme penceresi açıldı.', popup.error.textContent);
    const expected = { id: tab.id, action: 'EXTRACT_CHAT', siteId: 'chatgpt', includeApps: format === 'html', expectedUrl };
    assert.deepEqual(reads.splice(0), [expected, expected]);
    assert.equal(previews.length, 2);
    assert.equal(previews[0].format, format);
    assert.equal(previews[0].previewChats[0].messages[0].html, current.url);
    assert.deepEqual(previews[0].exportOptions, exportOptions);
    assert.deepEqual(previews.shift(), previews.shift());
  }
});

test('rapid menu updates are serialized and recover after API errors', async () => {
  const f = fixture();
  await Promise.all([f.refresh(), f.refresh(), f.refresh()]);
  assert.equal(f.menus.size, 6);
  f.failNext(); await assert.rejects(f.refresh(), /Temporary failure/);
  f.setLanguage('en'); await f.refresh();
  assert.equal(f.menus.size, 6);
  assert.equal(f.menus.get('ai_chat_export_pdf').title, 'Export to PDF');
});
