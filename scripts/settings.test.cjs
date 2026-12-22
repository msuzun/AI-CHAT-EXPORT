const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../shared/settings.js');
const { normalize, defaults, choices } = globalThis.ExportSettings;
test('invalid storage values fall back without leaking unknown keys', () => {
  const value = normalize({ theme:'broken', defaultSyntaxHighlight:'false', defaultFormat:null, unknown:'secret' });
  assert.deepEqual(value, defaults);
});
test('all supported settings round-trip, including false', () => {
  const value = { defaultFormat:'html', defaultClipboardFormat:'txt', defaultMessageFilter:'assistant', defaultLabelLanguage:'en', defaultDateStampMode:'both', defaultSyntaxHighlight:false, language:'en', theme:'dark' };
  assert.deepEqual(normalize(value), value);
});
test('both previous HTML preferences resolve to the only HTML option in settings and popup', () => {
  const settings = normalize({ defaultFormat: 'interactive', defaultClipboardFormat: 'interactive' });
  assert.equal(settings.defaultFormat, 'html');
  assert.equal(normalize({ defaultFormat: 'html' }).defaultFormat, 'html');
  const popup = require('node:fs').readFileSync(require.resolve('../popup/popup.html'), 'utf8');
  const formats = popup.match(/<select id="formatSelect"[^>]*>([\s\S]*?)<\/select>/)[1];
  assert.deepEqual(Array.from(formats.matchAll(/<option[^>]+value="([^"]+)"/g), m => m[1]), choices.defaultFormat);
  assert.deepEqual(choices.defaultFormat, ['pdf', 'markdown', 'word', 'html', 'txt']);
  assert.match(formats, /value="html">Etkileşimli HTML \(\.html\)/);
  assert.equal(settings.defaultClipboardFormat, defaults.defaultClipboardFormat);
  assert.equal(defaults.defaultFormat, 'pdf');
});
test('browser API selects promise-returning Firefox namespace', () => {
  globalThis.browser = { runtime:{} }; globalThis.chrome = {};
  require('../shared/browser-api.js'); assert.equal(globalThis.Ext, globalThis.browser);
});
