(function () {
  if (globalThis.__chatgptExportLoaded) return;
  globalThis.__chatgptExportLoaded = true;
  let collectingHistory = false;
  const historyNodeIds = new WeakMap();
  let historyNodeSequence = 0;
  async function imageToBase64(url) {
    if (!url || url.startsWith('data:')) return url;
    try {
      const res = await fetch(url, { mode: 'cors', credentials: 'include', signal: AbortSignal.timeout(12000) });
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
      try {
        const response = await Ext.runtime.sendMessage({ action: 'FETCH_MEDIA_DATA_URL', url });
        if (response?.ok && response.dataUrl?.startsWith('data:image/')) return response.dataUrl;
      } catch (_) {}
      return '';
    }
  }

  async function imageElementToBase64(img) {
    if (!img) return '';
    const srcset = img.getAttribute('srcset') || img.closest('picture')?.querySelector('source[srcset]')?.getAttribute('srcset') || '';
    const srcsetCandidate = srcset.split(',').map((part) => part.trim().split(/\s+/)[0]).filter(Boolean).pop() || '';
    const src =
      img.currentSrc ||
      img.getAttribute('src') ||
      img.getAttribute('data-src') ||
      img.getAttribute('data-original') ||
      srcsetCandidate ||
      img.src ||
      '';
    if (!src) return '';

    // Prefer an embedded source over a screenshot of the displayed thumbnail.
    const original = img.getAttribute('data-original') || img.getAttribute('data-src') || src;
    try {
      const dataUrl = await imageToBase64(original);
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
      const base64 = await imageToBase64(src);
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

  async function hydrateLazyMedia(root) {
    const media = Array.from(root.querySelectorAll('img,picture,canvas,video'));
    if (!media.length) return;
    if (collectingHistory) {
      // History controls scrolling. Media must not move the viewport underneath
      // the collector and unmount turns before their content is captured.
      root.querySelectorAll('img').forEach((img) => { img.loading = 'eager'; });
      return;
    }
    const scrollingElement = document.scrollingElement;
    const savedWindow = { x: window.scrollX, y: window.scrollY };
    const savedScrollers = new Map();
    media.forEach((element) => {
      let parent = element.parentElement;
      while (parent && parent !== document.body) {
        if (parent.scrollHeight > parent.clientHeight || parent.scrollWidth > parent.clientWidth) {
          if (!savedScrollers.has(parent)) savedScrollers.set(parent, { left: parent.scrollLeft, top: parent.scrollTop });
        }
        parent = parent.parentElement;
      }
    });
    if (scrollingElement) savedScrollers.set(scrollingElement, { left: scrollingElement.scrollLeft, top: scrollingElement.scrollTop });

    try {
      for (const element of media) {
        const image = element.tagName === 'PICTURE' ? element.querySelector('img') : element.tagName === 'IMG' ? element : null;
        if (image) image.loading = 'eager';
        try { element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }); } catch (_) {}
        await new Promise((resolve) => setTimeout(resolve, 150));
        if (image && (!image.complete || !image.naturalWidth)) {
          await new Promise((resolve) => {
            let done = false;
            const finish = () => {
              if (done) return;
              done = true;
              resolve();
            };
            image.addEventListener('load', finish, { once: true });
            image.addEventListener('error', finish, { once: true });
            setTimeout(finish, 1200);
          });
        } else {
          await new Promise((resolve) => setTimeout(resolve, 80));
        }
      }
    } finally {
      savedScrollers.forEach((position, element) => {
        element.scrollLeft = position.left;
        element.scrollTop = position.top;
      });
      window.scrollTo(savedWindow.x, savedWindow.y);
    }
  }

  function hasMeaningfulNodeContent(node) {
    if (!node) return false;
    const clone = node.cloneNode(true);
    clone.querySelectorAll?.('button, nav, form, script, style, svg, [aria-hidden="true"]').forEach((el) => el.remove());
    const plain = (clone.textContent || '').replace(/\s+/g, ' ').trim();
    const roleOnly = /^(kullanici|asistan|assistant|user|you|chatgpt)$/i.test(plain);
    if (plain && !roleOnly) return true;
    return !!clone.querySelector?.('img, picture, video, canvas, math, table, pre, code, blockquote, ul, ol, li');
  }

  function hasMeaningfulHtmlContent(html) {
    const div = document.createElement('div');
    div.replaceChildren(DOMPurify.sanitize(html || '', { RETURN_DOM_FRAGMENT: true, FORCE_BODY: true, ADD_TAGS: ['style'] }));
    return hasMeaningfulNodeContent(div);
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
      if (!hasExportableMedia && !/\.(pdf|docx?|xlsx?|pptx?|csv|txt|zip)\b/i.test(text)) {
        el.remove();
        return;
      }
      const replacement = document.createElement('span');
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
            if (!['https:', 'http:', 'mailto:'].includes(url.protocol) && !(el.tagName === 'IMG' && /^data:image\/(png|jpeg|webp|gif|svg\+xml)[;,]/i.test(attr.value))) el.removeAttribute(attr.name);
          } catch (_) { el.removeAttribute(attr.name); }
        }
      }
    });
    return div.innerHTML;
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

  function getMessageBlocks() {
    const root = document.querySelector('[data-transcript-hidden="false"] [data-thread-find-target="conversation"]') ||
      document.querySelector('[data-thread-find-target="conversation"]:not([data-transcript-hidden="true"] *)') ||
      document.querySelector('[data-turn-transcript="live"]')?.closest('[data-mcp-app-scroll-host]') ||
      document.querySelector('main') || document;
    const excluded = 'nav, aside, form, [data-transcript-hidden="true"], [data-open="false"][inert], [data-turn-response]:not([data-turn-response="answer"])';
    // A turn can be a section, div or article. Take the outer container once so
    // nested role markers and sibling file cards stay part of the same turn.
    const containers = new Set();
    for (const marker of root.querySelectorAll(messageSelector)) {
      const parent = marker.parentElement?.closest(messageSelector);
      if (marker.closest(excluded) || (parent && root.contains(parent))) continue;
      containers.add(marker.matches(turnSelector + ',' + transcriptSelector) ? marker : marker.closest('article') || marker);
    }
    if (!containers.size) {
      for (const node of root.querySelectorAll('article, [class*="ConversationItem"]')) {
        if (!node.closest(excluded) && !node.parentElement?.closest('article, [class*="ConversationItem"]')) containers.add(node);
      }
    }
    const blocks = [];
    for (const turn of containers) {
      // Keep the outer message once. The answer, response body and Markdown
      // renderer are usually nested representations of the same message.
      const transcript = turn.matches(transcriptSelector) ? [turn] :
        Array.from(turn.querySelectorAll(transcriptSelector)).filter((el) =>
          !el.closest(excluded) && !turn.contains(el.parentElement.closest(transcriptSelector)));
      const authors = turn.matches(authorSelector) ? [turn] : turn.querySelectorAll(authorSelector);
      // Older pages also use the new Markdown renderer inside an author block.
      // Its sibling attachments and the author's message ID must stay together.
      if (transcript.length && (!authors.length || turn.matches(transcriptSelector) || transcript.length > authors.length)) {
        for (const block of transcript) {
          if (block.closest('[aria-hidden="true"],[inert],[hidden]')) continue;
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

  function pickFirstMeaningful(root, selectors) {
    if (!root) return null;
    for (const sel of selectors) {
      const el = root.querySelector?.(sel);
      if (el && hasMeaningfulNodeContent(el)) return el;
    }
    return null;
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
    if (/^https?:\/\//i.test(rawPointer)) return await imageToBase64(rawPointer);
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
            const dataUrl = await imageToBase64(downloadUrl);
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

  async function extractChatGptApiMedia(conversationId, signal, canvas) {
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
      const result = [];
      for (const message of path) {
        signal.throwIfAborted();
        const role = message?.author?.role;
        if (!['user', 'assistant', 'tool'].includes(role) || message.metadata?.is_visually_hidden_from_conversation) continue;
        if (role === 'assistant' && (message.recipient && message.recipient !== 'all' || message.channel === 'analysis')) continue;
        if (message.status === 'in_progress') return [];
        const media = [];
        const parts = Array.isArray(message?.content?.parts) ? message.content.parts : [];
        for (const part of parts) {
          if (!part || typeof part !== 'object') continue;
          if (part.content_type === 'image_asset_pointer' || part.asset_pointer || part.image_url || part.url) {
            const pointer = part.asset_pointer || part.image_url || part.url;
            const dataUrl = await fetchChatGptAsset(pointer, part.mime_type || 'image/png', signal);
            if (dataUrl) media.push({ type: 'image', dataUrl, name: part.name || 'ChatGPT gorseli' });
          }
        }
        const attachments = Array.isArray(message?.metadata?.attachments) ? message.metadata.attachments : [];
        for (const attachment of attachments) {
          const name = attachment.name || attachment.file_name || 'Ek';
          const mimeType = attachment.mime_type || attachment.content_type || '';
          const pointer = attachment.id || attachment.file_id || attachment.asset_pointer || '';
          if (mimeType.startsWith('image/') && pointer) {
            const dataUrl = await fetchChatGptAsset(pointer, mimeType, signal);
            if (dataUrl) {
              media.push({ type: 'image', dataUrl, name });
              continue;
            }
          }
          media.push({ type: 'attachment', name, mimeType });
        }
        const text = parts.filter((part) => typeof part === 'string').join('\n');
        if (role === 'tool' && !media.length) continue;
        result.push({ id: message.id || '', role: role === 'tool' ? 'assistant' : role, text: role === 'tool' ? '' : text, media,
          timestamp: message.create_time ? new Date(message.create_time * 1000).toISOString() : null });
      }
      return result;
    } catch (_) {
      return [];
    }
  }

  function mergeChatGptApiMedia(messages, apiMessages) {
    if (!apiMessages.length) return messages;
    const used = new Set();
    // Match identity, never position: virtualized DOM may contain only the last turns.
    const merged = apiMessages.map((apiMessage) => {
      let message = messages.find((m) => m.id && m.id === apiMessage.id && !used.has(m));
      if (!message && apiMessage.text) {
        const candidates = messages.filter((m) => {
          if (m.role !== apiMessage.role || used.has(m)) return false;
          const probe = document.createElement('div'); probe.replaceChildren(DOMPurify.sanitize(m.html, { RETURN_DOM_FRAGMENT: true }));
          const text = probe.textContent.trim();
          return m._visibleText === apiMessage.text.trim() ||
            text && (text === apiMessage.text.trim() || text.length > 40 && apiMessage.text.startsWith(text));
        });
        if (candidates.length === 1) message = candidates[0];
      }
      if (message) used.add(message);
      message = message || { id: apiMessage.id, role: apiMessage.role, html: '', timestamp: apiMessage.timestamp };
      const holder = document.createElement('div');
      holder.replaceChildren(DOMPurify.sanitize(message.html || '', { RETURN_DOM_FRAGMENT: true, FORCE_BODY: true, ADD_TAGS: ['style'] }));
      const interactive = holder.querySelector('[data-export-interactive]');
      if (apiMessage.text && !interactive && (apiMessage.role === 'user' || !holder.textContent.trim())) {
        const media = Array.from(holder.querySelectorAll('img,[data-export-attachment]')).map((el) => el.cloneNode(true));
        holder.replaceChildren();
        const text = document.createElement('div');
        text.setAttribute('data-export-whitespace', 'true');
        text.textContent = apiMessage.text;
        holder.append(text, ...media);
      }
      const apiImages = apiMessage.media.filter((media) => media.type === 'image');
      // Keep slide illustrations in their original panels when API assets arrive.
      const replaceable = holder.querySelectorAll('img:not([data-export-canvas-image]):not([data-export-svg-image])');
      if (apiImages.length && apiImages.length >= replaceable.length && !interactive) replaceable.forEach((img) => img.remove());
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
        } else if (media.name && !holder.textContent.includes(media.name)) {
          const attachment = document.createElement('span');
          attachment.setAttribute('data-export-attachment', 'true');
          attachment.textContent = `📎 ${media.name}${media.mimeType ? ` (${media.mimeType})` : ''}`;
          mediaBlock.appendChild(attachment);
        }
      });
      if (mediaBlock.childNodes.length) holder.appendChild(mediaBlock);
      return { ...message, html: holder.innerHTML };
    }).filter((message) => message.apps?.length || hasMeaningfulHtmlContent(message.html));
    // Retain visible content not represented by the optional backend response.
    if (messages.some((message) => !used.has(message))) {
      const byId = new Map(merged.filter((m) => m.id).map((m) => [m.id, m]));
      if (!used.size) return messages;
      // Insert unmatched DOM turns after their nearest matched predecessor.
      let cursor = -1;
      for (const message of messages) {
        const match = byId.get(message.id);
        if (match) cursor = merged.indexOf(match);
        else if (!used.has(message)) merged.splice(++cursor, 0, message);
      }
    }
    return merged;
  }

  async function cloneWithBase64Images(node, signal, onProgress, groups = { count: 0 }) {
    signal.throwIfAborted();
    // A single reply can contain many lazy panels and images. Give each new
    // panel or media request its own inactivity window.
    onProgress();
    await hydrateLazyMedia(node);
    const clone = node.cloneNode(true);
    const sourceElements = Array.from(node.querySelectorAll('*'));
    const cloneElements = Array.from(clone.querySelectorAll('*'));
    const copies = new Map();
    if (node.querySelector(ChatGPTInteractive.selector)) {
      copies.set(node, clone);
      sourceElements.forEach((source, index) => copies.set(source, cloneElements[index]));
    }
    function replaceMedia(source, element, replacement) {
      element.replaceWith(replacement);
      if (copies.size) copies.set(source, replacement);
    }
    const sourceImgs = Array.from(node.querySelectorAll('img'));
    const cloneImgs = Array.from(clone.querySelectorAll('img'));
    const count = Math.min(sourceImgs.length, cloneImgs.length);

    for (let i = 0; i < count; i++) {
      signal.throwIfAborted();
      onProgress();
      const srcImg = sourceImgs[i];
      const cloneImg = cloneImgs[i];
      try {
        const base64 = await imageElementToBase64(srcImg);
        if (base64) {
          cloneImg.setAttribute('src', base64);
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
    }

    const sourceCanvases = Array.from(node.querySelectorAll('canvas'));
    const cloneCanvases = Array.from(clone.querySelectorAll('canvas'));
    for (let i = 0; i < Math.min(sourceCanvases.length, cloneCanvases.length); i++) {
      const dataUrl = canvasElementToDataUrl(sourceCanvases[i]);
      if (dataUrl) {
        const image = document.createElement('img');
        image.src = dataUrl;
        image.alt = sourceCanvases[i].getAttribute('aria-label') || 'Belge veya gorsel onizlemesi';
        image.setAttribute('data-export-canvas-image', 'true');
        replaceMedia(sourceCanvases[i], cloneCanvases[i], image);
      } else {
        replaceMedia(sourceCanvases[i], cloneCanvases[i], makeMediaPlaceholder(sourceCanvases[i], 'Belge onizlemesi'));
      }
    }

    const sourceSvgs = Array.from(node.querySelectorAll('svg'));
    const cloneSvgs = Array.from(clone.querySelectorAll('svg'));
    for (let i = 0; i < Math.min(sourceSvgs.length, cloneSvgs.length); i++) {
      const dataUrl = svgElementToDataUrl(sourceSvgs[i]);
      if (!dataUrl) continue;
      const image = document.createElement('img');
      image.src = dataUrl;
      image.alt = sourceSvgs[i].getAttribute('aria-label') || 'Diyagram';
      image.setAttribute('data-export-svg-image', 'true');
      replaceMedia(sourceSvgs[i], cloneSvgs[i], image);
    }

    for (let i = 0; i < Math.min(sourceElements.length, cloneElements.length); i++) {
      signal.throwIfAborted();
      const sourceElement = sourceElements[i];
      const cloneElement = cloneElements[i];
      if (!cloneElement || !clone.contains(cloneElement)) continue;
      let background = '';
      try { background = getComputedStyle(sourceElement).backgroundImage || ''; } catch (_) {}
      const match = background.match(/^url\(["']?(.+?)["']?\)$/);
      if (!match) continue;
      const rect = sourceElement.getBoundingClientRect?.();
      if (!rect || rect.width < 80 || rect.height < 80) continue;
      try {
        onProgress();
        const dataUrl = await imageToBase64(match[1]);
        if (!dataUrl) continue;
        const image = document.createElement('img');
        image.src = dataUrl;
        image.alt = sourceElement.getAttribute('aria-label') || 'Arka plan gorseli';
        image.setAttribute('data-export-background-image', 'true');
        cloneElement.style.backgroundImage = 'none';
        cloneElement.prepend(image);
      } catch (_) {}
    }
    // Transform controls only after image/canvas replacement has finished using
    // the original source-to-clone element order.
    signal.throwIfAborted();
    if (copies.size) {
      // All panels in one message, including those mounted later, share the same ID sequence.
      const capture = (panel) => cloneWithBase64Images(panel, signal, onProgress, groups);
      await ChatGPTInteractive.flatten(node, copies, capture, () => ++groups.count);
    }
    return clone;
  }

  function esc(s) {
    const d = document.createElement('div');
    d.textContent = s || '';
    return d.innerHTML;
  }

  async function serializeWithImages(node, signal, onProgress) {
    const clone = await cloneWithBase64Images(node, signal, onProgress);
    const wrapper = document.createElement('div');
    wrapper.appendChild(clone);
    let html = wrapper.innerHTML;
    if (!html || html.trim().length < 10) {
      const text = node.textContent || '';
      if (text.trim()) html = '<p style="white-space:pre-wrap">' + esc(text.trim()) + '</p>';
    }
    return html;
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

  async function expandUserMessages() {
    const expanded = [];
    for (const button of document.querySelectorAll(':is(' + userSelector + ') :is(button, [role="button"])')) {
      if (button.closest('[data-transcript-hidden="true"], [hidden], [inert], [aria-hidden="true"]')) continue;
      const label = (button.textContent || button.getAttribute('aria-label') || '').trim();
      if (/^(show more|read more|daha fazla göster|daha fazlasını göster|devamını göster|devamını oku)$/iu.test(label)) {
        button.click(); expanded.push(button);
      }
    }
    if (expanded.length) await new Promise((resolve) => setTimeout(resolve, 250));
    return () => expanded.forEach((button) => {
      if (button.isConnected && /^(show less|read less|daha az göster)$/iu.test(button.textContent.trim())) button.click();
    });
  }

  async function extractChatGPT(cache, report, signal, includeApps) {
    const messages = [];
    const blocks = getMessageBlocks();
    for (const [i, item] of blocks.entries()) {
      signal.throwIfAborted();
      const { block, extractionRoot, turn } = item;
      const explicitRole = item.role || block.getAttribute('data-message-author-role') || block.getAttribute('data-turn') || block.getAttribute('data-role');
      const role = ['user', 'assistant'].includes(explicitRole) ? explicitRole :
        block.matches(userSelector) || block.querySelector(userSelector + ', [class*="user"]') ? 'user' : 'assistant';
      const id = item.id || block.getAttribute('data-message-id') || extractionRoot.getAttribute('data-message-id') ||
        block.querySelector('[data-message-id]')?.getAttribute('data-message-id') || '';
      const turnName = turn.getAttribute('data-testid') || '';
      const turnNumber = turnName.match(/^conversation-turn-(\d+)$/);
      const turnId = turnNumber ? turnName : turn.getAttribute('data-turn-id') || block.closest('[data-turn-key]')?.getAttribute('data-turn-key');
      if (!historyNodeIds.has(block)) historyNodeIds.set(block, `node-${++historyNodeSequence}`);
      const historyKey = id ? `message:${id}` : turnId && extractionRoot === turn ? `turn:${turnId}:${role}` : historyNodeIds.get(block);
      const signature = extractionRoot.outerHTML + ChatGPTTasks.signature(extractionRoot);
      if (cache.get(historyKey)?.signature === signature) {
        messages.push(cache.get(historyKey).message);
        continue;
      }
      const content = pickFirstMeaningful(block, [
        '[data-message-content]',
        '[data-testid="user-message"]',
        '[data-testid*="conversation-turn-content"]',
        '[data-markdown-text-style]',
        '[class*="markdown"]',
        '[class*="prose"]',
        '.whitespace-pre-wrap',
        '[class*="text"]',
      ]);
      const interactive = extractionRoot.querySelector(ChatGPTInteractive.selector);
      const apps = includeApps && role === 'assistant' ? ChatGPTAppCapture.within(extractionRoot) : [];
      if (apps.length || content || interactive || hasMeaningfulNodeContent(block) || extractionRoot.querySelector('img,canvas,picture,video')) {
        // ChatGPT keeps uploaded-file cards, generated images and the text in
        // sibling nodes under the same author block. Serializing only the first
        // markdown/text child permanently drops those siblings.
        const visibleText = interactive && !id ? block.innerText?.trim() : undefined;
        const rawHtml = await serializeWithImages(extractionRoot, signal, () => report(i + 1, blocks.length));
        signal.throwIfAborted();
        const html = sanitizeExtractedHtml(rawHtml);
        if (apps.length || hasMeaningfulHtmlContent(html)) {
          const message = {
            id,
            ...(apps.length ? { apps } : {}),
            _historyKey: historyKey,
            _visibleText: visibleText,
            _turnIndex: turnNumber ? Number(turnNumber[1]) : null,
            role,
            html,
            timestamp: extractTimestampFromElement(block) || extractTimestampFromElement(content),
          };
          messages.push(message);
          // Switching a widget back can update harmless accessibility attributes.
          const restored = interactive ? extractionRoot.outerHTML + ChatGPTTasks.signature(extractionRoot) : signature;
          cache.set(historyKey, { signature: restored, message });
        }
      }
    }

    const title = document.title?.replace(/\s*[-–|]\s*ChatGPT$/, '').trim() ||
      document.querySelector('[class*="ConversationTitle"]')?.textContent || 'ChatGPT Conversation';
    return { title, messages, anchor: blocks[0]?.extractionRoot };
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

  async function extractChat(siteId, includeApps) {
    if (siteId && siteId !== 'chatgpt') throw new Error('Yalnızca ChatGPT destekleniyor.');
    if (document.querySelector('[data-testid="stop-button"]')) throw new Error('Yanıt oluşturuluyor. Tamamlandıktan sonra tekrar dışa aktarın.');
    if (!globalThis.ChatGPTHistory) throw new Error('Uzantıyı ve ChatGPT sekmesini yenileyin. Sohbet yükleyicisi bulunamadı.');
    const cache = new Map();
    const canvas = includeApps ? { open: ChatGPTAppCapture.openCanvas() } : null;
    const theme = document.documentElement.classList.contains('dark') ||
      getComputedStyle(document.documentElement).colorScheme === 'dark' ? 'dark' : 'light';
    if (canvas?.open.length && /^\/canvas(?:\/|$)/.test(location.pathname) && !getMessageBlocks().length) {
      return { title: document.title || 'Canvas', theme, messages: [{ role: 'assistant', html: '', apps: canvas.open }] };
    }
    const conversationId = location.pathname.match(/\/c\/([a-z0-9-]+)\/?$/i)?.[1];
    const controller = new AbortController();
    let apiRequest;
    const getApiMessages = () => apiRequest ??= extractChatGptApiMedia(conversationId, controller.signal, canvas);
    collectingHistory = true;
    try {
      const { title, messages } = await ChatGPTHistory.collect(async (report) => {
        const restore = await expandUserMessages();
        try { return await extractChatGPT(cache, report, controller.signal, includeApps); }
        finally { restore(); }
      }, conversationId && (async () => {
        // Only an empty page can use this path. Never cover up gaps in a DOM export.
        const apiMessages = await getApiMessages();
        if (apiMessages[0]?.role !== 'user' || document.querySelector('[data-testid="stop-button"]')) return [];
        const recovered = mergeChatGptApiMedia([], apiMessages);
        return recovered.length === apiMessages.length ? recovered : [];
      }), async (collected) => mergeChatGptApiMedia(collected, await getApiMessages()));
      if (canvas) attachCanvas(messages, canvas);
      return { title, theme, messages: messages.map(({ _historyKey, _turnIndex, _visibleText, ...message }) => message) };
    } finally { controller.abort(); sessionToken = ''; collectingHistory = false; cache.clear(); }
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
  let capturingApps = false;
  Ext.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.action === 'EXTRACT_CHAT') {
      const sourceUrl = location.href;
      const includeApps = msg.includeApps === true;
      if (pendingExtraction && capturingApps !== includeApps) {
        sendResponse({ error: 'Diğer aktarımın tamamlanmasını bekleyin.', code: 'HISTORY_INCOMPLETE' });
        return;
      }
      capturingApps = includeApps;
      if (!pendingExtraction) pendingExtraction = extractChat(msg.siteId, includeApps).finally(() => { pendingExtraction = null; });
      pendingExtraction
        .then((data) => {
          if (location.href !== sourceUrl) { sendResponse({ error: 'Sohbet değişti. Tekrar dışa aktarın.' }); return; }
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
