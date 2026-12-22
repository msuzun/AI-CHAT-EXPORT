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

const browserOptions = { skip: chrome ? false : 'Set CHROME_BIN to a local Chromium executable' };

async function runFixture(t, markup, exercise) {
  const dir = mkdtempSync(join(tmpdir(), 'chat-export-test-'));
  t.after(() => {
    assert.equal(dirname(resolve(dir)), resolve(tmpdir()));
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const scripts = [...require('../manifest.json').content_scripts[0].js,
    'lib/html2pdf.bundle.min.js', 'popup/pdf-template.js', 'popup/pdf-engine.js']
    .filter(file => file !== 'shared/browser-api.js')
    .map(file => `<script src="${pathToFileURL(resolve(__dirname, '..', file))}"></script>`).join('');
  const file = join(dir, 'test.html');
  writeFileSync(file, `<!doctype html><meta charset="utf-8">${markup}
    <script>
      window.Ext = { runtime: { sendMessage: async () => ({}), onMessage: { addListener(fn) { window.listener = fn; } } } };
      window.fetch = async () => { throw new Error('Local fixture only'); };
    </script>
    ${scripts}
    <script>
      const extract = (includeApps = false) => new Promise(resolve => window.listener({ action: 'EXTRACT_CHAT', siteId: 'chatgpt', includeApps }, {}, resolve));
      const render = response => {
        if (response.error) throw new Error(response.error);
        const pdf = document.createElement('div');
        pdf.innerHTML = buildPdfHtml(response.data, 'ChatGPT', { labelLanguage: 'en' });
        return pdf;
      };
      (${exercise})(extract, render).catch(e => ({ error: e.message })).then(result => {
        document.body.dataset.result = encodeURIComponent(JSON.stringify(result));
      });
    </script>`);
  const { stdout } = await promisify(execFile)(chrome, [
    '--headless', '--dump-dom', '--virtual-time-budget=120000', '--no-first-run',
    '--disable-background-networking', '--disable-sync', '--user-data-dir=' + join(dir, 'profile'),
    pathToFileURL(file).href,
  ], { timeout: 30000, windowsHide: true });
  const encoded = stdout.match(/data-result="([^"]+)"/)?.[1];
  assert.ok(encoded, 'Chrome did not finish the local extraction fixture');
  const result = JSON.parse(decodeURIComponent(encoded));
  assert.ifError(result.error);
  return result;
}

const fixture = `<main>
  <section data-turn="user" data-testid="conversation-turn-1">Show my project plan</section>
  <section data-turn="assistant" data-testid="conversation-turn-2">
    <div aria-roledescription="carousel">
      <div class="snap-x">
        <div aria-roledescription="slide">Overview</div>
        <div aria-roledescription="slide" aria-hidden="true" hidden>Milestones</div>
      </div>
    </div>
    <label><input type="checkbox">Research</label>
    <button role="checkbox" aria-checked="false">Design</button>
    <button role="checkbox" aria-checked="mixed">Review</button>
    <form>
      <div role="progressbar" aria-valuenow="35"></div>
      <button type="submit" data-testid="task-card">Plan launch</button>
      <textarea>Private draft</textarea>
    </form>
    <div role="tablist">
      <button role="tab" aria-selected="true" aria-controls="a">Cost</button>
      <button role="tab" aria-selected="false" aria-controls="b">Schedule</button>
    </div>
    <div role="tabpanel" id="a">Budget</div>
    <div role="tabpanel" id="b" hidden aria-hidden="true">Deadline</div>
    <details><summary>Notes</summary>Read these</details>
    <div data-accordion>
      <button id="expand" aria-expanded="false" aria-controls="more">Details</button>
    </div>
    <div class="carousel" id="plain">
      <button aria-label="Önceki slayt"></button>
      <div class="slide">Step2</div>
      <button aria-label="Sonraki slayt"></button>
    </div>
    <div aria-roledescription="carousel" data-slide-count="3">
      <button type="button" aria-label="Previous slide"></button>
      <div aria-roledescription="slide" id="slide" aria-label="2 / 3">Phase2</div>
      <button type="button" aria-label="Next slide"></button>
    </div>
    <button id="branch" aria-label="Next response">Change branch</button>
  </section>
</main>`;

// Runs inside the local page. The last two carousels mount one slide at a time.
async function exercise(extract, render) {
  let page = 2, step = 2, unsafeClicks = 0;
  document.querySelector('input').checked = true;
  document.addEventListener('click', e => {
    if (e.target.closest('input, [role="checkbox"], #branch, [data-testid=task-card]')) unsafeClicks++;
  });
  const expand = document.querySelector('#expand');
  expand.onclick = () => {
    const open = expand.getAttribute('aria-expanded') === 'true';
    expand.setAttribute('aria-expanded', String(!open));
    if (open) document.querySelector('#more').remove();
    else expand.insertAdjacentHTML('afterend', '<div id="more">Full description</div>');
  };
  const plain = document.querySelectorAll('#plain button');
  plain.forEach((button, i) => {
    button.onclick = () => {
      step += i ? 1 : -1;
      document.querySelector('#plain .slide').textContent = 'Step' + step;
      plain[0].disabled = step === 1;
      plain[1].disabled = step === 3;
    };
  });
  const slide = document.querySelector('#slide');
  const arrows = slide.parentElement.querySelectorAll('button');
  arrows.forEach((button, index) => {
    button.onclick = () => {
      page = Math.min(3, Math.max(1, page + (index ? 1 : -1)));
      slide.setAttribute('aria-label', page + ' / 3');
      const content = 'Phase' + page;
      setTimeout(() => { slide.textContent = content; }, 350);
    };
  });
  const pdf = render(await extract());
  const text = pdf.querySelector('.pdf-wrapper').textContent;
  const groups = new Map();
  for (const card of pdf.querySelectorAll('[data-export-kind]')) {
    const { exportGroup, exportKind, exportActive } = card.dataset;
    if (!groups.has(exportGroup)) groups.set(exportGroup, [exportKind]);
    groups.get(exportGroup).push(exportActive === 'true');
  }
  const restored = [page, step, expand.getAttribute('aria-expanded')];
  arrows.forEach(button => { button.disabled = true; });
  const incomplete = await extract();
  return {
    slides: Array.from(pdf.querySelectorAll('[data-export-slide]'), el => el.textContent.match(/Overview|Milestones|Phase\d|Step\d/)?.[0]),
    tasks: Array.from(pdf.querySelectorAll('[data-export-task]'), el => el.dataset.exportTask),
    labels: text.match(/Research|Design|Review/g),
    panels: Array.from(pdf.querySelectorAll('[data-export-panel]'), el => el.textContent.match(/Cost|Budget|Schedule|Deadline|Notes|Read these|Details|Full description/g)),
    groups: Array.from(groups.values()),
    text,
    restored, unsafeClicks, incomplete: incomplete.code,
  };
}

test('PDF captures hidden and lazy pages and live task states without activating tasks or branches',
  browserOptions, async t => {
    const result = await runFixture(t, fixture, exercise);
    assert.deepEqual(result.slides, ['Overview', 'Milestones', 'Step1', 'Step2', 'Step3', 'Phase1', 'Phase2', 'Phase3']);
    assert.match(result.text, /Page 3 \/ 3/);
    assert.match(result.text, /35%/);
    assert.match(result.text, /Plan launch/);
    assert.doesNotMatch(result.text, /Private draft|Change branch/);
    assert.deepEqual(result.tasks, ['checked', 'unchecked', 'mixed']);
    assert.deepEqual(result.labels, ['Research', 'Design', 'Review']);
    assert.deepEqual(result.panels, [['Cost', 'Budget'], ['Schedule', 'Deadline'], ['Notes', 'Read these'], ['Details', 'Full description']]);
    assert.deepEqual(result.groups, [
      ['carousel', true, false], ['tabs', true, false], ['details', false], ['details', false],
      ['carousel', false, true, false], ['carousel', false, true, false],
    ]);
    assert.deepEqual(result.restored, [2, 2, 'false']);
    assert.equal(result.unsafeClicks, 0);
    assert.equal(result.incomplete, 'HISTORY_INCOMPLETE');
  });

test('offline controls retain live types, choice groups and progress without exposing form values',
  browserOptions, async t => {
    const controls = `<main><section data-turn="user">Choose</section><section data-turn="assistant">
      <details open><summary>Options</summary>
        <form>
          <label><input type="radio" name="private-group" value="private-value" checked>One</label>
          <label><input type="radio" name="private-group">Two</label>
          <label><input type="radio" name="private-other">Three</label>
        </form>
        <form><label><input type="radio" name="private-group" checked>Four</label></form>
        <div role="radiogroup"><button role="radio" aria-checked="false">A</button><button role="radio" aria-checked="true">B</button></div>
        <div role="listbox" aria-multiselectable="true"><div role="option" aria-selected="true">X</div><div role="option">Y</div></div>
        <button role="switch" aria-checked="true">Enabled</button>
        <progress value="3" max="7"></progress>
      </details>
    </section></main>`;
    const result = await runFixture(t, controls, async (extract, render) => {
      const response = await extract();
      const pdf = render(response);
      const choices = Array.from(pdf.querySelectorAll('[data-export-task]'), el => el.dataset);
      const meter = pdf.querySelector('[data-export-progress]').dataset;
      const ids = choices.map(c => c.exportGroup);
      return {
        types: choices.map(c => c.exportControl),
        groups: ids.slice(0, 8).map(id => ids.indexOf(id)),
        multi: choices.filter(c => c.exportMultiple === 'true').length,
        progress: [meter.exportMin, meter.exportValue, meter.exportMax],
        open: pdf.querySelector('[data-export-kind=details]').dataset.exportActive,
        privateField: response.data.messages[1].html.includes('private-'),
      };
    });
    assert.deepEqual(result.types, ['radio', 'radio', 'radio', 'radio', 'radio', 'radio', 'option', 'option', 'switch']);
    assert.deepEqual(result.groups, [0, 0, 2, 3, 4, 4, 6, 6]);
    assert.equal(result.multi, 2);
    assert.deepEqual(result.progress, ['0', '3', '7']);
    assert.equal(result.open, 'true');
    assert.equal(result.privateField, false);
  });

test('app capture reads local frame sources and mounted Canvas lines without loading remote frames or drafts',
  browserOptions, async t => {
    const encoded = Buffer.from('<h1>İzmir</h1>').toString('base64');
    const markup = `<main data-thread-find-target="conversation">
      <section data-turn="assistant">
        <iframe title="Button" srcdoc="&lt;button&gt;Start&lt;/button&gt;"></iframe>
        <iframe title="City" src="data:text/html;charset=utf-8;base64,${encoded}"></iframe>
        <iframe title="Panel" src="data:text/html,%3Cp%3EPanel%3C%2Fp%3E"></iframe>
        <iframe title="Video player" srcdoc="&lt;div&gt;Ignore&lt;/div&gt;"></iframe>
        <div data-artifact-type="code/javascript" data-artifact-title="Counter">
          <pre><code>let counter = 1;</code></pre>
        </div>
        <pre><code class="language-js">ordinaryCodeSample()</code></pre>
      </section>
    </main>
    <aside data-canvas-version="3" data-canvas-title="Page" data-language="jsx">
      <div class="cm-content" contenteditable="true" role="textbox">
        <div class="cm-line"><span>export default function Page() {</span></div>
        <div class="cm-line"><br></div>
        <div class="cm-line">  return &lt;main /&gt;;</div><div class="cm-line">}</div>
      </div>
    </aside>
    <div data-testid="code-editor" data-language="html"><div class="cm-content">
      <div class="cm-line">partial</div><div class="cm-gap"></div></div></div>
    <form><div data-code-editor data-language="js">Private draft</div></form>
    <div class="cm-content" contenteditable="true">Private draft</div>
    <aside data-canvas-type="code/html" hidden><pre>Old version</pre></aside>`;
    const result = await runFixture(t, markup, async () => {
      const opaque = document.createElement('iframe');
      opaque.title = 'App preview';
      opaque.src = 'https://example.invalid/?token=private';
      return {
        apps: ChatGPTAppCapture.within(document.querySelector('[data-turn=assistant]')),
        opaque: ChatGPTAppCapture.within(opaque),
        canvas: ChatGPTAppCapture.openCanvas(),
      };
    });
    assert.deepEqual(result.apps, [
      { title: 'Button', language: 'html', source: '<button>Start</button>' },
      { title: 'City', language: 'html', source: '<h1>İzmir</h1>' },
      { title: 'Panel', language: 'html', source: '<p>Panel</p>' },
      { title: 'Counter', language: 'javascript', source: 'let counter = 1;' },
    ]);
    assert.deepEqual(result.opaque, [{ title: 'App preview', unavailable: true }]);
    assert.deepEqual(result.canvas, [
      { title: 'Page', language: 'react', source: 'export default function Page() {\n\n  return <main />;\n}' },
      { title: 'Canvas', unavailable: true },
    ]);
  });

// The live transcript puts both speakers in one turn, with repeated ID markers.
function transcriptTurn(n) {
  return `<div data-virtualized-turn><div data-turn-key="u${n}"><div data-content-search-turn-key="u${n}">
    <div data-talvt-turn-state="complete"><div data-turn-transcript="live">
      <div data-open="true"><div data-transcript-key="user-message-u${n}-0">
        <h4 class="sr-only">You said</h4>
        <div data-accepted-prompt-id="u${n}" data-chatgpt-search-unit-key="u${n}:0:user" data-chatgpt-search-message-ids="u${n}">
          <div data-content-search-unit-key="u${n}:0:user">Repeat question</div>
        </div>
      </div></div>
      <div data-open="false" aria-hidden="true" inert>
        <div data-turn-response="reasoning" data-chatgpt-assistant-response>Hidden reasoning</div>
        <div data-transcript-key="old${n}" data-turn-response="answer">
          <div data-final-response data-chatgpt-assistant-response data-chatgpt-search-message-ids="old${n}">Inactive reply</div>
        </div>
      </div>
      <div data-open="true"><div data-transcript-key="a${n}" data-turn-response="answer" data-local-conversation-final-assistant="true">
        <div data-final-response data-chatgpt-assistant-response data-content-search-unit-key="u${n}:2:assistant"
             data-chatgpt-search-unit-key="u${n}:2:assistant" data-chatgpt-search-message-ids="a${n} a${n}">
          <h4 class="sr-only">ChatGPT said</h4>
          <div data-response-body="a${n}"><div data-chatgpt-selection-message-id="a${n}">
            <div data-markdown-text-style="assistant-message"><div data-dil-source-message-id="a${n}" data-markdown-copy="contents">
              <div data-dil-response data-dil-message-id="a${n}">
                <h1 data-d-component="title">Plan ${n}</h1>
                <p>Result ${n}</p>
                <ol><li>Step ${n}</li></ol>
                ${n === 2 ? '<label data-markdown-copy="exclude"><input type="checkbox" checked>Confirm delivery</label>' : ''}
              </div>
            </div></div>
          </div></div>
          <div data-markdown-copy="exclude">Actions <button>Copy answer</button></div>
        </div>
      </div></div>
    </div></div>
  </div></div></div>`;
}

test('live transcript outside main preserves each repeated question and its active reply exactly once',
  browserOptions, async t => {
    const markup = `<main></main>
      <div data-transcript-hidden="false" data-mcp-app-scroll-host="true" class="thread-scroll-container">
        <div data-thread-user-message-navigation-content="true"><div data-thread-find-target="conversation">
          ${transcriptTurn(1)}${transcriptTurn(2)}
        </div></div>
      </div>`;
    const result = await runFixture(t, markup, async (extract, render) => {
      const response = await extract();
      const pdf = render(response);
      const file = await generateVerifiedPdf(response.data, 'ChatGPT', { labelLanguage: 'en' });
      return {
        header: await file.slice(0, 5).text(),
        mime: file.type,
        messages: response.data.messages.map(m => [m.id, m.role]),
        contents: Array.from(pdf.querySelectorAll('.msg-content'), el => el.textContent.trim().replace(/\s+/g, ' ')),
        task: pdf.querySelector('[data-export-task]')?.dataset.exportTask,
      };
    });
    assert.deepEqual(result.messages, [['u1', 'user'], ['a1', 'assistant'], ['u2', 'user'], ['a2', 'assistant']]);
    assert.deepEqual(result.contents, [
      'Repeat question', 'Plan 1 Result 1 Step 1',
      'Repeat question', 'Plan 2 Result 2 Step 2 [x] Confirm delivery',
    ]);
    assert.equal(result.task, 'checked');
    assert.equal(result.header, '%PDF-');
    assert.equal(result.mime, 'application/pdf');
  });

test('legacy author IDs and sibling attachments survive the new Markdown renderer',
  browserOptions, async t => {
    const result = await runFixture(t, `<main>
      <article data-testid="conversation-turn-1">
        <div data-message-author-role="user" data-message-id="u1">Question</div>
      </article>
      <article data-testid="conversation-turn-2">
        <div data-message-author-role="assistant" data-message-id="a1">
          <div data-markdown-text-style="assistant-message">Answer</div>
        </div>
        <button>Report.pdf</button>
      </article>
    </main>`, async (extract, render) => {
      const response = await extract();
      const pdf = render(response);
      return { ids: response.data.messages.map(m => m.id), file: pdf.querySelector('[data-export-attachment]')?.textContent };
    });
    assert.deepEqual(result.ids, ['u1', 'a1']);
    assert.equal(result.file, 'Report.pdf');
  });

test('scrollable cards, Turkish pagers, task lists and range controls keep live state',
  browserOptions, async t => {
    const markup = `<main><section data-turn="user">[ ] Question</section><section data-turn="assistant">
      <div id="strip" style="display:flex;width:160px;overflow-x:auto;scroll-snap-type:x mandatory">
        <div style="flex:none;width:160px;scroll-snap-align:start">First card</div>
        <div style="flex:none;width:160px;scroll-snap-align:start">Second card</div>
      </div>
      <div data-d-component="carousel">
        <button aria-label="Önceki görsele git"></button>
        <div data-d-component="slide" id="photo">Photo2</div>
        <span>Görsel 2 / 3</span>
        <button aria-label="Sonraki görsele git"></button>
      </div>
      <div data-carousel>
        <div data-carousel-item id="item">Item1</div>
        <div data-pagination>
          <button aria-current="page">1</button><button>2</button>
        </div>
        <button id="unsafe" aria-label="Sonraki yanıt"></button>
      </div>
      <ul>
        <li>[ ] <strong>Research</strong></li>
        <li>[x] First draft</li>
        <li>☐ Review draft</li>
        <li>☑ Project approved</li>
        <li data-checked="true">Task row</li>
      </ul>
      <button data-slot="checkbox" data-state="unchecked">Submit form</button>
      <button data-slot="switch" data-state="checked">Toggle sound</button>
      <div style="overflow-x:auto;width:30px"><pre><code>[x] Literal code</code></pre></div>
      <p>Example [ ] marker in prose.</p>
      <label>Amount<input type="range" min="-10" max="10" step="0.5" value="0"></label>
      <div role="slider" aria-label="Distance" aria-valuemin="5" aria-valuenow="8" aria-valuemax="15"></div>
    </section></main>`;
    const result = await runFixture(t, markup, async (extract, render) => {
      const strip = document.querySelector('#strip');
      strip.scrollLeft = 160;
      document.querySelector('input').value = '4.5';
      let unsafe = 0, photo = 2;
      document.addEventListener('click', event => {
        if (event.target.closest('#unsafe,[data-slot],input')) unsafe++;
      });
      document.querySelectorAll('[data-d-component=carousel] button').forEach((button, index) => {
        button.onclick = () => {
          photo += index ? 1 : -1;
          document.querySelector('#photo').textContent = 'Photo' + photo;
          document.querySelector('[data-d-component=carousel] span').textContent = 'Görsel ' + photo + ' / 3';
        };
      });
      const pages = document.querySelectorAll('[data-pagination] button');
      pages.forEach((button, index) => {
        button.onclick = () => {
          pages.forEach(page => page.removeAttribute('aria-current'));
          button.setAttribute('aria-current', 'page');
          document.querySelector('#item').textContent = 'Item' + (index + 1);
        };
      });
      const pdf = render(await extract());
      const plain = document.createElement('div');
      plain.textContent = '- [ ] Start\n- [X] Done\n~~~text\n[x] Code\n~~~';
      ChatGPTTasks.markText(plain);
      return {
        cards: Array.from(pdf.querySelectorAll('[data-export-slide]'), el =>
          [el.textContent.match(/First card|Second card|Photo\d|Item\d/)?.[0], !!el.dataset.exportActive]),
        checks: Array.from(pdf.querySelectorAll('[data-export-task]'), el => el.dataset.exportTask),
        ranges: Array.from(pdf.querySelectorAll('[data-export-control=range]'), el =>
          [el.dataset.exportMin, el.dataset.exportValue, el.dataset.exportMax, el.dataset.exportStep]),
        plainStates: Array.from(plain.querySelectorAll('[data-export-task]'), el => el.dataset.exportTask),
        text: pdf.textContent, restored: [strip.scrollLeft, photo, pages[0].getAttribute('aria-current')], unsafe,
      };
    });
    assert.deepEqual(result.cards, [
      ['First card', false], ['Second card', true],
      ['Photo1', false], ['Photo2', true], ['Photo3', false],
      ['Item1', true], ['Item2', false],
    ]);
    assert.deepEqual(result.checks, ['unchecked', 'checked', 'unchecked', 'checked', 'checked', 'unchecked', 'checked']);
    assert.deepEqual(result.plainStates, ['unchecked', 'checked']);
    assert.deepEqual(result.ranges, [['-10', '4.5', '10', '0.5'], ['5', '8', '15', 'any']]);
    assert.match(result.text, /Distance/);
    assert.match(result.text, /Research/);
    assert.match(result.text, /\[x\] Literal code/);
    assert.deepEqual(result.restored, [160, 2, 'page']);
    assert.equal(result.unsafe, 0);
  });

test('ChatGPT checklist cards retain clickable rows, a local count, progress and reset',
  browserOptions, async t => {
    const rows = Array.from({ length: 7 }, (_, i) => `
      <div data-d-component="row">
        <div data-orientation="left">
          <button type="button" role="checkbox" data-d-component="checkbox"
            aria-checked="${i === 2}" data-state="${i === 2 ? 'checked' : 'unchecked'}" value="on"></button>
        </div>
        <div data-d-component="box">🗒</div>
        <div data-d-component="box">
          <div data-d-component="text">Day ${i + 1}</div>
          <div data-d-component="text">Description</div>
          <div data-d-component="text">5 min</div>
        </div>
      </div><div data-d-component="divider"></div>`).join('');
    const markup = `<main><section data-turn="user">Plan</section><section data-turn="assistant">
    <div data-d-component="carousel">
      <div data-d-component="card">
        <div data-d-component="row"><span>This week</span><h3><span>1</span> / <span>7</span></h3></div>
        <div data-d-component="box" data-d-has-height data-d-clip="true"><div data-d-component="box"></div></div>
        ${rows}
        <button data-d-component="button">Yeni hafta için sıfırla</button>
      </div>
      <div data-d-component="card">
        <span>2/2</span><button data-d-component="button">Reset</button>
      </div>
      <div data-d-component="card">
        <div data-d-component="box" data-d-has-height data-d-clip="true"></div>
        <div data-d-component="row"><button role="checkbox" aria-checked="false">Exercise</button></div>
        <button data-d-component="button">Reset all</button>
      </div>
    </div>
      <div data-testid="checkbox"><input type="checkbox" checked>Nested</div>
    </section></main>`;
    const result = await runFixture(t, markup, async (extract, render) => {
      let clicks = 0;
      document.addEventListener('click', () => clicks++);
      const pdf = render(await extract());
      return {
        counts: Array.from(pdf.querySelectorAll('[data-export-count]'), el => el.textContent),
        progress: Array.from(pdf.querySelectorAll('[data-export-progress]'), el =>
          [el.dataset.exportMin, el.dataset.exportMax, el.dataset.exportValue]),
        resets: Array.from(pdf.querySelectorAll('[data-export-reset]'), el => el.textContent),
        cards: pdf.querySelectorAll('[data-export-checklist]').length,
        pages: pdf.querySelectorAll('[data-export-slide]').length,
        rows: Array.from(pdf.querySelector('[data-export-checklist]').querySelectorAll('[data-export-task-row]'), el =>
          [el.querySelector('[data-export-task]').dataset.exportTask, el.textContent.match(/Day \d/)?.[0]]),
        checked: pdf.querySelectorAll('[data-export-task=checked]').length,
        clicks,
      };
    });
    assert.deepEqual(result.counts, ['1/7', '0/1']);
    assert.deepEqual(result.progress, [['0', '7', '1'], ['0', '1', '0']]);
    assert.deepEqual(result.resets, ['Yeni hafta için sıfırla', 'Reset all']);
    assert.equal(result.cards, 2);
    assert.equal(result.pages, 3);
    assert.deepEqual(result.rows, Array.from({ length: 7 }, (_, i) => [i === 2 ? 'checked' : 'unchecked', 'Day ' + (i + 1)]));
    assert.equal(result.checked, 2);
    assert.equal(result.clicks, 0);
  });

test('ChatGPT image buttons inside a nested gallery survive separately from their parent deck',
  browserOptions, async t => {
    const src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
    const pictures = ['Pine', 'Cedar', 'Oak'].map(name => `
      <button type="button" data-d-component="button" aria-label="${name}">
        <picture aria-hidden="true"><img aria-hidden="true" src="${src}" alt=""></picture>
      </button>`).join('');
    const markup = `<style>
        .f4gx { width: 220px; overflow-x: auto }
        .f4gx > div { display: flex; gap: 8px }
        .f4gx button { box-sizing: border-box; flex: 0 0 128px }
      </style>
      <main><section data-turn="user">Compare</section><section data-turn="assistant">
        <div data-d-component="carousel">
          <div data-d-component="card" style="display:none">Map</div>
          <div data-d-component="card">
            <h3>Forest</h3>
            <div data-d-component="image_group">
              <div class="f4gx"><div data-d-component="row">${pictures}</div></div>
            </div>
          </div>
          <button aria-label="Next response">Unrelated action</button>
        </div>
        <div data-d-component="image_group">
          <div data-d-component="grid" style="display:grid;grid-template-columns:repeat(2,1fr)">${pictures}</div>
        </div>
      </section></main>`;
    const result = await runFixture(t, markup, async extract => {
      const viewport = document.querySelector('.f4gx');
      viewport.scrollLeft = 136;
      let clicks = 0;
      document.addEventListener('click', () => clicks++);
      const { data, error } = await extract();
      if (error) throw new Error(error);
      const output = document.createElement('div');
      output.innerHTML = data.messages[1].html;
      const deck = output.querySelectorAll('[data-export-slide]:not([data-export-strip])');
      const images = output.querySelectorAll('[data-export-strip]');
      return {
        active: Array.from(deck, el => !!el.dataset.exportActive),
        nested: deck[1].querySelectorAll('[data-export-strip]').length,
        groups: new Set(Array.from(output.querySelectorAll('[data-export-slide]'), el => el.dataset.exportGroup)).size,
        pictures: Array.from(images, el => [el.querySelector('img')?.alt, !!el.dataset.exportActive, el.dataset.exportWidth]),
        grid: output.querySelectorAll('[data-d-component=grid] img').length,
        embedded: output.querySelectorAll('img[src^="data:image/"]').length,
        actions: output.querySelectorAll('button,[role=button]').length,
        clicks, original: viewport.scrollLeft,
      };
    });
    assert.deepEqual(result.active, [false, true]);
    assert.equal(result.nested, 3);
    assert.equal(result.groups, 2);
    assert.deepEqual(result.pictures, [['Pine', false, '128'], ['Cedar', true, '128'], ['Oak', false, '128']]);
    assert.equal(result.grid, 3);
    assert.equal(result.embedded, 6);
    assert.equal(result.actions, 0);
    assert.equal(result.original, 136);
    assert.equal(result.clicks, 0);
  });

test('CSS-only horizontal overflow preserves card widths without reclassifying grids, tables or forms',
  browserOptions, async t => {
    const markup = `<style>
        .x7b { width: 220px; overflow-x: auto }
        .s9k { display: flex; gap: 8px }
        .s9k > * { flex: 0 0 128px }
        .g2u { display: grid; grid-template-columns: repeat(2, 180px) }
      </style>
      <main><section data-turn="user">Compare</section><section data-turn="assistant">
        <div class="x7b"><div class="s9k"><article>Lake</article><article>Park</article><article>Garden</article></div></div>
        <div class="x7b g2u"><div>One</div><div>Two</div><div>Three</div><div>Four</div></div>
        <div class="x7b"><table><tr><td>Long text</td><td>Other text</td></tr></table></div>
        <form class="x7b s9k"><div>Draft</div><div>Secret</div></form>
      </section></main>`;
    const result = await runFixture(t, markup, async extract => {
      document.querySelector('.x7b').scrollLeft = 136;
      const { data, error } = await extract();
      if (error) throw new Error(error);
      const output = document.createElement('div');
      output.innerHTML = data.messages[1].html;
      return {
        pages: output.querySelectorAll('[data-export-slide]').length,
        cards: Array.from(output.querySelectorAll('[data-export-strip]'), el =>
          [el.querySelector('article').textContent, !!el.dataset.exportActive, el.dataset.exportWidth]),
        text: output.textContent,
      };
    });
    assert.equal(result.pages, 3);
    assert.deepEqual(result.cards, [['Lake', false, '128'], ['Park', true, '128'], ['Garden', false, '128']]);
    assert.match(result.text, /OneTwoThreeFour/);
    assert.match(result.text, /Other text/);
    assert.doesNotMatch(result.text, /Draft|Secret/);
  });

test('numeric sliders with tick labels remain ranges while slides containing a range remain pages',
  browserOptions, async t => {
    const markup = `<main><section data-turn="user">Controls</section>
      <section data-turn="assistant">
        <div data-d-component="slider"><div><span dir="ltr">
          <span role="slider" aria-label="Score" aria-valuemin="0" aria-valuemax="60" aria-valuenow="48"></span>
        </span><div><span>0</span><span>30</span><span>45</span><span>60</span></div></div></div>
        <div class="slider"><div><input type="range" min="0" max="30" value="7"></div></div>
        <div data-d-component="slider">
          <div data-d-component="slide">First <input type="range" value="35"></div>
          <div data-d-component="slide" hidden>Second</div>
        </div>
      </section></main>`;
    const result = await runFixture(t, markup, async extract => {
      const { data, error } = await extract(true);
      if (error) throw new Error(error);
      const output = document.createElement('div');
      output.innerHTML = data.messages[1].html;
      return {
        ranges: Array.from(output.querySelectorAll('[data-export-control=range]'), el =>
          [el.dataset.exportValue, !!el.closest('[data-export-slide]')]),
        pages: Array.from(output.querySelectorAll('[data-export-slide]'), el => el.dataset.exportTotal),
      };
    });
    assert.deepEqual(result.ranges, [['48', false], ['7', false], ['35', true]]);
    assert.deepEqual(result.pages, ['2', '2']);
  });

test('side thumbnails keep measured width, diagram ratios remain fluid and badges stay inline',
  browserOptions, async t => {
    const image = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
    const markup = `<main><section data-turn="user">Overview</section>
      <section data-turn="assistant" style="width:480px">
        <div data-d-component="row" style="display:flex">
          <div data-d-component="box" data-d-has-height style="width:100%;max-width:90px;height:90px">
            <div data-d-component="image" style="display:grid;width:100%;height:90px">
              <img src="${image}" alt="Logo" style="width:100%;height:90px">
            </div>
          </div>
          <div data-d-component="box" style="flex:1">A readable label</div>
        </div>
        <div data-d-component="badge" style="display:flex">Source</div>
        <img src="${image}" alt="Diagram" style="width:100%;aspect-ratio:2">
        <div data-d-component="box" data-d-has-height style="width:100%;height:10px"></div>
      </section></main>`;
    const result = await runFixture(t, markup, async extract => {
      const { data, error } = await extract(true);
      if (error) throw new Error(error);
      const output = document.createElement('div');
      output.innerHTML = data.messages[1].html;
      const hint = selector => JSON.parse(output.querySelector(selector).dataset.exportLayout || '{}');
      const side = hint('[data-export-ui=row]>:first-child');
      const diagram = hint('img[alt=Diagram]');
      return {
        width: side.width, percent: side.percent, imageGrid: hint('[data-export-ui=image]').columns,
        badge: hint('[data-export-ui=badge]').direction, ratio: diagram.ratio, height: diagram.height,
        bar: hint('[data-export-ui=box]:last-child[data-d-has-height]').percent,
      };
    });
    assert.deepEqual(result, { width: 90, ratio: 2, bar: 100 });
  });
