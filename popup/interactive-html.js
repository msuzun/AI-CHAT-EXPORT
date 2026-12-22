/** Portable conversation. Only our local reader is executable, never the source page. */
(function () {
  const messageTags = ('div section article span p br hr wbr b strong i em del s u small mark sub sup blockquote q cite ' +
    'pre code kbd samp var time abbr ul ol li dl dt dd h1 h2 h3 h4 h5 h6 a img figure figcaption ' +
    'table thead tbody tfoot th tr td caption colgroup col label details summary ' +
    'math mrow mi mo mn mtext mfrac msub msup msubsup msqrt mroot mover munder munderover mtable mtr mtd mspace semantics').split(' ');
  const messageAttrs = ['class', 'href', 'src', 'alt', 'title', 'dir', 'lang', 'colspan', 'rowspan', 'start', 'reversed', 'open',
    ...('interactive group kind active control multiple value min max step progress checklist count reset task task-row action slide total panel heading ' +
      'attachment whitespace ui layout icon topic subcount strip width track background-image').split(' ').map(key => 'data-export-' + key)];

  // Apply typed, bounded measurements only after the chat HTML has been
  // sanitized. Page-provided CSS, URLs and event handlers never get replayed.
  function applyLayout(element) {
    const raw = element.dataset.exportLayout;
    if (!raw) return;
    element.removeAttribute('data-export-layout');
    let spec;
    try { spec = JSON.parse(raw); } catch { return; }
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return;
    const style = element.style;
    const valid = (n, max, min = 0) => Number.isFinite(n) && n >= min && n <= max;
    const size = (property, n, max = 96, min = 0) => {
      if (valid(n, max, min)) style[property] = n + 'px';
    };
    const track = element.hasAttribute('data-export-track');
    if (!track && valid(spec.columns, 12, 1) && Number.isInteger(spec.columns)) {
      element.dataset.columns = String(spec.columns);
      style.setProperty('--columns', spec.columns);
    }
    if (!track && /^(row|column)$/.test(spec.direction)) {
      style.display = 'flex';
      style.flexDirection = spec.direction;
      if (spec.wrap === true) style.flexWrap = 'wrap';
    }
    const align = /^(center|start|end|flex-start|flex-end|stretch|baseline)$/;
    if (align.test(spec.align)) style.alignItems = spec.align;
    if (align.test(spec.justify) || /^(space-between|space-around|space-evenly)$/.test(spec.justify)) style.justifyContent = spec.justify;
    if (spec.grow === true) style.flex = '1 1 0%';
    if (spec.clip === true) style.overflow = 'hidden';
    size('rowGap', spec.y);
    size('columnGap', spec.x);
    size('marginTop', spec.before);
    size('marginBottom', spec.after);
    for (const side of ['Top', 'Left', 'Right', 'Bottom']) size('padding' + side, spec['pad' + side]);
    size('width', spec.width, 1024);
    if (valid(spec.percent, 100)) style.width = spec.percent + '%';
    size('height', spec.height, 1200);
    if (valid(spec.ratio, 16, 0.05)) style.aspectRatio = String(spec.ratio);
    if (/^(contain|cover)$/.test(spec.fit)) style.objectFit = spec.fit;
    if (spec.width || spec.percent || spec.height) style.flexShrink = '0';
    size('borderRadius', spec.radius, 9999);
    size('fontSize', spec.font, 64, 10);
    size('lineHeight', spec.line, 96, 10);
    if (/^(center|end|right|justify)$/.test(spec.text)) style.textAlign = spec.text;
    const weight = ({ normal: 400, medium: 500, semibold: 600, bold: 700 })[spec.weight] || Number(spec.weight);
    if (valid(weight, 900, 100)) style.fontWeight = weight;
    for (const color of ['ink','surface','edge']) {
      if (!/^rgba?\([\d., ]{5,48}\)$/.test(spec[color])) continue;
      style.setProperty('--source-' + color, spec[color]);
      element.setAttribute('data-' + color, '');
    }
    if (spec.bar === true && valid(spec.percent, 100)) {
      element.dataset.bar = '';
      element.setAttribute('role', 'meter');
      element.setAttribute('aria-valuemin', '0');
      element.setAttribute('aria-valuemax', '100');
      element.setAttribute('aria-valuenow', String(spec.percent));
      element.setAttribute('aria-label', spec.percent + '%');
    }
  }

  // A fresh allowlist keeps host IDs, signed image URLs, form state, page styles
  // and arbitrary data attributes out of the portable document and its preview.
  function normalizePresentation(fragment) {
    // A 100%-wide picture nested inside a horizontal card originally meant
    // "fill the thumbnail", not "consume the whole row next to the text".
    for (const row of fragment.querySelectorAll('[data-export-ui=row]')) {
      const children = Array.from(row.children);
      const bars = children.filter(el => el.matches('[data-surface]') && el.style.width.endsWith('%') && !el.textContent.trim());
      if (bars.length > 1 && bars.length === children.length) row.classList.add('segmented');
      if (children.length < 2 || !children.some(el => el.textContent.trim())) continue;
      for (const box of children) {
        if (box.textContent.trim() || box.querySelectorAll('img:not([data-export-icon])').length !== 1) continue;
        const frame = box.matches('[data-export-ui=image]') ? box : box.querySelector('[data-export-ui=image]');
        const img = frame?.querySelector('img');
        if (!img) continue;
        const height = parseFloat(box.style.height || img.style.height);
        if (!(height > 0 && height <= 240)) continue;
        const measured = box.style.width.endsWith('px') && parseFloat(box.style.width);
        const width = measured || height * (height >= 96 ? 1.33 : 1);
        box.style.width = Math.min(240, width) + 'px';
        box.style.height = 'auto';
        box.style.aspectRatio = width + ' / ' + height;
        box.classList.add('thumbnail');
        frame.removeAttribute('data-columns');
        row.classList.add('media-row');
      }
    }

    for (const image of fragment.querySelectorAll('img:not([data-export-icon])')) {
      if (!image.src.startsWith('data:image/svg+xml;')) continue;
      if (image.style.width === '100%' || parseFloat(image.style.height) >= 180) {
        image.classList.add('diagram');
        image.style.height = 'auto';
        image.style.removeProperty('aspect-ratio');
      }
    }

    // HTML parsing implicitly closes a paragraph before a DIV badge. Convert
    // citation chips to valid inline content and rejoin only that specific split.
    for (const badge of fragment.querySelectorAll('[data-export-ui=badge]')) {
      const slot = badge.querySelector('[data-export-attachment]');
      if (slot && /^(?:📎\s*)?(?:g[oö]rsel|image)$/iu.test(slot.textContent.trim()) &&
          parseFloat(slot.style.width || slot.parentElement.style.width) <= 24) {
        const icon = document.createElement('span');
        icon.className = 'source-icon';
        icon.setAttribute('aria-hidden', 'true');
        slot.replaceWith(icon);
      }
      function inline(node) {
        const span = document.createElement('span');
        for (const attr of node.attributes) span.setAttribute(attr.name, attr.value);
        span.append(...node.childNodes);
        node.replaceWith(span);
        return span;
      }
      for (const child of badge.querySelectorAll('div')) inline(child);
      const chip = badge.matches('div') ? inline(badge) : badge;
      const prev = chip.previousElementSibling;
      const next = chip.nextElementSibling;
      if (prev?.matches('p') && prev.lastElementChild?.matches('span:empty') && next?.matches('p:empty')) {
        prev.lastElementChild.remove();
        prev.append(' ', chip);
        next.remove();
      }
    }
    for (const li of fragment.querySelectorAll('ol > li[data-export-ui]')) li.style.removeProperty('display');
  }

  function cleanMessage(html, highlight) {
    const fragment = DOMPurify.sanitize(html || '', {
      RETURN_DOM_FRAGMENT: true, FORCE_BODY: true, ALLOWED_TAGS: messageTags, ALLOWED_ATTR: messageAttrs,
      ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false, FORBID_CONTENTS: ['script', 'style', 'iframe', 'template', 'form', 'textarea', 'object', 'svg'],
    });
    for (const element of fragment.querySelectorAll('*')) {
      applyLayout(element);
      if (!element.matches('a')) element.removeAttribute('href');
      if (!element.matches('img')) element.removeAttribute('src');
      if (element.hasAttribute('class')) {
        const classes = Array.from(element.classList).filter(name => /^(?:language-|lang-|katex)[\w-]*$/i.test(name));
        element.removeAttribute('class');
        if (classes.length) element.classList.add(...classes);
      }
    }
    for (const link of fragment.querySelectorAll('a[href]')) {
      try {
        const url = new URL(link.getAttribute('href'));
        if (!['https:', 'http:', 'mailto:'].includes(url.protocol) || url.username || url.password) throw new Error();
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
      } catch {
        link.removeAttribute('href');
      }
    }
    for (const img of fragment.querySelectorAll('img')) {
      if (/^data:image\/(?:png|gif|jpe?g|webp|avif|svg\+xml);base64,/i.test(img.getAttribute('src') || '')) continue;
      const note = document.createElement('span');
      note.dataset.exportAttachment = 'true';
      note.textContent = '📎 ' + (img.alt || img.title || '…');
      img.replaceWith(note);
    }
    if (highlight) {
      for (const code of fragment.querySelectorAll('pre code,code[class*="language-"],code[class*="lang-"]')) {
        const colored = highlightCodeText(code.textContent, detectCodeLanguage(code));
        code.replaceChildren(DOMPurify.sanitize(colored, { RETURN_DOM_FRAGMENT: true, ALLOWED_TAGS: ['span'], ALLOWED_ATTR: ['class'] }));
      }
    }
    normalizePresentation(fragment);
    return fragment;
  }

  function inertSource(value) {
    const store = document.createElement('template');
    store.content.append(document.createTextNode(value));
    return store;
  }

  function addApps(content, apps, en) {
    // A recovered API answer can contain a fenced app instead of a rendered pre.
    for (const el of content.querySelectorAll('[data-export-whitespace]')) {
      if (el.childElementCount || el.closest('pre,code')) continue;
      const text = el.textContent;
      const fence = /^```(html|jsx|tsx|react|javascript|js)[ \t]*\r?\n([\s\S]*?)^```[ \t]*\r?$/gim;
      let end = 0;
      const parts = [];
      for (const match of text.matchAll(fence)) {
        const pre = document.createElement('pre');
        const code = document.createElement('code');
        code.className = 'language-' + match[1].toLowerCase();
        code.textContent = match[2];
        pre.append(code);
        parts.push(text.slice(end, match.index), pre);
        end = match.index + match[0].length;
      }
      if (parts.length) el.replaceChildren(...parts, text.slice(end));
    }
    // Code blocks are ordinary text until the user explicitly opens an app.
    const candidates = new Map();
    for (const pre of content.querySelectorAll('pre')) {
      const code = pre.querySelector('code') || pre;
      const source = code.textContent.trim();
      const hint = (code.className + ' ' + pre.className).match(/(?:language-|lang-)([\w-]+)/i)?.[1]?.toLowerCase();
      if (!source) continue;
      if (['html', 'htm'].includes(hint) || /^\s*(?:<!doctype\s+html|<html\b)/i.test(source)) pre.dataset.app = 'html';
      else if (['react', 'jsx', 'tsx'].includes(hint) || /from\s*["']react["']|\bReactDOM\.createRoot\(/.test(source)) pre.dataset.app = 'react';
      else if (['javascript', 'js'].includes(hint) && /\b(?:document|window)\./.test(source)) pre.dataset.app = 'javascript';
      candidates.set(source, pre);
    }
    for (const app of apps || []) {
      if (app.unavailable) {
        const note = document.createElement('div');
        note.className = 'info';
        note.textContent = (app.title || 'Canvas') + ' · ' + (en ? 'App source unavailable. Open the code in Canvas and export again.' :
          'Uygulama kaynağına erişilemedi. Canvas’ta kodu açıp tekrar dışa aktar.');
        content.append(note);
        continue;
      }
      if (!app.source || !['html', 'javascript', 'react'].includes(app.language)) continue;
      const key = app.source.trim();
      let pre = candidates.get(key);
      if (!pre) {
        pre = document.createElement('pre');
        const code = document.createElement('code');
        code.textContent = app.source;
        pre.append(code);
        pre.dataset.collapsed = 'true';
        candidates.set(key, pre);
        content.append(pre);
      }
      pre.dataset.app = app.language;
      pre.dataset.appTitle = app.title || 'Canvas';
    }
    for (const pre of content.querySelectorAll('pre[data-app="react"]')) {
      try {
        const compiled = CanvasKit.compile((pre.querySelector('code') || pre).textContent);
        pre.append(inertSource(compiled));
      } catch (error) {
        const dependency = error.message?.match(/^Canvas package unavailable offline: (.+)/)?.[1];
        pre.dataset.problem = !en && dependency ? 'Bu paket çevrimdışı kullanılamıyor (' + dependency + '). Kaynak kodunu inceleyebilirsin.' :
          (en ? 'Source only. ' : 'Yalnızca kaynak kodu. ') + error.message;
      }
    }
    for (const pre of content.querySelectorAll('pre[data-app]:not([data-problem])')) {
      const code = pre.textContent;
      if (/tailwindcss|\b(?:class|className)=["'{][^<>\n]*(?:\b(?:bg-|text-|items-|justify-|grid-cols-|space-[xy]-|p[xy]?-\d|gap-\d|rounded-|max-w-|min-h-))/i.test(code)) {
        pre.dataset.tailwind = 'true';
      }
    }
  }

  function transcript(data, appName, options) {
    const opts = normalizeExportOptions(options);
    const root = document.createElement('div');
    root.className = 'reader';
    root.lang = opts.labelLanguage === 'en' ? 'en' : 'tr';
    root.dataset.theme = ['light', 'dark'].includes(data.theme) ? data.theme :
      matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    root.dataset.originalTheme = root.dataset.theme;
    const header = document.createElement('header');
    const heading = document.createElement('h1');
    heading.textContent = withContentDateStamp(data.title || appName, opts);
    header.append(heading);
    const main = document.createElement('main');
    const thread = document.createElement('div');
    thread.className = 'thread';
    for (const message of data.messages || []) {
      if (!isMessageIncluded(message.role, opts.messageFilter)) continue;
      const block = document.createElement('article');
      const role = ['user', 'meta'].includes(message.role) ? message.role : 'assistant';
      block.className = 'msg-block ' + role;
      if (role !== 'meta') block.setAttribute('aria-label', role === 'user' ? (root.lang === 'tr' ? 'Sen' : 'You') : appName);
      const content = document.createElement('div');
      content.className = 'msg-content';
      content.append(cleanMessage(message.html, opts.syntaxHighlight));
      if (role === 'assistant') addApps(content, message.apps, root.lang === 'en');
      block.append(content);
      thread.append(block);
    }
    main.append(thread);
    root.append(header, main);
    if (root.querySelector('pre[data-app="react"] template')) {
      const runtime = inertSource(CanvasKit.runtime);
      runtime.dataset.runtime = 'react';
      root.append(runtime);
    }
    if (root.querySelector('pre[data-tailwind]') && globalThis.CanvasKit?.tailwind) {
      const cssEngine = inertSource(CanvasKit.tailwind);
      cssEngine.dataset.runtime = 'tailwind';
      root.append(cssEngine);
    }
    return root;
  }

  // This function is shared by the extension preview and the standalone file.
  // Keep it self-contained: the file has no extension APIs or dependencies.
  function enableReader(root, launch, bindCards, archiveBlob) {
    const en = root.lang === 'en';
    const tr = (turkish, english) => en ? english : turkish;
    const make = (tag, cls, text) => {
      const el = document.createElement(tag);
      if (cls) el.className = cls;
      if (text != null) el.textContent = text;
      return el;
    };
    const icons = {
      save: 'M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
      panel: 'M5 3.5h14A2.5 2.5 0 0 1 21.5 6v12a2.5 2.5 0 0 1-2.5 2.5H5A2.5 2.5 0 0 1 2.5 18V6A2.5 2.5 0 0 1 5 3.5ZM9 4v16',
      search: 'M17.5 10.5a7 7 0 1 1-14 0 7 7 0 0 1 14 0ZM16 16l5 5',
      moon: 'M20.5 14.2A9 9 0 0 1 9.8 3.5a9 9 0 1 0 10.7 10.7Z',
      sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
      copy: 'M9 8h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2ZM16 5V4a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v10a1 1 0 0 0 1 1',
      check: 'M4 12l5 5L20 6', prev: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7',
      down: 'M12 4v16m-7-7 7 7 7-7', close: 'M6 6l12 12M6 18 18 6',
    };
    function icon(name) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      const path = document.createElementNS(svg.namespaceURI, 'path');
      path.setAttribute('d', icons[name]);
      svg.append(path);
      return svg;
    }
    function button(action, label, glyph) {
      const el = make('button');
      el.dataset.action = action;
      el.type = 'button';
      el.title = label;
      el.setAttribute('aria-label', label);
      el.append(glyph ? icon(glyph) : label);
      return el;
    }

    // Save only numeric values over the original sanitized transcript. Never
    // serialize the running UI, app frames, search input or clipboard content.
    const source = launch && root.querySelector('[data-export-task],[data-export-control=range],[data-export-action]')
      ? root.outerHTML : null;
    const header = root.querySelector('header');
    const main = root.querySelector('main');
    const messages = Array.from(main.querySelectorAll('.msg-block'));
    const menu = button('menu', tr('Mesajlara git', 'Jump to a message'), 'panel');
    const search = button('search', tr('Sohbette ara', 'Search conversation'), 'search');
    const theme = button('theme', tr('Temayı değiştir', 'Switch theme'), 'moon');
    const offline = make('span', 'offline', tr('Çevrimdışı', 'Offline'));
    offline.title = tr('Değişiklikler yalnızca bu açık kopyada görünür.', 'Changes only affect this open copy.');
    header.prepend(menu);
    header.append(offline, search, theme);
    function setTheme(value) {
      root.dataset.theme = value;
      root.classList.toggle('source-colors', value === root.dataset.originalTheme);
      theme.replaceChildren(icon(value === 'dark' ? 'sun' : 'moon'));
    }
    setTheme(root.dataset.theme);
    theme.onclick = () => setTheme(root.dataset.theme === 'dark' ? 'light' : 'dark');

    // Index the actual message contents before inserting navigation and copy buttons.
    const sidebar = make('aside');
    const filter = make('input');
    filter.type = 'search';
    filter.placeholder = search.title;
    filter.setAttribute('aria-label', search.title);
    const nav = make('nav');
    const results = make('small');
    results.setAttribute('aria-live', 'polite');
    sidebar.append(filter, results, nav);
    root.append(sidebar);
    const fold = text => text.toLocaleLowerCase(root.lang);
    const revealCard = new WeakMap();
    const entries = messages.map((message, index) => {
      const walker = document.createTreeWalker(message, NodeFilter.SHOW_TEXT);
      const pieces = [];
      while (walker.nextNode()) {
        if (walker.currentNode.data.trim()) pieces.push(walker.currentNode.data.trim());
      }
      const text = pieces.join(' ').replace(/\s+/g, ' ') || message.querySelector('img')?.alt || tr('Görsel', 'Image');
      const link = button('jump', text.slice(0, 180));
      const label = message.getAttribute('aria-label') || tr('Sohbet', 'Conversation');
      link.replaceChildren(make('small', '', (index + 1) + ' · ' + label), make('span', '', text.slice(0, 180)));
      link.onclick = () => {
        if (root.clientWidth < 820) toggleSidebar(false);
        let target = message;
        const query = fold(filter.value.trim());
        if (query) {
          const walker = document.createTreeWalker(message, NodeFilter.SHOW_TEXT);
          while (walker.nextNode()) {
            if (!fold(walker.currentNode.data).includes(query)) continue;
            target = walker.currentNode.parentElement;
            for (let el = target; el && el !== message; el = el.parentElement) {
              if (el.matches('details')) el.open = true;
              if (el.matches('pre[hidden]')) el.parentElement.querySelector('[data-action=source]')?.click();
              revealCard.get(el)?.();
            }
            break;
          }
        }
        target.scrollIntoView({ block: 'start' });
        message.tabIndex = -1;
        message.focus({ preventScroll: true });
      };
      nav.append(link);
      return { link, text: fold(text) };
    });
    function find() {
      const query = fold(filter.value.trim());
      let count = 0;
      for (const entry of entries) {
        entry.link.hidden = !entry.text.includes(query);
        if (!entry.link.hidden) count++;
      }
      results.textContent = count + tr(' mesaj', count === 1 ? ' message' : ' messages');
    }
    function toggleSidebar(open) {
      sidebar.hidden = !open;
      menu.setAttribute('aria-expanded', String(open));
    }
    toggleSidebar(false);
    find();
    menu.onclick = () => toggleSidebar(sidebar.hidden);
    search.onclick = () => { toggleSidebar(true); filter.focus(); };
    filter.oninput = find;
    filter.onkeydown = event => {
      if (event.key === 'Enter') nav.querySelector('button:not([hidden])')?.click();
    };
    root.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !sidebar.hidden && !root.querySelector('dialog[open]')) {
        toggleSidebar(false);
        menu.focus();
      }
    });

    const notice = make('div', 'notice');
    notice.setAttribute('role', 'status');
    root.append(notice);
    let noticeTimer;
    function notify(label) {
      clearTimeout(noticeTimer);
      notice.textContent = label;
      noticeTimer = setTimeout(() => { notice.textContent = ''; }, 2400);
    }
    const copyText = tr('Kopyala', 'Copy');
    function copyControl(source, isCode) {
      const btn = button('copy', copyText, 'copy');
      if (isCode) btn.append(copyText);
      btn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(isCode ? source.textContent : source.innerText);
          btn.replaceChildren(icon('check'));
          notify(tr('Kopyalandı', 'Copied'));
          setTimeout(() => {
            btn.replaceChildren(icon('copy'));
            if (isCode) btn.append(copyText);
          }, 1400);
        } catch {
          const range = document.createRange();
          range.selectNodeContents(source);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          notify(tr('Kopyalamak için Ctrl+C veya ⌘C kullan.', 'Press Ctrl+C or ⌘C to copy.'));
        }
      };
      return btn;
    }
    const bottom = button('bottom', tr('Son mesaja git', 'Go to the end'), 'down');
    root.append(bottom);
    bottom.onclick = () => { main.scrollTop = main.scrollHeight; };
    const updateBottom = () => { bottom.hidden = main.scrollHeight - main.clientHeight - main.scrollTop < 160; };
    main.onscroll = updateBottom;
    new ResizeObserver(updateBottom).observe(main.firstElementChild);
    updateBottom();

    let sequence = 0;
    function enableSwipe(box, move) {
      let start;
      const stop = () => {
        start = null;
        box.classList.remove('dragging');
      };
      box.addEventListener('dragstart', event => {
        if (event.target.matches('img')) event.preventDefault();
      });
      box.addEventListener('pointerdown', event => {
        if (event.isTrusted && !event.isPrimary) return stop();
        if (event.button !== 0 || event.target.closest('.carousel') !== box ||
            event.target.closest('a,input,label,summary,select,textarea,button:not([data-action=zoom]),pre,table,[data-export-task-row]')) return;
        start = { id: event.pointerId, x: event.clientX, y: event.clientY };
      });
      box.addEventListener('pointermove', event => {
        if (!start || start.id !== event.pointerId || box.classList.contains('dragging')) return;
        if (event.isTrusted && event.pointerType === 'mouse' && !(event.buttons & 1)) return stop();
        const dx = Math.abs(event.clientX - start.x);
        const dy = Math.abs(event.clientY - start.y);
        if (dy > 10 && dy > dx) return stop();
        if (dx < 10 || dx <= 1.5 * dy) return;
        box.classList.add('dragging');
        if (event.isTrusted) box.setPointerCapture(event.pointerId);
      });
      box.addEventListener('pointerup', event => {
        if (!start || start.id !== event.pointerId) return;
        const dx = event.clientX - start.x;
        const dy = event.clientY - start.y;
        stop();
        if (Math.abs(dx) >= 36 && Math.abs(dx) > 1.5 * Math.abs(dy)) move(dx < 0 ? 1 : -1);
      });
      box.addEventListener('pointercancel', stop);
      box.addEventListener('lostpointercapture', event => { if (event.target === box) stop(); });
    }

    function gallery(cards) {
      const box = make('section', 'gallery');
      const rail = make('div', 'rail');
      rail.tabIndex = 0;
      rail.setAttribute('role', 'group');
      rail.setAttribute('aria-label', tr('Kaydırılabilir kartlar', 'Scrollable cards'));
      const prev = button('prev', tr('Önceki kart', 'Previous card'), 'prev');
      const next = button('next', tr('Sonraki kart', 'Next card'), 'next');
      const initial = cards.findIndex(card => card.dataset.exportActive === 'true');
      cards[0].before(box);
      box.append(rail, prev, next);
      cards.forEach((card, index) => {
        card.querySelector(':scope > [data-export-heading]')?.remove();
        const width = Number(card.dataset.exportWidth);
        if (width >= 60 && width <= 1024) card.style.setProperty('--tile-width', width + 'px');
        card.setAttribute('aria-label', (index + 1) + ' / ' + cards.length);
        revealCard.set(card, () => move(index));
        rail.append(card);
      });
      function offset(i) { return cards[i].offsetLeft - cards[0].offsetLeft; }
      function move(i) {
        rail.scrollLeft = offset(Math.max(0, Math.min(i, cards.length - 1)));
        refresh();
      }
      function refresh() {
        prev.hidden = rail.scrollLeft <= 2;
        next.hidden = rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 2;
      }
      function step(delta) {
        if (delta < 0) move(cards.findLastIndex((_, i) => offset(i) < rail.scrollLeft - 2));
        else {
          const i = cards.findIndex((_, i) => offset(i) > rail.scrollLeft + 2);
          move(i < 0 ? cards.length - 1 : i);
        }
      }
      prev.onclick = () => step(-1);
      next.onclick = () => step(1);
      rail.addEventListener('scroll', refresh, { passive: true });
      rail.onkeydown = event => {
        if (event.target.closest('input,summary,select,textarea,a')) return;
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault();
          step(event.key === 'ArrowRight' ? 1 : -1);
        }
      };
      // Touch devices use native horizontal scrolling and scroll snapping.
      let drag;
      rail.ondragstart = event => event.preventDefault();
      rail.onpointerdown = event => {
        if (event.pointerType !== 'mouse' || event.button || event.target.closest('a,input,summary,select,[data-export-task-row]')) return;
        drag = { x: event.clientX, left: rail.scrollLeft };
      };
      rail.onpointermove = event => {
        if (!drag || !(event.buttons & 1)) return;
        const distance = event.clientX - drag.x;
        if (Math.abs(distance) < 6 && !rail.classList.contains('dragging')) return;
        rail.classList.add('dragging');
        if (event.isTrusted) rail.setPointerCapture(event.pointerId);
        rail.scrollLeft = drag.left - distance;
      };
      rail.onpointerup = rail.onpointercancel = rail.onlostpointercapture = () => {
        rail.classList.remove('dragging');
        drag = null;
      };
      const watch = new ResizeObserver(() => {
        if (rail.clientWidth && initial > 0 && !rail.dataset.ready) move(initial);
        if (rail.clientWidth) rail.dataset.ready = 'true';
        refresh();
      });
      watch.observe(rail);
      for (const item of cards) watch.observe(item);
      move(Math.max(0, initial));
    }

    function widget(cards, tabs) {
      if (!tabs && cards.length === 1 && cards[0].dataset.exportTotal === '1') {
        cards[0].querySelector(':scope > [data-export-heading]')?.remove();
        cards[0].replaceWith(...cards[0].childNodes);
        return;
      }
      if (!tabs && cards[0].dataset.exportStrip === 'true') return gallery(cards);
      const box = make('section', tabs ? 'tabs' : 'carousel');
      cards[0].before(box);
      const controls = make('div', 'controls');
      let active = Math.max(0, cards.findIndex(card => card.dataset.exportActive === 'true'));
      const choices = [];
      const prev = button('prev', tr('Önceki sayfa', 'Previous page'), 'prev');
      const next = button('next', tr('Sonraki sayfa', 'Next page'), 'next');
      const page = make('select', 'counter');
      page.dataset.action = 'page';
      page.setAttribute('aria-label', tr('Sayfaya git', 'Go to page'));
      if (tabs) {
        controls.setAttribute('role', 'tablist');
        box.append(controls);
      } else {
        box.setAttribute('role', 'group');
        box.setAttribute('aria-label', tr('Slaytlar', 'Slides'));
      }
      cards.forEach((card, i) => {
        const heading = card.querySelector(':scope > [data-export-heading]');
        const title = heading?.textContent.trim() || String(i + 1);
        heading?.remove();
        box.append(card);
        revealCard.set(card, () => show(i));
        if (tabs) {
          const tab = button('tab', title);
          tab.setAttribute('role', 'tab');
          tab.id = 'tab-' + (++sequence);
          card.id = 'panel-' + sequence;
          tab.setAttribute('aria-controls', card.id);
          card.setAttribute('role', 'tabpanel');
          card.setAttribute('aria-labelledby', tab.id);
          card.tabIndex = 0;
          tab.onclick = () => show(i);
          controls.append(tab);
          choices.push(tab);
        } else {
          const option = make('option', '', (i + 1) + ' / ' + cards.length);
          option.value = i + 1;
          page.append(option);
          card.setAttribute('role', 'group');
          card.setAttribute('aria-label', option.textContent);
        }
      });
      if (!tabs) {
        prev.onclick = () => show(active - 1);
        next.onclick = () => show(active + 1);
        page.onchange = () => show(page.selectedIndex);
        controls.append(prev, page, next);
        box.append(controls);
        box.tabIndex = 0;
        enableSwipe(box, step => show(active + step));
      }
      (tabs ? controls : box).addEventListener('keydown', event => {
        if (event.target.closest('.carousel,.tabs') !== box || event.target.closest('input,pre,textarea,select')) return;
        const targets = { ArrowLeft: active - 1, ArrowRight: active + 1, Home: 0, End: cards.length - 1 };
        if (!Object.hasOwn(targets, event.key)) return;
        event.preventDefault();
        show(targets[event.key]);
        if (tabs) choices[active].focus();
        else if (event.target.disabled) box.focus({ preventScroll: true });
      });
      function show(index) {
        active = Math.min(Math.max(0, index), cards.length - 1);
        cards.forEach((card, i) => {
          card.hidden = i !== active;
          if (tabs) {
            choices[i].setAttribute('aria-selected', String(i === active));
            choices[i].tabIndex = i === active ? 0 : -1;
          }
        });
        prev.disabled = active === 0;
        next.disabled = active === cards.length - 1;
        if (!tabs) page.selectedIndex = active;
      }
      show(active);
    }

    function restoreRange(marker) {
      const { exportMin, exportMax, exportStep, exportValue } = marker.dataset;
      const [min, max, value] = [exportMin, exportMax, exportValue].map(Number);
      if (![min, max, value].every(Number.isFinite) || min >= max) return;
      const input = make('input');
      input.id = 'range-' + (++sequence);
      input.type = 'range';
      input.min = min;
      input.max = max;
      input.step = Number.isFinite(+exportStep) && +exportStep > 0 ? exportStep : 'any';
      input.defaultValue = input.value = value;
      const output = make('output');
      output.setAttribute('for', input.id);
      marker.replaceChildren(input, output);
      const label = marker.closest('[data-export-task-row]')?.textContent.trim();
      input.setAttribute('aria-label', label || tr('Değer', 'Value'));
      input.onchange = input.oninput = () => {
        output.value = marker.dataset.exportValue = input.value;
      };
      input.oninput();
    }

    // A reply may contain several independent cards, even inside other widgets.
    function restoreChecklist(card) {
      const owned = selector => Array.from(card.querySelectorAll(selector))
        .filter(el => el.closest('[data-export-checklist]') === card);
      const items = owned('[data-export-task-row] input[data-export-control=checkbox]');
      if (!items.length) return;
      const topics = owned('details[data-export-topic]').map(section => ({
        label: section.querySelector('[data-export-subcount]'),
        tasks: items.filter(item => section.contains(item)),
      }));
      const counters = owned('[data-export-count]');
      // Original progress widgets keep their own labels and values within a card.
      const meters = owned('[data-export-progress]:not([data-export-interactive])');
      for (const count of counters) count.setAttribute('aria-live', 'polite');
      for (const meter of meters) {
        const progress = make('progress');
        progress.max = items.length;
        progress.setAttribute('aria-label', tr('Tamamlanan görevler', 'Completed tasks'));
        meter.replaceChildren(progress);
      }
      function update() {
        const done = items.filter(item => item.checked && !item.indeterminate).length;
        for (const { label, tasks } of topics) {
          if (!label) continue;
          const complete = tasks.filter(task => task.checked && !task.indeterminate).length;
          label.textContent = label.textContent.replace(/^\d+\s*\/\s*\d+/, complete + '/' + tasks.length);
        }
        for (const count of counters) count.textContent = done + '/' + items.length;
        for (const meter of meters) {
          meter.dataset.exportValue = done;
          meter.firstElementChild.value = done;
        }
      }
      for (const marker of owned('[data-export-reset]')) {
        const reset = button('reset', marker.textContent.trim() || tr('Sıfırla', 'Reset'));
        reset.dataset.exportReset = 'true';
        reset.onclick = () => {
          for (const item of items) item.checked = item.indeterminate = false;
          update();
        };
        marker.replaceWith(reset);
      }
      for (const item of items) item.addEventListener('change', update);
      update();
    }

    function restoreWidgets(message, index) {
      for (const section of message.querySelectorAll('section[data-export-topic]')) {
        const topic = make('details');
        topic.dataset.exportTopic = 'true';
        topic.open = section.dataset.exportActive === 'true';
        const heading = section.querySelector(':scope > [data-export-heading]');
        if (!heading) continue;
        const summary = make('summary');
        summary.append(...heading.childNodes);
        heading.remove();
        topic.append(summary, ...section.childNodes);
        section.replaceWith(topic);
      }
      const groups = new Map();
      for (const card of message.querySelectorAll('section[data-export-kind]')) {
        const kind = card.dataset.exportKind;
        if (kind === 'details') {
          const details = make('details');
          details.dataset.exportPanel = 'true';
          details.open = card.dataset.exportActive === 'true';
          const title = card.querySelector(':scope > [data-export-heading]');
          details.append(make('summary', '', title?.textContent || tr('Ayrıntılar', 'Details')));
          title?.remove();
          card.replaceWith(details);
          details.append(...card.childNodes);
        } else if (['tabs', 'carousel'].includes(kind)) {
          const key = kind + '-' + card.dataset.exportGroup;
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key).push(card);
        }
      }
      for (const cards of groups.values()) widget(cards, cards[0].dataset.exportKind === 'tabs');

      for (const range of message.querySelectorAll('span[data-export-control=range]')) restoreRange(range);
      for (const mark of message.querySelectorAll('span[data-export-task]')) {
        const input = make('input');
        const type = mark.dataset.exportControl;
        input.type = type === 'radio' || (type === 'option' && !mark.dataset.exportMultiple) ? 'radio' : 'checkbox';
        if (!type || type === 'checkbox') input.dataset.exportControl = 'checkbox';
        if (type === 'switch') input.setAttribute('role', 'switch');
        if (input.type === 'radio') input.name = 'choice-' + index + '-' + mark.dataset.exportGroup;
        input.defaultChecked = input.checked = mark.dataset.exportTask === 'checked';
        input.indeterminate = mark.dataset.exportTask === 'mixed';
        const row = mark.closest('[data-export-task-row]');
        mark.replaceWith(input);
        if (!row || row.closest('label')) continue;
        input.setAttribute('aria-label', row.textContent.trim().slice(0, 160) || tr('Seçim', 'Choice'));
        if (row.querySelectorAll('input,[data-export-task]').length === 1) {
          row.addEventListener('click', e => {
            if (e.target.closest('[data-export-task-row]') !== row ||
                e.target.closest('input,button,a,label,summary,select,textarea')) return;
            input.click();
          });
        }
      }
      for (const card of message.querySelectorAll('[data-export-checklist]')) restoreChecklist(card);
      for (const el of message.querySelectorAll('[data-export-progress][data-export-value]')) {
        if (el.querySelector('progress')) continue;
        const bar = make('progress');
        bar.max = Number(el.dataset.exportMax) - Number(el.dataset.exportMin);
        bar.value = Number(el.dataset.exportValue) - Number(el.dataset.exportMin);
        bar.setAttribute('aria-label', el.textContent);
        el.prepend(bar);
      }
      for (const el of message.querySelectorAll('[data-export-action]')) {
        if (el.matches('[data-export-reset]') || el.querySelector('input,[data-export-reset]')) continue;
        const check = make('input');
        check.type = 'checkbox';
        check.title = tr('Bu kopyada tamamlandı olarak işaretle', 'Mark complete in this copy');
        check.setAttribute('aria-label', check.title + ' · ' + el.textContent);
        el.prepend(check);
      }
    }

    function restoreActions(content) {
      const label = el => el.textContent.replace(/\s+/g, ' ').trim();
      for (const el of content.querySelectorAll('[data-export-ui=button]')) {
        if (el.closest('a,button,label') || el.querySelector('input,a,button')) continue;
        const name = label(el);
        const card = el.closest('[data-export-ui=card]');
        const paragraphs = Array.from(el.parentElement.children).filter(node => node.matches('p') &&
          (node.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING));
        let action;
        if (/^(?:promptu kopyala|copy prompt)$/iu.test(name) && paragraphs.length) {
          action = button('prompt', name, 'copy');
          action.append(name);
          action.onclick = () => copyLocal(paragraphs.map(p => p.innerText).join('\n\n'));
        } else if (/^(?:bilgisayarımın sınava uygunluğunu test et|test my computer)$/iu.test(name)) {
          const link = Array.from(content.querySelectorAll('a[href]')).find(a =>
            /^PSI System Check$/i.test(label(a)) && a.origin === 'https://syscheck.bridge.psiexams.com');
          if (link) {
            action = link.cloneNode(false);
            action.dataset.action = 'external';
            action.append(name, ' ↗');
            action.title = tr('İnternet bağlantısı gerekir', 'Requires a network connection');
          }
        } else if (/kampına başla$/iu.test(name)) {
          const code = name.match(/\b[A-Z]{3,8}\b/)?.[0];
          const section = code && Array.from(main.querySelectorAll('h1,h2,h3')).find(h =>
            label(h).includes(code) && /kampı\b|kampı$/iu.test(label(h)) && !h.closest('[data-export-ui=card]'));
          if (section) {
            action = button('jump-plan', name);
            action.onclick = () => {
              section.tabIndex = -1;
              section.scrollIntoView({ block: 'start' });
              section.focus({ preventScroll: true });
            };
          }
        } else if (card && /^[\w-]+ eğitimine başla$/iu.test(name) && card.querySelector('li')) {
          // Starting a new AI lesson requires a session. Provide the existing
          // lesson outline as a prompt without sending anything or pretending to chat.
          const id = name.split(' ')[0];
          const copyLabel = id + tr(' eğitim isteğini kopyala', ' · Copy lesson prompt');
          action = button('lesson', copyLabel, 'copy');
          action.append(copyLabel);
          action.onclick = () => {
            const outline = Array.from(card.querySelectorAll('h1,h2,h3,p,li')).filter(node =>
              !node.parentElement.closest('li')).map(label).filter(Boolean);
            copyLocal([name, ...outline].join('\n'));
          };
        }
        if (action) {
          action.className = 'card-action';
          el.replaceWith(action);
        }
      }
    }

    async function copyLocal(text) {
      try {
        await navigator.clipboard.writeText(text);
        notify(tr('Kopyalandı', 'Copied'));
      } catch {
        const dialog = make('dialog', 'copy-dialog');
        const area = make('textarea');
        const close = button('close', tr('Kapat', 'Close'), 'close');
        close.onclick = () => dialog.close();
        dialog.onclose = () => dialog.remove();
        area.readOnly = true;
        area.value = text;
        dialog.append(close, make('p', '', tr('Kopyalamak için Ctrl+C veya ⌘C kullan.', 'Press Ctrl+C or ⌘C to copy.')), area);
        root.append(dialog);
        dialog.showModal();
        area.select();
      }
    }

    function codeBlock(pre) {
      const code = pre.querySelector('code') || pre;
      const language = (code.className + ' ' + pre.className).match(/(?:language-|lang-)([\w+#-]+)/i)?.[1];
      const block = make('div', 'code');
      pre.before(block);
      const bar = make('div', 'code-bar');
      bar.append(make('strong', '', pre.dataset.appTitle || language || tr('Kod', 'Code')), copyControl(code, true));
      block.append(bar, pre);
      if (!pre.dataset.app) return;
      const source = button('source', tr('Kod', 'Code'));
      source.onclick = () => {
        pre.hidden = !pre.hidden;
        source.setAttribute('aria-expanded', String(!pre.hidden));
      };
      pre.hidden = pre.dataset.collapsed === 'true';
      source.setAttribute('aria-expanded', String(!pre.hidden));
      bar.append(source);
      if (pre.dataset.problem) {
        block.append(make('div', 'info', pre.dataset.problem));
        return;
      }
      if (!launch) {
        block.append(make('div', 'info', tr('Uygulamayı indirdiğin dosyada çalıştırabilirsin.', 'Run this app in the saved file.')));
        return;
      }
      const run = button('run', tr('Çalıştır', 'Run'));
      run.onclick = () => {
        const dialog = make('dialog', 'app-window');
        const toolbar = make('div', 'code-bar');
        const close = button('close', tr('Kapat', 'Close'), 'close');
        const restart = button('restart', tr('Yeniden başlat', 'Restart'));
        const title = bar.firstElementChild.textContent;
        toolbar.append(make('strong', '', title), restart, close);
        dialog.append(toolbar);
        root.append(dialog);
        const start = () => {
          dialog.querySelector('iframe')?.remove();
          const compiled = pre.querySelector('template')?.content.textContent;
          const runtime = compiled && root.querySelector('template[data-runtime=react]')?.content.textContent;
          const tailwind = pre.dataset.tailwind && root.querySelector('template[data-runtime=tailwind]')?.content.textContent;
          const frame = launch(pre.dataset.app, compiled || code.textContent, runtime, tailwind);
          frame.title = title;
          dialog.append(frame);
        };
        close.onclick = () => dialog.close();
        restart.onclick = start;
        dialog.onclose = () => dialog.remove();
        dialog.showModal();
        start();
      };
      bar.append(run);
      block.append(make('div', 'info', tr('Yalnızca güvendiğin kodu çalıştır. Haricî kaynaklar yüklenmez.',
        'Only run code you trust. External resources are blocked.')));
    }

    const zoom = make('dialog', 'zoom');
    const closeZoom = button('close', tr('Kapat', 'Close'), 'close');
    closeZoom.onclick = () => zoom.close();
    zoom.onclick = event => { if (event.target === zoom) zoom.close(); };
    root.append(zoom);
    function enlarge(image) {
      const scope = image.closest('.gallery,[data-export-ui=grid],[data-export-ui=card],.carousel,.msg-content');
      const album = Array.from(scope.querySelectorAll('img:not([data-export-icon])'));
      let selected = album.indexOf(image);
      const prev = button('prev', tr('Önceki görsel', 'Previous image'), 'prev');
      const next = button('next', tr('Sonraki görsel', 'Next image'), 'next');
      const photo = make('img');
      const caption = make('div', 'image-caption');
      zoom.replaceChildren(photo, caption, prev, next, closeZoom);
      function show(i) {
        selected = Math.max(0, Math.min(i, album.length - 1));
        photo.src = album[selected].src;
        photo.alt = album[selected].alt;
        photo.classList.toggle('diagram', album[selected].classList.contains('diagram'));
        caption.textContent = [album.length > 1 ? (selected + 1) + ' / ' + album.length : '', photo.alt].filter(Boolean).join(' · ');
        prev.hidden = selected === 0;
        next.hidden = selected === album.length - 1;
      }
      prev.onclick = () => show(selected - 1);
      next.onclick = () => show(selected + 1);
      zoom.onkeydown = e => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault();
          show(selected + (e.key === 'ArrowRight' ? 1 : -1));
        }
      };
      show(selected);
      zoom.showModal();
      closeZoom.focus();
    }
    messages.forEach((message, index) => {
      restoreWidgets(message, index);
      bindCards(message, tr);
      const content = message.querySelector('.msg-content');
      restoreActions(content);
      content.querySelectorAll('pre').forEach(codeBlock);
      for (const image of content.querySelectorAll('img')) {
        if (image.dataset.exportIcon === 'mono' && /^data:image\/svg\+xml;base64,[a-z\d+/=]+$/i.test(image.src)) {
          const glyph = make('span');
          glyph.dataset.exportIcon = 'mono';
          glyph.style.maskImage = 'url("' + image.src + '")';
          if (image.alt) {
            glyph.setAttribute('role', 'img');
            glyph.setAttribute('aria-label', image.alt);
          }
          image.replaceWith(glyph);
          continue;
        }
        if (image.matches('[data-export-icon]') || image.closest('a[href]')) continue;
        const open = button('zoom', image.alt || tr('Görseli büyüt', 'Enlarge image'));
        image.replaceWith(open);
        open.replaceChildren(image);
        if (image.style.width) {
          open.style.width = image.style.width;
          open.style.flexShrink = '0';
          image.style.width = '100%';
        }
        open.onclick = () => enlarge(image);
      }
      if (!message.matches('.meta')) message.append(copyControl(content, false));
    });

    if (source) {
      const controls = Array.from(main.querySelectorAll('input[type=checkbox],input[type=radio],input[type=range]'));
      if (!controls.length) return;
      const script = document.currentScript;
      const nonce = script.nonce;
      const startup = script.textContent;
      const css = document.getElementById('reader-css').textContent;
      const states = JSON.parse(document.body.dataset.progress || '[]');
      if (Array.isArray(states) && states.length === controls.length && states.every(Number.isFinite)) {
        controls.forEach((control, i) => {
          if (control.type === 'range') control.valueAsNumber = states[i];
          else {
            control.indeterminate = states[i] === -1;
            control.checked = states[i] === 1;
          }
          control.dispatchEvent(new Event('change', { bubbles: true }));
        });
      }
      const save = button('save-progress', tr('İlerlemeyi yeni bir HTML dosyasına kaydet', 'Save progress to a new HTML file'), 'save');
      offline.title = tr('İlerlemeyi saklamak için kaydet simgesini kullan.', 'Use the save button to keep your progress.');
      header.insertBefore(save, search);
      save.onclick = () => {
        const values = controls.map(el => el.type === 'range' ? el.valueAsNumber : el.indeterminate ? -1 : Number(el.checked));
        const file = archiveBlob(source, root.lang, document.title, css, nonce, startup, values);
        const link = make('a');
        link.download = document.title.slice(0, 100) + tr(' - ilerleme.html', ' - progress.html');
        link.href = URL.createObjectURL(file);
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      };
    }
  }

  // Only the downloaded file uses this factory. The preview never executes
  // authored code. A new opaque-origin frame is discarded on close or restart.
  function appLauncher(nonce) {
    return (language, source, runtime, tailwind) => {
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.setAttribute('referrerpolicy', 'no-referrer');
      frame.setAttribute('allow', "camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'");
      const html = language === 'html' ? source : '<div id="root"></div>';
      const doc = new DOMParser().parseFromString(html, 'text/html');
      doc.querySelectorAll('base,meta[http-equiv],link,iframe,object,embed,script[src]').forEach(el => el.remove());
      const policy = doc.createElement('meta');
      policy.httpEquiv = 'Content-Security-Policy';
      policy.content = "default-src 'none'; img-src data: blob:; media-src data: blob:; font-src data:; style-src 'unsafe-inline'; script-src 'nonce-" +
        nonce + "'; base-uri 'none'; form-action 'none'; frame-src 'none'";
      doc.head.prepend(policy);
      const script = text => {
        const el = doc.createElement('script');
        el.setAttribute('nonce', nonce);
        el.textContent = text.replace(/<\/script/gi, '<\\/script');
        return el;
      };
      if (tailwind) policy.after(script(tailwind));
      policy.after(script('window.addEventListener("error",function(e){const p=document.createElement("pre");p.textContent=e.message; (document.body||document.documentElement).append(p)})'));
      for (const el of doc.querySelectorAll('script')) el.setAttribute('nonce', nonce);
      if (language === 'html') {
        // Legacy onclick handlers need a nonce-bearing script under the file CSP.
        let id = 0;
        const handlers = [];
        for (const el of doc.querySelectorAll('*')) {
          for (const attr of Array.from(el.attributes)) {
            if (!/^on[a-z]+$/i.test(attr.name)) continue;
            el.removeAttribute(attr.name);
            if (!el.hasAttribute('data-local-event')) el.setAttribute('data-local-event', String(++id));
            const key = el.getAttribute('data-local-event');
            if (/^\d+$/.test(key)) handlers.push('document.querySelector("[data-local-event=\\"' + key +
              '\\"]").' + attr.name + '=function(event){\n' + attr.value + '\n};');
          }
        }
        if (handlers.length) doc.body.append(script(handlers.join('\n')));
      } else {
        if (language === 'react') doc.body.append(script(runtime));
        doc.body.append(script(source));
      }
      frame.srcdoc = '<!doctype html>' + doc.documentElement.outerHTML;
      return frame;
    };
  }

  const styles = `
.reader {
  --bg:#fff; --fg:#151515; --muted:#666; --soft:#f4f4f4; --line:#e6e6e6; --hover:#ebebeb; --link:#1462be;
  color-scheme:light; font:16px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;
  background:var(--bg); color:var(--fg); display:grid; grid-template:58px minmax(0,1fr)/auto minmax(0,1fr);
  width:100%; height:100%; position:relative; isolation:isolate; container-type:inline-size;
}
.reader[data-theme=dark] {
  color-scheme:dark; --bg:#000; --fg:#ececec; --muted:#cdcdcd; --soft:#1c1c1c; --hover:#303030; --line:#404040; --link:#8ac2ff;
}
* {box-sizing:border-box}
[hidden],template {display:none!important}
button,input,summary {font:inherit; color:inherit}
button,summary,input:is([type=checkbox],[type=radio]),[data-export-task-row] {cursor:pointer}
button {border:0;background:transparent;display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:7px;border-radius:9px;line-height:1.3;font-size:13px}
button:hover:not(:disabled) {background:var(--hover)}
button:disabled {opacity:.28;cursor:default}
:focus-visible {outline:2px solid var(--link);outline-offset:2px}
button svg {width:19px;height:19px;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linejoin:round;stroke-linecap:round;flex:none}
header,.code-bar,.controls {display:flex;align-items:center;gap:6px}
header {grid-column:1/-1;padding:0 16px;border-bottom:1px solid var(--line)}
header h1,.code-bar strong {margin:0 auto 0 0;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:600}
header h1 {font-size:16px;padding:0 6px}
.offline {color:var(--muted);font-size:12px;white-space:nowrap;margin-right:6px}
.offline:before {content:"";display:inline-block;border-radius:100%;background:#16a37f;width:7px;height:7px;margin-right:6px}
aside {grid-area:2/1;width:278px;display:flex;flex-direction:column;padding:15px 10px;gap:10px;background:var(--soft);border-right:1px solid var(--line);z-index:2}
aside input {min-width:0;width:100%;border:1px solid var(--line);border-radius:12px;background:var(--bg);font-size:14px;padding:9px 12px}
small {font-size:12px;color:var(--muted)}
aside>small {padding:0 9px}
nav {overflow:auto}
nav button {display:block;text-align:left;width:100%;padding:10px;line-height:1.55}
nav span {display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere}
main {grid-area:2/2;overflow:auto;min-width:0;scroll-padding:20px}
.thread {max-width:816px;padding:28px 24px 80px;margin:auto}
.msg-block {margin-bottom:28px;display:flex;flex-direction:column;align-items:flex-start;overflow-wrap:anywhere}
.msg-content {width:100%;max-width:100%;min-width:0}
.user {align-items:flex-end;margin-top:12px}
.user .msg-content {width:fit-content;max-width:80%;background:var(--soft);padding:11px 19px;border-radius:22px}
.msg-block>[data-action=copy] {margin-top:4px;color:var(--muted)}
.msg-block>[data-action=copy] svg {width:16px;height:16px}
.meta {border-bottom:1px solid var(--line);padding-bottom:10px}
.meta p {color:var(--muted);font-size:13px}
.msg-content :is(h1,h2,h3,h4,h5,h6) {line-height:1.35;margin:1.25em 0 .6em;font-weight:650}
.msg-content h1 {font-size:1.48em}.msg-content h2 {font-size:1.3em}.msg-content h3 {font-size:1.12em}
p {margin:.85em 0}
.msg-content :is(h1,h2,h3,h4,p,ol,ul):first-child {margin-top:0}
.msg-content :is(h1,h2,h3,h4,p,ol,ul):last-child {margin-bottom:0}
a {color:var(--link);text-underline-offset:3px}
blockquote {margin:1em 0;padding:0 1em;border-left:3px solid var(--line)}
ul,ol {padding-inline-start:1.65em}li {margin:.32em 0}li::marker {font-weight:600}
hr {border:0;border-top:1px solid var(--line);margin:1.6em 0}
table {display:block;overflow:auto;border-collapse:collapse;margin:1em 0;font-size:.93em}
th,td {border-bottom:1px solid var(--line);padding:9px 14px 9px 0;text-align:start}
[data-export-whitespace] {white-space:pre-wrap}
[data-export-attachment] {display:inline-flex;margin:6px 4px 6px 0;padding:8px 14px;border:1px solid var(--line);border-radius:12px;font-size:14px}
.msg-content img {max-width:100%;height:auto;border-radius:13px}
[data-action=zoom] {display:block;max-width:100%;padding:0;cursor:zoom-in}
[data-action=zoom] img {display:block}
.code,details,.carousel,.tabs {border-radius:15px;border:1px solid var(--line);margin:14px 0;overflow:hidden}
.code,code {background:var(--soft)}
pre,code {font:14px/1.6 ui-monospace,SFMono-Regular,Consolas,monospace}
:not(pre)>code {padding:.12em .32em;border-radius:5px;font-size:.89em}
pre {margin:0;padding:15px 17px;white-space:pre;overflow:auto}
.code-bar {font-size:13px;padding:7px 12px 7px 16px;border-bottom:1px solid var(--line)}
.code-bar svg {width:15px;height:15px}
.code-bar [data-action=run] {color:var(--bg);background:var(--fg);padding:7px 14px;border-radius:18px}
.code-bar [data-action=run]:hover {background:var(--fg);opacity:.85}
.info {padding:9px 16px;color:var(--muted);font-size:13px}
.tok-kw {color:light-dark(#7723af,#d8a4ff)}.tok-str {color:light-dark(#086841,#88dfa7)}
.tok-num {color:light-dark(#b24809,#ffb987)}.tok-com {color:var(--muted);font-style:italic}
details {padding:12px 16px}summary {font-weight:600}details[open] summary {margin-bottom:10px}
section[data-export-slide],section[data-export-panel] {padding:18px}
.carousel>[data-export-slide] {touch-action:pan-y pinch-zoom}
.carousel.dragging {user-select:none;cursor:grabbing}
.controls {padding:8px;overflow-x:auto}
.carousel>.controls {border-top:1px solid var(--line);justify-content:center}
.counter {font-family:inherit;font-size:13px;font-variant-numeric:tabular-nums;text-align:center;color:var(--muted);background:var(--bg);border:1px solid var(--line);border-radius:999px;padding:5px 8px;cursor:pointer}
.controls[role=tablist] {border-bottom:1px solid var(--line)}
[role=tab] {flex:none;padding:9px 16px;font-weight:500;font-size:14px;color:var(--muted)}
[role=tab][aria-selected=true] {background:var(--soft);color:var(--fg);font-weight:600}
[data-export-task-row],[data-export-action],[data-export-progress] {display:block;margin:8px 0}
[data-export-task-row]:has(input[type=checkbox]:checked:not([role=switch])) {color:var(--muted);text-decoration:line-through}
input,progress {accent-color:#119676}
input:is([type=checkbox],[type=radio]) {width:17px;height:17px;margin:0 9px 0 0;vertical-align:-3px}
input[role=switch] {appearance:none;background:#999;border-radius:20px;width:32px;padding:2px}
input[role=switch]:checked {background:#119676}
input[role=switch]:before {content:"";display:block;background:white;width:13px;height:13px;border-radius:50%}
input[role=switch]:checked:before {margin-left:auto}
progress {vertical-align:middle;margin-right:10px;max-width:60%}
[data-export-control=range] {display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:12px;margin:8px 0}
[data-export-control=range] input {width:100%;margin:0;cursor:pointer}
[data-export-control=range] output {font-variant-numeric:tabular-nums;font-size:14px;min-width:3em;text-align:center;padding:3px 10px;background:var(--soft);border-radius:9px}
[data-export-checklist] {display:block;border:1px solid var(--line);border-radius:18px;padding:clamp(12px,3cqw,20px);margin:16px 0;background:var(--bg);line-height:1.45}
[data-export-count] {font-size:14px;font-variant-numeric:tabular-nums;color:var(--muted)}
[data-export-checklist] progress {display:block;appearance:none;width:100%;max-width:none;height:7px;border:none;border-radius:999px;overflow:hidden;background:var(--line);margin:12px 0 6px}
[data-export-checklist] progress::-webkit-progress-bar {background:var(--line)}
[data-export-checklist] progress::-webkit-progress-value {background:#119676;border-radius:999px}
[data-export-checklist] progress::-moz-progress-bar {background:#119676;border-radius:999px}
[data-export-checklist] [data-export-task-row] {display:flex;align-items:center;gap:12px;margin:0;padding:13px 2px}
[data-export-checklist] [data-export-task-row]~[data-export-task-row] {border-top:1px solid var(--line)}
[data-export-checklist] [data-export-task-row] input[type=checkbox] {width:20px;height:20px;margin:0;vertical-align:middle;flex:none}
[data-export-checklist] [data-export-task-row]>:last-child:not(:only-child) {min-width:0;flex:1}
[data-export-checklist] [data-export-task-row]>div:last-child>div:first-child {font-weight:600}
[data-export-checklist] [data-export-task-row]>div:last-child>div+div {font-size:14px;color:var(--muted);margin-top:2px}
button[data-export-reset] {display:flex;max-width:100%;margin:12px auto 0;padding:9px 18px;border:1px solid var(--line);border-radius:999px;font-size:14px;font-weight:500}
[data-action=bottom],.notice:not(:empty) {position:absolute;bottom:18px;left:50%;transform:translateX(-50%);background:var(--bg);border:1px solid var(--line);border-radius:22px;box-shadow:0 3px 14px #0001}
.notice:not(:empty) {padding:8px 16px;font-size:14px;z-index:3;background:var(--fg);color:var(--bg)}
[data-action=bottom] {left:auto;right:max(16px,calc((100% - 930px)/2));transform:none}
dialog {border:1px solid var(--line);border-radius:18px;color:var(--fg);background:var(--bg);padding:0;max-width:96vw;max-height:94vh}
dialog::backdrop {background:rgba(0,0,0,.68)}
.zoom img {display:block;max-height:88vh;max-width:94vw}
.zoom button[data-action=close] {position:absolute;top:10px;right:10px;background:var(--bg);border:1px solid var(--line)}
.zoom {max-height:94vh;position:fixed}
.zoom .image-caption {padding:12px 18px;text-align:center;font-size:14px}
.zoom .image-caption:empty {display:none}
.gallery,.rail {position:relative;min-width:0;max-width:100%}
.gallery {margin:14px 0}
.rail {display:flex;overflow-x:auto;gap:12px;scroll-snap-type:x mandatory;scrollbar-width:none;overscroll-behavior-x:contain}
.rail::-webkit-scrollbar {display:none}
.rail.dragging {cursor:grabbing;user-select:none;scroll-snap-type:none}
.rail>[data-export-slide] {flex:0 0 min(88%,var(--tile-width,265px));padding:0;scroll-snap-align:start;min-width:0}
.rail>[data-export-slide]>[data-export-ui=card] {margin:0;height:100%}
.rail [data-action=zoom] {width:100%}
:is(.gallery,.zoom)>button:is([data-action=prev],[data-action=next]) {position:absolute;top:50%;transform:translateY(-50%);border-radius:50%;box-shadow:0 1px 8px #0003;border:1px solid var(--line);background:var(--bg);color:var(--fg)}
:is(.gallery,.zoom)>[data-action=prev] {left:8px}
:is(.gallery,.zoom)>[data-action=next] {right:8px}
[data-export-ui] {max-width:100%;min-width:0}
[data-export-ui=card] {display:flex;flex-direction:column;gap:12px;margin:18px 0;padding:16px;background:var(--soft);border:1px solid var(--line);border-radius:18px;font-size:15px;line-height:1.45}
[data-export-ui=card] :is(p,h1,h2,h3,h4,figure),[data-export-ui=grid]>[data-export-ui=card],[data-export-ui=card] [data-export-ui=card] {margin:0}
[data-export-ui=card] :is([data-export-ui=caption],[data-export-count]) {display:block;color:var(--muted);font-size:14px}
[data-export-ui=row] {display:flex;align-items:center;gap:10px}
[data-export-ui=row]>:last-child:is([data-export-count],[data-export-ui=caption]) {margin-inline-start:auto}
[data-export-ui=box] {display:flex;flex-direction:column}
[data-export-ui=divider] {display:block;height:1px;flex-shrink:0;background:var(--line)}
[data-export-ui=grid],[data-columns] {display:grid;grid-template-columns:repeat(var(--columns,2),minmax(0,1fr));gap:10px}
[data-export-ui=grid]>* {min-width:0}
[data-export-ui=grid]>[data-export-ui=box]:not([data-surface]) {background:var(--soft);border-radius:12px;padding:12px}
[data-export-ui=table] table {display:table;width:100%;margin:0}
[data-export-ui=table] {overflow-x:auto;margin:16px 0}
[data-export-ui=badge] {display:inline-flex;align-items:center;padding:2px 8px;line-height:1.4;border-radius:999px;background:var(--hover);font-size:13px}
[data-export-track] {display:block!important;width:100%!important}
[data-export-ui=card] img,[data-export-ui=grid] img {display:block}
[data-action=zoom] {max-width:100%;min-width:0}
[data-export-icon] {display:inline-block;flex:none;vertical-align:middle;max-width:100%;object-fit:contain}
.msg-content img[data-export-icon] {border-radius:0}
[data-export-icon=mono] {mask:center/contain no-repeat;background:currentColor;width:1.2em;height:1.2em}
[data-export-ui=box]:has(>[data-export-icon]:only-child) {align-items:center;justify-content:center}
[data-export-checklist][data-export-ui=card] [data-export-task-row] {border:0;padding:0;min-height:27px;gap:10px}
[data-export-checklist] [data-export-task-row]>div:empty {display:none}
[data-export-checklist] input[type=checkbox]:not([role=switch]) {appearance:none;border:1.5px solid color-mix(in srgb,var(--fg) 40%,transparent);border-radius:50%;background:transparent}
[data-export-checklist] input[type=checkbox]:checked {background:var(--fg);border-color:var(--fg);color:var(--bg)}
[data-export-checklist] input[type=checkbox]:checked:before {content:'';display:block;width:5px;height:10px;border:solid var(--bg);border-width:0 2px 2px 0;transform:translate(6px,2px) rotate(45deg)}
[data-export-checklist] [data-export-progress] {margin:0}
[data-export-checklist] progress {margin:0;height:8px;background:var(--hover)}
[data-export-checklist] progress::-webkit-progress-bar {background:var(--hover)}
[data-export-checklist] [data-export-reset] {margin:0;width:100%}
details[data-export-topic] {margin:0;padding:0;border:none;border-radius:0;overflow:visible}
details[data-export-topic] summary {display:flex;flex-direction:column;position:relative;list-style:none;gap:3px;padding:1px 28px 1px 0}
details[data-export-topic] summary::-webkit-details-marker {display:none}
details[data-export-topic] summary:after {content:'';width:7px;height:7px;position:absolute;right:5px;top:40%;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:rotate(45deg)}
details[data-export-topic][open] summary:after {transform:rotate(225deg)}
details[data-export-topic][open] summary {margin-bottom:4px}
details[data-export-topic] [data-export-subcount] {font-size:14px;color:var(--muted)}
details[data-export-topic] [data-export-task-row]+[data-export-task-row] {margin-top:7px}
[data-surface] {background:var(--hover)}
[data-edge] {border:1px solid var(--line)}
.reader.source-colors [data-surface],.reader [data-bar][data-surface] {background-color:var(--source-surface)}
.reader.source-colors [data-ink] {color:var(--source-ink)}
.reader.source-colors [data-edge] {border-color:var(--source-edge)}
@container(max-width:640px) {[data-columns]:not([data-columns="1"],[data-columns="2"],[data-columns="3"]) {--columns:2!important}}
@container(max-width:480px) {[data-columns="3"]:has([data-export-ui=card]) {--columns:1!important}}
.app-window[open] {width:1200px;height:90vh;display:flex;flex-direction:column}
iframe {display:block;width:100%;flex:1;min-height:0;border:0;background:#fff;color-scheme:light}
@container(max-width:820px) {aside {position:absolute;inset:0 auto 0 0;width:min(310px,95cqw);box-shadow:0 8px 14px #0002}}
@container(max-width:540px) {header {padding:0 8px;gap:1px}.offline {font-size:0}.thread {padding:16px}.user .msg-content {max-width:90%}.code-bar {gap:2px}}

.thread,.msg-block,.msg-content {min-width:0}
.msg-content [data-export-ui=grid]>[data-export-ui=group]>[data-export-ui=card]:only-child {margin:0;flex:1;min-width:0}
.msg-content [data-export-ui=card] :is(ol,ul) {margin:0}
[data-export-ui=label] p+p {margin:.12em 0}
.msg-content [data-export-ui=badge] {display:inline-flex!important;gap:4px;max-width:100%;width:fit-content;line-height:1.3!important;vertical-align:middle;align-self:flex-start;flex-wrap:wrap}
.source-icon {display:block;width:12px;height:12px;border:1px solid currentColor;border-radius:50%;opacity:.7;position:relative}
.source-icon:after {content:'';position:absolute;inset:0 2px;border-inline:1px solid currentColor;border-radius:50%}
.segmented {gap:0!important;overflow:hidden;border-radius:8px}
.segmented>[data-surface] {background:var(--source-surface);border-radius:0!important}
.media-row {gap:16px;align-items:flex-start}
.media-row>.thumbnail {max-width:32%;align-self:flex-start;overflow:hidden}
.media-row>.thumbnail :is([data-export-ui=image],[data-action=zoom],img) {display:block!important;width:100%!important;height:100%!important}
.media-row>.thumbnail img {object-fit:contain!important}
.media-row>:not(.thumbnail) {min-width:0}
.msg-content [data-export-ui=row]>[data-export-ui=spacer] {min-width:0}
[data-export-ui=row]>[data-export-icon] {flex-shrink:0}
.reader[data-original-theme=dark] .diagram {background:#1b1b1b;color-scheme:dark}
.reader[data-original-theme=light] .diagram {background:white;color-scheme:light}
.zoom img.diagram {width:min(94vw,1180px);height:auto;max-height:84vh;object-fit:contain}
.msg-content table {font-size:14px}
.msg-content th,.msg-content td {vertical-align:top}
.msg-content :is(th,td) p {margin:0}
[data-export-ui=table] table {overflow-wrap:normal;word-break:normal}
[data-export-ui=table] {min-width:0;overscroll-behavior-x:contain}
[data-export-ui=table] th {white-space:nowrap}
[data-export-ui=table] tr:hover {background:color-mix(in srgb,var(--fg) 4%,transparent)}
.msg-content .bound-task,.msg-content label[data-export-task-row]:has(>input[type=checkbox]) {display:flex;gap:10px;align-items:center;line-height:1.45;margin:0;min-height:30px;cursor:pointer}
.msg-content label[data-export-task-row]>input[type=checkbox] {flex:none;margin:0;width:19px;height:19px}
.msg-content .bound-task:hover {background:color-mix(in srgb,var(--fg) 5%,transparent);border-radius:6px}
.msg-content .bound-range {display:block;margin:0}
.msg-content .bound-range [data-export-control=range] {margin:0}
.bound-range input {height:24px}
.range-ticks {position:relative;height:1.4em;margin-inline:7px calc(3em + 16px);color:var(--muted);font-size:13px;font-variant-numeric:tabular-nums}
.range-ticks>span {position:absolute;top:0;white-space:nowrap;width:max-content}
[data-score-state=fail] {--source-surface:rgba(232,77,64,.12)!important;--source-edge:rgba(232,77,64,.4)!important}
[data-score-state=pass] {--source-surface:rgba(22,163,74,.12)!important}
.msg-content .card-action {display:flex;align-items:center;justify-content:center;width:100%;min-height:38px;margin-block:8px;padding:8px 14px;font-size:14px;line-height:1.4;font-weight:500;color:var(--fg);background:var(--soft);border:1px solid var(--line);border-radius:24px;text-decoration:none;text-align:center}
.msg-content .card-action:hover {background:var(--hover)}
.copy-dialog {padding:16px;width:min(640px,92vw)}
.copy-dialog button {float:right}
.copy-dialog textarea {width:100%;min-height:260px;resize:vertical;padding:12px;font:inherit}
@container(max-width:580px) {
  .msg-content [data-export-ui=table] table {width:max-content;min-width:100%}
  .msg-content :is(th,td) {max-width:235px;overflow-wrap:anywhere}
  .msg-content [data-export-ui=card] {padding:12px!important}
  .msg-content [data-export-ui=grid] {column-gap:8px!important}
  .media-row {gap:11px}
  .media-row>.thumbnail {max-width:27%}
  .msg-content [data-export-ui=row] {column-gap:7px}
  .msg-content [data-export-ui=title] {overflow-wrap:break-word}
  .msg-content [data-columns="3"]>*>[data-export-ui=title] {font-size:20px!important}
}
@media print { .reader,main {display:block;height:auto;overflow:visible;container-type:normal}aside,button:not([data-action=zoom]),.controls,.notice,.offline {display:none!important} }
`;

  globalThis.previewInteractiveHtml = function (host, data, appName, options) {
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = styles;
    const root = transcript(data, appName, options);
    shadow.append(style, root);
    enableReader(root, null, CardBindings);
  };

  function archiveBlob(markup, lang, title, css, nonce, start, progress = []) {
    const safeTitle = title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const csp = "default-src 'none'; img-src data: blob:; font-src data:; media-src data: blob:; style-src 'unsafe-inline'; " +
      "script-src 'nonce-" + nonce + "'; frame-src about:; base-uri 'none'; form-action 'none'; object-src 'none'";
    return new Blob([
      '<!doctype html><html lang="' + lang + '"><head><meta charset="utf-8">',
      '<meta http-equiv="Content-Security-Policy" content="' + csp + '">',
      '<meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width,initial-scale=1">',
      '<title>' + safeTitle + '</title><style>html,body{height:100%;margin:0}</style><style id="reader-css">', css,
      '</style></head><body data-progress="' + JSON.stringify(progress) + '">',
      markup, '<script nonce="' + nonce + '">', start, '</scr' + 'ipt></body></html>',
    ], { type: 'text/html;charset=utf-8' });
  }

  globalThis.exportInteractiveHtml = function (data, appName, options) {
    const root = transcript(data, appName, options);
    const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
    const start = '(' + enableReader.toString() + ')(document.querySelector(".reader"),(' +
      appLauncher.toString() + ')(document.currentScript.nonce),' + CardBindings.toString() + ',' + archiveBlob.toString() + ');';
    return archiveBlob(root.outerHTML, root.lang, root.querySelector('h1').textContent, styles, nonce, start);
  };
})();
