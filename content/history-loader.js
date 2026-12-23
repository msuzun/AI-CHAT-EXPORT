/** Collect lazy/virtualized ChatGPT turns before exporting any format. */
(function () {
  if (globalThis.ChatGPTHistory) return;
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const stallTimeout = 45000;
  function failure(message) {
    const error = new Error(message);
    error.code = 'HISTORY_INCOMPLETE';
    return error;
  }
  function findScroller(first) {
    for (let el = first?.parentElement; el; el = el.parentElement) {
      if (el.clientHeight > 0 && el.scrollHeight > el.clientHeight && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) return el;
    }
    return document.scrollingElement;
  }
  function isLoading(scroller) {
    const root = scroller === document.scrollingElement ? document.querySelector('main') || scroller : scroller;
    return Array.from(root.querySelectorAll('[aria-busy="true"],[role="progressbar"],[data-testid*="loading"],.animate-spin,.skeleton'))
      .some((el) => !el.closest('nav, aside, form, button, [role="button"], [data-message-author-role], [data-message-content], [data-response-body], [aria-hidden="true"], [inert], [role="progressbar"]:is([aria-valuenow],[aria-valuetext])') &&
        el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
  }

  // The viewport can be a tiny part of a single answer. Skip everything
  // already mounted, keeping part of the outermost turn in the next window.
  function nextWindow(scroller, batch, direction) {
    const up = direction === 'up';
    const edge = up ? batch.anchor : batch.tail;
    const height = scroller.clientHeight;
    const top = scroller.scrollTop;
    const origin = scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect?.().top || 0;
    const rect = edge?.getBoundingClientRect?.();
    const step = Math.max(100, height * 0.8);
    const delta = up ? Math.min(-step, (rect?.top ?? origin) - origin - step) :
      Math.max(step, (rect?.bottom ?? origin) - origin - height + step);
    return Math.max(0, Math.min(scroller.scrollHeight - height, top + delta));
  }

  // A late answer can be the last node in the current window while later
  // prompts are already in memory. Anchor both ends of the window to their
  // neighbours. Scroll direction only determines placement without overlap.
  function mergeWindow(order, visible, direction) {
    const first = order.findIndex(key => visible.has(key));
    if (first < 0) return direction === 'up' ? [...visible, ...order] : [...order, ...visible];
    const last = order.findLastIndex(key => visible.has(key));
    // Retain temporarily unmounted turns between anchors. The new DOM order
    // also corrects earlier snapshots that mounted the same IDs out of order.
    const after = new Map();
    let anchor;
    for (let i = first; i < last; i++) {
      const key = order[i];
      if (visible.has(key)) anchor = key;
      else {
        if (!after.has(anchor)) after.set(anchor, []);
        after.get(anchor).push(key);
      }
    }
    const merged = order.slice(0, first);
    for (const key of visible) {
      merged.push(key);
      if (after.has(key)) merged.push(...after.get(key));
    }
    return merged.concat(order.slice(last + 1));
  }

  async function collect(snapshot, recoverEmpty, enrich, signal) {
    const sourceUrl = location.href;
    function checkLocation() {
      signal?.throwIfAborted();
      if (location.href !== sourceUrl) throw failure('Sohbet değişti. Aktarım durduruldu. Doğru sohbeti açıp tekrar deneyin.');
    }
    let scroller, saved, thread;
    function restoreScroll() {
      if (!scroller) return;
      scroller.style.scrollBehavior = saved.behavior;
      // Preserve distance from the bottom when older turns have been prepended.
      if (!signal?.aborted && location.href === sourceUrl && scroller.isConnected) scroller.scrollTo({ top: Math.max(0, scroller.scrollHeight - scroller.clientHeight - saved.bottom), left: saved.left, behavior: 'instant' });
    }
    const records = new Map();
    let order = [];
    let direction = 'down';
    let phase = 'waiting';
    let pending;
    let quietSince = Date.now();
    let lastProgress = Date.now();
    let closestEdge = Infinity;
    let recoveryStarted = false;
    let recovered;
    let previousState = '';
    let lastMove;
    let title = '';
    const status = document.createElement('div');
    status.setAttribute('role', 'status');
    status.setAttribute('data-chat-export-status', '');
    status.setAttribute('aria-live', 'polite');
    status.style.cssText = 'position:fixed;bottom:20px;right:20px;z-index:2147483647;background:#172033;color:white;padding:14px 18px;border-radius:10px;font:14px system-ui;box-shadow:0 4px 20px #0004;max-width:340px';
    status.textContent = 'Sohbet mesajları bekleniyor…';
    document.body.appendChild(status);
    // A snapshot may itself be waiting for media. Check its deadline even
    // before it returns the first batch to the scrolling loop.
    function monitor(work, fallback) {
      return new Promise((resolve, reject) => {
        pending = {
          since: Date.now(), reject,
          timeout: () => fallback ? resolve(fallback) :
            reject(failure('Mesajların okunması 45 saniyedir ilerlemiyor. Sayfayı yenileyip tekrar deneyin.')),
        };
        Promise.resolve().then(work).then(resolve, reject);
      }).finally(() => { pending = null; });
    }
    function report(index, total) {
      if (!pending) return;
      pending.since = Date.now();
      phase = 'reading';
      const label = `Mesajlar okunuyor… ${index} / ${total}`;
      if (status.textContent !== label) status.textContent = label;
    }
    const cancel = () => pending?.reject(signal.reason);
    signal?.addEventListener('abort', cancel, { once: true });
    const heartbeat = setInterval(() => {
      if (pending) {
        try { checkLocation(); } catch (error) { pending.reject(error); }
        if (Date.now() - pending.since >= stallTimeout) pending.timeout();
      }
      try { Ext.runtime.sendMessage({ action: 'HISTORY_PROGRESS', phase, count: records.size }).catch(() => {}); } catch (_) {}
    }, 1000);
    try {
      while (true) {
        checkLocation();
        const batch = await monitor(() => snapshot(report));
        checkLocation();
        const messages = batch.messages || [];
        // A route can finish rendering after the URL changed. New conversation
        // roots and replacements at rest must not append to the old window.
        if (records.size && (batch.reset || (thread && batch.root && batch.root !== thread) ||
            (!lastMove && messages.length && !messages.some(m => records.has(m._historyKey))))) {
          restoreScroll();
          scroller = null;
          records.clear();
          order = [];
          lastMove = null;
          quietSince = Date.now();
          previousState = '';
          title = '';
        }
        thread = batch.root || thread;
        title = batch.title || title;
        // Until a turn mounts, page layout changes say nothing about chat progress.
        if (!records.size && !messages.length) {
          phase = 'waiting';
          const elapsed = Date.now() - lastProgress;
          if (elapsed >= stallTimeout) throw failure('Sohbet mesajları bulunamadı. Sohbeti açıp sayfayı yeniledikten sonra tekrar deneyin.');
          // Check the DOM again after recovery finishes. A late mount takes
          // precedence and must pass the normal history checks.
          // On a fresh navigation, an API response may beat the initial render.
          // Give interactive controls time to mount before using plain text.
          if (recovered?.length && elapsed >= 1800 && !isLoading(document.scrollingElement)) {
            return { title, messages: recovered, fromApi: true };
          }
          if (recoverEmpty && !recoveryStarted) {
            recoveryStarted = true;
            status.textContent = 'Sohbet verileri kontrol ediliyor…';
            recoverEmpty().then((result) => { recovered = result; }, () => { recovered = []; });
          } else if (recovered) {
            status.textContent = 'Sohbet mesajları bekleniyor…';
          }
          await pause(100);
          continue;
        }
        // A late-mounted conversation can have its own scroll area inside the page.
        const nextScroller = batch.anchor ? findScroller(batch.anchor) : scroller || document.scrollingElement;
        if (!nextScroller) throw failure('Sohbetin kaydırma alanı bulunamadı. Sayfayı yenileyip tekrar deneyin.');
        if (nextScroller !== scroller) {
          restoreScroll();
          scroller = nextScroller;
          saved = { behavior: scroller.style.scrollBehavior, left: scroller.scrollLeft, bottom: scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop };
          scroller.style.scrollBehavior = 'auto';
          direction = 'down';
          lastMove = null;
          closestEdge = Infinity;
          quietSince = Date.now();
        }
        const previousCount = records.size;
        // If a virtualized list recycled the whole window during a jump,
        // backtrack until we have a common message or adjacent turn indices.
        // Do not concatenate disconnected chunks and silently lose a turn.
        if (lastMove && messages.length && !messages.some(m => records.has(m._historyKey))) {
          const edge = direction === 'up' ? messages.at(-1) : messages[0];
          const known = direction === 'up' ? records.get(order[0]) : records.get(order.at(-1));
          const step = direction === 'up' ? -1 : 1;
          const adjacent = (Number.isInteger(edge._turnIndex) && Number.isInteger(known?._turnIndex) &&
            edge._turnIndex === known._turnIndex + step) ||
            (batch.positions?.has(edge.id) && batch.positions.get(edge.id) === batch.positions.get(known?.id) + step);
          if (!adjacent) {
            if (Date.now() - lastProgress >= stallTimeout) throw failure('Sohbet bölümleri birleştirilemedi. Eksik dosya oluşturulmadı.');
            if (Math.abs(lastMove.from - scroller.scrollTop) <= 2) {
              if (Date.now() - lastMove.started > 1500) throw failure('Ardışık mesajlar doğrulanamadı. Eksik dosya oluşturulmadı.');
              await pause(60);
              continue;
            }
            const middle = (lastMove.from + scroller.scrollTop) / 2;
            scroller.scrollTo({ top: middle, behavior: 'instant' });
            await pause(35);
            continue;
          }
        }
        if (!messages.length || batch.anchor?.isConnected === false || batch.tail?.isConnected === false) {
          if (Date.now() - lastProgress >= stallTimeout) throw failure('Sohbet bölümü yüklenemedi. Eksik dosya oluşturulmadı.');
          await pause(60);
          continue;
        }
        // React can keep the previous nodes briefly after a scroll event.
        // Wait for the new window before treating that offset as verified.
        if (lastMove && Date.now() - lastMove.started < 120 &&
            lastMove.first === messages[0]._historyKey && lastMove.last === messages.at(-1)._historyKey) {
          await pause(32);
          continue;
        }
        lastMove = null;
        let changed = false;
        const visible = new Set();
        for (const message of messages) {
          const key = message._historyKey;
          if (!key) throw failure('Mesaj kimliği belirlenemedi; eksik aktarım engellendi.');
          if (visible.has(key)) continue;
          visible.add(key);
          const old = records.get(key);
          if (!old || old.html !== message.html) changed = true;
          records.set(key, message);
        }
        order = mergeWindow(order, visible, direction);
        const now = Date.now();
        const remaining = direction === 'up' ? scroller.scrollTop : scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
        if (records.size > previousCount || (Number.isFinite(closestEdge) && remaining < closestEdge)) lastProgress = now;
        closestEdge = Math.min(closestEdge, remaining);
        const state = `${direction}:${scroller.scrollTop}:${scroller.scrollHeight}:${messages.map((m) => m._historyKey).join('|')}`;
        if (changed || state !== previousState) {
          quietSince = now;
          previousState = state;
        }
        phase = direction;
        status.textContent = `Sohbetin tamamı yükleniyor… ${records.size} mesaj alındı. ${direction === 'up' ? 'Önceki mesajlar kontrol ediliyor.' : 'Son mesajlara ulaşılıyor.'}`;
        const busy = isLoading(scroller);
        const atEdge = remaining <= 2;
        if (busy) quietSince = now;
        // The authenticated path can certify the list immediately. Otherwise
        // verify both scroll boundaries, including a quiet period for lazy mounts.
        const covered = !busy && batch.complete === true;
        if (covered || (atEdge && !busy && now - quietSince >= (direction === 'up' ? 650 : 180))) {
          if (!covered && direction === 'down') {
            direction = 'up';
            closestEdge = Infinity;
            quietSince = now;
            continue;
          } else {
            const result = covered ? messages.slice() : order.map((key) => records.get(key));
            const indexed = result.filter((m) => Number.isInteger(m._turnIndex));
            // Only a complete identity mapping can override the merged DOM
            // sequence. Never infer pairs from roles or repeated message text.
            if (batch.positions?.size && result.every(m => m.id && batch.positions.has(m.id))) {
              result.sort((a, b) => batch.positions.get(a.id) - batch.positions.get(b.id));
            } else if (indexed.length === result.length) {
              result.sort((a, b) => a._turnIndex - b._turnIndex);
            }
            const indices = [...new Set(indexed.map((m) => m._turnIndex))].sort((a, b) => a - b);
            const gap = indices.some((value, i) => i > 0 && value > indices[i - 1] + 1);
            if (!result.length || result[0].role !== 'user' || indices[0] > 1 || gap) {
              // A top boundary with missing earlier turns is not completion.
              if (now - lastProgress >= stallTimeout) throw failure('Sohbetin önceki mesajları yüklenemedi. Eksik dosya oluşturulmadı; bağlantıyı kontrol edip tekrar deneyin.');
            } else {
              // Keep the heartbeat alive while optional session data is being
              // fetched. Only a verified, complete DOM history can be used alone.
              phase = 'finishing';
              status.textContent = `${result.length} mesaj alındı. Ekler kontrol ediliyor…`;
              const messages = enrich ? await monitor(() => enrich(result), result) : result;
              checkLocation();
              return { title, messages };
            }
          }
        }
        if (now - lastProgress >= stallTimeout) throw failure('Sohbet yüklemesi 45 saniyedir ilerlemiyor. Eksik dosya oluşturulmadı; tekrar deneyin.');
        if (!atEdge && !busy) {
          const destination = nextWindow(scroller, batch, direction);
          lastMove = { from: scroller.scrollTop, started: now, first: messages[0]._historyKey, last: messages.at(-1)._historyKey };
          scroller.scrollTo({ top: destination, behavior: 'instant' });
          await pause(32);
        } else {
          await pause(busy || now - quietSince > 650 ? 120 : 60);
        }
      }
    } finally {
      signal?.removeEventListener('abort', cancel);
      clearInterval(heartbeat);
      status.remove();
      restoreScroll();
    }
  }
  globalThis.ChatGPTHistory = { collect };
})();
