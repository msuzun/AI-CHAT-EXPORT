const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../content/canvas-history.js');
const { read } = globalThis.ChatGPTCanvasHistory;

const call = (id, data) => ({
  id, author: { role: 'assistant' }, recipient: 'canmore.' + (data.updates ? 'update' : 'create') + '_textdoc',
  content: { content_type: 'code', text: JSON.stringify(data) },
});
const tool = (id, part, name = 'canvas') => ({
  id, author: { role: 'tool', name }, content: { parts: [part] },
});
const initial = call('create', { name: 'Preview', type: 'code/html', content: '<p>A.</p><p>A.</p>' });

test('the latest safe edits apply only to the requested canvas and preserve its title', () => {
  const path = [
    initial,
    tool('receipt', "Successfully created document with textdoc_id: 'abc'", 'canmore.create_textdoc'),
    call('second', { type: 'code/react', name: 'View', content: 'export default () => <b />' }),
    call('edit', { textdoc_id: 'abc', updates: [
      { pattern: 'A\\.', replacement: 'B' },
      { pattern: '</p>', replacement: '!</p>', multiple: true },
    ] }),
  ];
  assert.deepEqual(read(path), [
    { id: 'second', title: 'View', language: 'react', source: 'export default () => <b />' },
    { id: 'edit', title: 'Preview', language: 'html', source: '<p>B!</p><p>A.!</p>' },
  ]);
});

test('a tool snapshot replaces its call, and updates in JSON parts can restore a complete app', () => {
  const fresh = call('latest', { updates: [{ pattern: '[\\s\\S]*', replacement: 'const v = 3;' }] });
  fresh.content = { parts: [fresh.content.text] };
  const path = [
    call('first', { name: 'Counter', type: 'code/javascript', content: 'const v = 1;' }),
    tool('snapshot', { textdoc: { id: 'x', language: 'js', content: 'const v = 2;' } }),
  ];
  assert.deepEqual(read(path), [{ id: 'snapshot', title: 'Counter', language: 'javascript', source: 'const v = 2;' }]);
  path.push(call('uncertain', { updates: [{ pattern: '\\d+', replacement: '5' }] }), fresh);
  assert.deepEqual(read(path), [{ id: 'latest', title: 'Counter', language: 'javascript', source: 'const v = 3;' }]);
});

test('unknown edits never return a stale or partially reconstructed source', () => {
  for (const pattern of ['(a+)+$', 'missing', '\\w+', '']) {
    const change = call('edit', { updates: [
      { pattern: 'A', replacement: 'B' }, { pattern, replacement: 'X' },
    ] });
    assert.deepEqual(read([initial, change]), [{ id: 'edit', title: 'Preview', unavailable: true }]);
  }
  for (const pattern of ['.*', '(?s)^.*$', '^[\\s\\S]*$']) {
    const change = call('edit', { updates: [{ pattern, multiple: false, replacement: '<h1>Done</h1>' }] });
    assert.equal(read([initial, change])[0].source, '<h1>Done</h1>');
  }
});

test('explicit textdoc snapshots stay independent and a failed acknowledgement clears the attempted edit', () => {
  const path = [
    call('first', { type: 'code/html', textdoc_id: 'a', name: 'A', content: 'one' }),
    { id: 'second', author: { role: 'tool', name: 'canvas' },
      content: { content_type: 'textdoc', textdoc_id: 'b', name: 'B', textdoc_type: 'code/html', text: 'two' } },
    call('edit', { textdoc_id: 'a', updates: [{ pattern: 'one', replacement: '1' }] }),
    tool('receipt', { success: false, textdoc_id: 'a' }, 'canmore.update_textdoc'),
  ];
  assert.deepEqual(read(path), [
    { id: 'second', title: 'B', language: 'html', source: 'two' },
    { id: 'edit', title: 'A', unavailable: true },
  ]);
});

test('an echoed tool request never applies a literal edit twice', () => {
  const change = { updates: [{ pattern: 'A', replacement: 'AA' }] };
  const edit = call('edit', change);
  edit.content = { parts: [{ type: 'text', text: edit.content.text }] };
  assert.equal(read([initial, edit, tool('reply', change, 'canmore.update_textdoc')])[0].source, '<p>AA.</p><p>A.</p>');
});

test('ignores unrelated text, private metadata, analysis and non-app documents', () => {
  const data = { name: 'Secret', type: 'code/html', content: 'private' };
  assert.deepEqual(read([
    { ...initial, author: { role: 'user' } }, { ...initial, recipient: 'all', metadata: { canvas: data } },
    { ...initial, channel: 'analysis' }, { ...initial, metadata: { is_visually_hidden_from_conversation: true } },
    tool('other', data, 'python'), call('notes', { ...data, type: 'document' }),
    { ...initial, content: { content_type: 'thoughts', text: JSON.stringify(data) } },
  ]), []);
});

test('a signed URL alone is never included as app source or title', () => {
  const url = 'https://example.test/app?token=private';
  const message = tool('snapshot', { textdoc: { name: url, type: 'code/html', content: url } });
  assert.deepEqual(read([message]), [{ id: 'snapshot', title: 'Canvas', unavailable: true }]);
});
