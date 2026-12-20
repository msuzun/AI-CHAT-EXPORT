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

const fixture = `<!doctype html><meta charset="utf-8"><main>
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
</main>
<script>
  window.Ext = { runtime: { sendMessage: async () => ({}), onMessage: { addListener(fn) { window.listener = fn; } } } };
  window.fetch = async () => { throw new Error('Local fixture only'); };
</script>`;

// Runs inside the local page. The second carousel mounts just one slide at a time.
async function exercise() {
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
  const extract = () => new Promise(resolve => window.listener({ action: 'EXTRACT_CHAT', siteId: 'chatgpt' }, {}, resolve));
  const response = await extract();
  if (response.error) throw new Error(response.error);
  const pdf = document.createElement('div');
  pdf.innerHTML = buildPdfHtml(response.data, 'ChatGPT', { labelLanguage: 'en' });
  const text = pdf.querySelector('.pdf-wrapper').textContent;
  const restored = [page, step, expand.getAttribute('aria-expanded')];
  arrows.forEach(button => { button.disabled = true; });
  const incomplete = await extract();
  return {
    slides: Array.from(pdf.querySelectorAll('[data-export-slide]'), el => el.textContent.match(/Overview|Milestones|Phase\d|Step\d/)?.[0]),
    tasks: Array.from(pdf.querySelectorAll('[data-export-task]'), el => el.dataset.exportTask),
    labels: text.match(/Research|Design|Review/g),
    panels: Array.from(pdf.querySelectorAll('[data-export-panel]'), el => el.textContent.match(/Cost|Budget|Schedule|Deadline|Notes|Read these|Details|Full description/g)),
    text,
    restored, unsafeClicks, incomplete: incomplete.code,
  };
}

test('PDF captures hidden and lazy pages and live task states without activating tasks or branches',
  { skip: chrome ? false : 'Set CHROME_BIN to a local Chromium executable' }, async t => {
    const dir = mkdtempSync(join(tmpdir(), 'chat-export-test-'));
    t.after(() => {
      assert.equal(dirname(resolve(dir)), resolve(tmpdir()));
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    });
    const scripts = [...require('../manifest.json').content_scripts[0].js, 'popup/pdf-template.js']
      .filter(file => file !== 'shared/browser-api.js')
      .map(file => `<script src="${pathToFileURL(resolve(__dirname, '..', file))}"></script>`).join('');
    const file = join(dir, 'test.html');
    writeFileSync(file, fixture + scripts + `<script>
      (${exercise})().catch(e => ({ error: e.message })).then(result => {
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
    assert.deepEqual(result.slides, ['Overview', 'Milestones', 'Step1', 'Step2', 'Step3', 'Phase1', 'Phase2', 'Phase3']);
    assert.match(result.text, /Page 3 \/ 3/);
    assert.match(result.text, /35%/);
    assert.match(result.text, /Plan launch/);
    assert.doesNotMatch(result.text, /Private draft|Change branch/);
    assert.deepEqual(result.tasks, ['checked', 'unchecked', 'mixed']);
    assert.deepEqual(result.labels, ['Research', 'Design', 'Review']);
    assert.deepEqual(result.panels, [['Cost', 'Budget'], ['Schedule', 'Deadline'], ['Notes', 'Read these'], ['Details', 'Full description']]);
    assert.deepEqual(result.restored, [2, 2, 'false']);
    assert.equal(result.unsafeClicks, 0);
    assert.equal(result.incomplete, 'HISTORY_INCOMPLETE');
  });
