/** Turn task controls into printable content without operating the live widgets. */
(function () {
  if (globalThis.ChatGPTTasks) return;

  const native = 'input[type="checkbox"], input[type="radio"]';
  const range = 'input[type="range"], [role="slider"][aria-valuenow]';
  const choice = [
    native, '[role="checkbox"]', '[role="radio"]', '[role="switch"]', '[role="option"]', '[aria-checked]',
    '[data-slot=checkbox]', '[data-slot=switch]', '[data-slot=radio-group-item]',
    '[data-d-component=checkbox]', '[data-testid="checkbox"]', 'button[data-checked]',
    'button[data-state=checked]', 'button[data-state=unchecked]', 'button[data-state=indeterminate]',
    'button[data-testid*="checkbox" i]', 'button[data-action="toggle-task"]',
  ].join(',');
  const progress = 'progress[value], [role="progressbar"]:is([aria-valuenow], [aria-valuetext])';
  const button = 'button, [role="button"]';
  const checklist = '[data-d-component=card], [data-d-component=checklist]';
  const taskRow = '[data-d-component=row]';
  const card = [
    '[data-task]', '[data-task-id]', '[data-task-item]', '.task-card', '.task-item',
    '[data-d-component=task]', '[data-d-component=task_item]', '[data-d-component=checklist_item]',
    '[data-testid*="checklist-item" i]', '[data-task-state]', ':is(li,button)[data-completed]', 'li[data-checked]',
    '[data-type=taskItem]', '.task-list-item', '[data-checklist-item]', '[data-slot=task-item]',
    '[data-testid="task" i]', '[data-testid*="task-card" i]', '[data-testid*="task-item" i]', '[data-testid*="task-widget" i]',
  ].join(', ');
  const action = `:is(${button}):is([data-testid*="task" i], [data-action*="task" i], [class*="task-" i]), :is(${card}) :is(${button})`;
  const selector = [choice, progress, range, card, action].join(', ');
  const fields = 'textarea, select, [role="textbox"], [contenteditable]:not([contenteditable="false"])';
  const excluded = `${fields}, nav, [role="menu"], [role="menubar"], [role="toolbar"], [role="tablist"], [role="tab"], [aria-haspopup], audio, video`;
  const marks = { checked: '[x] ', unchecked: '[ ] ', mixed: '[-] ' };

  function state(control) {
    if (control.matches(native)) return control.indeterminate ? 'mixed' : control.checked ? 'checked' : 'unchecked';
    const value = control.getAttribute('aria-checked') ?? control.getAttribute('aria-selected') ??
      control.getAttribute('aria-pressed') ?? control.getAttribute('data-completed') ??
      control.getAttribute('data-checked') ?? control.getAttribute('data-task-state') ?? control.getAttribute('data-state') ?? control.getAttribute('data-status');
    if (/^(mixed|indeterminate)$/i.test(value)) return 'mixed';
    if (value === '' && control.matches('[data-checked=""],[data-completed=""]')) return 'checked';
    if (/^(true|checked|on|completed|complete|done|1)$/i.test(value)) return 'checked';
    if (/^(false|unchecked|off|pending|incomplete|todo|0)$/i.test(value) || control.matches(choice)) return 'unchecked';
    return null;
  }

  function progressText(control, meter) {
    const native = control.matches('progress');
    const value = native ? control.value : Number(control.getAttribute('aria-valuenow') ?? NaN);
    const max = native ? control.max : Number(control.getAttribute('aria-valuemax') || 100);
    const min = native ? 0 : Number(control.getAttribute('aria-valuemin') || 0);
    if ([value, min, max].every(Number.isFinite) && max > min && value >= min && value <= max) {
      meter.dataset.exportValue = value;
      meter.dataset.exportMin = min;
      meter.dataset.exportMax = max;
    }
    const text = control.getAttribute('aria-valuetext');
    if (text) return text;
    if (max === 1) return Math.round(value * 100) + '%';
    return max === 100 ? value + '%' : value + ' / ' + max;
  }

  // Buttons and forms are removed by the normal message sanitizer. Preserve only
  // the task's content and the already embedded media in the detached copy.
  function unwrap(source, copies) {
    const copy = copies.get(source);
    if (!copy?.matches(`form, ${button}`)) return copy;
    const replacement = document.createElement(source.matches(choice) ? 'span' : 'div');
    replacement.setAttribute('data-export-interactive', 'task');
    replacement.append(...copy.childNodes);
    replacement.querySelectorAll(fields).forEach((field) => field.remove());
    copy.replaceWith(replacement);
    copies.set(source, replacement);
    return replacement;
  }

  function hasText(copy) {
    const walker = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode;
      if (!text.data.trim()) continue;
      const hidden = text.parentElement.closest('svg, .sr-only, [aria-hidden="true"]');
      if (!hidden || !copy.contains(hidden)) return true;
    }
    return false;
  }

  function labelFor(control, root, copies) {
    // Keep associated labels in their original position instead of printing them twice.
    const refs = (control.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean);
    let labelled = false;
    for (const id of refs) {
      const source = root.querySelector('#' + CSS.escape(id));
      const copy = copies.get(source);
      if (!copy || source.closest(fields)) continue;
      copy.classList.remove('sr-only');
      copy.removeAttribute('aria-hidden');
      if (copy.textContent.trim()) labelled = true;
    }
    return labelled ? '' : control.getAttribute('aria-label') || control.getAttribute('title') || '';
  }

  function describeControl(marker, control, root, groups, nextGroup) {
    const type = control.matches('input[type=radio],[role=radio],[data-slot=radio-group-item]') ? 'radio' :
      control.matches('[role=option]') ? 'option' : control.matches('[role=switch],[data-slot=switch]') ? 'switch' : 'checkbox';
    marker.dataset.exportControl = type;
    if (type !== 'radio' && type !== 'option') return;

    // Preserve exclusivity without copying source field names or values.
    const scope = control.closest(type === 'radio' ? '[role=radiogroup]' : '[role=listbox]');
    const owner = scope || (control.matches(native) ? (control.name ? control.form || root : control) :
      control.closest('fieldset,[role=group]') || control.parentElement);
    if (!groups.has(owner)) groups.set(owner, new Map());
    const members = groups.get(owner);
    const key = type + ':' + (control.getAttribute('name') || '');
    if (!members.has(key)) members.set(key, nextGroup());
    marker.dataset.exportGroup = members.get(key);
    if (type === 'option' && scope?.getAttribute('aria-multiselectable') === 'true') marker.dataset.exportMultiple = 'true';
  }

  function rangeMarker(control, copy, label, copies) {
    const nativeSlider = control.matches('input[type=range]');
    const min = Number((nativeSlider ? control.min : control.getAttribute('aria-valuemin')) || 0);
    const max = Number((nativeSlider ? control.max : control.getAttribute('aria-valuemax')) || 100);
    const value = Number(nativeSlider ? control.value : control.getAttribute('aria-valuenow'));
    if (![min, max, value].every(Number.isFinite) || min >= max) return;
    const step = control.getAttribute('step') || control.getAttribute('data-step') || (nativeSlider ? '1' : 'any');
    const marker = document.createElement('span');
    marker.dataset.exportControl = 'range';
    marker.dataset.exportValue = Math.max(min, Math.min(value, max));
    marker.dataset.exportMin = min;
    marker.dataset.exportMax = max;
    marker.dataset.exportStep = Number.isFinite(+step) && +step > 0 ? step : 'any';
    marker.textContent = control.getAttribute('aria-valuetext') || value + ' / ' + max;
    const linked = Array.from(control.labels || []).find(el => copies.has(el));
    const row = linked ? copies.get(linked) : document.createElement('label');
    row.dataset.exportTaskRow = 'true';
    row.dataset.exportInteractive = 'task';
    if (linked) copy.remove();
    else copy.replaceWith(row);
    if (!row.textContent.trim()) {
      const fallback = document.documentElement.lang?.startsWith('tr') ? 'Değer' : 'Value';
      row.append((label || control.getAttribute('aria-label') || fallback) + ' ');
    }
    row.append(marker);
    copies.set(control, marker);
  }

  // Markdown-only answers and unmounted turns recovered from history may carry
  // a textual checklist instead of input elements. Convert the marker alone on
  // a detached copy, preserving formatted labels, links and surrounding prose.
  const possibleMark = /\[[ \txX✓-]\]|[☐☑☒✅]/u;
  const lineMark = /^([ \t\u00a0]*(?:(?:[-*+•]|\d+[.)])[ \t]+)?)(\[[ \txX✓-]\]|[☐☑☒✅]\ufe0f?)(?=[ \t\u00a0]|$)[ \t\u00a0]*/u;
  const hasTextTasks = root => possibleMark.test(root.textContent) &&
    !root.closest('[data-message-author-role=user],[data-turn=user],[data-role=user],[data-testid=user-message]');
  function markText(root) {
    if (!hasTextTasks(root)) return;
    const reader = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const candidates = [];
    while (reader.nextNode()) {
      const node = reader.currentNode;
      if (!possibleMark.test(node.data)) continue;
      if (node.parentElement?.closest('pre,code,kbd,samp,math,svg,script,style,textarea,button,form,[contenteditable=true],[data-export-task],[data-export-task-row]')) continue;
      candidates.push(node);
    }
    for (const node of candidates) {
      const row = node.parentElement?.closest('li,p,label,div,td');
      const lines = node.data.split('\n');
      const result = document.createDocumentFragment();
      let matched = false;
      let fenced = false;
      for (const [index, line] of lines.entries()) {
        if (index) result.append('\n');
        if (/^\s*(?:\x60{3,}|~{3,})/.test(line)) fenced = !fenced;
        const match = !fenced && line.match(lineMark);
        // Exclude inline examples ("choose [x]"), links and code snippets.
        const prev = node.previousSibling;
        if (!match || (index === 0 && prev && prev.nodeName !== 'BR' && prev.textContent.trim()) ||
            (match[2].startsWith('✅') && !match[1].trim() && !row?.matches('li,td'))) {
          result.append(line);
          continue;
        }
        const rest = line.slice(match[0].length);
        const single = lines.length === 1 && row !== root && row?.matches('li,p,label,div,td') &&
          !row.querySelector('br,[data-export-task],input,div,p,li');
        const labelled = single && (row.matches('td') || row.textContent.trim().length > match[2].length);
        if (!rest.trim() && !node.nextSibling && !labelled) {
          result.append(line);
          continue;
        }
        const value = match[2] === '[-]' ? 'mixed' : /[xX✓☑☒✅]/u.test(match[2]) ? 'checked' : 'unchecked';
        const marker = document.createElement('span');
        marker.dataset.exportTask = value;
        marker.dataset.exportControl = 'checkbox';
        marker.textContent = marks[value];
        const container = single ? row : document.createElement('span');
        container.dataset.exportTaskRow = 'true';
        container.dataset.exportInteractive = 'task';
        (single ? result : container).append(marker, rest);
        if (!single) result.append(container);
        matched = true;
      }
      if (matched) node.replaceWith(result);
    }
  }

  // ChatGPT cards can express the count as ordinary text, the progress bar as
  // nested clipped boxes and the reset action as a plain button. Bind these to
  // the card's checkbox rows only. Do not invoke any live task action.
  function markChecklists(root) {
    const cards = root.querySelectorAll(checklist);
    for (const card of root.matches(checklist) ? [root, ...cards] : cards) {
      const own = el => el.closest(checklist) === card;
      const items = Array.from(card.querySelectorAll('[data-export-task-row] [data-export-control=checkbox]')).filter(own);
      if (!items.length) continue;
      const done = items.filter(el => el.dataset.exportTask === 'checked').length;
      const total = items.length;
      card.dataset.exportChecklist = 'true';
      let hasReset = false;
      for (const el of card.querySelectorAll(button + ',[data-export-action]')) {
        if (!own(el) || el.closest('[data-export-task-row]')) continue;
        const text = (el.textContent.trim() || el.getAttribute('aria-label') || '').trim();
        if (!/sıfırla|işaretleri kaldır|\breset\b|\bclear all\b/iu.test(text)) continue;
        const reset = document.createElement('span');
        reset.dataset.exportReset = 'true';
        reset.textContent = text;
        el.replaceWith(reset);
        hasReset = true;
      }
      // The count can be a heading or split over several inline elements.
      // Prefer its smallest matching ancestor, leaving the card title intact.
      const beforeItems = el => own(el) && !el.contains(items[0]) &&
        (el.compareDocumentPosition(items[0]) & Node.DOCUMENT_POSITION_FOLLOWING);
      let counter = Array.from(card.querySelectorAll('*')).reverse().find(el => {
        if (!beforeItems(el) || el.closest('svg,button,script,style,[data-export-progress],[data-export-task-row]')) return false;
        const parts = el.textContent.trim().match(/^\d+\s*(?:\/|of)\s*(\d+)$/iu);
        return parts && Number(parts[1]) === total;
      });
      const bar = Array.from(card.querySelectorAll('[data-d-component=box][data-d-has-height][data-d-clip=true],[data-export-progress]'))
        .find(el => beforeItems(el) && (!el.textContent.trim() || el.hasAttribute('data-export-progress')) &&
          (!counter || (counter.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)));
      if (bar && (counter || hasReset)) {
        if (!counter) {
          counter = document.createElement('span');
          bar.before(counter);
        }
        const meter = document.createElement('span');
        Object.assign(meter.dataset, { exportProgress: 'true', exportMin: 0, exportMax: total, exportValue: done });
        bar.replaceWith(meter);
      }
      if (counter) {
        counter.dataset.exportCount = 'true';
        counter.textContent = done + '/' + total;
      }
    }
  }

  function flatten(root, copies, nextGroup) {
    const groups = new Map();
    for (const control of root.querySelectorAll(selector)) {
      if (!copies.has(control) || control.closest(excluded)) continue;
      if (control.matches('input') && !control.matches(native + ',' + range)) continue;
      // Some custom checkboxes include a second, hidden native form control.
      if (control.parentElement?.closest(choice)) continue;
      if (control.matches(native) && control.matches('[hidden], [aria-hidden="true"]') &&
          control.parentElement.querySelector('[role="checkbox"], [role="radio"], [role="switch"]')) continue;

      for (let parent = control.parentElement; parent && parent !== root; parent = parent.parentElement) {
        if (parent.matches(`form, ${button}`)) unwrap(parent, copies);
      }
      const copy = unwrap(control, copies);
      const label = labelFor(control, root, copies);
      if (control.matches(range)) {
        rangeMarker(control, copy, label, copies);
        continue;
      }
      if (control.matches(progress)) {
        const meter = document.createElement('span');
        meter.setAttribute('data-export-progress', 'true');
        meter.setAttribute('data-export-interactive', 'task');
        const amount = progressText(control, meter);
        meter.textContent = label.includes(amount) ? label : [label, amount].filter(Boolean).join(' ');
        copy.replaceWith(meter);
        copies.set(control, meter);
        continue;
      }

      // Some checkbox components are merely containers around a live input.
      const source = control.matches(choice) && !control.matches('[aria-checked],[data-state],[data-checked]') &&
        control.querySelector(choice) || control;
      const value = state(source);
      if (!value || (!control.matches(choice) && control.querySelector(choice))) {
        copy.setAttribute('data-export-interactive', 'task');
        if (control.matches(button)) {
          copy.setAttribute('data-export-action', 'true');
          if (label && !hasText(copy)) copy.prepend(label);
        }
        continue;
      }

      const marker = document.createElement('span');
      marker.setAttribute('data-export-task', value);
      describeControl(marker, source, root, groups, nextGroup);
      marker.textContent = marks[value];
      const linked = Array.from(control.labels || []).find((el) => root.contains(el));
      const hasOwnText = hasText(copy);
      const inline = !hasOwnText && control.parentElement !== root && copy.parentElement?.textContent.trim();
      let row = copies.get(linked || control.closest('label, li, ' + taskRow));
      // Direct siblings should not make an entire message one clickable task.
      if (!row && control.matches(native) &&
          (control.parentElement === root || control.parentElement.querySelectorAll(choice).length > 1)) {
        const caption = copy.nextSibling;
        row = document.createElement('label');
        copy.before(row);
        row.append(copy);
        if (caption?.nodeType === Node.TEXT_NODE && caption.data.trim()) row.append(caption);
      }
      row ||= control.matches(native) || inline ? copy.parentElement : copy;
      row.setAttribute('data-export-interactive', 'task');
      row.setAttribute('data-export-task-row', 'true');
      if (linked) row.classList.remove('sr-only');
      const nearby = row === copy ? copy.parentElement : row;
      const addLabel = label && !linked && !hasOwnText && !nearby?.textContent.includes(label);
      // A custom role=checkbox button can also be labelable. Keep its
      // replacement inside the label before IDs and "for" are stripped.
      if (control.matches(native) || (linked && !hasOwnText && !row.contains(copy))) {
        if (linked) {
          copy.remove();
          row.prepend(marker);
        } else {
          copy.replaceWith(marker);
        }
        copies.set(control, marker);
      } else {
        copy.removeAttribute('role');
        copy.prepend(marker);
      }
      if (addLabel) marker.after(label);
    }
    markChecklists(copies.get(root));
  }

  globalThis.ChatGPTTasks = { selector, flatten, markText, hasTextTasks };
})();
