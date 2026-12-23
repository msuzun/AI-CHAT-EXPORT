const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function fixture(busy = false) {
  let now = 0;
  let tick, removed = false;
  const progress = [];
  const spinner = { closest: () => null, getClientRects: () => [{}], style: { visibility: 'visible' } };
  const scroller = (scrollHeight, scrollTop, parentElement = null) => ({
    parentElement, scrollHeight, scrollTop, scrollLeft: 0, clientHeight: 500, isConnected: true,
    style: { overflowY: 'auto', scrollBehavior: 'smooth' },
    querySelectorAll: () => busy ? [spinner] : [],
    scrollTo({ top }) { this.scrollTop = Math.max(0, Math.min(top, this.scrollHeight - this.clientHeight)); },
  });
  const page = scroller(500, 0);
  const chat = scroller(1000, 250, page);
  const wrapper = scroller(500, 0, chat);
  const anchor = { parentElement: wrapper, isConnected: true };
  const document = {
    scrollingElement: page, querySelector: () => null,
    body: { appendChild() {} },
    createElement: () => ({ style: {}, setAttribute() {}, remove() { removed = true; } }),
  };
  const ctx = vm.createContext({
    document, location: { href: 'https://chatgpt.com/c/test' },
    getComputedStyle: el => el.style, Date: { now: () => now },
    Ext: { runtime: { sendMessage: async message => progress.push(message) } },
    setInterval(fn) { tick = fn; },
    clearInterval() { tick = null; },
    setTimeout(fn, ms) {
      now += ms;
      assert.ok(now <= 60000, 'collector failed to stop within 60 simulated seconds');
      fn();
    },
  });
  vm.runInContext(fs.readFileSync(require.resolve('../content/history-loader.js'), 'utf8'), ctx);
  return {
    collect: ctx.ChatGPTHistory.collect, now: () => now, page, chat, anchor, location: ctx.location,
    advance(ms) { now += ms; tick?.(); },
    progress, cleaned: () => removed && !tick,
  };
}

function turn(index) {
  const role = index % 2 ? 'user' : 'assistant';
  return { _historyKey: 'turn-' + index, _turnIndex: index, role, html: role === 'user' ? 'Repeat' : 'Answer' };
}

function liveWindow(...indices) {
  return indices.map(i => ({ ...turn(i), id: 'message-' + i, _turnIndex: null }));
}

test('a new transcript replaces the previous window even when the URL and scroller stay put', async () => {
  const f = fixture();
  f.chat.scrollHeight = f.chat.clientHeight;
  f.chat.scrollTop = 0;
  const oldRoot = {}, newRoot = {};
  let reads = 0;
  const result = await f.collect(() => {
    const old = ++reads === 1;
    return { root: old ? oldRoot : newRoot, messages: old ? liveWindow(5, 6) : liveWindow(1, 2), anchor: f.anchor };
  });
  assert.deepEqual(Array.from(result.messages), liveWindow(1, 2));
});

test('a route change cancels pending work even when the user immediately navigates back', async () => {
  const f = fixture();
  const controller = new AbortController();
  const work = f.collect(() => {
    controller.abort(new Error('route changed'));
    return new Promise(() => {});
  }, null, null, controller.signal);
  await assert.rejects(work, /route changed/);
  assert.ok(f.cleaned());
});

test('a late reply belongs immediately after its prompt even in an upward scroll window', async () => {
  const f = fixture();
  const result = await f.collect(() => ({
    messages: f.chat.scrollTop === 0 ? liveWindow(1, 2) : liveWindow(1, 3, 4, 5, 6, 7, 8),
    anchor: f.anchor,
  }));
  assert.deepEqual(Array.from(result.messages), liveWindow(1, 2, 3, 4, 5, 6, 7, 8));
});

test('a later DOM window corrects known IDs without dropping unmounted intermediate turns', async () => {
  const f = fixture();
  const result = await f.collect(() => ({
    messages: f.chat.scrollTop === 0 ? liveWindow(1, 2, 3, 4, 7) : liveWindow(1, 3, 4, 5, 6, 2, 7, 8),
    anchor: f.anchor,
  }));
  assert.deepEqual(Array.from(result.messages), liveWindow(1, 2, 3, 4, 5, 6, 7, 8));
});

test('complete API positions restore message order before checking the first role', async () => {
  const f = fixture();
  const messages = liveWindow(2, 1, 3, 4);
  const positions = new Map(liveWindow(1, 2, 3, 4).map((m, i) => [m.id, i]));
  const result = await f.collect(() => ({ messages, positions, anchor: f.anchor }));
  assert.deepEqual(Array.from(result.messages), liveWindow(1, 2, 3, 4));
});

test('partial API positions preserve DOM-only messages and consecutive same-role turns', async () => {
  const f = fixture();
  const messages = liveWindow(1, 3, 2, 4);
  const positions = new Map([['message-1', 0], ['message-2', 1], ['message-4', 2]]);
  const result = await f.collect(() => ({ messages, positions, anchor: f.anchor }));
  assert.deepEqual(Array.from(result.messages), messages);
});

test('mounted turns skip a very tall transcript in two jumps and restore position', async () => {
  const f = fixture();
  f.chat.scrollHeight = 800000;
  const jumps = [];
  const scroll = f.chat.scrollTo;
  f.chat.scrollTo = function (options) { jumps.push(options.top); scroll.call(this, options); };
  const messages = Array.from({ length: 200 }, (_, index) => turn(index + 1));
  f.anchor.getBoundingClientRect = () => ({ top: -f.chat.scrollTop });
  const tail = { getBoundingClientRect: () => ({ bottom: f.chat.scrollHeight - f.chat.scrollTop }) };
  const result = await f.collect(() => ({ messages, anchor: f.anchor, tail }));
  assert.deepEqual(Array.from(result.messages), messages);
  assert.deepEqual(jumps, [799500, 0, 250]);
  assert.ok(f.now() < 2000);
});

test('a complete verified batch avoids any history traversal', async () => {
  const f = fixture();
  let reads = 0;
  await f.collect(() => {
    reads++;
    return { complete: true, messages: [turn(1), turn(2)], anchor: f.anchor };
  });
  assert.equal(reads, 1);
  assert.equal(f.chat.scrollTop, 250);
});

test('mounted widgets take precedence over fast text recovery during navigation', async () => {
  const f = fixture();
  const result = await f.collect(() => ({
    messages: f.now() < 700 ? [] : [turn(1), { ...turn(2), html: 'Interactive task' }], anchor: f.anchor,
  }), async () => [turn(1), turn(2)]);
  assert.equal(result.messages[1].html, 'Interactive task');
});

test('unindexed, disconnected windows cannot be silently stitched together', async () => {
  const f = fixture();
  let reads = 0;
  await assert.rejects(f.collect(() => {
    const start = reads++ === 0 ? 1 : 7;
    return { messages: [turn(start), turn(start + 1)].map(m => ({ ...m, _turnIndex: null })), anchor: f.anchor };
  }), { code: 'HISTORY_INCOMPLETE' });
  assert.equal(f.chat.scrollTop, 250);
  assert.ok(f.cleaned());
});

test('a stalled first message fails after 45 seconds without leaving the progress overlay', async () => {
  const f = fixture();
  const result = f.collect(report => {
    report(1, 2);
    return new Promise(() => {});
  });
  await Promise.resolve();
  f.advance(44000);
  assert.equal(f.progress.at(-1).phase, 'reading');
  f.advance(1000);
  await assert.rejects(result, { code: 'HISTORY_INCOMPLETE', message: /okunması/ });
  assert.ok(f.cleaned());
});

test('media progress within a single slow reply resets its inactivity timeout', async () => {
  const f = fixture();
  let first = true;
  const data = await f.collect(report => {
    if (first) {
      first = false;
      report(2, 2);
      f.advance(23000);
      report(2, 2);
      f.advance(23000);
    }
    return { messages: [turn(1), turn(2)], anchor: f.anchor };
  });
  assert.equal(data.messages.length, 2);
  assert.ok(f.cleaned());
});

test('a stalled optional attachment lookup preserves the complete DOM history', async () => {
  const f = fixture();
  const data = await f.collect(() => ({
    messages: [turn(1), turn(2)], anchor: f.anchor,
  }), null, () => {
    f.advance(45000);
    return new Promise(() => {});
  });
  assert.deepEqual(Array.from(data.messages, m => m._turnIndex), [1, 2]);
  assert.equal(f.progress.at(-1).phase, 'finishing');
  assert.equal(f.progress.at(-1).count, 2);
  assert.equal(f.chat.scrollTop, 250);
  assert.ok(f.cleaned());
});

test('empty history times out despite layout changes and a pending recovery request', async () => {
  const f = fixture();
  let attempts = 0;
  await assert.rejects(f.collect(() => {
    f.page.scrollHeight += 2;
    return { messages: [], anchor: null };
  }, () => {
    attempts++;
    return new Promise(() => {});
  }), { code: 'HISTORY_INCOMPLETE' });
  assert.equal(attempts, 1);
  assert.equal(f.now(), 45000);
});

test('an empty page can recover the conversation before the timeout', async () => {
  const f = fixture();
  const messages = [turn(1), turn(2)];
  const data = await f.collect(() => ({ title: 'Chat', messages: [] }), async () => messages);
  assert.equal(data.title, 'Chat');
  assert.equal(data.messages, messages);
  assert.equal(data.fromApi, true);
  assert.ok(f.now() < 45000);
});

test('navigation during recovery never exports a different conversation', async () => {
  const f = fixture();
  await assert.rejects(f.collect(() => ({ messages: [] }), async () => {
    f.location.href = 'https://chatgpt.com/c/other';
    return [turn(1)];
  }), { code: 'HISTORY_INCOMPLETE', message: /Sohbet değişti/ });
});

test('a stuck history spinner still blocks partial export when turns are present', async () => {
  const f = fixture(true);
  await assert.rejects(f.collect(() => ({
    messages: [turn(1), turn(2)], anchor: f.anchor,
  })), { code: 'HISTORY_INCOMPLETE' });
  assert.equal(f.chat.scrollTop, 250);
});

test('late turns select the scrollable ancestor, retain virtualized messages and restore position', async () => {
  const f = fixture();
  const data = await f.collect(() => {
    if (f.now() < 11000) return { messages: [], anchor: null };
    const top = f.chat.scrollTop;
    const first = top === 0 ? 1 : top === 500 ? 3 : 2;
    if (top === 0) f.chat.scrollHeight = 1150; // Older history prepended above the original viewport.
    return { title: 'Test', messages: [turn(first), turn(first + 1)], anchor: f.anchor };
  });
  assert.deepEqual(Array.from(data.messages, m => m._turnIndex), [1, 2, 3, 4]);
  assert.equal(f.chat.scrollTop, 400);
  assert.equal(f.chat.style.scrollBehavior, 'smooth');
});

test('late DOM turns with an index gap take precedence over pending recovery', async () => {
  const f = fixture();
  let mounted = false;
  await assert.rejects(f.collect(() => ({
    title: 'Test', messages: mounted ? [turn(1), turn(3), turn(4)] : [], anchor: f.anchor,
  }), async () => {
    mounted = true;
    return [turn(1), turn(2)];
  }), { code: 'HISTORY_INCOMPLETE', message: /önceki mesajları/ });
  assert.equal(f.chat.scrollTop, 250);
  assert.equal(f.chat.style.scrollBehavior, 'smooth');
});
