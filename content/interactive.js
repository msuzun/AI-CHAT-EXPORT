/** Preserve printable content and the initial state of each offline widget. */
(function () {
  if (globalThis.ChatGPTInteractive) return;
  const carousel = [
    '[aria-roledescription="carousel" i]', '[aria-roledescription="slider" i]',
    '[data-carousel]', '[data-slide-count]', '[data-total-slides]', '[data-testid="carousel"]', '[data-testid$="-carousel"]',
    '[data-testid="slider"]', '[data-slot="carousel"]', '.carousel', '.slider', '.swiper', '.embla', '.slick-slider', '.splide', '.snap-x',
  ].join(',');
  const slide = [
    '[aria-roledescription="slide" i]', '[aria-roledescription="slayt" i]',
    '[data-slide-index]', '[data-carousel-item]', '[data-testid="slide"]', '[data-testid="carousel-item"]', '[data-testid^="carousel-item-"]',
    '[data-testid^="carousel-slide"]', '[data-slot="carousel-item"]', '.carousel-item', '.carousel-slide',
    '.slide', '.swiper-slide', '.embla__slide', '.slick-slide', '.splide__slide', '.snap-start', '.snap-center',
  ].join(',');
  const disclosure = 'button[aria-expanded][aria-controls]:not([aria-haspopup])';
  const selector = [carousel, slide, '[role="tablist"]', disclosure, 'details', ChatGPTTasks.selector].join(',');
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const label = (el) => (el?.getAttribute('aria-label') || el?.title || el?.textContent || '').trim();
  const media = 'img,canvas,video,svg[viewBox]';
  const hasContent = (el) => el && (el.textContent.trim() || el.matches(media) || el.querySelector(media + ',' + ChatGPTTasks.selector));
  function incomplete() {
    throw Object.assign(new Error('Yanıtın tüm sayfaları okunamadı. İçeriğin yüklenmesini bekleyip tekrar deneyin. Eksik dosya oluşturulmadı.'), { code: 'HISTORY_INCOMPLETE' });
  }

  function reveal(node, stop) {
    for (let el = node; el && el !== stop; el = el.parentElement) {
      for (const key of ['hidden', 'aria-hidden', 'inert']) el.removeAttribute(key);
    }
  }

  function section(body, heading, { kind, group, active, index, total }) {
    const card = document.createElement('section');
    card.dataset.exportInteractive = 'true';
    card.dataset.exportKind = kind;
    card.dataset.exportGroup = group;
    if (active) card.dataset.exportActive = 'true';
    if (index) {
      card.dataset.exportSlide = index;
      card.dataset.exportTotal = total;
    } else {
      card.dataset.exportPanel = 'true';
    }
    const title = document.createElement('strong');
    title.dataset.exportHeading = 'true';
    title.textContent = heading;
    reveal(body, body.parentElement);
    // A clickable slide can itself be a button. Preserve its contents, not its behavior.
    card.append(title, '\n');
    if (body.matches('button,[role=button]')) card.append(...body.childNodes);
    else card.append(body);
    card.append('\n');
    return card;
  }

  // Navigate only explicit local view controls, never links, submissions, tasks
  // or the previous/next response buttons outside a carousel.
  function canNavigate(el) {
    return el?.isConnected && el.matches('button,[role=button],[role=tab]') &&
      !el.closest('a,form,[aria-haspopup],[role=menu],[role=toolbar]') && !el.closest(ChatGPTTasks.selector) &&
      !el.matches(':disabled,[disabled],[aria-disabled=true],[type=submit],[type=reset],[form],[aria-checked],[aria-pressed]');
  }
  async function activate(control, readCurrent, url, previousContent) {
    if (location.href !== url || !canNavigate(control)) incomplete();
    const started = Date.now();
    control.click();
    let last;
    const deadline = started + 6000;
    while (Date.now() < deadline) {
      await delay(100);
      if (location.href !== url) incomplete();
      const panel = readCurrent();
      if (!hasContent(panel) || panel.matches('[aria-busy=true]') ||
          panel.querySelector('[aria-busy=true],[data-state=loading],.animate-spin')) {
        last = undefined;
        continue;
      }
      // A pager can update its counter before replacing the preceding body.
      // Give identical consecutive pages time to settle without deduplicating them.
      const content = panel.innerHTML;
      if (last === content && (content !== previousContent || Date.now() - started >= 1000)) return panel;
      last = content;
    }
    incomplete();
  }

  function slidesOf(root) {
    const nodes = Array.from(root.querySelectorAll(slide)).filter((el) =>
      !el.matches('.swiper-slide-duplicate,.slick-cloned,.splide__slide--clone,[data-clone=true]') &&
      !root.contains(el.parentElement.closest(slide)));
    if (nodes.length) return nodes;
    const track = root.querySelector('[data-carousel-track],.carousel-inner,.swiper-wrapper,.embla__container') || root;
    return Array.from(track.children).filter((el) =>
      !el.matches('button,[role=button],nav,.pagination,[data-testid*=pagination]') &&
      !/^\d+\s*(?:\/|of)\s*\d+$/i.test(el.textContent.trim()) && hasContent(el));
  }

  function position(el) {
    const match = el?.getAttribute('aria-label')?.match(/(\d+)\s*(?:\/|of)\s*(\d+)/i);
    const zeroBased = el?.getAttribute('data-swiper-slide-index') ?? el?.getAttribute('data-slide-index');
    return {
      index: Number(el?.getAttribute('aria-posinset') || match?.[1] || (zeroBased != null ? Number(zeroBased) + 1 : 0)),
      total: Number(el?.getAttribute('aria-setsize') || match?.[2] || el?.dataset.slideCount || el?.dataset.totalSlides || 0),
    };
  }

  function navigation(root) {
    const controls = { pages: new Map() };
    for (const el of root.querySelectorAll('button,[role=button]')) {
      if (el.closest(carousel) !== root || el.closest(slide) || el.closest(ChatGPTTasks.selector)) continue;
      const name = label(el) || el.dataset.testid || '';
      const page = name.match(/^(?:go to )?(?:slide|page|slayt|sayfa)\s*(\d+)$/i);
      if (page) controls.pages.set(Number(page[1]), el);
      else if (/^(?:(?:carousel|slide)[- ])?(?:next|sonraki|ileri)(?:[- ](?:slide|page|slayt|sayfa|button))?$/i.test(name) || el.matches('.swiper-button-next,[data-slide=next]')) controls.next = el;
      else if (/^(?:(?:carousel|slide)[- ])?(?:previous|prev|önceki|geri)(?:[- ](?:slide|page|slayt|sayfa|button))?$/i.test(name) || el.matches('.swiper-button-prev,[data-slide=prev]')) controls.prev = el;
    }
    return controls;
  }

  function selectedSlide(slides) {
    const selected = slides.find((el) => el.matches('[aria-current=true],[aria-current=page],[aria-selected=true],[data-state=active],.swiper-slide-active,.slick-current'));
    if (selected) return selected;
    const visible = slides.filter((el) => !el.matches('[hidden],[aria-hidden=true],[inert]'));
    // Native scroll-snap carousels may only expose the position of their track.
    const track = visible[0]?.parentElement;
    if (visible.length < 2 || !track.scrollLeft) return visible[0];
    const bounds = track.getBoundingClientRect();
    const start = getComputedStyle(track).direction === 'rtl' ? 'right' : 'left';
    const distance = (el) => Math.abs(el.getBoundingClientRect()[start] - bounds[start]);
    return visible.reduce((best, el) => distance(el) < distance(best) ? el : best);
  }

  function current(root) {
    const panel = selectedSlide(slidesOf(root));
    const status = Array.from(root.querySelectorAll('[aria-live],[data-testid*="pagination"],.swiper-pagination,.pagination,span,div'))
      .find((el) => !el.closest(slide) && /^(\d+)\s*(?:\/|of)\s*(\d+)$/i.test(el.textContent.trim()));
    const count = status?.textContent.trim().match(/^(\d+)\s*(?:\/|of)\s*(\d+)$/i);
    const controls = navigation(root);
    const dot = Array.from(controls.pages).find(([, el]) => el.matches('[aria-current=true],[aria-selected=true]'));
    const total = position(panel).total || position(root).total || Number(count?.[2]) || controls.pages.size;
    const pager = Number(count?.[1]) || dot?.[0];
    const index = pager || position(panel).index || position(root).index;
    return { panel, index, total, controls, status, pager };
  }

  // Some sliders expose no numbers, only two controls disabled at the ends.
  // Record the distance travelled so we can retrace it without guessing a page.
  async function walkSlider(root, original, capture, url) {
    const items = [original];
    let distance = 0;
    async function move(step) {
      const { controls, panel } = current(root);
      const control = step < 0 ? controls.prev : controls.next;
      if (!control || control.matches(':disabled,[aria-disabled=true]')) return null;
      const previous = panel.outerHTML;
      const next = await activate(control, () => {
        const active = current(root).panel;
        return active?.outerHTML !== previous && active;
      }, url);
      distance += step;
      return next;
    }
    for (const step of [-1, 1]) {
      const seen = new Set([current(root).panel.outerHTML]);
      try {
        for (let panel; (panel = await move(step));) {
          if (seen.has(panel.outerHTML) || seen.size >= 100) incomplete();
          seen.add(panel.outerHTML);
          const copy = await capture(panel);
          if (step === -1) items.unshift(copy);
          else items.push(copy);
        }
      } finally {
        while (distance && location.href === url && root.isConnected) {
          if (!await move(-Math.sign(distance))) incomplete();
        }
      }
    }
    return items;
  }

  async function flattenCarousel(root, copies, capture, url, group) {
    const initial = current(root);
    const originals = slidesOf(root).filter((el) => el !== initial.status);
    let total = initial.total || originals.length;
    if (!total) return;
    if (!originals.length || !Number.isSafeInteger(total) || total < 1) incomplete();
    const pages = new Map();
    const allMounted = originals.length === total;
    const oneBased = allMounted && originals.every((el) => Number(el.dataset.slideIndex) >= 1);
    let active = initial.index || 1;
    if (originals.length === 1 && (!initial.total || !initial.index) &&
        initial.controls.prev && initial.controls.next) {
      const original = copies.get(originals[0]);
      const found = await walkSlider(root, original, capture, url);
      if (initial.total && found.length !== total) incomplete();
      total = found.length;
      active = found.indexOf(original) + 1;
      found.forEach((node, i) => pages.set(i + 1, node));
    } else {
      for (const [i, node] of originals.entries()) {
        const index = oneBased ? Number(node.dataset.slideIndex) :
          position(node).index || (allMounted ? i + 1 : node === initial.panel && initial.index);
        if (node === initial.panel && (!initial.index || (oneBased && !initial.pager))) active = index;
        if (index && hasContent(copies.get(node))) pages.set(index, copies.get(node));
      }
    }
    // Virtualized carousels can reuse a single element for every page.
    async function goTo(target) {
      let state = current(root);
      if (!state.index || !target) incomplete();
      for (let steps = 0; state.index !== target; steps++) {
        if (steps >= total) incomplete();
        const direct = state.controls.pages.get(target);
        const step = target > state.index ? 1 : -1;
        const expected = direct ? target : state.index + step;
        const control = direct || (step > 0 ? state.controls.next : state.controls.prev);
        await activate(control, () => {
          const next = current(root);
          return next.index === expected && next.panel;
        }, url, state.panel?.innerHTML);
        state = current(root);
      }
      return state.panel;
    }

    let navigated = false;
    try {
      for (let i = 1; i <= total; i++) {
        if (pages.has(i)) continue;
        if (!initial.index || !root.matches(carousel)) incomplete();
        navigated = true;
        pages.set(i, await capture(await goTo(i)));
      }
    } finally {
      if (navigated && root.isConnected && location.href === url) await goTo(initial.index);
    }
    const first = copies.get(originals[0]);
    const anchor = document.createComment('slides');
    first.before(anchor);
    reveal(first.parentElement, copies.get(root).parentElement);
    for (const node of originals) copies.get(node).remove();
    for (let i = 1; i <= total; i++) {
      const body = pages.get(i);
      if (!hasContent(body)) incomplete();
      anchor.before(section(body, i + ' / ' + total, { kind: 'carousel', group, active: i === active, index: i, total }));
    }
    anchor.remove();
    copies.get(root).querySelectorAll('.slick-cloned,.swiper-slide-duplicate,.splide__slide--clone,[data-clone=true]').forEach((el) => el.remove());
    const { pages: dots, prev, next } = initial.controls;
    for (const control of [initial.status, prev, next, ...dots.values()]) copies.get(control)?.remove();
  }

  async function flattenTabs(list, root, copies, capture, url, group) {
    const tabs = Array.from(list.querySelectorAll('[role=tab]')).filter((tab) => tab.closest('[role=tablist]') === list);
    if (!tabs.length || list.closest('nav, [role=toolbar]')) return;
    const scope = list.parentElement;
    const panels = () => Array.from(scope.querySelectorAll('[role=tabpanel]'));
    const selected = () => tabs.findIndex((tab) => tab.getAttribute('aria-selected') === 'true');
    const initial = selected();
    const findPanel = (i) => {
      const id = tabs[i].getAttribute('aria-controls');
      const items = panels();
      const linked = id && root.querySelector('#' + CSS.escape(id));
      return linked || items.find((el) => tabs[i].id && el.getAttribute('aria-labelledby') === tabs[i].id) ||
        (items.length === tabs.length ? items[i] : items.length === 1 && selected() === i ? items[0] : null);
    };
    const mounted = tabs.map((_, i) => findPanel(i));
    if (!mounted.some(Boolean)) return;
    const active = initial >= 0 ? initial : Math.max(0, mounted.findIndex((panel) =>
      panel && !panel.matches('[hidden],[aria-hidden=true],[inert]')));
    const bodies = mounted.map((panel) => panel && mounted.filter((other) => other === panel).length === 1 && hasContent(copies.get(panel)) ? copies.get(panel) : null);
    if (initial >= 0 && hasContent(copies.get(mounted[initial]))) bodies[initial] = copies.get(mounted[initial]);
    const choose = (i) => activate(tabs[i], () => selected() === i && findPanel(i), url,
      selected() >= 0 ? findPanel(selected())?.innerHTML : undefined);
    try {
      for (let i = 0; i < tabs.length; i++) {
        if (bodies[i]) continue;
        if (initial < 0 || !tabs[i].hasAttribute('aria-controls')) incomplete();
        bodies[i] = await capture(await choose(i));
      }
    } finally {
      if (initial >= 0 && selected() !== initial && list.isConnected && location.href === url) await choose(initial);
    }
    for (const panel of mounted) copies.get(panel)?.remove();
    copies.get(list).replaceWith(...bodies.map((body, i) =>
      section(body, label(tabs[i]), { kind: 'tabs', group, active: i === active })));
  }

  async function flattenDisclosure(button, root, copies, capture, url, group) {
    const id = button.getAttribute('aria-controls');
    if (!id || button.matches('[role=tab]') || button.closest(ChatGPTTasks.selector)) return;
    const find = () => root.querySelector('#' + CSS.escape(id));
    const panel = find();
    if (panel && (panel.matches('[role=menu],[role=dialog],[role=listbox]') || panel.contains(button))) return;
    let body = copies.get(panel);
    const heading = label(button);
    const active = button.getAttribute('aria-expanded') === 'true';
    if (!hasContent(body)) {
      // Only open explicitly identified accordions. Most aria-expanded buttons
      // on a chat page are menus, citations or unrelated application controls.
      if (!button.closest('[data-accordion],.accordion,[data-slot=accordion-trigger],[data-testid*="accordion" i]') ||
          button.getAttribute('aria-expanded') !== 'false') return;
      try {
        const opened = await activate(button, () => button.getAttribute('aria-expanded') === 'true' && find(), url);
        body = await capture(opened);
      } finally {
        if (location.href === url && canNavigate(button) && button.getAttribute('aria-expanded') === 'true') button.click();
      }
    }
    copies.get(panel)?.remove();
    copies.get(button).replaceWith(section(body, heading, { kind: 'details', group, active }));
  }

  async function flatten(root, copies, capture, nextGroup) {
    const url = location.href;
    ChatGPTTasks.flatten(root, copies, nextGroup);
    for (const el of Array.from(root.querySelectorAll('details')).reverse()) {
      const copy = copies.get(el);
      const summary = copy.querySelector(':scope > summary');
      copy.open = true;
      if (!summary) continue;
      const heading = label(summary);
      summary.remove();
      const body = document.createElement('div');
      body.append(...copy.childNodes);
      const panel = section(body, heading, { kind: 'details', group: nextGroup(), active: el.open });
      copy.replaceWith(panel);
      copies.set(el, panel);
    }
    for (const button of root.querySelectorAll(disclosure)) await flattenDisclosure(button, root, copies, capture, url, nextGroup());
    // Process nested controls before the containing panels are detached.
    const widgets = new Set(root.querySelectorAll(carousel + ',[role=tablist]'));
    for (const item of root.querySelectorAll(slide)) {
      if (!item.closest(carousel) && !item.parentElement.closest(slide)) widgets.add(item.parentElement);
    }
    for (const widget of Array.from(widgets).reverse()) {
      if (widget.matches('[role=tablist]')) await flattenTabs(widget, root, copies, capture, url, nextGroup());
      else {
        // A scroll-snap track inside a carousel belongs to the same widget.
        const outer = widget.parentElement?.closest(carousel);
        if (outer && widgets.has(outer) && !outer.contains(widget.parentElement.closest(slide))) continue;
        await flattenCarousel(widget, copies, capture, url, nextGroup());
      }
    }
  }
  globalThis.ChatGPTInteractive = { selector, flatten };
})();
