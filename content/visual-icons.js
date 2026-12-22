/** Copy the drawing, without retaining the host page's SVG, styles or scripts. */
(function () {
  if (globalThis.ChatGPTVisualIcons) return;
  const ns = 'http://www.w3.org/2000/svg';
  const shapes = 'path circle ellipse rect line polygon polyline text tspan'.split(' ');
  const elements = new Set([...shapes, 'svg', 'g', 'use', 'symbol', 'linearGradient', 'radialGradient',
    'stop', 'clipPath', 'mask', 'marker']);
  const geometry = new Set(('x y x1 y1 x2 y2 cx cy r rx ry fx fy fr width height dx dy points offset ' +
    'pathLength viewBox refX refY markerWidth markerHeight rotate textLength').split(' '));
  const tokens = new Set(('gradientUnits spreadMethod clipPathUnits maskUnits maskContentUnits ' +
    'markerUnits orient preserveAspectRatio').split(' '));
  const paint = ['fill', 'stroke'];
  const presentation = [...paint, 'color', 'opacity', 'fill-opacity', 'fill-rule', 'stroke-opacity',
    'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset',
    'stroke-miterlimit', 'stop-color', 'stop-opacity', 'clip-rule', 'clip-path', 'mask', 'marker-start', 'marker-mid',
    'marker-end', 'vector-effect', 'font-size', 'font-weight', 'text-anchor', 'dominant-baseline'];
  const numbers = /^[\d+\-.,%\seE]+(?:px|em)?$/;
  const keyword = /^[a-z-]+$/i;
  const color = /^(?:#[a-f\d]{3,8}|(?:rgba?|hsla?|oklab|oklch|lab|lch|color)\([a-z\d+\-.,%/\s]+\))$/i;
  const paintUrl = /^url\(["']?([^"')]+)["']?\)$/;
  const transform = /^(?:(?:translate|scale|rotate|skew[XY]|matrix)\([\d+\-.,\seE]+\)[,\s]*)+$/;

  function dataUrl(drawing) {
    const bytes = new TextEncoder().encode(new XMLSerializer().serializeToString(drawing));
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return 'data:image/svg+xml;base64,' + btoa(binary);
  }

  function render(svg) {
    if (svg?.namespaceURI !== ns || svg.localName !== 'svg') return null;
    const doc = document.implementation.createDocument(ns, 'svg');
    const drawing = doc.documentElement;
    const defs = doc.createElementNS(ns, 'defs');
    const ids = new Map();
    const foreground = getComputedStyle(svg.parentElement || svg).color;
    let monochrome = true;
    let visible = false;
    let budget = 10000;

    // Only resolve local SVG definitions. Never fetch a sprite or include the
    // rest of the sprite sheet. Remap IDs so source IDs cannot escape the page.
    function reference(href, instance) {
      const fragment = href?.match(/#([\w.:-]+)$/);
      if (!fragment || (fragment.index && href.slice(0, fragment.index) !== svg.ownerDocument.URL.split('#')[0])) return null;
      const id = fragment[1];
      if (ids.has(id)) return ids.get(id);
      const target = svg.getRootNode().getElementById?.(id);
      if (target === svg || target?.namespaceURI !== ns || !elements.has(target.localName)) return null;
      if (!svg.contains(target) && !target.closest('symbol,defs')) return null;
      ids.set(id, null); // terminate cyclic references
      const localId = 'v' + ids.size;
      const clone = copy(target, true);
      if (!clone) return null;
      clone.id = localId;
      if (instance && !clone.querySelector('path,circle,ellipse,rect,line,polygon,polyline,text,use') &&
          !shapes.includes(clone.localName)) return null;
      defs.append(clone);
      ids.set(id, clone.id);
      return clone.id;
    }

    function copy(node, definition = false) {
      const tag = node.localName;
      if (node.namespaceURI !== ns || !elements.has(tag) || --budget < 0) return null;
      const out = node === svg ? drawing : doc.createElementNS(ns, tag);
      if (tag === 'use') {
        const href = node.getAttribute('href') || node.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
        const local = reference(href, true);
        if (!local) return null;
        out.setAttribute('href', '#' + local);
      }
      for (const { name, value } of node.attributes) {
        if ((geometry.has(name) && numbers.test(value)) ||
            (tokens.has(name) && /^[a-z\d\s-]+$/i.test(value)) ||
            (name === 'd' && /^[MmZzLlHhVvCcSsQqTtAa\d+\-.,\seE]+$/.test(value)) ||
            ((name === 'transform' || name === 'gradientTransform') && transform.test(value))) {
          out.setAttribute(name, value);
        }
      }
      // Use live presentation values for stylesheet-driven drawings. A symbol's
      // styles are inherited from <use>, not the hidden sprite container.
      const style = (!definition || tag === 'stop') && node.isConnected ? getComputedStyle(node) : null;
      const leaf = shapes.includes(tag) || tag === 'use';
      for (const name of presentation) {
        if (name.startsWith('stop-') && tag !== 'stop') continue;
        const explicit = node.style.getPropertyValue(name) || node.getAttribute(name);
        if (!explicit && !leaf && node !== svg && tag !== 'stop' && name !== 'opacity' && name !== 'clip-path') continue;
        if (!explicit && tag !== 'text' && tag !== 'tspan' && /^(font-|text-|dominant-)/.test(name)) continue;
        const value = (style?.getPropertyValue(name) || explicit || '').trim();
        if (!value) continue;
        const fragment = value.match(paintUrl)?.[1];
        if (fragment) {
          const local = reference(fragment, false);
          if (local) out.setAttribute(name, 'url(#' + local + ')');
          monochrome = false;
        } else if (numbers.test(value) || keyword.test(value) || color.test(value)) {
          if (leaf && paint.includes(name) && !['none', 'currentColor', 'transparent', foreground].includes(value)) monochrome = false;
          if (!explicit && (value === 'none' && !paint.includes(name) || value === '1' && name.endsWith('opacity'))) continue;
          out.setAttribute(name, value);
        }
      }
      if (!definition && leaf) visible = true;
      for (const child of node.childNodes) {
        if (child.nodeType === Node.TEXT_NODE && (tag === 'text' || tag === 'tspan')) {
          out.append(child.data);
        } else if (child.nodeType === Node.ELEMENT_NODE && child.localName !== 'symbol') {
          const result = copy(child, definition);
          if (result) out.append(result);
        }
      }
      return out;
    }

    try {
      copy(svg);
      if (!visible || budget < 0) return null;
      if (defs.childElementCount) drawing.prepend(defs);
      const rect = svg.getBoundingClientRect();
      const box = svg.viewBox.baseVal;
      const width = rect.width || box.width || svg.width.baseVal.value;
      const height = rect.height || box.height || svg.height.baseVal.value;
      if (!(width > 0 && height > 0)) return null;
      drawing.setAttribute('width', width);
      drawing.setAttribute('height', height);
      if (drawing.querySelector('text')) drawing.setAttribute('font-family', 'system-ui, sans-serif');
      const icon = Math.max(width, height) <= 64 || !!svg.closest('[data-d-component="icon"]');
      const image = document.createElement('img');
      image.dataset.exportSvgImage = 'true';
      if (icon) image.dataset.exportIcon = monochrome ? 'mono' : 'color';
      image.alt = svg.getAttribute('aria-label') || svg.querySelector(':scope > title')?.textContent || (icon ? '' : 'Diyagram');
      image.src = dataUrl(drawing);
      return image;
    } catch {
      return null;
    }
  }

  globalThis.ChatGPTVisualIcons = { render };
})();
