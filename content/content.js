(function () {
  if (globalThis.__chatgptExportLoaded) return;
  globalThis.__chatgptExportLoaded = true;
  // Each export has an independent lifetime and shares in-flight media reads.
  const mediaBySignal = new WeakMap();
  async function mapLimit(items, limit, read) {
    const output = new Array(items.length);
    let next = 0;
    async function worker() {
      while (next < items.length) {
        const i = next++;
        output[i] = await read(items[i], i);
      }
    }
    await Promise.all(Array.from({ length: Math.min(items.length, limit) }, worker));
    return output;
  }

  const historyNodeIds = new WeakMap();
  let historyNodeSequence = 0;
  function imageToBase64(url, signal) {
    if (!url) return '';
    if (/^data:/i.test(url)) {
      const parts = url.match(/^data:image\/(png|jpe?g|gif|webp|avif|svg\+xml)(?:;charset=[^;,]+)?(;base64)?,([\s\S]+)$/i);
      if (!parts) return '';
      try {
        const bytes = parts[2] ? parts[3].replace(/\s/g, '') : btoa(unescape(encodeURIComponent(decodeURIComponent(parts[3]))));
        return 'data:image/' + parts[1] + ';base64,' + bytes;
      } catch { return ''; }
    }
    if (!mediaBySignal.has(signal)) mediaBySignal.set(signal, new Map());
    const cache = mediaBySignal.get(signal);
    if (!cache.has(url)) cache.set(url, fetchImage(url, signal));
    return cache.get(url);
  }

  async function fetchImage(url, signal) {
    try {
      const res = await fetch(url, { mode: 'cors', credentials: 'include', signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      if (!blob.type.startsWith('image/')) throw new Error('Gorsel olmayan medya');
      return await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = reject;
        r.readAsDataURL(blob);
      });
    } catch {
      if (signal.aborted) return '';
      try {
        const response = await Ext.runtime.sendMessage({ action: 'FETCH_MEDIA_DATA_URL', url });
        if (response?.ok && response.dataUrl?.startsWith('data:image/')) return response.dataUrl;
      } catch (_) {}
      return '';
    }
  }

  async function imageElementToBase64(img, signal) {
    if (!img) return '';
    const srcset = img.dataset.srcset || img.getAttribute('srcset') ||
      img.closest('picture')?.querySelector('source[srcset]')?.getAttribute('srcset') || '';
    // Let the browser resolve picture sources. A lazy loader may still be
    // displaying a 1x1 transparent GIF while its real source is in data-srcset.
    const last = srcset.trim().split(/,\s+(?=\S)/).at(-1).split(/\s+/)[0];
    const tiny = img.naturalWidth <= 1 && /^data:image\//.test(img.currentSrc || img.src);
    const src = (tiny && last) || img.currentSrc || img.getAttribute('src') || img.dataset.src || img.dataset.original || last || img.src;
    if (!src) return '';

    // Prefer an embedded source over a screenshot of the displayed thumbnail.
    const original = img.dataset.original || img.dataset.src || (img.dataset.srcset && last) || src;
    try {
      const dataUrl = await imageToBase64(original, signal);
      if (dataUrl?.startsWith('data:image/')) return dataUrl;
    } catch (_) {}

    try {
      if (!img.complete) {
        await new Promise((resolve) => {
          const done = () => resolve();
          img.addEventListener('load', done, { once: true });
          img.addEventListener('error', done, { once: true });
          setTimeout(done, 2000);
        });
      }
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      if (w > 0 && h > 0) {
        const scale = Math.min(1, 1800 / Math.max(w, h));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const snapshot = canvasElementToDataUrl(canvas);
          if (snapshot) return snapshot;
        }
      }
    } catch (_) {}

    if (src === original) return '';
    try {
      const base64 = await imageToBase64(src, signal);
      if (base64 && base64.startsWith('data:image/')) return await normalizeImageDataUrl(base64);
    } catch (_) {}

    return '';
  }

  function canvasElementToDataUrl(canvas) {
    if (!canvas) return '';
    try {
      if (!canvas.width || !canvas.height) return '';
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const pixels = ctx?.getImageData(0, 0, canvas.width, canvas.height)?.data;
      if (pixels) {
        const pixelCount = canvas.width * canvas.height;
        const step = Math.max(1, Math.floor(pixelCount / 100000));
        let visible = 0;
        for (let pixel = 0; pixel < pixelCount; pixel += step) {
          const i = pixel * 4;
          if (pixels[i + 3] > 16) {
            visible += 1;
            if (visible >= 8) break;
          }
        }
        if (visible < 8) return '';
      }
      return canvas.toDataURL('image/png');
    } catch (_) {
      return '';
    }
  }

  async function normalizeImageDataUrl(dataUrl) {
    return await new Promise((resolve) => {
      const image = new Image();
      const timeout = setTimeout(() => resolve(''), 8000);
      image.onload = () => {
        clearTimeout(timeout);
        try {
          const scale = Math.min(1, 1800 / Math.max(image.naturalWidth, image.naturalHeight));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
          canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
          resolve(canvasElementToDataUrl(canvas));
        } catch (_) {
          resolve('');
        }
      };
      image.onerror = () => { clearTimeout(timeout); resolve(''); };
      image.src = dataUrl;
    });
  }

  function svgElementToDataUrl(svg) {
    try {
      const box = svg.viewBox?.baseVal;
      const width = box?.width || Number.parseFloat(svg.getAttribute('width')) || svg.getBoundingClientRect().width;
      const height = box?.height || Number.parseFloat(svg.getAttribute('height')) || svg.getBoundingClientRect().height;
      if (width < 80 || height < 80) return '';
      const xml = new XMLSerializer().serializeToString(svg);
      return `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(xml)))}`;
    } catch (_) {
      return '';
    }
  }

  function makeMediaPlaceholder(source, fallbackLabel) {
    const span = document.createElement('span');
    span.setAttribute('data-export-attachment', 'true');
    if (source.matches('img')) span.setAttribute('data-export-missing-image', 'true');
    const label =
      source?.getAttribute?.('alt') ||
      source?.getAttribute?.('title') ||
      source?.closest?.('a')?.getAttribute?.('download') ||
      source?.closest?.('a')?.textContent?.trim() ||
      fallbackLabel ||
      'Ek';
    span.textContent = `📎 ${label}`;
    const href = source?.closest?.('a')?.href || source?.getAttribute?.('src') || '';
    if (href && !href.startsWith('blob:') && !href.startsWith('data:')) span.setAttribute('data-export-href', href);
    return span;
  }

  function meaningful(node) {
    return !!node.textContent.trim() || !!node.querySelector('img, picture, video, canvas, math, table, [data-export-interactive]');
  }

  function sanitizeExtractedHtml(html) {
    const div = document.createElement('div');
    div.replaceChildren(DOMPurify.sanitize(html || '', { RETURN_DOM_FRAGMENT: true, FORCE_BODY: true, ADD_TAGS: ['style'] }));
    div.querySelectorAll?.(
      [
        'script',
        'style',
        'iframe',
        'object',
        'embed',
        'link',
        'meta',
        'nav',
        'form',
        '.sr-only',
        'svg',
        '[aria-hidden="true"]',
        '.skeleton, .loading, .spinner, .typing',
        '[data-markdown-copy="exclude"]:not([data-export-interactive],img,[data-export-attachment]):not(:has([data-export-interactive],img,[data-export-attachment]))',
        '[data-state="loading"]',
      ].join(',')
    ).forEach((el) => el.remove());
    div.querySelectorAll?.('input,textarea,select,option').forEach((el) => el.remove());
    div.querySelectorAll?.('button,[role="button"]').forEach((el) => {
      const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
      const hasExportableMedia = !!el.querySelector('img,[data-export-attachment],a[href]');
      const cardAction = el.dataset.exportUi === 'button' && !!text;
      if (!hasExportableMedia && !cardAction && !/\.(pdf|docx?|xlsx?|pptx?|csv|txt|zip)\b/i.test(text)) {
        el.remove();
        return;
      }
      const replacement = document.createElement('span');
      for (const attr of ['data-export-ui', 'data-export-layout']) {
        if (el.hasAttribute(attr)) replacement.setAttribute(attr, el.getAttribute(attr));
      }
      const isAttachment = /\.(pdf|docx?|xlsx?|pptx?|csv|txt|zip|rar|7z)\b/i.test(text) ||
        /attachment|file/i.test(`${el.getAttribute('data-testid') || ''} ${el.getAttribute('aria-label') || ''}`);
      if (isAttachment) replacement.setAttribute('data-export-attachment', 'true');
      while (el.firstChild) replacement.appendChild(el.firstChild);
      el.replaceWith(replacement);
    });
    div.querySelectorAll('*').forEach((el) => {
      const preserveWhitespace = /whitespace-pre/.test(el.className || '') || el.style.whiteSpace.startsWith('pre');
      const classes = (el.getAttribute('class') || '').split(/\s+/).filter((c) => /^(language-|lang-|katex)/.test(c));
      el.removeAttribute('class');
      el.removeAttribute('style');
      el.removeAttribute('hidden');
      if (classes.length) el.className = classes.join(' ');
      if (preserveWhitespace) el.setAttribute('data-export-whitespace', 'true');
      if (el.tagName === 'DETAILS') el.setAttribute('open', '');
      for (const attr of Array.from(el.attributes)) {
        if (/^on/i.test(attr.name)) el.removeAttribute(attr.name);
        if (/^data-(?:(?:canvas|artifact|code)-source|source-code)$/.test(attr.name)) el.removeAttribute(attr.name);
        if (['href','src','xlink:href','action','formaction'].includes(attr.name)) {
          try {
            const url = new URL(attr.value, location.href);
            if (!['https:', 'http:', 'mailto:'].includes(url.protocol) && !(el.tagName === 'IMG' && /^data:image\/(png|jpe?g|webp|gif|avif|svg\+xml)[;,]/i.test(attr.value))) el.removeAttribute(attr.name);
          } catch (_) { el.removeAttribute(attr.name); }
        }
      }
    });
    return meaningful(div) ? div.innerHTML : '';
  }

  const authorSelector = '[data-message-author-role="user"], [data-message-author-role="assistant"]';
  // A live transcript groups a prompt and its answer under the same data-turn-key.
  // Search unit suffixes identify the role, not consecutive conversation indices.
  const promptSelector = [
    '[data-accepted-prompt-id]', '[data-transcript-key^="user-message-"]',
    '[data-chatgpt-search-unit-key$=":user"]', '[data-content-search-unit-key$=":user"]',
    '[data-markdown-text-style="user-message"]',
  ].join(',');
  const answerSelector = [
    '[data-turn-response="answer"]', '[data-local-conversation-final-assistant="true"]',
    '[data-final-response]', '[data-chatgpt-assistant-response]', '[data-response-body]',
    '[data-chatgpt-search-unit-key$=":assistant"]', '[data-content-search-unit-key$=":assistant"]',
    '[data-markdown-text-style="assistant-message"]', '[data-dil-response][data-dil-message-id]',
  ].join(',');
  const transcriptSelector = [promptSelector, answerSelector].join(',');
  const userSelector = promptSelector + ',[data-message-author-role="user"], [data-turn="user"], [data-role="user"], [data-testid="user-message"]';
  const turnSelector = [
    '[data-turn="user"]', '[data-turn="assistant"]', '[data-turn-id]',
    '[data-testid^="conversation-turn-"]:not([data-testid^="conversation-turn-content"])',
  ].join(',');
  const messageSelector = [
    turnSelector, authorSelector, transcriptSelector, '[data-role="user"]', '[data-role="assistant"]',
    '[data-testid="user-message"]', '[data-testid="assistant-message"]', '[data-message-id]',
  ].join(',');

  function transcriptId(block, role) {
    const attributes = role === 'user' ? ['data-accepted-prompt-id'] :
      ['data-response-body', 'data-chatgpt-selection-message-id', 'data-dil-source-message-id', 'data-dil-message-id'];
    for (const attr of [...attributes, 'data-chatgpt-search-message-ids']) {
      const value = (block.getAttribute(attr) || block.querySelector('[' + attr + ']')?.getAttribute(attr))?.trim();
      if (value && value !== 'true') return value.split(/\s+/)[0];
    }
    return role === 'assistant' ? block.getAttribute('data-transcript-key') || '' : '';
  }

  const inactive = '[hidden],[inert],[aria-hidden="true"],[data-transcript-hidden="true"],[data-state="inactive"]';
  function isActive(node) {
    if (node.closest(inactive)) return false;
    // A cached thread can still have data-transcript-hidden="false" inside
    // a hidden route outlet. Off-screen virtualized rows are still valid.
    for (let el = node; el; el = el.parentElement) {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.contentVisibility === 'hidden') return false;
    }
    return true;
  }

  function generatingAnswer() {
    return Array.from(document.querySelectorAll('[data-testid="stop-button"]')).some(isActive);
  }

  function messageId({ id, block, extractionRoot }) {
    return id || block.getAttribute('data-message-id') || extractionRoot.getAttribute('data-message-id') ||
      block.querySelector('[data-message-id]')?.getAttribute('data-message-id') || '';
  }

  // Remember identities only, never message content. React can replace the
  // URL and title before unmounting the old turns, even in the same <main>.
  let lastThread;
  function activeThread(route, positions) {
    const candidates = Array.from(document.querySelectorAll('[data-thread-find-target="conversation"]')).filter(isActive);
    if (!candidates.length) {
      for (const host of document.querySelectorAll('[data-mcp-app-scroll-host]')) {
        if (host.querySelector('[data-turn-transcript="live"]') && isActive(host)) candidates.push(host);
      }
    }
    if (!candidates.length) candidates.push(...Array.from(document.querySelectorAll('main')).filter(isActive));
    if (!candidates.length) candidates.push(document.body);

    let best, mismatch = false;
    for (const root of candidates) {
      const owner = root.closest('[data-conversation-id]')?.dataset.conversationId;
      if (route.id && owner && owner !== route.id) {
        mismatch = true;
        continue;
      }
      let blocks = getMessageBlocks(root);
      if (!blocks.length) continue;
      const ids = blocks.map(messageId);
      const verified = ids.some(id => positions.has(id));
      // During a crossfade both sets of turns may share one root. Known
      // old IDs must not be merged as extra DOM-only replies into the new chat.
      if (lastThread && lastThread.key !== route.key) {
        blocks = blocks.filter((_, i) => !lastThread.ids.has(ids[i]) || positions.has(ids[i]));
        if (!blocks.length) {
          mismatch = true;
          continue;
        }
      }
      if (!verified) {
        if (positions.size && blocks.some(({ block }) =>
          block.matches('[data-accepted-prompt-id],[data-message-id]') || block.querySelector('[data-accepted-prompt-id]'))) {
          mismatch = true;
          continue;
        }
        // On a first switch or an ID-less page the URL can precede all
        // useful identity signals. Only defer a recently changed route.
        if (!(route.id && owner) && Date.now() - changedAt < 1500 &&
            (!lastThread || !ids.some(Boolean))) continue;
      }
      const score = (verified ? 4 : 0) + (owner && owner === route.id ? 2 : 0) +
        (root.closest('[data-transcript-hidden="false"]') ? 1 : 0);
      if (!best || score >= best.score) best = { root, blocks, score };
    }
    return best || { blocks: [], mismatch };
  }

  function getMessageBlocks(root) {
    const excluded = inactive + ', nav, aside, form, [data-turn-response]:not([data-turn-response="answer"])';
    // A turn can be a section, div or article. Take the outer container once so
    // nested role markers and sibling file cards stay part of the same turn.
    const containers = new Set();
    for (const marker of root.querySelectorAll(messageSelector)) {
      const parent = marker.parentElement?.closest(messageSelector);
      if ((parent && root.contains(parent)) || marker.closest(excluded) || !isActive(marker)) continue;
      containers.add(marker.matches(turnSelector + ',' + transcriptSelector) ? marker : marker.closest('article') || marker);
    }
    if (!containers.size) {
      for (const node of root.querySelectorAll('article, [class*="ConversationItem"]')) {
        if (!node.closest(excluded) && !node.parentElement?.closest('article, [class*="ConversationItem"]') && isActive(node)) containers.add(node);
      }
    }
    const blocks = [];
    for (const turn of containers) {
      // Keep the outer message once. The answer, response body and Markdown
      // renderer are usually nested representations of the same message.
      const transcript = turn.matches(transcriptSelector) ? [turn] :
        Array.from(turn.querySelectorAll(transcriptSelector)).filter((el) =>
          !el.closest(excluded) && !turn.contains(el.parentElement.closest(transcriptSelector)));
      const authors = turn.matches(authorSelector) ? [turn] :
        Array.from(turn.querySelectorAll(authorSelector)).filter(el => !el.closest(excluded));
      // Older pages also use the new Markdown renderer inside an author block.
      // Its sibling attachments and the author's message ID must stay together.
      if (transcript.length && (!authors.length || turn.matches(transcriptSelector) || transcript.length > authors.length)) {
        for (const block of transcript) {
          const role = block.matches(promptSelector) ? 'user' : 'assistant';
          blocks.push({ block, extractionRoot: block, turn, role, id: transcriptId(block, role) });
        }
        continue;
      }
      if (authors.length > 1) {
        for (const block of authors) blocks.push({ block, extractionRoot: block, turn });
      } else {
        blocks.push({ block: authors[0] || turn, extractionRoot: turn, turn });
      }
    }
    return blocks;
  }

  function blobToDataUrl(blob, fallbackType) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        if (fallbackType && result.startsWith('data:application/octet-stream')) {
          resolve(result.replace('data:application/octet-stream', `data:${fallbackType}`));
        } else {
          resolve(result);
        }
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  let sessionToken = '';
  async function chatGptFetch(path, signal) {
    const request = () => fetch(path, {
      credentials: 'include', signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
      headers: { Accept: 'application/json', ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}) },
    });
    let response = await request();
    if (response.status === 401 && !sessionToken) {
      const session = await fetch('/api/auth/session', { credentials: 'include', signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) });
      const token = session.ok ? (await session.json()).accessToken : '';
      signal.throwIfAborted();
      sessionToken = token || '';
      if (sessionToken) response = await request();
    }
    return response;
  }

  async function fetchChatGptAsset(assetPointer, mimeType, signal) {
    const rawPointer = String(assetPointer?.url || assetPointer || '').trim();
    if (/^https?:\/\//i.test(rawPointer)) return await imageToBase64(rawPointer, signal);
    const fileId = rawPointer.replace(/^(?:file-service|sediment):\/\//, '').trim();
    if (!fileId || !/^file-[a-z0-9_-]+$/i.test(fileId)) return '';
    const endpoints = [
      `/backend-api/files/${encodeURIComponent(fileId)}/download`,
      `/backend-api/files/${encodeURIComponent(fileId)}`,
    ];
    for (const endpoint of endpoints) {
      try {
        const response = await chatGptFetch(endpoint, signal);
        if (!response.ok) continue;
        const contentType = response.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          const payload = await response.json();
          const downloadUrl = payload.download_url || payload.url || payload.signed_url;
          if (downloadUrl) {
            const dataUrl = await imageToBase64(downloadUrl, signal);
            if (dataUrl) return dataUrl;
          }
          continue;
        }
        const blob = await response.blob();
        if (blob.size && (blob.type.startsWith('image/') || String(mimeType || '').startsWith('image/'))) {
          return await blobToDataUrl(blob, mimeType || 'image/png');
        }
      } catch (_) {}
    }
    return '';
  }

  function getConversationPath(mapping, currentNode) {
    const path = [];
    const visited = new Set();
    let nodeId = currentNode;
    while (nodeId && mapping?.[nodeId] && !visited.has(nodeId)) {
      visited.add(nodeId);
      const node = mapping[nodeId];
      if (node.message) path.push(node.message);
      nodeId = node.parent;
    }
    // A missing parent or a cycle leaves an incomplete suffix of the active branch.
    return nodeId === null ? path.reverse() : [];
  }

  async function extractChatGptApiMedia(conversationId, signal, canvas, onMessages) {
    if (!conversationId) return [];
    try {
      const response = await chatGptFetch(`/backend-api/conversation/${encodeURIComponent(conversationId)}`, signal);
      if (!response.ok) return [];
      const conversation = await response.json();
      if ([conversation.id, conversation.conversation_id].some((id) => id && id !== conversationId)) return [];
      const path = getConversationPath(conversation.mapping, conversation.current_node);
      if (canvas) {
        // Keep each final Canvas in the originating exchange, even when the
        // tool call has no corresponding visible author block.
        const prompts = new Map();
        let promptId;
        for (const item of path) {
          if (item.author?.role === 'user') promptId = item.id;
          prompts.set(item.id, promptId);
        }
        canvas.history = ChatGPTCanvasHistory.read(path).map(({ id, ...app }) => ({ app, promptId: prompts.get(id) }));
      }
      const visible = path.filter(message => {
        const role = message.author?.role;
        if (!['user', 'assistant', 'tool'].includes(role) || message.metadata?.is_visually_hidden_from_conversation) return false;
        return role !== 'assistant' || ((!message.recipient || message.recipient === 'all') && message.channel !== 'analysis');
      });
      if (visible.some(message => message.status === 'in_progress')) return [];
      // Publish IDs, text, timestamps and attachment labels before downloading
      // any bytes. A single slow image must not hide the rest of the conversation.
      const downloads = [];
      const messages = visible.map(message => {
        const role = message.author.role;
        const media = [];
        const parts = Array.isArray(message.content?.parts) ? message.content.parts : [];
        const addImage = (pointer, mimeType, name) => {
          const item = { type: 'attachment', name, mimeType, imageFallback: true };
          media.push(item);
          downloads.push({ pointer, item });
        };
        for (const part of parts) {
          if (!part || typeof part !== 'object') continue;
          const pointer = part.asset_pointer || part.image_url || part.url;
          if (pointer) addImage(pointer, part.mime_type || 'image/png', part.name || 'ChatGPT görseli');
        }
        const attachments = Array.isArray(message.metadata?.attachments) ? message.metadata.attachments : [];
        for (const attachment of attachments) {
          const name = attachment.name || attachment.file_name || 'Ek';
          const mimeType = attachment.mime_type || attachment.content_type || '';
          const pointer = attachment.id || attachment.file_id || attachment.asset_pointer;
          if (mimeType.startsWith('image/') && pointer) addImage(pointer, mimeType, name);
          else media.push({ type: 'attachment', name, mimeType });
        }
        if (role === 'tool' && !media.length) return null;
        const text = parts.filter(part => typeof part === 'string').join('\n');
        return { id: message.id || '', role: role === 'tool' ? 'assistant' : role, text: role === 'tool' ? '' : text, media,
          timestamp: message.create_time ? new Date(message.create_time * 1000).toISOString() : null };
      }).filter(Boolean);
      onMessages(messages, conversation.title);
      const assets = new Map();
      await mapLimit(downloads, 4, async ({ pointer, item }) => {
        signal.throwIfAborted();
        const key = pointer.url || pointer;
        if (!assets.has(key)) assets.set(key, fetchChatGptAsset(pointer, item.mimeType, signal));
        const dataUrl = await assets.get(key);
        if (dataUrl) Object.assign(item, { type: 'image', dataUrl });
      });
      return messages;
    } catch (_) {
      return [];
    }
  }

  function mergeChatGptApiMedia(messages, apiMessages) {
    if (!apiMessages.length) return messages;
    const byId = new Map(messages.filter(m => m.id).map(m => [m.id, m]));
    const reserved = new Set(apiMessages.map(m => m.id).filter(Boolean));
    const used = new Set();
    const matches = new Map();
    // Build the text index lazily, only when a page omits message IDs. A
    // repeated sentence is not sufficient evidence of message identity.
    let byText;
    function lookup(api) {
      if (!byText) {
        byText = new Map();
        for (const m of messages) {
          if (reserved.has(m.id)) continue;
          const text = m._visibleText || DOMPurify.sanitize(m.html, { RETURN_DOM_FRAGMENT: true }).textContent.trim();
          if (!text) continue;
          const key = m.role + ':' + text;
          byText.set(key, byText.has(key) ? null : m);
        }
      }
      return byText.get(api.role + ':' + api.text.trim());
    }
    const merged = apiMessages.map((apiMessage) => {
      let message = byId.get(apiMessage.id);
      if (!message && apiMessage.text) message = lookup(apiMessage);
      if (message && (used.has(message) || message.role !== apiMessage.role)) message = null;
      if (message) {
        used.add(message);
        matches.set(message, apiMessage);
        message = { ...message, timestamp: message.timestamp || apiMessage.timestamp };
        if (!apiMessage.media.length && (message.role === 'assistant' || !apiMessage.text ||
            message._visibleText === apiMessage.text.trim())) return message;
      }
      message = message || { id: apiMessage.id, role: apiMessage.role, html: '', timestamp: apiMessage.timestamp };
      const holder = document.createElement('div');
      holder.replaceChildren(DOMPurify.sanitize(message.html || '', { RETURN_DOM_FRAGMENT: true, FORCE_BODY: true, ADD_TAGS: ['style'] }));
      const interactive = holder.querySelector('[data-export-interactive],[data-export-ui]:not([data-export-ui="photo"])');
      if (apiMessage.text && !interactive && (apiMessage.role === 'user' || !holder.textContent.trim())) {
        const media = Array.from(holder.querySelectorAll('img,[data-export-attachment]')).map((el) => el.cloneNode(true));
        holder.replaceChildren();
        const text = document.createElement('div');
        text.setAttribute('data-export-whitespace', 'true');
        text.textContent = apiMessage.text;
        if (apiMessage.role === 'assistant') ChatGPTTasks.markText(text);
        holder.append(text, ...media);
      }
      const apiImages = apiMessage.media.filter((media) => media.type === 'image');
      // A single unambiguous upgrade can use the original node. Preserve
      // captions, grid positions and panel ownership when multiple assets exist.
      const replaceable = holder.querySelectorAll('img:not([data-export-icon],[data-export-canvas-image],[data-export-svg-image],[data-export-background-image]),[data-export-missing-image]');
      if (apiImages.length === 1 && replaceable.length === 1 && (!interactive || replaceable[0].hasAttribute('data-export-missing-image'))) {
        const slot = replaceable[0];
        const image = slot.matches('img') ? slot : document.createElement('img');
        image.src = apiImages[0].dataUrl;
        if (image !== slot) {
          image.alt = apiImages[0].name;
          if (slot.dataset.exportLayout) image.dataset.exportLayout = slot.dataset.exportLayout;
          slot.replaceWith(image);
        }
      }
      const seenImages = new Set(Array.from(holder.querySelectorAll('img')).map((img) => img.src));
      const mediaBlock = document.createElement('div');
      mediaBlock.setAttribute('data-export-api-media', 'true');
      apiMessage.media.forEach((media) => {
        if (media.type === 'image') {
          if (seenImages.has(media.dataUrl)) return;
          seenImages.add(media.dataUrl);
          const image = document.createElement('img');
          image.src = media.dataUrl;
          image.alt = media.name;
          image.setAttribute('data-export-chatgpt-asset', 'true');
          mediaBlock.appendChild(image);
        } else if (media.name && !(media.imageFallback && seenImages.size) && !holder.textContent.includes(media.name)) {
          const attachment = document.createElement('span');
          attachment.setAttribute('data-export-attachment', 'true');
          attachment.textContent = `📎 ${media.name}${media.mimeType ? ` (${media.mimeType})` : ''}`;
          mediaBlock.appendChild(attachment);
        }
      });
      if (mediaBlock.childNodes.length) holder.appendChild(mediaBlock);
      return message.apps?.length || meaningful(holder) ? { ...message, html: holder.innerHTML } : null;
    });
    if (!used.size && messages.length) return messages;
    // Merge unmatched DOM-only turns next to their last matched neighbour.
    const after = new Map();
    let previous;
    for (const message of messages) {
      if (matches.has(message)) previous = matches.get(message);
      else {
        if (!after.has(previous)) after.set(previous, []);
        after.get(previous).push(message);
      }
    }
    const output = after.get(undefined) || [];
    merged.forEach((message, i) => {
      if (message) output.push(message);
      if (after.has(apiMessages[i])) output.push(...after.get(apiMessages[i]));
    });
    return output;
  }

  const backgrounds = '[style*="background" i],[role="img"],[class*="bg-"],[class*="image" i],[data-bg]';
  const mediaSelector = 'img,canvas,picture,video,svg,' + backgrounds;
  async function cloneWithBase64Images(node, signal, onProgress, groups) {
    signal.throwIfAborted();
    // A single reply can contain many lazy panels and images. Give each new
    // panel or media request its own inactivity window.
    onProgress();
    node.querySelectorAll('img[loading="lazy"]').forEach(img => { img.loading = 'eager'; });
    let clone = node.cloneNode(true);
    const copies = new Map([[node, clone]]);
    const cloneElements = clone.querySelectorAll('*');
    node.querySelectorAll('*').forEach((source, index) => copies.set(source, cloneElements[index]));
    const widgets = ChatGPTInteractive.hasWidgets(node);
    const disclosures = ChatGPTDisclosures.has(node);
    if (groups.visual) ChatGPTPresentation.capture(copies);
    const descendants = selector => node.matches(selector) ? [node, ...node.querySelectorAll(selector)] : [...node.querySelectorAll(selector)];
    const sourceElements = descendants(groups.visual ? backgrounds + ',[data-d-component="box"],[data-d-component="image"],[data-d-component="icon"]' : backgrounds);
    const sourceImgs = descendants('img');
    const sourceCanvases = descendants('canvas');
    const sourceSvgs = descendants('svg');
    function replaceMedia(source, element, replacement) {
      if (element.dataset.exportLayout) replacement.dataset.exportLayout = element.dataset.exportLayout;
      if (element === clone) clone = replacement;
      else element.replaceWith(replacement);
      copies.set(source, replacement);
    }
    // Decorative graphics can be hidden from the accessibility tree and
    // still be visible. Keep only decorative wrappers around the actual image.
    function showGraphic(source) {
      if (!groups.visual) return;
      for (let el = source; el && el !== node; el = el.parentElement) {
        if (el.matches('[inert],[hidden],.sr-only,[role=toolbar],nav,form')) break;
        if (el.getAttribute('aria-hidden') === 'true' && !el.textContent.trim() &&
            getComputedStyle(el).display !== 'none') copies.get(el)?.removeAttribute('aria-hidden');
      }
    }
    clone.querySelectorAll('picture source').forEach(source => source.remove());
    await mapLimit(sourceImgs, 4, async srcImg => {
      signal.throwIfAborted();
      onProgress();
      const cloneImg = copies.get(srcImg);
      try {
        const base64 = await imageElementToBase64(srcImg, signal);
        if (base64) {
          showGraphic(srcImg);
          cloneImg.setAttribute('src', base64);
          cloneImg.removeAttribute('data-srcset');
          cloneImg.removeAttribute('srcset');
          cloneImg.removeAttribute('data-src');
          cloneImg.removeAttribute('data-original');
          cloneImg.removeAttribute('width');
          cloneImg.removeAttribute('height');
        } else {
          replaceMedia(srcImg, cloneImg, makeMediaPlaceholder(srcImg, 'Gorsel'));
        }
      } catch (_) {
        replaceMedia(srcImg, cloneImg, makeMediaPlaceholder(srcImg, 'Gorsel'));
      }
    });

    for (const sourceCanvas of sourceCanvases) {
      const dataUrl = canvasElementToDataUrl(sourceCanvas);
      if (dataUrl) {
        const image = document.createElement('img');
        image.src = dataUrl;
        image.alt = sourceCanvas.getAttribute('aria-label') || 'Belge veya gorsel onizlemesi';
        image.setAttribute('data-export-canvas-image', 'true');
        replaceMedia(sourceCanvas, copies.get(sourceCanvas), image);
      } else {
        replaceMedia(sourceCanvas, copies.get(sourceCanvas), makeMediaPlaceholder(sourceCanvas, 'Belge onizlemesi'));
      }
    }

    for (const svg of sourceSvgs) {
      if (svg.parentElement?.closest('svg')) continue;
      if (groups.visual) {
        const tiny = Math.max(svg.viewBox?.baseVal?.width || 0, svg.getBoundingClientRect().width) < 80;
        if (tiny && (!svg.closest(ChatGPTPresentation.selector + ',figure') ||
            svg.closest('[role=toolbar],nav,form,[role=checkbox],button:not([data-d-component])'))) continue;
        const image = ChatGPTVisualIcons.render(svg);
        if (image) {
          showGraphic(svg);
          replaceMedia(svg, copies.get(svg), image);
        }
      } else {
        const dataUrl = svgElementToDataUrl(svg);
        if (!dataUrl) continue;
        const image = document.createElement('img');
        image.src = dataUrl;
        image.alt = svg.getAttribute('aria-label') || 'Diyagram';
        image.setAttribute('data-export-svg-image', 'true');
        replaceMedia(svg, copies.get(svg), image);
      }
    }

    await mapLimit(sourceElements, 4, async sourceElement => {
      signal.throwIfAborted();
      const cloneElement = copies.get(sourceElement);
      if (!clone.contains(cloneElement) || sourceElement.matches('img,svg,canvas')) return;
      let background = '';
      try { background = getComputedStyle(sourceElement).backgroundImage || ''; } catch (_) {}
      const match = background.match(/url\(["']?([^"']+?)["']?\)/);
      if (!match) return;
      const rect = sourceElement.getBoundingClientRect();
      if (!groups.visual && (rect.width < 80 || rect.height < 80)) return;
      try {
        onProgress();
        const dataUrl = await imageToBase64(match[1], signal);
        if (!dataUrl) return;
        const image = document.createElement('img');
        image.src = dataUrl;
        image.alt = sourceElement.getAttribute('aria-label') || '';
        image.dataset.exportBackgroundImage = 'true';
        if (groups.visual && rect.width && rect.height) {
          const hint = { width: rect.width, height: rect.height, fit: getComputedStyle(sourceElement).backgroundSize === 'contain' ? 'contain' : 'cover' };
          if (rect.width > 120) {
            hint.ratio = rect.width / rect.height;
            delete hint.height;
          }
          image.dataset.exportLayout = JSON.stringify(hint);
          if (Math.max(rect.width, rect.height) <= 48) image.dataset.exportIcon = 'color';
        }
        showGraphic(sourceElement);
        cloneElement.prepend(image);
      } catch (_) {}
    });
    // Transform controls only after image/canvas replacement has finished using
    // the original source-to-clone element order.
    signal.throwIfAborted();
    if (widgets) {
      // All panels in one message, including those mounted later, share the same ID sequence.
      const capture = (panel) => cloneWithBase64Images(panel, signal, onProgress, groups);
      await ChatGPTInteractive.flatten(node, copies, capture, () => ++groups.count);
    }
    if (disclosures) await ChatGPTDisclosures.capture(node, clone, copies, signal);
    return clone;
  }

  function normalizeTimestamp(value) {
    if (!value) return null;
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return null;
    return d.toISOString();
  }

  function extractTimestampFromElement(block) {
    if (!block) return null;

    const candidates = [];
    const directAttrs = ['data-time', 'data-timestamp', 'datetime', 'title', 'aria-label'];
    directAttrs.forEach((attr) => {
      const v = block.getAttribute?.(attr);
      if (v) candidates.push(v);
    });

    const timeEl = block.querySelector?.('time[datetime], time');
    if (timeEl) {
      const dt = timeEl.getAttribute('datetime');
      if (dt) candidates.push(dt);
      if (timeEl.textContent?.trim()) candidates.push(timeEl.textContent.trim());
    }

    const nestedTimeAttrs = block.querySelector?.('[data-time], [data-timestamp], [datetime], [title], [aria-label]');
    if (nestedTimeAttrs) {
      directAttrs.forEach((attr) => {
        const v = nestedTimeAttrs.getAttribute?.(attr);
        if (v) candidates.push(v);
      });
    }

    for (const c of candidates) {
      const ts = normalizeTimestamp(c);
      if (ts) return ts;
    }
    return null;
  }

  // The same DOM nodes can appear in many consecutive scroll windows.
  // Invalidate only changed turns. Never serialize the whole thread just to
  // decide whether it changed, or reuse a recycled node after its ID changes.
  function createReader(signal, includeApps, route, positions) {
    const cache = new WeakMap();
    const expanded = new Set();
    let previous;
    let revision = 0;
    let widgetQueue = Promise.resolve();
    function invalidate(node) {
      const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
      if (!element || element.closest('[data-chat-export-status]')) return;
      previous = null;
      revision++;
      for (let el = element; el; el = el.parentElement) cache.delete(el);
    }
    const observer = new MutationObserver(changes => {
      for (const change of changes) invalidate(change.target);
    });
    observer.observe(document.body, {
      childList: true, subtree: true, characterData: true, attributes: true,
      attributeFilter: ['data-message-id', 'data-turn-key', 'data-turn-id', 'data-accepted-prompt-id', 'data-response-body',
        'data-state', 'aria-selected', 'aria-checked', 'aria-valuenow', 'aria-expanded', 'aria-hidden',
        'hidden', 'inert', 'data-transcript-hidden', 'data-conversation-id', 'class', 'style', 'src', 'srcset', 'checked', 'value'],
    });
    const onInput = event => invalidate(event.target);
    document.addEventListener('input', onInput, true);
    document.addEventListener('change', onInput, true);

    async function expand(thread) {
      const { blocks } = thread;
      const before = expanded.size;
      for (const { block, role, extractionRoot } of blocks) {
        if (cache.has(extractionRoot) || role === 'assistant' || !(role === 'user' || block.matches(userSelector) || block.querySelector(userSelector))) continue;
        for (const button of extractionRoot.querySelectorAll('button,[role="button"]')) {
          if (expanded.has(button) || button.closest('[data-transcript-hidden="true"],[hidden],[inert],[aria-hidden="true"]')) continue;
          const label = (button.textContent || button.getAttribute('aria-label') || '').trim();
          if (/^(show more|read more|daha fazla göster|daha fazlasını göster|devamını göster|devamını oku)$/iu.test(label)) {
            expanded.add(button);
            button.click();
          }
        }
      }
      if (before === expanded.size) return thread;
      await new Promise(resolve => setTimeout(resolve, 80));
      return activeThread(route, positions);
    }

    async function read(item, notify) {
      signal.throwIfAborted();
      const { block, extractionRoot, turn } = item;
      const cached = cache.get(extractionRoot);
      if (cached && cached.id === item.id && cached.block === block) return cached.message;
      const explicitRole = item.role || block.getAttribute('data-message-author-role') || block.getAttribute('data-turn') || block.getAttribute('data-role');
      const role = ['user', 'assistant'].includes(explicitRole) ? explicitRole :
        block.matches(userSelector) || block.querySelector(userSelector + ', [class*="user"]') ? 'user' : 'assistant';
      const id = messageId(item);
      const turnName = turn.getAttribute('data-testid') || '';
      const turnNumber = turnName.match(/^conversation-turn-(\d+)$/);
      const turnId = turnNumber ? turnName : turn.getAttribute('data-turn-id') || block.closest('[data-turn-key]')?.getAttribute('data-turn-key');
      if (!historyNodeIds.has(block)) historyNodeIds.set(block, `node-${++historyNodeSequence}`);
      const key = id ? `message:${id}` : turnId && extractionRoot === turn ? `turn:${turnId}:${role}` : historyNodeIds.get(block);
      const interactive = ChatGPTInteractive.hasWidgets(extractionRoot) || ChatGPTDisclosures.has(extractionRoot);
      const groups = { count: 0, visual: includeApps };
      const apps = includeApps && role === 'assistant' ? ChatGPTAppCapture.within(extractionRoot) : [];
      const visibleText = role === 'user' || !id ? block.textContent.trim() : undefined;
      let source = extractionRoot;
      if (interactive) {
        // Only one widget may temporarily switch its mounted panel at a time.
        widgetQueue = widgetQueue.then(() => cloneWithBase64Images(extractionRoot, signal, notify, groups));
        source = await widgetQueue;
      } else if (extractionRoot.querySelector(mediaSelector) || (includeApps && extractionRoot.querySelector(ChatGPTPresentation.selector))) {
        source = await cloneWithBase64Images(extractionRoot, signal, notify, groups);
      }
      signal.throwIfAborted();
      const html = sanitizeExtractedHtml(source.outerHTML);
      if (!html && !apps.length) return null;
      const message = {
        id, role, html, timestamp: extractTimestampFromElement(block),
        ...(apps.length ? { apps } : {}),
        _historyKey: key, _visibleText: visibleText,
        _turnIndex: turnNumber ? Number(turnNumber[1]) : null,
      };
      cache.set(extractionRoot, { id: item.id, block, message });
      return message;
    }

    async function snapshot(report) {
      if (previous?.anchor?.isConnected && previous.tail.isConnected) return previous;
      const startedAt = revision;
      signal.throwIfAborted();
      const { blocks, root, mismatch } = await expand(activeThread(route, positions));
      const messages = await mapLimit(blocks, 6, (item, i) => read(item, () => report(i + 1, blocks.length)));
      const batch = { root, reset: mismatch, messages: messages.filter(Boolean),
        anchor: blocks[0]?.extractionRoot, tail: blocks.at(-1)?.extractionRoot };
      // An image or a lazy panel can take long enough for siblings to mount.
      // Re-enumerate the next window even when its first and last nodes survived.
      if (revision === startedAt && batch.messages.length === blocks.length &&
          blocks.every(b => cache.has(b.extractionRoot))) previous = batch;
      return batch;
    }

    function dispose() {
      observer.disconnect();
      document.removeEventListener('input', onInput, true);
      document.removeEventListener('change', onInput, true);
      expanded.forEach(button => {
        if (button.isConnected && /^(show less|read less|daha az göster)$/iu.test(button.textContent.trim())) button.click();
      });
    }
    return { snapshot, dispose, refresh: () => invalidate(document.body) };
  }

  function getChatPathMatchers() { return ['/c/', '/share/']; }

  function attachCanvas(messages, canvas) {
    const sources = new Set(messages.flatMap(m => m.apps || []).map(app => app.source?.trim()).filter(Boolean));
    function add(app, index) {
      if (app.source && sources.has(app.source.trim())) return;
      const prompt = messages[index];
      if (!prompt) return;
      let answer = messages[index + 1];
      if (answer?.role !== 'assistant') {
        answer = { role: 'assistant', html: '', timestamp: prompt.timestamp };
        messages.splice(index + 1, 0, answer);
      }
      const apps = answer.apps ||= [];
      if (app.unavailable && apps.length) return;
      if (app.source) {
        sources.add(app.source.trim());
        answer.apps = apps.filter(existing => !existing.unavailable);
      }
      answer.apps.push(app);
    }
    for (const { app, promptId } of canvas.history || []) {
      if (promptId) add(app, messages.findIndex(m => m.role === 'user' && m.id === promptId));
    }
    const last = messages.findLastIndex(m => m.role === 'user');
    for (const app of canvas.open) add(app, last);
  }

  async function extractChat(siteId, route) {
    const { includeApps, controller, id: conversationId } = route;
    if (siteId && siteId !== 'chatgpt') throw new Error('Yalnızca ChatGPT destekleniyor.');
    if (generatingAnswer()) throw new Error('Yanıt oluşturuluyor. Tamamlandıktan sonra tekrar dışa aktarın.');
    if (!globalThis.ChatGPTHistory) throw new Error('Uzantıyı ve ChatGPT sekmesini yenileyin. Sohbet yükleyicisi bulunamadı.');
    const canvas = includeApps ? {} : null;
    const theme = document.documentElement.dataset.theme === 'dark' || document.documentElement.classList.contains('dark') ||
      getComputedStyle(document.documentElement).colorScheme === 'dark' ? 'dark' : 'light';
    const positions = new Map();
    if (canvas && /^\/canvas(?:\/|$)/.test(location.pathname) && !activeThread(route, positions).blocks.length) {
      const apps = ChatGPTAppCapture.openCanvas(isActive);
      if (apps.length) return { title: document.title || 'Canvas', theme, messages: [{ role: 'assistant', html: '', apps }] };
    }
    const reader = createReader(controller.signal, includeApps, route, positions);
    let api = [], apiTitle;
    const request = extractChatGptApiMedia(conversationId, controller.signal, canvas, (messages, title) => {
      api = messages;
      apiTitle = typeof title === 'string' && title.trim();
      reader.refresh();
      messages.forEach((m, i) => { if (m.id) positions.set(m.id, i); });
    });
    let timer;
    try {
      const { messages } = await ChatGPTHistory.collect(async report => {
        const batch = await reader.snapshot(report);
        batch.positions = positions;
        if (api.length && api[0].role === 'user' && api.length === batch.messages.length) {
          batch.complete = api.every((item, i) => item.id && item.id === batch.messages[i].id && item.role === batch.messages[i].role);
        }
        return batch;
      }, conversationId && (async () => {
        // Only an empty page can use this path. Never cover up gaps in a DOM export.
        const apiMessages = await request;
        if (apiMessages[0]?.role !== 'user' || generatingAnswer()) return [];
        const recovered = mergeChatGptApiMedia([], apiMessages);
        return recovered.length === apiMessages.length ? recovered : [];
      }), async collected => {
        // A slow optional request must not hold up a verified DOM transcript.
        await Promise.race([request, new Promise(resolve => {
          timer = setTimeout(resolve, 5000);
        })]);
        controller.signal.throwIfAborted();
        // The API may have arrived after the final DOM snapshot.
        if (positions.size && collected.some(m => m.id && m.role === 'user') && !collected.some(m => positions.has(m.id))) {
          const prompts = new Set(api.filter(m => m.role === 'user').map(m => m.text.trim()).filter(Boolean));
          if (!collected.some(m => m.role === 'user' && prompts.has(m._visibleText))) {
            throw new Error('Mesajlar açık sohbetle eşleşmedi. Sohbet yüklendikten sonra tekrar deneyin.');
          }
        }
        return mergeChatGptApiMedia(collected, api);
      }, controller.signal);
      controller.signal.throwIfAborted();
      if (canvas) {
        canvas.open = ChatGPTAppCapture.openCanvas(isActive);
        attachCanvas(messages, canvas);
      }
      lastThread = { key: route.key, ids: new Set(messages.map(m => m.id).filter(Boolean)) };
      // <title> lives outside the observed transcript and can change last.
      const title = apiTitle || document.title?.replace(/\s*[-–|]\s*ChatGPT$/, '').trim() ||
        Array.from(document.querySelectorAll('[class*="ConversationTitle"]')).find(isActive)?.textContent || 'ChatGPT Conversation';
      return { title, theme, messages: messages.map(({ _historyKey, _turnIndex, _visibleText, ...message }) => message) };
    } finally {
      clearTimeout(timer);
      reader.dispose();
      sessionToken = '';
    }
  }

  function normalizeUrl(href) {
    try {
      return new URL(href, location.href).href;
    } catch {
      return null;
    }
  }

  function canonicalizeChatUrl(siteId, rawUrl) {
    try {
      const u = new URL(rawUrl);
      if (siteId === 'chatgpt') {
        u.hash = '';
        u.search = '';
      } else {
        u.hash = '';
      }
      return u.href;
    } catch {
      return rawUrl;
    }
  }

  function collectChatLinks(siteId) {
    const matchers = getChatPathMatchers(siteId);
    const links = new Set();

    const anchors = Array.from(document.querySelectorAll('a[href]'));
    for (const a of anchors) {
      const href = a.getAttribute('href');
      if (!href) continue;
      const url = normalizeUrl(href);
      if (!url) continue;

      try {
        const parsed = new URL(url);
        if (parsed.origin !== location.origin) continue;
        if (!/\/(c|share)\/[^/]+/.test(parsed.pathname)) continue;
        const canonical = canonicalizeChatUrl(siteId, parsed.href);
        links.add(canonical);
      } catch (_) {}
    }

    try {
      const current = new URL(location.href);
      if (matchers.some((m) => current.pathname.includes(m))) {
        links.add(canonicalizeChatUrl(siteId, current.href));
      }
    } catch (_) {}

    const result = Array.from(links).slice(0, 300);

    return result;
  }

  let pendingExtraction = null;
  const currentUrl = () => canonicalizeChatUrl('chatgpt', location.href);
  let activeUrl = currentUrl();
  let changedAt = -Infinity;
  function checkRoute() {
    const url = currentUrl();
    if (url !== activeUrl) {
      activeUrl = url;
      changedAt = Date.now();
      pendingExtraction?.controller.abort(new Error('Sohbet değişti. Tekrar dışa aktarın.'));
      pendingExtraction = null;
    }
    return url;
  }
  // Also check when receiving a request, for browsers without the Navigation API.
  globalThis.navigation?.addEventListener('currententrychange', checkRoute);
  window.addEventListener('popstate', checkRoute);

  Ext.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.action === 'EXTRACT_CHAT') {
      const url = checkRoute();
      if (msg.expectedUrl && canonicalizeChatUrl('chatgpt', msg.expectedUrl) !== url) {
        sendResponse({ error: 'Sohbet değişti. Tekrar dışa aktarın.' });
        return;
      }
      const includeApps = msg.includeApps === true;
      if (pendingExtraction && pendingExtraction.includeApps !== includeApps) {
        sendResponse({ error: 'Diğer aktarımın tamamlanmasını bekleyin.', code: 'HISTORY_INCOMPLETE' });
        return;
      }
      if (!pendingExtraction) {
        const id = location.pathname.match(/\/c\/([a-z0-9-]+)\/?$/i)?.[1];
        const job = { key: id || url, id, includeApps, controller: new AbortController() };
        pendingExtraction = job;
        job.promise = extractChat(msg.siteId, job).finally(() => {
          if (pendingExtraction === job) pendingExtraction = null;
          job.controller.abort();
        });
      }
      pendingExtraction.promise
        .then((data) => {
          if (currentUrl() !== url) { sendResponse({ error: 'Sohbet değişti. Tekrar dışa aktarın.' }); return; }
          if (!data || !data.messages?.length) {
            sendResponse({ error: 'Bu sayfada chat icerigi bulunamadi.' });
          } else {
            sendResponse({ data: { ...data, currentUrl: location.href } });
          }
        })
        .catch((err) => {
          sendResponse({ error: err?.message || 'Icerik cikarilamadi.', code: err?.code });
        });
      return true;
    }

    if (msg.action === 'EXTRACT_CHAT_LINKS') {
      try {
        const links = collectChatLinks(msg.siteId);
        sendResponse({ links });
      } catch (err) {
        sendResponse({ error: err?.message || 'Sohbet linkleri toplanamadi.' });
      }
      return true;
    }
  });
})();
