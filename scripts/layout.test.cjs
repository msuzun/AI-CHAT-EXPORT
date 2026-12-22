const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { chrome, runPage } = require('./browser-fixture.cjs');

const image = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
const sizes = [8, 12, 9, 9, 13, 10];
const fixture = `<title>Course</title>
  <main data-thread-find-target="conversation">
    <div data-accepted-prompt-id="u1">Show my course progress</div>
    <div data-turn-response="answer"><div data-response-body="a1"><div data-dil-source-message-id="a1">
      <div data-d-component="card" data-d-direction="col"
        style="display:flex;flex-direction:column;padding:16px;gap:12px;border-radius:18px;--unused:PRIVATE_DIL">
        <div data-d-component="row" data-d-direction="row" style="display:flex;align-items:center;gap:12px">
          <img src="${image}" alt="Course" style="width:72px;height:52px;object-fit:cover">
          <div data-d-component="box" data-d-has-width data-d-has-height
            style="width:44px;height:44px;background-image:url('${image}');background-size:cover"></div>
          <svg data-d-component="icon" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="currentColor">
            <path d="M0 0H20V20H0Z"/>
          </svg>
        </div>
        <div data-d-component="row" data-d-direction="row" style="display:flex;align-items:center;gap:8px">
          <div data-d-component="box" data-d-clip="true" data-d-has-height style="flex:1;height:10px;background:#ddd">
            <div data-d-component="box" data-d-has-height style="width:25%;height:10px;background:rgb(0, 90, 220)"></div>
          </div>
          <span data-d-component="caption" style="font-size:14px">25%</span>
        </div>
        <div data-d-component="grid" style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px">
          <div data-d-component="box">3 lessons</div><div data-d-component="box">2 activities</div>
          <div data-d-component="box">4 quizzes</div>
        </div>
        <span data-d-component="caption" style="position:fixed;z-index:82819;pointer-events:none"
          onclick="window.PRIVATE_DIL=true">Notes</span>
      </div>
      <div data-d-component="image_group" style="display:flex;overflow-x:auto;gap:10px;width:720px">
        ${['Ada', 'Koy', 'Orman', 'Vadi', 'Göl'].map(name => `<button type="button" style="flex:0 0 224px">
          <img style="width:220px;height:140px;object-fit:cover" alt="${name}" src="${image}">
        </button>`).join('')}
      </div>
      <div data-d-component="card">
        <div data-d-component="row">Ders planı <span>0/61</span></div>
        <div data-d-component="box" data-d-has-height style="height:8px"></div>
        ${sizes.map((n, i) => `<div data-d-component="divider"></div>
          <button type="button" data-d-component="pressable" data-d-direction="row">
            <div data-d-component="box">
              <p data-d-component="text">Bölüm ${i + 1}</p><span data-d-component="caption">0/${n} konu</span>
            </div>
            <svg data-d-component="icon" width="16" height="16" viewBox="0 0 16 16"><path d="M2 6L8 12L14 6"/></svg>
          </button>`).join('')}
      </div>
    </div></div></div>
  </main>
  <script>
    window.Ext = { runtime: { sendMessage: async () => ({}), onMessage: { addListener(fn) { window.listener = fn; } } } };
    window.fetch = async () => { throw new Error('Local fixture only'); };
    window.taskClicks = 0;
    // The live accordion unmounts all previous task rows when changing topics.
    let open;
    document.querySelectorAll('button[data-d-component=pressable]').forEach((button, i) => {
      button.onclick = () => {
        document.querySelectorAll('[data-has-label]').forEach(row => row.remove());
        open = open === button ? null : button;
        if (!open) return;
        const rows = document.createDocumentFragment();
        for (let j = 0; j < ${JSON.stringify(sizes)}[i]; j++) {
          const row = document.createElement('div');
          row.dataset.hasLabel = '';
          row.dataset.orientation = 'left';
          row.innerHTML = '<button type="button" role="checkbox" aria-checked="false"></button><label>Konu ' +
            (i + 1) + '.' + (j + 1) + '</label>';
          row.firstChild.onclick = () => { window.taskClicks++; };
          rows.append(row);
        }
        button.after(rows);
      };
    });
  </script>`;

async function capture() {
  const { data, error } = await new Promise(resolve =>
    window.listener({ action: 'EXTRACT_CHAT', siteId: 'chatgpt', includeApps: true }, {}, resolve));
  if (error) throw new Error(error);
  const html = await exportInteractiveHtml(data, 'ChatGPT', { labelLanguage: 'tr' }).text();
  const openRows = document.querySelectorAll('[data-has-label]').length;
  const headers = document.querySelectorAll('button[data-d-component=pressable]');
  headers[1].click();
  const again = await new Promise(resolve =>
    window.listener({ action: 'EXTRACT_CHAT', siteId: 'chatgpt', includeApps: true }, {}, resolve));
  if (again.error) throw new Error(again.error);
  const holder = document.createElement('div');
  holder.innerHTML = again.data.messages[1].html;
  const active = holder.querySelector('[data-export-topic][data-export-active=true] strong')?.textContent;
  const restored = headers[1].nextElementSibling.hasAttribute('data-has-label');
  const taskCount = holder.querySelectorAll('[data-export-topic] [data-export-task]').length;
  return { html, taskClicks: window.taskClicks, openRows, active, restored, taskCount };
}

async function inspect() {
  const doc = document.querySelector('iframe').contentDocument;
  const card = doc.querySelector('.assistant [data-export-ui=card]');
  const style = el => doc.defaultView.getComputedStyle(el);
  const rect = el => el.getBoundingClientRect();
  const size = el => [rect(el).width, rect(el).height].map(Math.round);
  const [media, row] = card.querySelectorAll(':scope > [data-export-ui=row]');
  await Promise.all(Array.from(media.querySelectorAll('img'), img => img.decode()));
  const icon = media.querySelector('[data-export-icon=mono]');
  const photo = media.querySelector('img[alt="Course"]');
  const background = media.querySelector('[data-export-ui=box] img');
  const bar = row.querySelector('[data-export-ui=box]');
  const fill = bar.firstElementChild;
  const grid = card.querySelector('[data-export-ui=grid]');
  const cells = Array.from(grid.children, rect);
  const notes = card.lastElementChild;
  const topics = Array.from(doc.querySelectorAll('details[data-export-topic]'));
  const clean = el => el.textContent.replace(/\s/g, '');
  const counts = () => [clean(doc.querySelector('[data-export-count]')), doc.querySelector('progress').value,
    ...topics.map(el => clean(el.querySelector('[data-export-subcount]')))];
  const rows = topics.map(el => el.querySelectorAll('input[type=checkbox]').length);
  const labels = topics.flatMap(el => Array.from(el.querySelectorAll('[data-export-task-row]'), clean));
  const rail = doc.querySelector('.gallery .rail');
  const first = rail.querySelector('img');
  const start = rail.scrollLeft;
  rail.parentElement.querySelector('button[data-action=next]').click();
  const moved = rail.scrollLeft > start;
  first.closest('[data-action=zoom]').click();
  const zoom = doc.querySelector('.zoom[open]');
  zoom.querySelector('[data-action=next]').click();
  const gallery = [rail.querySelectorAll('img').length, moved, zoom.querySelector('img').alt];
  zoom.querySelector('[data-action=close]').click();
  const before = topics.map(el => el.open);
  const history = [counts()];
  for (const topic of [topics[0], topics.at(-1)]) {
    topic.querySelector('summary').click();
    const item = topic.querySelector('[data-export-task-row]');
    if (!topic.open || rect(item).height === 0) throw new Error('Topic did not expand');
    item.click();
    history.push(counts());
    topic.querySelector('summary').click();
  }
  topics[0].querySelector('summary').click();
  return {
    bar: [Math.round(rect(bar).height), Math.round(rect(fill).width / rect(bar).width * 100), style(fill).backgroundColor],
    caption: row.textContent.trim(), row: style(row).display, grid: style(grid).display,
    sameLine: cells.every(cell => cell.top === cells[0].top && cell.width > 0),
    gaps: cells.slice(1).map((cell, i) => Math.round(cell.left - cells[i].right)),
    size: size(photo), fit: style(photo).objectFit, embedded: photo.src.startsWith('data:image/'),
    background: size(background), backgroundEmbedded: background.src.startsWith('data:image/'),
    icon: size(icon), zoom: !!icon.closest('[data-action=zoom]'),
    unsafe: !!notes.getAttribute('onclick') || style(notes).position === 'fixed' || style(notes).zIndex === '82819',
    gallery, rows, labels, before, history, remembered: topics[0].querySelector('input').checked,
  };
}

test('saved ChatGPT cards retain geometry and media and expose every lazily mounted topic',
  { skip: chrome ? false : 'Set CHROME_BIN to a local Chromium executable' }, async t => {
    const dir = mkdtempSync(join(tmpdir(), 'chat-export-layout-'));
    t.after(() => {
      assert.equal(dirname(resolve(dir)), resolve(tmpdir()));
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    });
    const scripts = [...require('../manifest.json').content_scripts[0].js, 'popup/exporters.js', 'popup/card-bindings.js', 'popup/interactive-html.js']
      .filter(file => file !== 'shared/browser-api.js')
      .map(file => '<script src="' + pathToFileURL(resolve(__dirname, '..', file)) + '"></script>').join('');
    const file = await runPage(dir, 'capture', fixture + scripts, capture);
    assert.equal(file.taskClicks, 0);
    assert.equal(file.openRows, 0);
    assert.equal(file.active, 'Bölüm 2');
    assert.ok(file.restored);
    assert.equal(file.taskCount, 61);
    assert.doesNotMatch(file.html, /PRIVATE_DIL/);
    writeFileSync(join(dir, 'chat.html'), file.html);
    const result = await runPage(dir, 'reader', '<iframe src="chat.html" width="1040" height="960"></iframe>', inspect);
    assert.deepEqual(result.bar, [10, 25, 'rgb(0, 90, 220)']);
    assert.equal(result.caption, '25%');
    assert.equal(result.row, 'flex');
    assert.equal(result.grid, 'grid');
    assert.ok(result.sameLine);
    assert.deepEqual(result.gaps, [12, 12]);
    assert.deepEqual(result.size, [72, 52]);
    assert.equal(result.fit, 'cover');
    assert.ok(result.embedded);
    assert.deepEqual(result.background, [44, 44]);
    assert.ok(result.backgroundEmbedded);
    assert.ok(result.icon.every(side => side > 0 && side <= 32));
    assert.equal(result.zoom, false);
    assert.equal(result.unsafe, false);
    assert.deepEqual(result.gallery, [5, true, 'Koy']);
    assert.deepEqual(result.rows, sizes);
    assert.deepEqual(result.labels, sizes.flatMap((n, i) => Array.from({ length: n }, (_, j) => 'Konu' + (i + 1) + '.' + (j + 1))));
    assert.ok(result.before.every(open => !open));
    assert.deepEqual(result.history, [0, 1, 2].map(total => [
      total + '/61', total, ...sizes.map((n, i) => Number(total > 0 && i === 0 || total > 1 && i === sizes.length - 1) + '/' + n + 'konu'),
    ]));
    assert.equal(result.remembered, true);
  });
