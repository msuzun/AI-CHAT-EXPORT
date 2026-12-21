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

  async function collect(snapshot, recoverEmpty, enrich) {
    const sourceUrl = location.href;
    function checkLocation() {
      if (location.href !== sourceUrl) throw failure('Sohbet değişti. Aktarım durduruldu. Doğru sohbeti açıp tekrar deneyin.');
    }
    let scroller, saved;
    function restoreScroll() {
      if (!scroller) return;
      scroller.style.scrollBehavior = saved.behavior;
      // Preserve distance from the bottom when older turns have been prepended.
      if (location.href === sourceUrl && scroller.isConnected) scroller.scrollTo({ top: Math.max(0, scroller.scrollHeight - scroller.clientHeight - saved.bottom), left: saved.left, behavior: 'instant' });
    }
    const records = new Map();
    const order = [];
    let direction = 'down';
    let phase = 'waiting';
    let pending;
    let quietSince = Date.now();
    let lastProgress = Date.now();
    let closestEdge = Infinity;
    let recoveryStarted = false;
    let recovered;
    let previousState = '';
    let title = '';
    const status = document.createElement('div');
    status.setAttribute('role', 'status');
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
        title = batch.title || title;
        const messages = batch.messages || [];
        // Until a turn mounts, page layout changes say nothing about chat progress.
        if (!records.size && !messages.length) {
          phase = 'waiting';
          const elapsed = Date.now() - lastProgress;
          if (elapsed >= stallTimeout) throw failure('Sohbet mesajları bulunamadı. Sohbeti açıp sayfayı yeniledikten sonra tekrar deneyin.');
          // Check the DOM again after recovery finishes. A late mount takes
          // precedence and must pass the normal history checks.
          if (recovered?.length) return { title, messages: recovered, fromApi: true };
          if (recoverEmpty && !recoveryStarted && elapsed >= 2000) {
            recoveryStarted = true;
            status.textContent = 'Sohbet verileri kontrol ediliyor…';
            recoverEmpty().then((result) => { recovered = result; }, () => { recovered = []; });
          } else if (recovered) {
            status.textContent = 'Sohbet mesajları bekleniyor…';
          }
          await pause(500);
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
          closestEdge = Infinity;
          quietSince = Date.now();
        }
        const previousCount = records.size;
        let changed = false;
        // Insert new turns before their next known neighbour; preserve repeated text.
        for (let i = messages.length - 1; i >= 0; i--) {
          const message = messages[i];
          const key = message._historyKey;
          if (!key) throw failure('Mesaj kimliği belirlenemedi; eksik aktarım engellendi.');
          const old = records.get(key);
          if (!old) {
            const next = messages.slice(i + 1).find((m) => records.has(m._historyKey));
            const at = next ? order.indexOf(next._historyKey) : direction === 'up' && order.length ? 0 : order.length;
            order.splice(at, 0, key);
          }
          if (!old || old.html !== message.html) changed = true;
          records.set(key, message);
        }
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
        if (atEdge && !busy && now - quietSince >= (direction === 'up' ? 8000 : 2000)) {
          if (direction === 'down') {
            direction = 'up';
            closestEdge = Infinity;
            quietSince = now;
          } else {
            const result = order.map((key) => records.get(key));
            const indexed = result.filter((m) => Number.isInteger(m._turnIndex));
            const indices = [...new Set(indexed.map((m) => m._turnIndex))].sort((a, b) => a - b);
            const gap = indices.some((value, i) => i > 0 && value > indices[i - 1] + 1);
            if (!result.length || result[0].role !== 'user' || indices[0] > 1 || gap) {
              // A top boundary with missing earlier turns is not completion.
              if (now - lastProgress >= stallTimeout) throw failure('Sohbetin önceki mesajları yüklenemedi. Eksik dosya oluşturulmadı; bağlantıyı kontrol edip tekrar deneyin.');
            } else {
              if (indexed.length === result.length) result.sort((a, b) => a._turnIndex - b._turnIndex);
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
        const step = Math.max(100, Math.floor(scroller.clientHeight * 0.65));
        const destination = direction === 'up' ? Math.max(0, scroller.scrollTop - step) : Math.min(scroller.scrollHeight - scroller.clientHeight, scroller.scrollTop + step);
        scroller.scrollTo({ top: destination, behavior: 'instant' });
        await pause(500);
      }
    } finally {
      clearInterval(heartbeat);
      status.remove();
      restoreScroll();
    }
  }
  globalThis.ChatGPTHistory = { collect };
})();
