/** Reconstruct authored Canvas apps from the active branch without running their code. */
(function () {
  if (globalThis.ChatGPTCanvasHistory) return;

  function languageOf(data) {
    const raw = data.language || data.textdoc_type || data.type;
    if (typeof raw !== 'string') return;
    const type = raw.toLowerCase().replace(/^(code|text|application)\//, '');
    if (type === 'html') return 'html';
    if (['react', 'jsx', 'tsx'].includes(type)) return 'react';
    if (['js', 'javascript'].includes(type)) return 'javascript';
  }

  function payload(content) {
    if (content.textdoc || content.canvas || content.content_type === 'textdoc' ||
        typeof content.content === 'string' || content.updates) return content;
    const parts = Array.isArray(content.parts) ? content.parts : [];
    let raw = content.text ?? (parts.length === 1 ? parts[0] : parts.every(p => typeof p === 'string') && parts.join(''));
    if (raw?.type === 'text' || raw?.content_type === 'text') raw = raw.text;
    if (raw && typeof raw === 'object') return raw;
    if (typeof raw !== 'string') return {};
    try { return JSON.parse(raw) || {}; } catch (_) {
      // Some tool acknowledgements carry only the new document identifier.
      return { textdoc_id: raw.match(/\btextdoc_id\s*:?\s*['"]?([\w-]+)/)?.[1] };
    }
  }

  // Recognize common whole-document updates and escaped literals only.
  // Never compile a pattern from the conversation or expand capture references.
  function edit(source, change) {
    const { pattern, replacement, multiple = false } = change || {};
    if (typeof pattern !== 'string' || typeof replacement !== 'string' || typeof multiple !== 'boolean') return;
    if (/^(?:\(\?s\))?\^?(?:\.\*|\[\\s\\S\]\*)\$?$/.test(pattern)) return replacement;
    if (!source || !pattern || /\\(?:\d|g<)|\$(?:\d|&)/.test(replacement)) return;
    let literal = '';
    for (let i = 0; i < pattern.length; i++) {
      const ch = pattern[i];
      if (ch === '\\') {
        const next = pattern[++i];
        if (!next || /[a-z\d]/i.test(next) && !'nrt'.includes(next)) return;
        literal += ({ n: '\n', r: '\r', t: '\t' })[next] || next;
      } else {
        if ('.^$*+?()[]{}|'.includes(ch)) return;
        literal += ch;
      }
    }
    if (!source.includes(literal)) return;
    if (!multiple) return source.replace(literal, () => replacement);
    // Bound expansion from repeated substitutions before allocating the result.
    const growth = replacement.length - literal.length;
    let size = source.length;
    if (growth > 0) {
      for (let i = source.indexOf(literal); i >= 0; i = source.indexOf(literal, i + literal.length)) {
        size += growth;
        if (size > 16 * 1024 * 1024) return;
      }
    }
    return source.replaceAll(literal, () => replacement);
  }

  function read(path) {
    const byId = new Map();
    const documents = new Set();
    let active, pending;
    for (const message of path || []) {
      const role = message?.author?.role;
      const tool = role === 'tool';
      if (!tool) pending = null;
      if (!tool && role !== 'assistant') continue;
      const target = tool ? message.author.name : message.recipient;
      if (typeof target !== 'string') continue;
      const operation = /^(?:canmore|canvas)\.(create|update)_textdoc$/.exec(target)?.[1];
      const content = message.content;
      if ((!operation && !(tool && ['canvas', 'canmore'].includes(target))) ||
          !content || message.channel === 'analysis' || message.metadata?.is_visually_hidden_from_conversation ||
          ['thoughts', 'reasoning_recap'].includes(content.content_type) || message.status === 'in_progress') continue;

      const value = payload(content);
      const data = value.textdoc || value.canvas || value;
      const key = data.textdoc_id || data.canvas_id || data.id || value.textdoc_id || value.canvas_id;
      const source = data.content ?? data.source ?? (data !== value || data.content_type === 'textdoc' ? data.text : undefined);
      const update = operation === 'update' || Array.isArray(data.updates);
      const failed = value.error || value.success === false || message.status === 'failed';
      const paired = tool && pending && (!operation || operation === pending.operation) &&
        (!key || !pending.doc.key || key === pending.doc.key);
      let doc = (key && byId.get(key)) || (paired && pending.doc);
      if (!doc && update && (!key || !active?.key)) doc = active;

      if (tool && typeof source !== 'string' && (paired || !update && !languageOf(data))) {
        // Acknowledgements link the server-assigned ID to the preceding call.
        // An echoed list of edits must not be applied a second time.
        if (doc && key) { doc.key = key; byId.set(key, doc); }
        if (paired && failed) doc.source = undefined;
        pending = null;
        continue;
      }
      if (!doc) doc = {};
      if (key) { doc.key = key; byId.set(key, doc); }
      doc.id = message.id || '';
      const title = [data.name, data.title, doc.title].find(t =>
        typeof t === 'string' && t.trim() && !/(?:https?:\/\/|blob:|data:|token=)/i.test(t));
      doc.title = title?.trim().slice(0, 160) || 'Canvas';
      doc.language = languageOf(data) || languageOf(value) || doc.language;
      if (failed) doc.source = undefined;
      else if (typeof source === 'string') doc.source = source;
      else if (update && Array.isArray(data.updates)) {
        for (const change of data.updates) doc.source = edit(doc.source, change);
      } else doc.source = undefined;
      active = doc;
      pending = tool ? null : { operation, doc };
      documents.delete(doc);
      documents.add(doc);
    }
    return Array.from(documents).filter(doc => doc.language).map(({ id, title, language, source }) =>
      source?.trim() && !/^\s*(?:https?:|blob:|data:|file:)/i.test(source)
        ? { id, title, language, source } : { id, title, unavailable: true });
  }

  globalThis.ChatGPTCanvasHistory = { read };
})();
