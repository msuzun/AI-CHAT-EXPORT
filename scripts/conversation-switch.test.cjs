const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { readFileSync, mkdtempSync, rmSync } = require('node:fs');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { dirname, join } = require('node:path');
const { promisify } = require('node:util');
const { chrome } = require('./browser-fixture.cjs');

async function exercise() {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const capture = () => new Promise(resolve => window.listener({
    action: 'EXTRACT_CHAT', expectedUrl: location.href, siteId: 'chatgpt', includeApps: true,
  }, {}, resolve));
  const navigate = id => history.pushState(null, '', '/c/' + id);
  function mount(id, thread) {
    document.title = 'Thread ' + id + ' - ChatGPT';
    thread.innerHTML = '<div data-accepted-prompt-id="user-' + id + '">Question ' + id + '</div>' +
      '<div data-turn-response="answer"><div data-response-body="reply-' + id + '">' +
      '<strong>Answer ' + id + '</strong></div></div>';
  }
  const fresh = () => {
    const thread = document.createElement('main');
    thread.dataset.threadFindTarget = 'conversation';
    document.body.append(thread);
    return thread;
  };
  // Only gamma has a usable API response. Its branch is available before
  // React has replaced the previous conversation with the new rich content.
  window.fetch = async url => {
    if (url !== '/backend-api/conversation/gamma') return new Response(null, { status: 404 });
    const message = (id, role, text) => ({ id, author: { role }, content: { parts: [text] } });
    return Response.json({ id: 'gamma', title: 'Thread gamma', current_node: 'a', mapping: {
      u: { parent: null, message: message('user-gamma', 'user', 'Question gamma') },
      a: { parent: 'u', message: message('reply-gamma', 'assistant', 'Answer gamma') },
    } });
  };
  const first = fresh();
  mount('alpha', first);
  const results = [await capture()];

  // The inactive thread remains the first matching element in document order.
  first.style.display = 'none';
  navigate('beta');
  const second = fresh();
  mount('beta', second);
  document.title = 'Thread alpha - ChatGPT';
  setTimeout(() => { document.title = 'Thread beta - ChatGPT'; }, 400);
  results.push(await capture());

  navigate('gamma');
  setTimeout(() => mount('gamma', second), 700);
  results.push(await capture());

  // Without API data, the URL can precede both the new title and the new
  // messages by longer than the collector's usual quiet period.
  navigate('delta');
  setTimeout(() => mount('delta', second), 1300);
  results.push(await capture());

  const pending = capture();
  await wait(50);
  navigate('alpha');
  second.hidden = true;
  first.style.display = '';
  document.title = 'Thread alpha - ChatGPT';
  const current = capture();
  const old = await pending;
  results.push(await current);
  // Cached transcripts can live under a visible main even though the thread
  // itself is hidden by CSS. No active thread is ready just yet.
  const host = document.createElement('main');
  document.body.append(host);
  host.append(first);
  first.style.display = 'none';
  navigate('epsilon');
  const third = fresh();
  setTimeout(() => mount('epsilon', third), 1200);
  results.push(await capture());

  // The old turns and the newly mounted pair can even share one visible root.
  navigate('zeta');
  const next = document.createElement('section');
  mount('zeta', next);
  third.append(next);
  results.push(await capture());
  return { results, cancelled: !!old.error && !old.data };
}

test('SPA exports follow the current thread across hidden, delayed and in-flight switches',
  { skip: chrome ? false : 'Set CHROME_BIN to a local Chromium executable' }, async t => {
    // pushState needs a real origin. Serve only this fixture and the manifest's
    // content scripts, with no external requests or user profile.
    const files = require('../manifest.json').content_scripts[0].js.filter(file => file !== 'shared/browser-api.js');
    const scripts = new Map(files.map(file => ['/' + file, readFileSync(join(__dirname, '..', file))]));
    const page = `<!doctype html><meta charset="utf-8"><body>
      <script>window.Ext = { runtime: { sendMessage: async () => ({}),
        onMessage: { addListener(fn) { window.listener = fn; } } } };</script>
      ${files.map(file => '<script src="/' + file + '"></script>').join('')}
      <script>(${exercise})().catch(e => ({ error: e.stack || e.message })).then(value => {
        document.documentElement.dataset.result = encodeURIComponent(JSON.stringify(value));
      });</script>`;
    const server = createServer((req, res) => {
      if (req.url === '/c/alpha') res.writeHead(200, { 'Content-Type': 'text/html;charset=utf-8' }).end(page);
      else if (scripts.has(req.url)) res.writeHead(200, { 'Content-Type': 'text/javascript;charset=utf-8' }).end(scripts.get(req.url));
      else res.writeHead(404).end();
    });
    const dir = mkdtempSync(join(tmpdir(), 'chat-export-switch-'));
    t.after(() => {
      server.close();
      server.closeAllConnections();
      assert.equal(dirname(dir), tmpdir());
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    });
    await new Promise((resolve, reject) => server.on('error', reject).listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + server.address().port + '/c/';
    const { stdout } = await promisify(execFile)(chrome, [
      '--headless', '--dump-dom', '--virtual-time-budget=120000', '--no-first-run',
      '--disable-background-networking', '--disable-sync',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--user-data-dir=' + dir, base + 'alpha',
    ], { timeout: 30000, windowsHide: true });
    const encoded = stdout.match(/data-result="([^"]+)"/)?.[1];
    assert.ok(encoded, 'Chrome stopped before the SPA fixture completed');
    const { results, cancelled, error } = JSON.parse(decodeURIComponent(encoded));
    assert.ifError(error);
    for (const [index, id] of ['alpha', 'beta', 'gamma', 'delta', 'alpha', 'epsilon', 'zeta'].entries()) {
      const { data, error } = results[index];
      assert.ifError(error);
      assert.equal(data.currentUrl, base + id);
      assert.equal(data.title, 'Thread ' + id);
      assert.deepEqual(data.messages.map(m => m.id), ['user-' + id, 'reply-' + id]);
      assert.deepEqual(data.messages.map(m => m.html.replace(/<[^>]*>/g, '').trim()), ['Question ' + id, 'Answer ' + id]);
      assert.match(data.messages[1].html, /<strong>/);
    }
    assert.equal(cancelled, true);
  });
