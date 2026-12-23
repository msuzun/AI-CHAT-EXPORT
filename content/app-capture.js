/** Collect authored app source as text. Never visit the frame URL or execute its contents. */
(function () {
  if (globalThis.ChatGPTAppCapture) return;

  const shell = [
    '[data-canvas]', '[data-canvas-id]', '[data-canvas-version]', '[data-canvas-type]', '[data-canvas-editor]', '[data-canvas-source]',
    '[data-artifact]', '[data-artifact-id]', '[data-artifact-version]', '[data-artifact-type]', '[data-artifact-source]',
    '[data-canvas-language]', '[data-artifact-language]', '[data-textdoc-id]', '[data-code-editor]',
    '[data-code-editor-version]', '[data-code-editor-language]', '[data-testid="code-editor"]',
    '[data-testid="canvas"]', '[data-testid="artifact"]', '[data-testid^="canvas-"]', '[data-testid^="artifact-"]',
    '[aria-label="Canvas" i]', 'iframe[title^="Canvas" i]', 'iframe[aria-label^="Canvas" i]',
  ].join(',');
  const app = '[data-mcp-app-id],[data-testid="mcp-app"],[data-testid="app-preview"],[data-testid="code-preview"]';
  const scope = shell + ',' + app;
  const sourceNodes = [
    '[data-canvas-source]', '[data-artifact-source]', '[data-code-source]', '[data-source-code]',
    '.cm-content', 'pre code', 'pre', 'code[class*="language-"]', '[data-code-editor]', '[data-canvas-editor]',
    '[data-testid="canvas-editor"]', '[data-testid="artifact-editor"]', '[data-testid="code-editor"]',
  ].join(',');
  const ignored = [
    'script', 'style', 'template', 'nav', 'form', 'textarea', 'input', '#prompt-textarea', '[data-testid*="composer"]',
    '[contenteditable="true"]:not(.cm-content)', '[role="textbox"]:not(.cm-content)',
    '[hidden]', '[inert]', '[aria-hidden="true"]', '[data-state="inactive"]', '[data-transcript-hidden="true"]',
    '[data-turn-response]:not([data-turn-response="answer"])', '[data-accepted-prompt-id]',
    '[data-turn="user"]', '[data-message-author-role="user"]', '[data-testid="user-message"]',
  ].join(',');
  const conversation = [
    '[data-thread-find-target="conversation"]', '[data-turn-transcript]', '[data-message-author-role]', '[data-turn]',
    '[data-turn-response]', '[data-testid^="conversation-turn-"]', '[data-role="assistant"]', '[data-response-body]',
  ].join(',');
  const validText = text => text?.trim() && !/^\s*(?:https?:|blob:|data:|file:|\/\/[\w.-]+\.[a-z]+\/)/i.test(text);

  function titleFor(node, container, language) {
    for (const el of [container, node]) {
      for (const key of ['data-canvas-title', 'data-artifact-title', 'data-title', 'title', 'aria-label']) {
        const title = el.getAttribute(key)?.trim();
        if (title && !/(?:https?:\/\/|blob:|data:|token=)/i.test(title)) return title.slice(0, 160);
      }
    }
    return { html: 'HTML', react: 'React', javascript: 'JavaScript' }[language] || 'Canvas';
  }

  function languageOf(node, container, text) {
    const hints = [];
    for (let el = node; el; el = el.parentElement) {
      for (const attr of ['data-language', 'data-lang', 'data-code-language', 'data-canvas-type', 'data-artifact-type',
        'data-code-editor-language', 'data-canvas-language', 'data-artifact-language', 'data-content-type', 'data-mime-type', 'class']) {
        const hint = el.getAttribute(attr);
        if (hint) hints.push(hint);
      }
      if (el === container) break;
    }
    const hint = hints.join(' ');
    if (/\bhtml\b/i.test(hint) || /^\s*(?:<!doctype\s+html|<html\b)/i.test(text)) return 'html';
    if (/^\s*<[a-z][\w-]*[\s>]/i.test(text) && !/\b(?:jsx|tsx|react)\b/i.test(hint)) return 'html';
    if (/\b(?:jsx|tsx|react)\b/i.test(hint) || /\b(?:React(?:DOM)?\.|from\s*['"]react['"]|export\s+default\s+function\s+\w+[\s\S]*?<\w)/.test(text)) return 'react';
    if (/\b(?:js|javascript|ecmascript)\b/i.test(hint) || /\b(?:document|window)\.\w+/.test(text)) return 'javascript';
    return '';
  }

  function editorSource(node) {
    for (const key of ['data-canvas-source', 'data-artifact-source', 'data-code-source', 'data-source-code']) {
      const value = node.getAttribute(key);
      if (value && value !== 'true') return value;
    }
    if (node.querySelector('script,style,form,textarea,input,button')) return '';
    if (node.matches('.cm-content')) {
      // CodeMirror can keep entire ranges offscreen. A gap is not source code.
      if (node.querySelector('.cm-gap,.cm-foldPlaceholder,[data-folded="true"]')) return '';
      const lines = Array.from(node.querySelectorAll(':scope > .cm-line'));
      if (lines.length) return lines.map(line => line.textContent).join('\n');
    }
    // Never concatenate an editor's host UI, controls or unrelated script text.
    if (node.matches('pre,code,.cm-content')) return node.textContent;
    return node.childElementCount ? '' : node.textContent;
  }

  function inlineHtml(frame) {
    if (frame.hasAttribute('srcdoc')) return frame.getAttribute('srcdoc');
    const url = frame.getAttribute('src')?.trim();
    const header = url?.match(/^data:text\/html(?:;[^,]*)?,/i);
    if (!header) return '';
    try {
      const payload = decodeURIComponent(url.slice(header[0].length).replace(/%(?![0-9a-f]{2})/gi, '%25'));
      if (!/;base64,/i.test(header[0])) return payload;
      return new TextDecoder().decode(Uint8Array.from(atob(payload), c => c.charCodeAt(0)));
    } catch (_) { return ''; }
  }

  function collect(root, outsideConversation, isActive) {
    const result = [];
    const seen = new Set();
    const selector = scope + ',iframe';
    const candidates = root.matches?.(selector) ? [root] : root.querySelectorAll(selector);
    for (const container of candidates) {
      if ((isActive && !isActive(container)) || container.closest(ignored) || (outsideConversation && container.closest(conversation))) continue;
      if (container !== root && root.contains(container.parentElement?.closest(scope))) continue;
      const marked = container.matches(scope);
      if (outsideConversation && !marked) continue;

      let unavailable = false;
      let captured = false;
      function add(node, language, source) {
        captured = true;
        if (seen.has(source)) return;
        seen.add(source);
        result.push({ title: titleFor(node, container, language), language, source });
      }

      // A Canvas may show both its source editor and a generated preview. Prefer the editor.
      if (container.matches(shell)) {
        const sources = Array.from(container.querySelectorAll(sourceNodes));
        if (container.matches(sourceNodes)) sources.unshift(container);
        for (const node of sources) {
          if (node.closest(ignored) || (node.matches('pre') && node.querySelector('code'))) continue;
          const source = editorSource(node);
          const language = languageOf(node, container, source);
          if (language && validText(source)) {
            add(node, language, source);
            break;
          }
          if (language || node.matches('.cm-content')) unavailable = true;
        }
      }
      if (captured) continue;
      const frames = container.matches('iframe') ? [container] : container.querySelectorAll('iframe');
      for (const frame of frames) {
        const hint = ['title', 'aria-label', 'data-testid'].map(key => frame.getAttribute(key)).join(' ');
        if (frame.closest(ignored) || frame.matches('[width="0"],[width="1"],[height="0"],[height="1"]') ||
            /\b(?:youtube|vimeo|video|player|captcha|tracker|analytics|pixel|advertisement)\b/i.test(hint)) continue;
        const source = inlineHtml(frame);
        const appFrame = marked || /\b(?:canvas|artifact|app|application|html|code)[- ]?(?:preview|sandbox|frame)?\b/i.test(hint);
        const localPage = /<(?:html|body|main|section|article|canvas|svg|button|input|div|h[1-6]|p|table|form)\b/i.test(source) &&
          !/<(?:video|audio|iframe|embed)\b/i.test(source);
        if (validText(source) && (appFrame || localPage)) {
          add(frame, 'html', source);
        } else if (appFrame) {
          unavailable = true;
        }
      }
      if (!captured && (unavailable || container.matches(app) || languageOf(container, container, ''))) {
        result.push({ title: titleFor(container, container), unavailable: true });
      }
    }
    return result;
  }

  globalThis.ChatGPTAppCapture = {
    within: node => collect(node, false),
    openCanvas: isActive => collect(document, true, isActive),
  };
})();
