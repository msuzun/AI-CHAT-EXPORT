/** Preserve printable content and the initial state of each offline widget. */
(function () {
  if (globalThis.ChatGPTInteractive) return;
  const gallery = [
    '[data-d-component="image_group"]', '[data-d-component="image-group"]', '[data-d-component="imageGroup" i]',
    '[data-d-component="gallery"]', '[data-d-component="image_gallery"]', '[data-d-component="image_carousel"]',
    '[data-client-defined-widget="image_group"]', '[data-client-defined-widget="image-gallery"]',
    '[data-testid="image-gallery"]', '[data-testid="image-group"]',
  ].join(',');
  const carousel = [
    '[aria-roledescription="carousel" i]', '[aria-roledescription="slider" i]',
    '[aria-roledescription="karusel" i]', '[aria-roledescription="döngü" i]',
    '[data-d-component$="carousel" i]', gallery, '[data-d-component="slider"]',
    '[data-carousel-root]', '[data-slider]',
    '[data-carousel]', '[data-slide-count]', '[data-total-slides]', '[data-testid="carousel"]', '[data-testid$="-carousel"]',
    '[data-testid="slider"]', '[data-slot="carousel"]', '.carousel', '.slider', '.swiper', '.embla', '.slick-slider', '.splide', '.snap-x',
  ].join(',');
  const slide = [
    '[aria-roledescription="slide" i]', '[aria-roledescription="slayt" i]',
    '[data-slide]:not([data-slide=prev],[data-slide=next])', '[data-d-component="slide"]', '[data-swiper-slide-index]',
    '[data-d-component="carousel_item"]', '[data-d-component="carousel-item"]', '[data-d-component="gallery_item"]',
    '[data-slide-index]', '[data-carousel-item]', '[data-testid="slide"]', '[data-testid="carousel-item"]', '[data-testid^="carousel-item-"]',
    '[data-testid^="carousel-slide"]', '[data-slot="carousel-item"]', '.carousel-item', '.carousel-slide',
    '.slide', '.swiper-slide', '.embla__slide', '.slick-slide', '.splide__slide', '.snap-start', '.snap-center',
  ].join(',');
  const trackHint = [
    '[class*="overflow-x-auto"]', '[class*="overflow-x-scroll"]', '[class*="scrollbar-none"]', '[class*="scrollbar-hide"]',
    '.overflow-auto', '.overflow-scroll', '[style*="overflow-x" i]', '[style*="overflow: auto" i]', '[style*="overflow:auto" i]',
    '[style*="overflow: scroll" i]', '[style*="overflow:scroll" i]', '[style*="scroll-snap-type" i]',
    '[data-carousel-track]', '[data-d-component="carousel_track"]', '[data-d-component="carousel-track"]',
    '[data-scroll-area-viewport]', '[data-radix-scroll-area-viewport]',
  ].join(',');
  const tabList = '[role="tablist"],[data-slot=tabs-list]';
  const tabTrigger = '[role="tab"],[data-slot=tabs-trigger]';
  const tabPanel = '[role="tabpanel"],[data-slot=tabs-content]';
  const disclosure = 'button[aria-expanded][aria-controls]:not([aria-haspopup])';
  const selector = [carousel, slide, trackHint, tabList, disclosure, 'details', ChatGPTTasks.selector].join(',');
  // ChatGPT also renders ordinary divs with opaque class names for horizontal
  // rails. Limit style reads to plausible containers; a rail is never clicked.
  const containers = 'div,section,ul,ol,figure,[role=list]';
  function horizontalViewport(el) {
    if (el.childElementCount < 2 && !el.firstElementChild?.childElementCount) return false;
    const style = getComputedStyle(el);
    return /^(auto|scroll)$/.test(style.overflowX) && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2;
  }
  function hasWidgets(root) {
    if (root.querySelector(selector) || ChatGPTTasks.hasTextTasks(root)) return true;
    for (const el of root.querySelectorAll(containers)) {
      if (horizontalViewport(el)) return true;
    }
    return false;
  }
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

  // Some gallery buttons provide the accessible name while their pictures
  // are aria-hidden. Preserve those pixels when the buttons become inert.
  function revealPictures(body) {
    const pictures = body.matches('img') ? [body] : body.querySelectorAll('img');
    for (const img of pictures) {
      const button = img.closest('button,[role=button]');
      if (!img.alt && button) img.alt = (button.getAttribute('aria-label') || button.title || '').trim();
      img.removeAttribute('aria-hidden');
      img.closest('picture')?.removeAttribute('aria-hidden');
      if (button && body.contains(button)) reveal(button, body);
    }
  }

  function section(body, heading, { kind, group, active, index, total, strip, width }) {
    const card = document.createElement('section');
    card.dataset.exportInteractive = 'true';
    card.dataset.exportKind = kind;
    card.dataset.exportGroup = group;
    if (active) card.dataset.exportActive = 'true';
    if (strip) {
      card.dataset.exportStrip = 'true';
      if (width >= 60 && width <= 1024) card.dataset.exportWidth = Math.round(width);
    }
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
    if (index) revealPictures(body);
    card.append(title, '\n');
    if (body.matches('button,[role=button]')) {
      const wrapper = document.createElement('div');
      for (const attr of body.attributes) {
        if (attr.name.startsWith('data-export-')) wrapper.setAttribute(attr.name, attr.value);
      }
      wrapper.append(...body.childNodes);
      body = wrapper;
    }
    card.append(body);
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
      await delay(40);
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

  const pageCount = /^(?:(?:slide|page|slayt|sayfa|görsel|resim|image|item)\s*)?(\d+)\s*(?:\/|of)\s*(\d+)$/iu;
  const pageNav = '[data-pagination],.pagination,.swiper-pagination,[data-testid*="pagination"],[data-slot=pagination]';
  const slidesOutside = 'pre, code, table, nav, form, [role=toolbar], [role=tablist], [role=listbox], [role=radiogroup], [role=menu]';
  const cardRoot = [slide, '[data-d-component=card]', '[data-d-component=checklist]', 'article', 'li', '[role=listitem]'].join(',');
  const trackSelector = '[data-carousel-track],[data-d-component=carousel_track],[data-d-component=carousel-track],.carousel-inner,.swiper-wrapper,.embla__container,.snap-x';
  const image = 'img,picture,canvas,[data-d-component=image],[data-d-component=photo]';
  const isImage = el => el.matches(image) || !!el.querySelector(image);

  // A gallery inside a card belongs to that card. Only a transparent track
  // wrapper (for instance a .snap-x under an ARIA carousel) shares its owner.
  function withinTrack(el, root) {
    for (let parent = el.parentElement; parent && parent !== root; parent = parent.parentElement) {
      if (parent.matches(cardRoot) || (parent.matches(carousel) && !parent.matches(trackSelector))) return false;
    }
    return true;
  }

  function cardCandidates(row) {
    return Array.from(row.children).filter(el => {
      if (el.matches(pageNav + ',' + slidesOutside + ',script,style,template,[role=tab],[role=option]')) return false;
      if (el.matches('[aria-hidden=true]:empty') && !isImage(el)) return false;
      if (el.matches(cardRoot)) return true;
      if (el.matches('button,[role=button]') && !isImage(el)) return false;
      if (pageCount.test(el.textContent.trim()) && !isImage(el)) return false;
      return hasContent(el);
    });
  }

  function unmarkedCards(viewport) {
    // Nested galleries can have several anonymous wrappers, a heading and
    // sibling pagination controls. Never split the text inside a single card.
    let items = cardCandidates(viewport);
    for (let depth = 0; depth < 5; depth++) {
      const cards = items.filter(el => el.matches(cardRoot));
      if (cards.length >= 2) return cards;
      const images = items.filter(isImage);
      if (images.length >= 2 && viewport.matches(gallery)) return images;
      const child = items.length === 1 ? items[0] :
        viewport.matches(gallery) && images.length === 1 ? images[0] :
        items.find(el => el.matches('[data-d-component=row],' + trackSelector) && el.childElementCount >= 2);
      if (!child?.matches(containers) || child.matches(cardRoot + ',' + carousel)) break;
      const inner = cardCandidates(child);
      if (!inner.length) break;
      if (inner.length > 1 && !child.matches('[data-d-component=row],.flex,.inline-flex,.grid,ul,ol,[role=list],' + trackSelector) &&
          !/(flex|grid)/.test(getComputedStyle(child).display) &&
          !inner.every(el => el.matches(cardRoot) || isImage(el))) break;
      items = inner;
    }
    return items;
  }

  function slidesOf(root) {
    const nodes = Array.from(root.querySelectorAll(slide)).filter((el) =>
      !el.matches('.swiper-slide-duplicate,.slick-cloned,.splide__slide--clone,[data-clone=true]') &&
      withinTrack(el, root));
    if (nodes.length) return nodes;
    const inner = Array.from(root.querySelectorAll(trackSelector + ',' + trackHint)).find(el =>
      withinTrack(el, root) && !el.matches(cardRoot + ',' + slidesOutside));
    return unmarkedCards(inner || root);
  }

  function position(el) {
    const match = el?.getAttribute('aria-label')?.match(/(\d+)\s*(?:\/|of)\s*(\d+)/i);
    const zeroBased = el?.getAttribute('data-swiper-slide-index') ?? el?.getAttribute('data-slide-index');
    return {
      index: Number(el?.getAttribute('aria-posinset') || match?.[1] || (zeroBased != null ? Number(zeroBased) + 1 : 0)),
      total: Number(el?.getAttribute('aria-setsize') || match?.[2] || el?.dataset.slideCount || el?.dataset.totalSlides || 0),
    };
  }

  function navigation(root, slides) {
    const controls = { pages: new Map() };
    for (const el of root.querySelectorAll('button,[role=button]')) {
      if (el.closest(carousel) !== root || slides.some(item => item.contains(el)) || el.closest(ChatGPTTasks.selector)) continue;
      const name = (label(el) || el.dataset.testid || '').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
      // Never operate on ChatGPT's response/branch switcher or action buttons.
      if (/response|answer|branch|message|regenerate|yanıt|cevap|mesaj|yeniden/iu.test(name + ' ' + el.dataset.testid)) continue;
      const page = name.match(/^(?:go to |show )?(?:slide|page|slayt|sayfa|image|görsel|resim|item)\s*(\d+)(?:\s*(?:\/|of)\s*\d+)?$/iu) ||
        name.match(/^(\d+)\.?\s*(?:slayta|sayfaya|görsele|resme) git$/iu) ||
        (el.closest(pageNav) && name.match(/^(\d+)$/));
      const direction = name.match(/^(?:(?:carousel|slide|go to) )?(next|sonraki|ileri|previous|prev|önceki|geri)(?: (?:slide|page|image|item|slayt|sayfa|görsel|resim|slayta git|sayfaya git|görsele git|resme git))?(?: button)?$/iu)?.[1];
      if (page) controls.pages.set(Number(page[1]), el);
      else if (/^(next|sonraki|ileri)$/iu.test(direction) || el.matches('.swiper-button-next,[data-slide=next],[data-slot=carousel-next]')) controls.next = el;
      else if (direction || el.matches('.swiper-button-prev,[data-slide=prev],[data-slot=carousel-previous]')) controls.prev = el;
    }
    return controls;
  }

  function selectedSlide(slides, root) {
    const selected = slides.find((el) => el.matches('[aria-current=true],[aria-current=page],[aria-selected=true],[data-state=active],.swiper-slide-active,.slick-current'));
    if (selected) return selected;
    const allowed = slides.filter((el) => !el.matches('[hidden],[aria-hidden=true],[inert]'));
    const painted = allowed.filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
    const visible = painted.length ? painted : allowed;
    // Native scroll-snap carousels may only expose the position of their track.
    if (visible.length < 2) return visible[0];
    let track = visible[0].parentElement;
    while (track && track !== root && !track.scrollLeft) track = track.parentElement;
    if (!track || (!track.scrollLeft && !isHorizontalRow(visible))) return visible[0];
    const bounds = track.getBoundingClientRect();
    const start = getComputedStyle(track).direction === 'rtl' ? 'right' : 'left';
    const distance = (el) => Math.abs(el.getBoundingClientRect()[start] - bounds[start]);
    return visible.reduce((best, el) => distance(el) < distance(best) ? el : best);
  }

  function current(root) {
    const slides = slidesOf(root);
    const panel = selectedSlide(slides, root);
    // Counts inside a card (for example "0/7" tasks) are not page numbers.
    const status = Array.from(root.querySelectorAll('[aria-live],span,div,' + pageNav))
      .find(el => pageCount.test(el.textContent.trim()) && !el.querySelector('button,[role=button]') &&
        !slides.some(item => item.contains(el)));
    const count = status?.textContent.trim().match(pageCount);
    const controls = navigation(root, slides);
    const dot = Array.from(controls.pages).find(([, el]) => el.matches('[aria-current=true],[aria-current=page],[aria-selected=true],[data-state=active]'));
    const total = position(panel).total || position(root).total || Number(count?.[2]) || controls.pages.size;
    const pager = Number(count?.[1]) || dot?.[0];
    const index = pager || position(panel).index || position(root).index;
    return { panel, index, total, controls, status, pager, slides };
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
    // A DIL "slider" may represent a numeric value. Its rail, thumb and
    // tick labels are not slides. A real deck can also contain a range input
    // inside one of its cards, so only exclude the control's own wrapper.
    if (!initial.controls.prev && !initial.controls.next && !initial.controls.pages.size &&
        !root.querySelector(slide) && !(position(root).total > 1) &&
        Array.from(root.querySelectorAll('input[type=range],[role=slider][aria-valuenow]'))
          .some(input => withinTrack(input, root))) return;
    const originals = initial.slides.filter((el) => el !== initial.status);
    let total = initial.total || originals.length;
    if (!total) return;
    if (!originals.length || !Number.isSafeInteger(total) || total < 1) incomplete();
    const pages = new Map();
    const allMounted = originals.length === total;
    // DIL can render a gallery as an ordinary photo grid. Leave that matrix
    // available to the layout pass and the reader's image viewer.
    const parent = originals[0].parentElement;
    if (allMounted && root.matches(gallery) && parent.matches('[data-d-component=grid]') &&
        !horizontalViewport(parent) && !initial.controls.next && !initial.controls.prev && !initial.controls.pages.size) {
      revealPictures(copies.get(root));
      return;
    }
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
    if (pages.size !== total) incomplete();
    // Server-paged decks show one panel at a time. A mounted gallery can
    // instead show several adjacent cards and remember the first visible one.
    const strip = allMounted && total > 1 && (root.matches(gallery) || showsMultiple(originals, root));
    installSlides(root, originals, copies, pages, group, active, strip);
    copies.get(root).querySelectorAll('.slick-cloned,.swiper-slide-duplicate,.splide__slide--clone,[data-clone=true]').forEach((el) => el.remove());
    const { pages: dots, prev, next } = initial.controls;
    for (const control of [initial.status, prev, next, ...dots.values()]) copies.get(control)?.remove();
  }

  function installSlides(root, originals, copies, pages, group, active, strip) {
    const total = pages.size;
    const first = copies.get(originals[0]);
    if (!first?.parentElement || !copies.has(root)) incomplete();
    const anchor = document.createComment('slides');
    first.before(anchor);
    first.parentElement.dataset.exportTrack = 'true';
    reveal(first.parentElement, copies.get(root).parentElement);
    const widths = new Map();
    if (strip) {
      for (const source of originals) widths.set(copies.get(source), source.getBoundingClientRect().width);
    }
    for (const node of originals) copies.get(node).remove();
    for (let i = 1; i <= total; i++) {
      const body = pages.get(i);
      if (!hasContent(body)) incomplete();
      anchor.before(section(body, i + ' / ' + total, {
        kind: 'carousel', group, active: i === active, index: i, total, strip, width: widths.get(body),
      }));
    }
    anchor.remove();
  }

  function isHorizontalRow(cards) {
    if (cards.length < 2) return false;
    const first = cards[0].getBoundingClientRect();
    if (!first.width) return false;
    // Vertically stacked or overlapping full-size panels are page sliders.
    // Require all cards to share a line, excluding genuine multi-row grids.
    return cards.slice(1).every(el => {
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && Math.abs(rect.left - first.left) > first.width / 2 &&
        (Math.abs(rect.top - first.top) < 3 || (rect.top < first.bottom && rect.bottom > first.top));
    });
  }

  function showsMultiple(cards, viewport) {
    return cards[0].getBoundingClientRect().width < viewport.getBoundingClientRect().width * 0.96 &&
      isHorizontalRow(cards);
  }

  // Some horizontally scrolling answer strips have no carousel ARIA roles or
  // arrows. Only copy their already-mounted children. Never click inferred UI.
  function flattenScrollStrip(track, copies, nextGroup) {
    if (track.closest(slidesOutside) || track.querySelector('table,pre,' + tabList + ',[role=listbox],[role=radiogroup]')) return;
    const cards = unmarkedCards(track);
    if (cards.length < 2 || cards.some(el => !copies.get(el)?.parentElement)) return;
    const style = getComputedStyle(track);
    const snap = /^(x|inline|both)/.test(style.scrollSnapType);
    if (!snap && (!horizontalViewport(track) || !isHorizontalRow(cards))) return;
    const strip = showsMultiple(cards, track);
    const active = cards.indexOf(selectedSlide(cards, track)) + 1 || 1;
    const pages = new Map(cards.map((card, i) => [i + 1, copies.get(card)]));
    installSlides(track, cards, copies, pages, nextGroup(), active, strip);
  }

  async function flattenTabs(list, root, copies, capture, url, group) {
    const tabs = Array.from(list.querySelectorAll(tabTrigger)).filter((tab) => tab.closest(tabList) === list);
    if (!tabs.length || list.closest('nav, [role=toolbar]')) return;
    const scope = list.parentElement;
    const panels = () => Array.from(scope.querySelectorAll(tabPanel));
    const selected = () => tabs.findIndex(tab => tab.matches('[aria-selected=true],[data-state=active]'));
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
    const widgets = new Set(Array.from(root.querySelectorAll([carousel, tabList].join(',')))
      .filter(el => !el.matches('input[type=range],[role=slider]')));
    for (const item of root.querySelectorAll(slide)) {
      if (!item.closest(carousel) && !item.parentElement.closest(slide)) widgets.add(item.parentElement);
    }
    for (const viewport of root.querySelectorAll(trackHint + ',' + containers)) {
      if (widgets.has(viewport) || (!viewport.matches(trackHint) && !horizontalViewport(viewport))) continue;
      const outer = viewport.parentElement?.closest(carousel);
      if (outer && widgets.has(outer) && withinTrack(viewport, outer)) continue;
      if (viewport.querySelector(slide + ',' + tabList) || viewport.querySelector(trackHint)) continue;
      flattenScrollStrip(viewport, copies, nextGroup);
    }
    for (const widget of Array.from(widgets).reverse()) {
      if (widget.matches(tabList)) await flattenTabs(widget, root, copies, capture, url, nextGroup());
      else {
        // A scroll-snap track inside a carousel belongs to the same widget.
        const outer = widget.parentElement?.closest(carousel);
        if (outer && widgets.has(outer) && withinTrack(widget, outer) && widget.matches(trackSelector)) continue;
        await flattenCarousel(widget, copies, capture, url, nextGroup());
      }
    }
    ChatGPTTasks.markText(copies.get(root));
  }
  globalThis.ChatGPTInteractive = { selector, hasWidgets, flatten };
})();
