const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { chrome, runPage } = require('./browser-fixture.cjs');

// Same DOM boundary as the reader after it has replaced the portable marks
// with native inputs. The examples use unrelated totals to detect fixed formulas.
const task = name => `<div>
  <span data-export-interactive="task"><input type="checkbox" data-export-control="checkbox"></span>
  <label data-export-task-row><span>${name}</span></label></div>`;
const range = (value, max) => `<span dir="ltr"><label>Slider
  <input type="range" min="0" max="${max}" value="${value}" step="any"></label></span>`;
const metric = (label, value) => `<div><span data-export-ui="caption">${label}</span>
  <h3 data-export-ui="title">${value}</h3></div>`;
const stage = name => `<div data-export-ui="row"><p data-export-ui="text">${name}</p><p>0/4</p></div>
  <div>${range(0, 4)}</div>${task('Complete ' + name)}`;
const fixture = `<script src="${pathToFileURL(require.resolve('../popup/card-bindings.js'))}"></script>
  <article>
    <div data-export-ui="card" id="tasks">
      <h3 data-export-ui="title"><strong>0</strong><strong>/2</strong></h3>
      <p data-export-ui="text">%0</p><div data-bar></div>${task('Draft')}${task('Review')}
    </div>
    <div data-export-ui="card" id="plan">
      <div data-export-ui="grid">${metric('Days', '0/8')}${metric('Awards', '0/2')}</div>
      <div data-bar></div>${stage('A')}${stage('B')}
    </div>
    <div data-export-ui="card" id="quiz">
      <div data-export-ui="grid">${metric('Doğru', 9)}${metric('Yanlış', 3)}${metric('Puan', '75.0%')}</div>
      <section class="carousel"><section data-export-slide data-export-total="1">
        ${range(9, 12)}<div><span>0</span><span>8</span><span>12</span></div>
      </section></section>
      <div data-export-ui="box"><p data-export-ui="text">PASS</p>
        <span data-export-ui="caption">Geçme sınırının 1 soru üzerindesin.</span></div>
    </div>
  </article>`;

function exercise() {
  const select = css => document.querySelector(css);
  const texts = css => Array.from(document.querySelectorAll(css), el => el.textContent);
  const move = (input, value) => {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  CardBindings(select('article'), turkish => turkish);
  select('#tasks label span').click();
  const [first, second] = document.querySelectorAll('#plan input[type=range]');
  move(first, 1);
  move(second, 2);
  select('#plan label[data-export-task-row]').click();
  const score = [7, 8, 12].map(value => {
    move(select('#quiz input'), value);
    return [...texts('#quiz h3'), select('#quiz [data-score-state]').dataset.scoreState];
  });
  return {
    tasks: [...texts('#tasks h3,#tasks p'), select('#tasks [data-bar]').style.width],
    plan: [...texts('#plan h3,#plan [data-export-ui=row] p:last-child'), select('#plan [data-bar]').style.width],
    score, pageControls: !!select('#quiz .carousel'), step: select('#quiz input').step,
  };
}

test('offline card labels, progress, independent range totals and score threshold stay in sync',
  { skip: chrome ? false : 'Set CHROME_BIN to a local Chromium executable' }, async t => {
    const dir = mkdtempSync(join(tmpdir(), 'chat-export-card-bindings-'));
    t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
    const result = await runPage(dir, 'bindings', fixture, exercise);
    assert.deepEqual(result.tasks, ['1/2', '%50', '50%']);
    assert.deepEqual(result.plan, ['3/8', '1/2', '1/4', '2/4', '37.5%']);
    assert.deepEqual(result.score, [
      ['7', '5', '58.3%', 'fail'], ['8', '4', '66.7%', 'pass'], ['12', '0', '100.0%', 'pass'],
    ]);
    assert.equal(result.pageControls, false);
    assert.equal(result.step, '1');
  });
