const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { existsSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { promisify } = require('node:util');

const chrome = [
  process.env.CHROME_BIN,
  ...[process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
    .filter(Boolean).map(dir => join(dir, 'Google', 'Chrome', 'Application', 'chrome.exe')),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].find(file => file && existsSync(file));

// Open saved files from a separate page so that the test never edits their
// markup, adds its own scripts to the archive, or bypasses the archive CSP.
async function runPage(dir, name, body, exercise) {
  const path = join(dir, name + '.html');
  writeFileSync(path, `<!doctype html><meta charset="utf-8">${body}
    <script>
      window.addEventListener('load', async () => {
        let result;
        try { result = await (${exercise})(); }
        catch (error) { result = { error: error.stack || error.message }; }
        document.documentElement.dataset.result = encodeURIComponent(JSON.stringify(result));
      });
    </script>`);
  const { stdout } = await promisify(execFile)(chrome, [
    '--headless', '--dump-dom', '--virtual-time-budget=120000', '--no-first-run',
    '--disable-background-networking', '--disable-sync', '--host-resolver-rules=MAP * ~NOTFOUND',
    '--user-data-dir=' + join(dir, name), ...(name === 'reader' ? ['--allow-file-access-from-files'] : []),
    pathToFileURL(path).href,
  ], { timeout: 30000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
  const encoded = stdout.match(/data-result="([^"]+)"/)?.[1];
  assert.ok(encoded, 'Chrome did not finish ' + name);
  const result = JSON.parse(decodeURIComponent(encoded));
  assert.ifError(result.error);
  return result;
}

// Match the structure of a live ChatGPT task card. The native button and
// its text live in different boxes, so the whole row must remain clickable.
function checklist(size) {
  return `<div data-d-component="card">
    <div data-d-component="row">Haftalık görevler <span>1/${size}</span></div>
    <div data-d-component="box" data-d-clip="true" data-d-has-height><div></div></div>
    ${Array.from({length: size}, (_, i) => `<div data-d-component="row">
      <div data-orientation="left"><button type="button" role="checkbox" aria-checked="${!i}"
        data-state="${i ? 'unchecked' : 'checked'}" data-d-component="checkbox"></button></div>
      <div data-d-component="box"><svg></svg></div>
      <div data-d-component="box"><strong>Gün ${i + 1}</strong><p>Örnek görev</p></div>
    </div>`).join('<div data-d-component="divider"></div>')}
    <button data-d-component="button">Yeni hafta için sıfırla</button>
  </div>`;
}

const fixture = `<title>İş &amp; &lt;/title&gt; &lt;script&gt;Not markup&lt;/script&gt;</title>
  <main data-thread-find-target="conversation"><div data-turn-key="u1">
    <div data-accepted-prompt-id="u1">Original question</div>
    <div data-turn-response="answer"><div data-response-body="a1">
      <div aria-roledescription="carousel">
        <div class="slide" hidden aria-hidden="true">First page</div>
        <div class="slide" aria-current="true">Second page</div>
        <div class="slide" hidden aria-hidden="true">Third page</div>
      </div>
      <div role="tablist">
        <button role="tab" aria-selected="false" aria-controls="a">Cost</button>
        <button role="tab" aria-selected="true" aria-controls="b">Schedule</button>
      </div>
      <div role="tabpanel" id="a" hidden>Budget</div>
      <div role="tabpanel" id="b">Deadline</div>
      <details><summary>Notes</summary>Read these</details>
      <label><input type="checkbox">Review report</label>
      <div data-dil-source-message-id="a1">${checklist(7)}${checklist(2)}</div>
      <label>Seviye <input type="range" min="0" max="6" step="0.5" value="3"></label>
      <img alt="Example" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==">
      <pre><code class="language-js">const s = "&lt;/script&gt; &amp;";</code></pre>
      <form><textarea>Unsent draft</textarea></form>
    </div></div>
  </div></main>
  <script>
    window.Ext = { runtime: { sendMessage: async () => ({}), onMessage: { addListener(fn) { window.listener = fn; } } } };
    window.fetch = async () => { throw new Error('Local fixture only'); };
  </script>`;

async function createArchives() {
  const checkbox = document.querySelector('input');
  checkbox.checked = true;
  const { data, error } = await new Promise(resolve =>
    window.listener({ action: 'EXTRACT_CHAT', siteId: 'chatgpt', includeApps: true }, {}, resolve));
  if (error) throw new Error(error);
  // Exercise the final exporter boundary as well as the initial extraction.
  data.messages[1].html += '<script>window.fromChat = true<\/script><span onclick="window.fromChat = true">Hello</span>';
  const full = exportInteractiveHtml(data, 'ChatGPT', { labelLanguage: 'en' });
  const answers = exportInteractiveHtml(data, 'ChatGPT', { messageFilter: 'assistant' });
  return { full: await full.text(), answers: await answers.text(), type: full.type, checked: checkbox.checked };
}

async function exerciseArchives() {
  const [full, answers] = document.querySelectorAll('iframe');
  const doc = full.contentDocument;
  const find = selector => doc.querySelector(selector);
  const illustration = find('.msg-block.assistant img');
  await illustration.decode();
  const visible = selector => Array.from(doc.querySelectorAll(selector)).filter(el => !el.hidden).map(el => el.textContent);
  const slides = [visible('[data-export-slide]')];
  for (const direction of ['next', 'prev', 'prev']) {
    find('button[data-action="' + direction + '"]').click();
    slides.push(visible('[data-export-slide]'));
  }
  const page = find('select[data-action=page]');
  page.value = '3';
  page.dispatchEvent(new Event('change'));
  slides.push(visible('[data-export-slide]'));
  const carousel = find('.carousel');
  for (const [type, x] of [['pointerdown', 30], ['pointermove', 70], ['pointerup', 120]]) {
    carousel.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: 80, pointerId: 1 }));
  }
  slides.push(visible('[data-export-slide]'));
  carousel.dispatchEvent(new KeyboardEvent('keydown', {key: 'Home'}));
  slides.push(visible('[data-export-slide]'));
  const panels = '[data-export-panel]:not(details)';
  const tabs = [visible(panels)];
  find('[role=tab]').click();
  tabs.push(visible(panels));
  const details = find('details[data-export-panel]');
  const checkbox = find('input[type=checkbox]');
  const initial = [details.open, checkbox.checked];
  details.querySelector('summary').click();
  checkbox.click();
  const [weekly, other] = doc.querySelectorAll('[data-export-checklist]');
  const values = () => [weekly.querySelector('[data-export-count]').textContent,
    weekly.querySelector('progress').value, weekly.querySelector('progress').max,
    weekly.querySelectorAll('input:checked').length, other.querySelector('[data-export-count]').textContent];
  const counts = [values()];
  weekly.querySelectorAll('strong')[1].click();
  counts.push(values());
  weekly.querySelector('input').click();
  counts.push(values());
  const reset = weekly.querySelector('button[data-export-reset]');
  reset.click();
  counts.push(values());
  const range = find('input[type=range]');
  const slider = [range.min, range.max, range.step, range.value];
  range.value = '4.5';
  range.dispatchEvent(new Event('input', { bubbles: true }));
  slider.push(find('[data-export-control=range] output').textContent);
  find('[data-action=search]').click();
  const filter = find('input[type=search]');
  filter.value = 'third page';
  filter.dispatchEvent(new Event('input'));
  find('nav button:not([hidden])').click();
  return {
    title: doc.title, counts, reset: reset.textContent, slider, slides, tabs, initial, changed: [details.open, checkbox.checked],
    search: visible('[data-export-slide]')[0],
    code: find('pre code').textContent, embedded: illustration.src.startsWith('data:image/'),
    roles: [doc, answers.contentDocument].map(page =>
      Array.from(page.querySelectorAll('.msg-block'), el => el.matches('.user') ? 'user' : 'assistant')),
    unsafe: !!(full.contentWindow.fromChat || find('script[src],link[rel=stylesheet],iframe,[onclick],form,textarea')),
  };
}

test('saved interactive HTML reopens offline with working controls and original state',
  { skip: chrome ? false : 'Set CHROME_BIN to a local Chromium executable' }, async t => {
    const dir = mkdtempSync(join(tmpdir(), 'chat-export-offline-'));
    t.after(() => {
      assert.equal(dirname(resolve(dir)), resolve(tmpdir()));
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    });
    const scripts = [...require('../manifest.json').content_scripts[0].js, 'popup/exporters.js', 'popup/interactive-html.js']
      .filter(file => file !== 'shared/browser-api.js')
      .map(file => '<script src="' + pathToFileURL(resolve(__dirname, '..', file)) + '"></script>').join('');
    const files = await runPage(dir, 'capture', fixture + scripts, createArchives);
    assert.match(files.type, /^text\/html/);
    assert.equal(files.checked, true);
    assert.doesNotMatch(files.full, /window\.fromChat|Unsent draft/);
    assert.doesNotMatch(files.answers, /Original question/);
    writeFileSync(join(dir, 'full.html'), files.full);
    writeFileSync(join(dir, 'answers.html'), files.answers);
    const result = await runPage(dir, 'reader', '<iframe src="full.html"></iframe><iframe src="answers.html"></iframe>', exerciseArchives);
    assert.match(result.title, /İş & <\/title> <script>Not markup<\/script>/);
    assert.deepEqual(result.roles, [['user', 'assistant'], ['assistant']]);
    assert.deepEqual(result.slides.map(items => items.map(item => item.match(/\w+ page/)?.[0])),
      [['Second page'], ['Third page'], ['Second page'], ['First page'], ['Third page'], ['Second page'], ['First page']]);
    assert.deepEqual(result.tabs.map(items => items.map(item => item.match(/Budget|Deadline/)?.[0])),
      [['Deadline'], ['Budget']]);
    assert.deepEqual(result.counts, [
      ['1/7', 1, 7, 1, '1/2'], ['2/7', 2, 7, 2, '1/2'], ['1/7', 1, 7, 1, '1/2'], ['0/7', 0, 7, 0, '1/2'],
    ]);
    assert.equal(result.reset, 'Yeni hafta için sıfırla');
    assert.deepEqual(result.slider, ['0', '6', '0.5', '3', '4.5']);
    assert.deepEqual(result.initial, [false, true]);
    assert.deepEqual(result.changed, [true, false]);
    assert.match(result.search, /Third page/);
    assert.equal(result.code, 'const s = "</script> &";');
    assert.equal(result.embedded, true);
    assert.equal(result.unsafe, false);
  });

// Capture the real iframe/Canvas markup. Each sample reports its result to the
// test harness because the opaque sandbox must prevent direct DOM inspection.
async function captureApps() {
  const reply = document.querySelector('[data-response-body]');
  const frame = document.createElement('iframe');
  frame.title = 'Counter';
  frame.sandbox = '';
  frame.srcdoc = `<button onclick="this.textContent = Number(this.textContent) + 1">0</button>
    <script>
      window.addEventListener('load', () => {
        const button = document.querySelector('button');
        button.click();
        let isolated = false;
        try { parent.document.title; } catch { isolated = true; }
        window.top.postMessage({ count: button.textContent, isolated }, '*');
      });
    <\/script>`;
  reply.append(frame);
  const canvas = document.createElement('aside');
  canvas.dataset.canvasType = 'code/react';
  canvas.dataset.canvasTitle = 'React Counter';
  canvas.dataset.canvasSource = `import { useState, useEffect } from 'react';
    export default function Counter() {
      const [n, setN] = useState<number>(0);
      useEffect(() => {
        if (n === 0) document.querySelector('button').click();
        else {
          const button = document.querySelector('button');
          window.top.postMessage({ count: button.textContent, padding: getComputedStyle(button).paddingLeft }, '*');
        }
      }, [n]);
      return <button className="p-4" onClick={() => setN(n + 1)}>{n}</button>;
    }`;
  document.body.append(canvas);
  const read = includeApps => new Promise(resolve =>
    window.listener({ action: 'EXTRACT_CHAT', siteId: 'chatgpt', includeApps }, {}, resolve));
  const ordinary = await read(false);
  const { data, error } = await read(true);
  if (error) throw new Error(error);
  data.messages[1].apps.push({
    title: 'External chart', language: 'react',
    source: 'import Chart from "example-chart"; export default () => <Chart />;',
  });
  const file = exportInteractiveHtml(data, 'ChatGPT', { labelLanguage: 'en' });
  return { text: await file.text(), staticHasApps: !!ordinary.data.messages[1].apps };
}

async function useApps() {
  const archive = document.querySelector('iframe').contentDocument;
  const buttons = archive.querySelectorAll('button[data-action=run]');
  const results = [];
  if (archive.querySelector('iframe')) throw new Error('An application started automatically');
  for (const button of buttons) {
    // A sandboxed frame can run in another process. Keep advancing virtual time
    // in small increments until its postMessage reaches the parent.
    const ticking = setInterval(() => { archive.documentElement.getBoundingClientRect(); }, 4);
    const result = await new Promise(resolve => {
      window.addEventListener('message', event => resolve({ ...event.data, origin: event.origin }), { once: true });
      button.click();
      setTimeout(() => resolve({ error: 'No app result', app: button.parentNode.textContent }), 48000);
    });
    clearInterval(ticking);
    const dialog = archive.querySelector('dialog[open]');
    results.push({ ...result, sandbox: dialog.querySelector('iframe').getAttribute('sandbox') });
    dialog.querySelector('button[data-action=close]').click();
  }
  const unavailable = archive.querySelector('pre[data-problem]');
  unavailable.parentElement.querySelector('[data-action=source]').click();
  return { results, source: unavailable.hidden ? '' : unavailable.textContent, problem: unavailable.dataset.problem };
}

test('HTML and React Canvas apps launch on request in isolated offline frames',
  { skip: chrome ? false : 'Set CHROME_BIN to a local Chromium executable' }, async t => {
    const dir = mkdtempSync(join(tmpdir(), 'chat-export-apps-'));
    t.after(() => {
      assert.equal(dirname(resolve(dir)), resolve(tmpdir()));
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    });
    const scripts = [...require('../manifest.json').content_scripts[0].js,
      'lib/canvas.min.js', 'popup/exporters.js', 'popup/interactive-html.js']
      .filter(file => file !== 'shared/browser-api.js')
      .map(file => '<script src="' + pathToFileURL(resolve(__dirname, '..', file)) + '"></script>').join('');
    const file = await runPage(dir, 'capture', fixture + scripts, captureApps);
    assert.equal(file.staticHasApps, false);
    writeFileSync(join(dir, 'apps.html'), file.text);
    const saved = await runPage(dir, 'reader', '<iframe src="apps.html"></iframe>', useApps);
    assert.match(saved.source, /import Chart from "example-chart"/);
    assert.match(saved.problem, /example-chart/);
    assert.deepEqual(saved.results, [
      { count: '1', isolated: true, origin: 'null', sandbox: 'allow-scripts' },
      { count: '1', padding: '16px', origin: 'null', sandbox: 'allow-scripts' },
    ], JSON.stringify(saved));
  });
