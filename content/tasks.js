/** Turn task controls into printable content without operating the live widgets. */
(function () {
  if (globalThis.ChatGPTTasks) return;

  const native = 'input[type="checkbox"], input[type="radio"]';
  const choice = `${native}, [role="checkbox"], [role="radio"], [role="switch"], [role="option"], [aria-checked]`;
  const progress = 'progress[value], [role="progressbar"]:is([aria-valuenow], [aria-valuetext])';
  const button = 'button, [role="button"]';
  const card = [
    '[data-task]', '[data-task-id]', '[data-task-item]', '.task-card', '.task-item',
    '[data-testid="task" i]', '[data-testid*="task-card" i]', '[data-testid*="task-item" i]', '[data-testid*="task-widget" i]',
  ].join(', ');
  const action = `:is(${button}):is([data-testid*="task" i], [data-action*="task" i], [class*="task-" i]), :is(${card}) :is(${button})`;
  const selector = [choice, progress, card, action].join(', ');
  const fields = 'textarea, select, [role="textbox"], [contenteditable]:not([contenteditable="false"])';
  const excluded = `${fields}, nav, [role="menu"], [role="menubar"], [role="toolbar"], [role="tablist"], [role="tab"], [aria-haspopup]`;
  const marks = { checked: '[x] ', unchecked: '[ ] ', mixed: '[-] ' };

  function state(control) {
    if (control.matches(native)) return control.indeterminate ? 'mixed' : control.checked ? 'checked' : 'unchecked';
    const value = control.getAttribute('aria-checked') ?? control.getAttribute('aria-selected') ??
      control.getAttribute('aria-pressed') ?? control.getAttribute('data-completed') ??
      control.getAttribute('data-checked') ?? control.getAttribute('data-state') ?? control.getAttribute('data-status');
    if (/^(mixed|indeterminate)$/i.test(value)) return 'mixed';
    if (/^(true|checked|on|completed|done)$/i.test(value)) return 'checked';
    if (/^(false|unchecked|off|pending)$/i.test(value) || control.matches(choice)) return 'unchecked';
    return null;
  }

  function signature(root) {
    // Native checked and indeterminate properties can change without touching outerHTML.
    return Array.from(root.querySelectorAll(native), (control) => marks[state(control)]).join('');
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
    const type = control.matches('input[type=radio],[role=radio]') ? 'radio' :
      control.matches('[role=option]') ? 'option' : control.matches('[role=switch]') ? 'switch' : 'checkbox';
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

  function flatten(root, copies, nextGroup) {
    const groups = new Map();
    for (const control of root.querySelectorAll(selector)) {
      if (!copies.has(control) || control.closest(excluded)) continue;
      if (control.matches('input') && !control.matches(native)) continue;
      // Some custom checkboxes include a second, hidden native form control.
      if (control.parentElement?.closest(choice)) continue;
      if (control.matches(native) && control.matches('[hidden], [aria-hidden="true"]') &&
          control.parentElement.querySelector('[role="checkbox"], [role="radio"], [role="switch"]')) continue;

      for (let parent = control.parentElement; parent && parent !== root; parent = parent.parentElement) {
        if (parent.matches(`form, ${button}`)) unwrap(parent, copies);
      }
      const copy = unwrap(control, copies);
      const label = labelFor(control, root, copies);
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

      const value = state(control);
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
      describeControl(marker, control, root, groups, nextGroup);
      marker.textContent = marks[value];
      const linked = Array.from(control.labels || []).find((el) => root.contains(el));
      const hasOwnText = hasText(copy);
      const inline = !hasOwnText && control.parentElement !== root && copy.parentElement?.textContent.trim();
      const row = copies.get(linked || control.closest('label, li')) || (control.matches(native) || inline ? copy.parentElement : copy);
      row.setAttribute('data-export-interactive', 'task');
      row.setAttribute('data-export-task-row', 'true');
      if (linked) row.classList.remove('sr-only');
      const nearby = row === copy ? copy.parentElement : row;
      const addLabel = label && !linked && !hasOwnText && !nearby?.textContent.includes(label);
      if (control.matches(native)) {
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
  }

  globalThis.ChatGPTTasks = { selector, signature, flatten };
})();
