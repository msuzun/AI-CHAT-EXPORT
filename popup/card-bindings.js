// Runs in the preview and, via toString(), in the offline document. Only bind
// relationships that can be verified from the card's own controls and numbers.
globalThis.CardBindings = function bindCards(message, tr) {
  const cardSelector = '[data-export-ui=card]';
  const text = el => el?.textContent.trim() || '';
  const asCount = (el, total) => {
    const match = text(el).match(/^(\d+)\s*\/\s*(\d+)$/);
    return match && +match[2] === total && +match[1] <= total;
  };
  const done = inputs => inputs.filter(input => input.checked && !input.indeterminate).length;

  // Older exports separated a custom checkbox from its associated label,
  // discarding the original "for" attribute. Rebuild a native clickable label.
  for (const input of message.querySelectorAll('input[data-export-control=checkbox]')) {
    if (input.closest('[data-export-task-row]')) continue;
    const icon = input.parentElement;
    const label = icon.nextElementSibling;
    if (!icon.matches('span[data-export-interactive=task]') || icon.childElementCount !== 1 ||
        !label?.matches('label[data-export-task-row]') || label.querySelector('input,button')) continue;
    label.prepend(input);
    label.classList.add('bound-task');
    icon.remove();
  }

  // A single-page "carousel" around a slider is an artifact of older captures.
  // Leave real multi-page decks, including those containing sliders, intact.
  for (const input of message.querySelectorAll('input[type=range]')) {
    const slide = input.closest('[data-export-slide][data-export-total="1"]');
    const box = slide?.parentElement;
    if (box?.matches('.carousel') && box.querySelectorAll(':scope > [data-export-slide]').length === 1 &&
        !slide.querySelector('.carousel,.gallery')) box.replaceWith(...slide.childNodes);
  }

  function configure(input, name, update) {
    input.step = '1';
    input.setAttribute('aria-label', name);
    const label = input.closest('label');
    if (label) {
      label.classList.add('bound-range');
      for (const node of Array.from(label.childNodes)) {
        if (node.nodeType === Node.TEXT_NODE && /^(slider|değer|value)$/i.test(text(node))) node.remove();
      }
    }
    input.addEventListener('input', update);
    input.addEventListener('change', update);
  }

  function bindScore(card, input) {
    const max = +input.max;
    const initial = input.valueAsNumber;
    if (+input.min !== 0 || !Number.isInteger(max) || max <= 0 || !Number.isInteger(initial)) return;
    const grid = card.querySelector(':scope > [data-export-ui=grid]');
    if (grid?.children.length !== 3) return;
    const captions = Array.from(grid.children, el => text(el.querySelector('[data-export-ui=caption]')));
    if (!/^(doğru|correct)\b/iu.test(captions[0]) || !/^(yanlış|incorrect|wrong)/iu.test(captions[1]) ||
        !/puan|score/iu.test(captions[2])) return;
    const [right, wrong, score] = Array.from(grid.children, el => el.querySelector('[data-export-ui=title]'));
    if (!right || !wrong || !score || +text(right) !== initial || +text(wrong) !== max - initial) return;
    const format = text(score).match(/^(\d+)(?:([.,])(\d{1,3}))?\s*%$/);
    if (!format) return;
    const box = card.querySelector(':scope > [data-export-ui=box]:last-child');
    const status = box?.querySelector('[data-export-ui=text]');
    const note = box?.querySelector('[data-export-ui=caption]');
    const margin = text(note).match(/(\d+)\s+(?:soru|questions?)\s+(üzer|alt|above|below)/iu);
    if (!status || !margin || !/geçme|pass/iu.test(text(note))) return;
    // Derive the threshold from the original margin, then corroborate it with
    // the labeled tick marks. No fixed pass score is assumed for other exams.
    const pass = initial + (/alt|below/i.test(margin[2]) ? 1 : -1) * Number(margin[1]);
    const ticks = input.closest('span[dir]')?.nextElementSibling;
    const marks = Array.from(ticks?.querySelectorAll('span') || []).filter(el => /^\d+$/.test(text(el)));
    const values = marks.map(el => Number(text(el)));
    if (values[0] !== 0 || values.at(-1) !== max || !values.includes(pass) || pass <= 0 || pass > max) return;
    ticks.classList.add('range-ticks');
    ticks.replaceChildren(...marks);
    marks.forEach((el, i) => {
      const percentage = values[i] / max * 100;
      el.style.left = percentage + '%';
      el.style.transform = 'translateX(-' + percentage + '%)';
    });
    const icon = box.querySelector('[data-export-icon]');
    box.setAttribute('aria-live', 'polite');
    function update() {
      const n = input.valueAsNumber;
      const delta = n - pass;
      right.textContent = n;
      wrong.textContent = max - n;
      score.textContent = (n / max * 100).toFixed(format[3]?.length || 0).replace('.', format[2] || '.') + '%';
      box.dataset.scoreState = delta >= 0 ? 'pass' : 'fail';
      if (icon) icon.hidden = (initial >= pass) !== (delta >= 0);
      status.style.setProperty('--source-ink', delta >= 0 ? '#16a34a' : '#ef4444');
      status.textContent = delta >= 0 ? tr('PASS – Başarılı', 'PASS') : tr('FAIL – Başarısız', 'FAIL');
      note.textContent = delta === 0 ? tr('Tahmini geçme sınırındasın.', 'At the estimated pass mark.') :
        tr('Tahmini geçme sınırının ' + Math.abs(delta) + ' soru ' + (delta > 0 ? 'üzerindesin.' : 'altındasın.'),
          Math.abs(delta) + (delta > 0 ? ' above' : ' below') + ' the estimated pass mark.');
    }
    configure(input, captions[0], update);
    update();
  }

  for (const card of message.querySelectorAll(cardSelector)) {
    if (card.querySelector('[data-export-topic]')) continue;
    const own = selector => Array.from(card.querySelectorAll(selector)).filter(el => el.closest(cardSelector) === card);
    const checks = own('input[data-export-control=checkbox]');
    const ranges = own('input[type=range]');
    if (ranges.length === 1 && !checks.length) bindScore(card, ranges[0]);
    if (!checks.length) continue;
    const first = card.querySelector('input');
    const before = el => !!(el.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING);
    const fields = own('[data-export-ui=title],[data-export-ui=caption],[data-export-ui=text],[data-export-count]').filter(before);
    const count = fields.find(el => asCount(el, checks.length));
    if (!count) continue;

    // Mixed trackers have a separate aggregate for their ranges. Require one
    // matching row per slider and a total equal to the sum of their maxima.
    const rows = ranges.map(input => {
      let container = input;
      while (container.parentElement !== card) container = container.parentElement;
      const row = container.previousElementSibling;
      const limit = +input.max;
      if (!row?.matches('[data-export-ui=row]') || +input.min !== 0 || !Number.isInteger(limit) || limit <= 0) return;
      const value = Array.from(row.children).find(el => asCount(el, limit));
      if (!value || parseInt(text(value), 10) !== input.valueAsNumber) return;
      return { input, value, limit, name: text(row.querySelector('[data-export-ui=text]')) };
    });
    const total = ranges.reduce((sum, input) => sum + Number(input.max), 0);
    const aggregate = fields.find(el => el !== count && asCount(el, total));
    if (ranges.length && (!aggregate || rows.some(row => !row))) continue;
    const percent = fields.find(el => /^(?:%\d+|\d+%)$/.test(text(el)));
    const prefix = text(percent).startsWith('%');
    const bars = own('[data-bar]').filter(before);
    const initial = done(checks);
    const recommendation = own('[data-export-ui=text]').find(el => /^tahmini hazırlık önerisi$/iu.test(text(el)));
    const original = text(recommendation);
    function update() {
      const completed = done(checks);
      count.textContent = completed + '/' + checks.length;
      let amount = completed, maximum = checks.length;
      if (ranges.length) {
        amount = 0;
        maximum = total;
        for (const { input, value, limit } of rows) {
          value.textContent = input.value + '/' + limit;
          amount += input.valueAsNumber;
        }
        aggregate.textContent = amount + '/' + maximum;
      }
      const ratio = amount / maximum * 100;
      const rounded = Math.round(ratio);
      if (percent) percent.textContent = prefix ? '%' + rounded : rounded + '%';
      if (bars.length === 1) {
        bars[0].style.width = ratio + '%';
        bars[0].setAttribute('aria-valuenow', String(rounded));
        bars[0].setAttribute('aria-label', rounded + '%');
      }
      if (recommendation) recommendation.textContent = completed === initial ? original :
        original + tr(' (aktarım anındaki)', ' (at export)');
    }
    count.setAttribute('aria-live', 'polite');
    for (const input of checks) input.addEventListener('change', update);
    for (const { input, name } of rows) configure(input, name, update);
    update();
  }
};
