// node scripts/benchmark.mjs [mounted|virtualized] [100|200]
// Exercise the production extractor and HTML writer in Chrome with real timers.
// No account, external server, client libraries or virtual clock are used.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';

const root = resolve(import.meta.dirname, '..');
const chrome = [
  process.env.CHROME_BIN,
  ...[process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
    .filter(Boolean).map(dir => join(dir, 'Google', 'Chrome', 'Application', 'chrome.exe')),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].find(file => file && existsSync(file));
assert.ok(chrome, 'Set CHROME_BIN to a local Chrome or Chromium executable');
const [mode, count] = process.argv.slice(2);
const modes = ['mounted', 'virtualized'];
assert.ok(!mode || modes.includes(mode), 'Expected mounted or virtualized');
assert.ok(!count || ['100', '200'].includes(count), 'Expected 100 or 200 messages');

async function measure(mode, count) {
  function check(condition, detail) {
    if (!condition) throw new Error(mode + ' ' + count + ' messages: ' + detail);
  }
  const turns = count / 2;
  const height = 480;
  const scroller = document.createElement('div');
  scroller.style.cssText = 'width:820px;height:900px;overflow:auto;overflow-anchor:none';
  scroller.dataset.transcriptHidden = 'false';
  scroller.dataset.mcpAppScrollHost = 'true';
  const thread = document.createElement('main');
  thread.dataset.threadFindTarget = 'conversation';
  scroller.append(thread);
  document.body.append(scroller);
  const prompt = 'Could you explain the next milestone in detail?';
  const rows = Array.from({ length: turns }, (_, i) => {
    const row = document.createElement('div');
    row.style.cssText = 'display:flow-root;height:' + height + 'px';
    row.dataset.virtualizedTurn = '';
    row.dataset.turnKey = 'u' + i;
    thread.append(row);
    return row;
  });

  // Like the live transcript, keep the scroll extent while cards are unmounted.
  function mount() {
    const top = Math.floor(scroller.scrollTop / height);
    rows.forEach((row, i) => {
      const visible = mode === 'mounted' || (i >= top - 3 && i <= top + 5);
      if (!visible) {
        if (row.firstChild) row.replaceChildren();
        return;
      }
      if (row.firstChild) return;
      const widgets = i % 10 === 0 ? `
        <div aria-roledescription="carousel">
          <div class="slide" hidden aria-hidden="true">Overview</div>
          <div class="slide" aria-current="true">Schedule</div>
          <div class="slide" hidden aria-hidden="true">Budget</div>
        </div>
        <label><input type="checkbox" checked>Review milestone</label>` : '';
      row.innerHTML = `<div data-turn-transcript="live">
        <div data-transcript-key="user-message-u${i}-0">
          <div data-accepted-prompt-id="u${i}" data-chatgpt-search-unit-key="u${i}:0:user">${prompt}</div>
        </div>
        <div data-turn-response="answer" data-transcript-key="a${i}">
          <div data-chatgpt-assistant-response data-content-search-unit-key="u${i}:2:assistant">
            <div data-response-body="a${i}"><div data-markdown-text-style="assistant-message">
              <h2>Milestone ${i + 1}</h2>
              <p>Define the expected outcome and assign a reviewer. Break the work into small steps,
              check their dependencies and write down any assumptions before starting.</p>
              <ol><li>Identify the <strong>critical path</strong>.</li><li>Build the first version.</li>
              <li>Schedule a review and share your findings.</li></ol>
              <pre><code class="language-js">const milestone = ${i + 1};</code></pre>${widgets}
            </div></div>
          </div>
        </div>
      </div>`;
    });
  }
  scroller.scrollTop = scroller.scrollHeight;
  mount();
  if (mode === 'virtualized') scroller.addEventListener('scroll', mount);
  const initial = scroller.scrollTop;
  await new Promise(requestAnimationFrame);
  const start = performance.now();
  const reply = await new Promise(resolve => window.extract({
    action: 'EXTRACT_CHAT', siteId: 'chatgpt', includeApps: true,
  }, {}, resolve));
  const read = performance.now();
  check(!reply.error, reply.error);
  const data = reply.data;
  const preview = document.createElement('div');
  preview.style.height = '820px';
  document.body.append(preview);
  previewInteractiveHtml(preview, data, 'ChatGPT', {});
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const rendered = performance.now();
  const blob = await exportInteractiveHtml(data, 'ChatGPT', {});
  const end = performance.now();

  check(scroller.scrollTop === initial, 'original scroll position not restored');
  check(data.messages.length === count, 'got ' + data.messages.length);
  data.messages.forEach((message, i) => {
    const id = (i % 2 ? 'a' : 'u') + Math.floor(i / 2);
    check(message.id === id, 'expected ' + id + ', got ' + message.id);
  });
  // Reopen the unmodified document separately, outside the conversion timing.
  const frame = document.createElement('iframe');
  const loaded = new Promise(resolve => { frame.onload = resolve; });
  frame.src = URL.createObjectURL(blob);
  document.body.append(frame);
  await loaded;
  const doc = frame.contentDocument;
  const saved = doc.querySelectorAll('.msg-block');
  check(saved.length === count, 'saved ' + saved.length);
  saved.forEach((block, i) => {
    const turn = Math.floor(i / 2);
    if (i % 2 === 0) {
      check(block.classList.contains('user') && block.textContent.includes(prompt), 'missing prompt ' + turn);
      return;
    }
    check(block.querySelector('h2')?.textContent === 'Milestone ' + (turn + 1), 'missing reply ' + turn);
    if (turn % 10 !== 0) return;
    const active = () => block.querySelector('[data-export-slide]:not([hidden])')?.textContent;
    check(active()?.includes('Schedule'), 'wrong initial slide ' + turn);
    block.querySelector('[data-action=next]')?.click();
    check(active()?.includes('Budget'), 'next slide failed ' + turn);
    block.querySelector('[data-action=prev]')?.click();
    check(active()?.includes('Schedule'), 'previous slide failed ' + turn);
    const task = block.querySelector('input[type=checkbox]');
    check(task?.checked, 'missing task ' + turn);
    task.click();
    check(!task.checked, 'task did not toggle ' + turn);
  });
  URL.revokeObjectURL(frame.src);
  frame.remove();
  preview.remove();
  scroller.remove();

  const ms = Math.round;
  return { mode, messages: count, extractMs: ms(read - start), previewMs: ms(rendered - read),
    htmlMs: ms(end - rendered), totalMs: ms(end - start), bytes: blob.size };
}

const manifest = JSON.parse(await readFile(join(root, 'manifest.json')));
const files = [...manifest.content_scripts[0].js, 'popup/exporters.js', 'popup/card-bindings.js', 'popup/interactive-html.js']
  .filter(file => file !== 'shared/browser-api.js');
const scripts = await Promise.all(files.map(file => readFile(join(root, file))));
const html = `<!doctype html><html><head><meta charset="utf-8"><title>Offline benchmark</title></head><body>
  <img hidden src="/pending" alt="">
  <script>
    window.Ext = { runtime: { sendMessage: async () => ({}), onMessage: { addListener(fn) { window.extract = fn; } } } };
  </script>
  ${scripts.map((_, i) => '<script src="/' + i + '"></script>').join('')}
  <script>
    const measure = ${measure};
    async function run() {
      const results = [];
      for (const mode of ${JSON.stringify(mode ? [mode] : modes)})
        for (const count of ${JSON.stringify(count ? [+count] : [100, 200])})
          results.push(await measure(mode, count));
      return { results };
    }
    run().catch(e => ({ error: e.stack || e.message })).then(value => {
      document.documentElement.dataset.result = encodeURIComponent(JSON.stringify(value));
      fetch('/finish');
    });
  </script></body></html>`;

// Delay load with a pending subresource until the benchmark finishes. This makes
// --dump-dom wait without --virtual-time-budget or a debugger connection.
let pending, finished = false;
const server = createServer((req, res) => {
  if (req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html;charset=utf-8' }).end(html);
  } else if (req.url === '/pending' && !finished) {
    pending = res;
  } else if (req.url === '/finish') {
    finished = true;
    pending?.writeHead(204).end();
    res.end();
  } else if (/^\/\d+$/.test(req.url) && scripts[+req.url.slice(1)]) {
    res.writeHead(200, { 'Content-Type': 'text/javascript;charset=utf-8' });
    res.end(scripts[+req.url.slice(1)]);
  } else {
    res.writeHead(404).end();
  }
});
const profile = await mkdtemp(join(tmpdir(), 'chat-export-benchmark-'));
try {
  await new Promise((resolve, reject) => server.on('error', reject).listen(0, '127.0.0.1', resolve));
  const { stdout } = await promisify(execFile)(chrome, [
    '--headless', '--dump-dom', '--no-first-run', '--disable-background-networking', '--disable-sync',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--window-size=1100,1100',
    '--user-data-dir=' + profile, 'http://127.0.0.1:' + server.address().port + '/',
  ], { timeout: 135000, windowsHide: true });
  const encoded = stdout.match(/data-result="([^"]+)"/)?.[1];
  assert.ok(encoded, 'Chrome stopped before the benchmark completed');
  const { results, error } = JSON.parse(decodeURIComponent(encoded));
  assert.ifError(error);
  console.table(results);
  for (const result of results) {
    assert.ok(result.totalMs <= 30000, result.mode + ' ' + result.messages + ' messages exceeded 30 seconds');
  }
} finally {
  server.close();
  server.closeAllConnections();
  assert.equal(dirname(resolve(profile)), resolve(tmpdir()));
  await rm(profile, { recursive: true, force: true, maxRetries: 5 });
}
