/** Translate ChatGPT's declarative cards into a small, portable set of layout hints.
 * Never copy host CSS rules, selectors, scripts, or stylesheet URLs into an archive. */
(function () {
  if (globalThis.ChatGPTPresentation) return;
  const selector = '[data-d-component], [data-dil-source-message-id], [data-client-defined-widget], [data-d-direction]';
  const components = new Set(('card row box grid divider caption title text label badge image icon button pressable ' +
    'heading column list table spacer checklist').split(' '));

  // An image can declare width:100% but be constrained by flex-basis or
  // max-width on the live page. Replaying 100% as a non-shrinking column
  // leaves no space for the adjacent description.
  function thumbnailWidth(element, style) {
    const row = element.parentElement;
    if (!row?.matches('[data-d-component=row]') || row.childElementCount !== 2 ||
        element.textContent.trim() || !(element.matches('img') || element.querySelector('img'))) return;
    const sibling = element.nextElementSibling || element.previousElementSibling;
    if (!sibling.textContent.trim()) return;
    const width = parseFloat(style.width);
    if (style.width.endsWith('px') && width > 0 && width <= row.clientWidth * 0.65) return style.width;
    // A collapsed panel has no measured width. Infer a compact footprint
    // only for fixed-height thumbnails, never a full-width photo or banner.
    const height = parseFloat(style.height);
    if (style.height.endsWith('px') && height > 0 && height <= 200) {
      const img = element.matches('img') ? element : element.querySelector('img');
      const ratio = getComputedStyle(img).objectFit === 'cover' ? 4 / 3 : 1;
      return height * ratio + 'px';
    }
  }

  function measure(element, copy) {
    const native = element.getAttribute('data-d-component');
    const component = components.has(native) ? native : element.matches('img') ? 'photo' :
      element.matches('[data-dil-source-message-id]') ? 'document' : 'group';
    const style = getComputedStyle(element);
    const hint = {};
    copy.dataset.exportUi = component;
    const px = (name, value, limit = 96) => {
      if (!/^\d+(?:\.\d+)?px$/.test(value)) return;
      const n = Math.min(limit, parseFloat(value));
      if (n > 0) hint[name] = +n.toFixed(2);
    };
    const shaped = /^(card|row|box|column|grid|pressable|image|badge|spacer|checklist|group)$/.test(component);
    const color = (name, value) => {
      if (value && value !== 'rgba(0, 0, 0, 0)' && /^rgba?\([\d., ]+\)$/.test(value)) hint[name] = value;
    };
    const isImage = component === 'photo' || component === 'image';
    const direction = element.dataset.dDirection;
    if (shaped) {
      // Image wrappers often use grid to overlap the image and controls.
      // The reader supplies its own zoom button in place of those controls.
      if (component === 'grid' || (style.display.includes('grid') && component !== 'image')) {
        const declared = element.style.gridTemplateColumns.match(/repeat\(\s*(\d+)\s*,/);
        const columns = +declared?.[1] || style.gridTemplateColumns.match(/[\d.]+px/g)?.length;
        if (columns) hint.columns = Math.min(12, columns);
      } else if (component !== 'badge' && (direction || style.display.includes('flex'))) {
        hint.direction = direction === 'row' || !direction && style.flexDirection === 'row' ? 'row' : 'column';
        if (style.flexWrap === 'wrap') hint.wrap = true;
      }
      px('x', style.columnGap);
      px('y', style.rowGap);
      if (style.flexGrow !== '0') hint.grow = true;
      if (element.dataset.dAlign || style.alignItems !== 'normal') hint.align = element.dataset.dAlign || style.alignItems;
      if (element.dataset.dJustify || style.justifyContent !== 'normal') hint.justify = element.dataset.dJustify || style.justifyContent;
      if (element.matches('[data-d-clip=true]')) hint.clip = true;
      if (!element.matches('button')) {
        for (const side of ['Top','Bottom','Left','Right']) px('pad' + side, style['padding' + side]);
      }
    }
    if (shaped || isImage) {
      color('surface', style.backgroundColor);
      if (parseFloat(style.borderTopWidth) && !element.matches('button')) color('edge', style.borderTopColor);
      px('radius', style.borderTopLeftRadius, 9999);
      // Keep proportional bar widths as percentages. Do not freeze the rendered
      // width of the conversation or the heights of cards containing text.
      const width = element.style.width;
      const thumbnail = (isImage || component === 'box') && thumbnailWidth(element, style);
      if (thumbnail) px('width', thumbnail, 1024);
      else if (/^\d+(?:\.\d+)?%$/.test(width)) {
        hint.percent = parseFloat(width);
        if (element.matches('[data-d-has-height]') && !element.textContent.trim() &&
            element.parentElement?.matches('[data-d-component=box][data-d-has-height]') &&
            parseFloat(style.height) <= 24) hint.bar = true;
      } else if ((width || element.hasAttribute('data-d-has-width') || isImage) && parseFloat(style.width) <= 1024) {
        if (isImage || !element.textContent.trim() || element.matches('[data-d-has-width]')) px('width', style.width, 1024);
      }
      if (isImage || (!element.textContent.trim() && (element.style.height || element.hasAttribute('data-d-has-height')))) {
        px('height', style.height, 1200);
      }
      if (isImage) {
        hint.fit = style.objectFit === 'cover' ? 'cover' : 'contain';
        if (hint.width && hint.height && hint.width <= 40 && hint.height <= 40 && element.closest(selector) &&
            !element.closest('[data-d-component*=gallery],[data-d-component*=carousel],[data-d-component=image_group]')) {
          copy.dataset.exportIcon = 'color';
        }
        const responsive = hint.percent && !element.style.height && !element.hasAttribute('height') &&
          !element.closest('[data-d-has-height]');
        const measuredWidth = hint.width || (responsive && style.width.endsWith('px') && parseFloat(style.width));
        if (measuredWidth > 120 && hint.height) {
          hint.ratio = +(measuredWidth / hint.height).toFixed(4);
          delete hint.height;
        }
      }
    }
    if (native && !isImage && component !== 'divider') {
      if (/^(caption|text|title|heading|label|badge)$/.test(component) || element.style.color) {
        color('ink', style.color);
        px('font', style.fontSize, 64);
        px('line', style.lineHeight, 96);
        hint.weight = element.dataset.dWeight || style.fontWeight;
      }
      if (/^(center|right|end|justify)$/.test(style.textAlign)) hint.text = style.textAlign;
      if (!element.closest('[data-d-component=card],[data-d-component=grid],[data-d-component=row],[data-d-component=box]')) {
        px('before', style.marginTop);
        px('after', style.marginBottom);
      }
    }
    if (Object.keys(hint).length) copy.dataset.exportLayout = JSON.stringify(hint);
  }

  function capture(copies) {
    for (const [source, copy] of copies) {
      if (!source.matches(selector + ',img') || source.closest('svg,nav,aside,form,[role=toolbar]')) continue;
      measure(source, copy);
    }
  }
  globalThis.ChatGPTPresentation = { selector, capture };
})();
