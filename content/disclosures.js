/** ChatGPT DIL checklists mount their task rows only while a topic is open. */
(function () {
  if (globalThis.ChatGPTDisclosures) return;
  const cardSelector = 'div[data-d-component="card"]';
  const trigger = 'button[type=button][data-d-component=pressable][data-d-direction=row]';
  const row = 'div[data-has-label][data-orientation=left]';
  const blocked = 'a,form,nav,[role=toolbar],[role=menu],[aria-haspopup],[inert],[data-transcript-hidden=true]';
  const captionPattern = /^(\d+)\s*\/\s*(\d+)\s+(konu|başlık|görev|öğe|ders|madde|topics?|tasks?|lessons?|items?)$/iu;
  const text = element => element?.textContent.trim() || '';

  function incomplete() {
    throw Object.assign(new Error('Konu listesinin tamamı doğrulanamadı. Eksik dosya oluşturulmadı.'), {
      code: 'HISTORY_INCOMPLETE',
    });
  }

  function cards(root) {
    const items = Array.from(root.querySelectorAll(cardSelector));
    if (root.matches(cardSelector)) items.unshift(root);
    return items;
  }

  function describe(button) {
    if (!button.matches(trigger) || button.closest(blocked) ||
        button.matches('[form],[formaction],[role],[aria-checked],[aria-pressed],[aria-controls]') ||
        !button.previousElementSibling?.matches('[data-d-component=divider]') ||
        !button.querySelector('svg[data-d-component=icon]')) return;
    const box = button.querySelector(':scope > [data-d-component=box]');
    const title = text(box?.querySelector('p[data-d-component=text]'));
    const caption = text(box?.querySelector('span[data-d-component=caption]'));
    const match = caption.match(captionPattern);
    if (!title || !match || +match[1] > +match[2] || !(+match[2] > 0)) return;
    return { button, title, caption, done: +match[1], total: +match[2] };
  }

  // No generic button heuristics. Require the entire checklist to agree
  // before clicking even one header, including the overall completed count.
  function identify(card) {
    const buttons = Array.from(card.querySelectorAll(':scope > ' + trigger));
    if (buttons.length < 2) return;
    const groups = buttons.map(describe);
    if (groups.some(group => !group)) return;
    const header = card.querySelector(':scope > [data-d-component=row]');
    if (!header || !(header.compareDocumentPosition(buttons[0]) & Node.DOCUMENT_POSITION_FOLLOWING)) return;
    const done = groups.reduce((sum, group) => sum + group.done, 0);
    const total = groups.reduce((sum, group) => sum + group.total, 0);
    const counter = [header, ...header.querySelectorAll('*')].reverse()
      .find(el => text(el).replace(/\s/g, '') === done + '/' + total);
    if (!counter) return;
    const bar = header.nextElementSibling;
    const progress = bar?.matches('[data-d-component=box][data-d-has-height]') && !text(bar) ? bar : null;
    return { card, counter, progress, groups, total, done };
  }

  function rows(button) {
    const items = [];
    for (let el = button.nextElementSibling; el?.matches(row); el = el.nextElementSibling) items.push(el);
    return items;
  }

  function readTask(wrapper) {
    const checkbox = wrapper.querySelector('button[role=checkbox]');
    if (!checkbox) return;
    // Only follow accessible names inside this row. The visible caption can
    // be an ordinary sibling rather than a native label in DIL.
    const ids = (checkbox.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean);
    const linked = ids.map(id => text(wrapper.querySelector('#' + CSS.escape(id)))).filter(Boolean).join(' ');
    const label = linked || text(wrapper.querySelector('label')) || text(wrapper) ||
      checkbox.getAttribute('aria-label')?.trim();
    if (!label) return;
    const value = checkbox.getAttribute('aria-checked') ?? checkbox.dataset.state;
    if (!['true', 'false', 'checked', 'unchecked'].includes(value)) return;
    return { label, checked: value === 'true' || value === 'checked' };
  }

  async function captureCard(info, copies, signal) {
    const { card, counter, progress, groups, total, done } = info;
    const copy = copies.get(card);
    const url = location.href;
    if (!copy || !copies.get(counter)) incomplete();
    for (const group of groups) {
      group.initial = rows(group.button);
      if (!copies.get(group.button)) incomplete();
    }
    // Re-acquire the trigger after a render. Never follow a recycled button
    // into another group, page, form or menu, including during restoration.
    function live(group) {
      if (location.href !== url || !card.isConnected) incomplete();
      const button = card.querySelectorAll(':scope > ' + trigger)[groups.indexOf(group)];
      const current = button && describe(button);
      if (current?.title !== group.title || current.caption !== group.caption) incomplete();
      return button;
    }
    async function mount(group, open, restoring = false) {
      if (!restoring) signal?.throwIfAborted();
      const button = live(group);
      const switching = !!rows(button).length !== open;
      if (switching) {
        if (button.matches(':disabled,[aria-disabled=true]')) incomplete();
        button.click();
      }
      const start = Date.now();
      do {
        // Once clicked, let the pending render finish before restoring the
        // original state, even when this export was cancelled in the meantime.
        if (!switching && !restoring) signal?.throwIfAborted();
        const mounted = rows(live(group));
        if (!open && !mounted.length) return;
        if (open && mounted.length === group.total) {
          const tasks = mounted.map(readTask);
          if (tasks.every(Boolean) && tasks.filter(task => task.checked).length === group.done) return tasks;
        }
        await new Promise(resolve => setTimeout(resolve, 30));
      } while (Date.now() - start < 2000);
      incomplete();
    }
    const opened = groups.filter(group => group.initial.length);
    const closed = groups.filter(group => !group.initial.length);
    try {
      // Read every mounted group before switching an exclusive accordion.
      for (const group of [...opened, ...closed]) group.tasks = await mount(group, true);
      signal?.throwIfAborted();
    } finally {
      // Restoring an open topic may also close the last temporary one.
      for (const group of opened) if (!rows(live(group)).length) await mount(group, true, true);
      for (const group of closed) if (rows(live(group)).length) await mount(group, false, true);
      if (groups.some(group => !!rows(live(group)).length !== !!group.initial.length)) incomplete();
    }

    copy.dataset.exportChecklist = 'true';
    copy.dataset.exportInteractive = 'task';
    copies.get(counter).dataset.exportCount = 'true';
    if (progress) {
      const meter = document.createElement('span');
      Object.assign(meter.dataset, { exportProgress: 'true', exportMin: 0, exportMax: total, exportValue: done });
      copies.get(progress)?.replaceWith(meter);
    }
    for (const group of groups) {
      const section = document.createElement('section');
      section.dataset.exportTopic = 'true';
      section.dataset.exportActive = String(!!group.initial.length);
      const heading = document.createElement('div');
      heading.dataset.exportHeading = 'true';
      const title = document.createElement('strong');
      title.textContent = group.title;
      const count = document.createElement('span');
      count.dataset.exportSubcount = 'true';
      count.textContent = group.caption;
      heading.append(title, count);
      section.append(heading);
      for (const task of group.tasks) {
        const item = document.createElement('div');
        item.dataset.exportTaskRow = 'true';
        const mark = document.createElement('span');
        mark.dataset.exportControl = 'checkbox';
        mark.dataset.exportTask = task.checked ? 'checked' : 'unchecked';
        mark.textContent = task.checked ? '[x]' : '[ ]';
        item.append(mark, document.createTextNode(' ' + task.label));
        section.append(item);
      }
      group.initial.forEach(wrapper => copies.get(wrapper)?.remove());
      copies.get(group.button).replaceWith(section);
    }
  }

  globalThis.ChatGPTDisclosures = {
    has: root => cards(root).some(identify),
    async capture(root, clone, copies, signal) {
      for (const card of cards(root)) {
        if (!clone.contains(copies.get(card))) continue;
        const info = identify(card);
        if (info) await captureCard(info, copies, signal);
      }
    },
  };
})();
