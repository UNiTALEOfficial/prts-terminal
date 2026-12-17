// SDK 事件流归并：把 stream_event / assistant / result 去重与内容块对齐分开处理。
//
// 关键约束（见 PRTS-断线与正文丢失排查-20261217.md）：
// - 去重按稳定事件 UUID（无 UUID 时只按事件对象身份），绝不按整条 message.id 或正文文本去重；
// - 同一条消息的多个 assistant 片段共享 message.id（每个片段只带自己的单块），流式映射保留到消息结束；
// - 单块片段的局部索引可能都是 0：缺少真实索引时按「有序、同类型、尚未确认的流式块」匹配；
// - 工具按 tool id 关联；无法匹配的新块必须保留；
// - 成功结束缺最终正文时，只补一次 SDK 明确给出的非空 result；没有可靠正文时插入提示并可查看脱敏诊断。
//
// 诊断只允许记录：事件类型 ev、匿名消息编号 mid、块索引 idx、块类型 typ、长度 len、去重/匹配原因 why。
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  try { root.PRTSSdkStream = api; } catch (_) { /* ignore */ }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_DIAG = 600;
  const KEEP_DIAG = 400;
  const TOKEN = /^[a-z][a-z0-9_-]{0,31}$/i;
  const MID_RE = /^(msg#\d+|anon#\d+|-)$/;
  const EVS = new Set(['stream_event', 'assistant', 'user', 'result', 'system', 'event']);

  function safeEv(v) {
    if (typeof v === 'string' && EVS.has(v)) return v;
    const t = String(v == null ? '' : v);
    return TOKEN.test(t) ? t : 'event';
  }
  function safeTyp(v) {
    const t = String(v == null ? '' : v);
    return TOKEN.test(t) ? t : 'other';
  }
  function safeWhy(v) {
    const t = String(v == null ? '' : v);
    return TOKEN.test(t) ? t : 'event';
  }
  function safeMid(v) {
    const t = String(v == null ? '' : v);
    return MID_RE.test(t) ? t : '-';
  }
  function safeLen(v) {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  }
  function safeIdx(v) {
    const n = Number(v);
    return Number.isInteger(n) && n >= 0 ? n : -1;
  }

  function createState(run) {
    if (run && run._sdkStream) return run._sdkStream;
    const st = {
      messages: new Map(),
      idLabels: new Map(),
      labelSeq: 0,
      anonSeq: 0,
      activeKey: null,
      activeRawId: '',
      streamClosed: true,
      lastAssistantKey: null,
      lastMessageKey: null,
      seenUuids: new Set(),
      seenRefs: new WeakSet(),
      diag: [],
      fallbackApplied: false,
      missingNoteApplied: false
    };
    if (run && (typeof run === 'object' || typeof run === 'function')) {
      try {
        Object.defineProperty(run, '_sdkStream', { value: st, writable: true, enumerable: false, configurable: true });
      } catch (_) { try { run._sdkStream = st; } catch (_) { /* ignore */ } }
      if (!run.tools || typeof run.tools.get !== 'function') {
        try { run.tools = new Map(); } catch (_) { /* ignore */ }
      }
    }
    return st;
  }
  function stateOf(run) {
    return (run && run._sdkStream) || createState(run || {});
  }
  function stateArg(x) {
    if (!x) return null;
    if (x._sdkStream) return x._sdkStream;
    if (x.diag && x.messages) return x;
    return null;
  }

  function diag(st, ev, mid, idx, typ, len, why) {
    st.diag.push({
      ev: safeEv(ev),
      mid: safeMid(mid),
      idx: safeIdx(idx),
      typ: safeTyp(typ),
      len: safeLen(len),
      why: safeWhy(why)
    });
    if (st.diag.length > MAX_DIAG) st.diag.splice(0, st.diag.length - KEEP_DIAG);
  }

  function getDiagnostics(x) {
    const st = stateArg(x);
    if (!st) return [];
    return st.diag.map((d) => ({ ev: d.ev, mid: d.mid, idx: d.idx, typ: d.typ, len: d.len, why: d.why }));
  }
  function formatDiagnostics(x, maxLines) {
    const list = getDiagnostics(x);
    const tail = maxLines && list.length > maxLines ? list.slice(-maxLines) : list;
    return tail.map((d) => 'ev=' + d.ev + ' mid=' + d.mid + ' idx=' + d.idx + ' typ=' + d.typ + ' len=' + d.len + ' why=' + d.why).join('\n');
  }

  function eventDup(st, m) {
    if (!m || typeof m !== 'object') return 'invalid-event';
    if (typeof m.uuid === 'string' && m.uuid) {
      if (st.seenUuids.has(m.uuid)) return 'duplicate-uuid';
      st.seenUuids.add(m.uuid);
      return null;
    }
    try {
      if (st.seenRefs.has(m)) return 'duplicate-ref';
      st.seenRefs.add(m);
    } catch (_) { /* ignore */ }
    return null;
  }

  function labelForRaw(st, rawId) {
    if (!rawId) return null;
    let label = st.idLabels.get(rawId);
    if (!label) {
      label = 'msg#' + (++st.labelSeq);
      st.idLabels.set(rawId, label);
    }
    return label;
  }
  function newAnonMsg(st) {
    const n = ++st.anonSeq;
    const msg = {
      key: 'anon:' + n,
      rawId: '',
      anon: 'anon#' + n,
      byIndex: new Map(),
      confirmed: new Set(),
      blocks: []
    };
    st.messages.set(msg.key, msg);
    return msg;
  }
  function getMsgById(st, rawId) {
    const key = 'id:' + rawId;
    let msg = st.messages.get(key);
    if (!msg) {
      msg = {
        key,
        rawId,
        anon: labelForRaw(st, rawId),
        byIndex: new Map(),
        confirmed: new Set(),
        blocks: []
      };
      st.messages.set(key, msg);
    }
    return msg;
  }
  function activeLabel(st) {
    if (!st.activeKey) return '-';
    const msg = st.messages.get(st.activeKey);
    return msg ? msg.anon : '-';
  }
  function activeMsg(st) {
    if (st.activeKey && st.messages.has(st.activeKey)) return st.messages.get(st.activeKey);
    const msg = newAnonMsg(st);
    st.activeKey = msg.key;
    st.activeRawId = '';
    return msg;
  }
  function rawOfActive(st) {
    if (!st.activeKey) return '';
    const msg = st.messages.get(st.activeKey);
    return msg ? msg.rawId : '';
  }

  function touchBlock(b, opts) {
    if (!b || typeof b !== 'object') return;
    if (opts && typeof opts.touchBlock === 'function') {
      try { opts.touchBlock(b); return; } catch (_) { /* fall through */ }
    }
    const r = (b._rev || 0) + 1;
    try {
      Object.defineProperty(b, '_rev', { value: r, writable: true, enumerable: false, configurable: true });
    } catch (_) { try { b._rev = r; } catch (_) { /* ignore */ } }
  }
  function tagStream(b, msg, index, confirmed) {
    if (!b || !msg) return;
    try {
      Object.defineProperty(b, '_stream', {
        value: { key: msg.key, index, confirmed: !!confirmed },
        writable: true, enumerable: false, configurable: true
      });
    } catch (_) { /* ignore */ }
  }
  function confirmBlock(msg, b, index) {
    if (!msg || !b) return;
    msg.confirmed.add(b);
    tagStream(b, msg, index, true);
  }
  function allocIndex(msg, preferred) {
    if (Number.isInteger(preferred) && preferred >= 0 && !msg.byIndex.has(preferred)) return preferred;
    let n = 0;
    while (msg.byIndex.has(n)) n++;
    return n;
  }
  function findUnconfirmedSameType(msg, type) {
    let pick = null;
    for (const [idx, b] of msg.byIndex) {
      if (!b || b.type !== type || msg.confirmed.has(b)) continue;
      if (!pick || idx < pick.idx) pick = { idx, b };
    }
    return pick;
  }
  function lenOfBlock(b) {
    if (!b || typeof b !== 'object') return 0;
    if (b.type === 'text' || b.type === 'thinking') return typeof b.text === 'string' ? b.text.length : 0;
    if (b.type === 'tool') return typeof b.partial === 'string' ? b.partial.length : 0;
    return 0;
  }
  function lenOfContent(c) {
    if (!c || typeof c !== 'object') return 0;
    if (c.type === 'text') return typeof c.text === 'string' ? c.text.length : 0;
    if (c.type === 'thinking') return typeof c.thinking === 'string' ? c.thinking.length : 0;
    if (c.type === 'tool_result') return textLen(c.content);
    if (c.type === 'tool_use' || c.type === 'server_tool_use') return 0;
    return 0;
  }
  function textLen(v) {
    if (typeof v === 'string') return v.length;
    if (Array.isArray(v)) {
      let n = 0;
      for (const x of v) n += textLen(x);
      return n;
    }
    if (v && typeof v === 'object') {
      if (typeof v.text === 'string') return v.text.length;
      if (typeof v.content === 'string') return v.content.length;
    }
    return 0;
  }
  function nowOf(opts) {
    if (opts && typeof opts.now === 'function') {
      try { return opts.now(); } catch (_) { /* ignore */ }
    }
    return Date.now();
  }
  function noop(skipped) {
    return { skipped: skipped || null, added: [], changed: [], startedText: false };
  }

  // ---------------- stream_event ----------------
  function handleStreamEvent(run, m, ai, opts) {
    opts = opts || {};
    if (!m || typeof m !== 'object') return noop('invalid-event');
    const st = stateOf(run);
    if (!ai || !Array.isArray(ai.blocks)) return noop('no-ai-target');
    const dup = eventDup(st, m);
    if (dup) {
      diag(st, 'stream_event', activeLabel(st), -1, 'event', 0, dup);
      return noop(dup);
    }
    const e = m.event && typeof m.event === 'object' ? m.event : {};
    const etype = typeof e.type === 'string' && e.type ? e.type : 'unknown';

    if (etype === 'message_start') {
      const rawId = e.message && typeof e.message.id === 'string' ? e.message.id : '';
      const msg = rawId ? getMsgById(st, rawId) : newAnonMsg(st);
      st.activeKey = msg.key;
      st.activeRawId = rawId;
      st.lastMessageKey = msg.key;
      st.streamClosed = false;
      diag(st, 'stream_event', msg.anon, -1, 'message_start', 0, 'message-start');
      return { skipped: null, added: [], changed: [], startedText: false };
    }

    if (etype === 'content_block_start') {
      const msg = activeMsg(st);
      const cb = e.content_block && typeof e.content_block === 'object' ? e.content_block : {};
      const typeRaw = typeof cb.type === 'string' ? cb.type : 'unknown';
      const type = typeRaw === 'tool_use' || typeRaw === 'server_tool_use' ? 'tool' : typeRaw;
      let index = Number.isInteger(e.index) && e.index >= 0 ? e.index : allocIndex(msg, 0);
      const existing = msg.byIndex.get(index);
      if (existing) {
        if (existing.type === type) {
          diag(st, 'stream_event', msg.anon, index, type, lenOfBlock(existing), 'index-exists');
          return noop('index-exists');
        }
        // 同索引但类型不同：保留旧块，建立新块并让该索引后续增量指向新块
        diag(st, 'stream_event', msg.anon, index, type, 0, 'index-conflict');
      }
      let b = null;
      if (type === 'text') {
        b = { type: 'text', text: typeof cb.text === 'string' ? cb.text : '' };
      } else if (type === 'thinking') {
        b = { type: 'thinking', text: typeof cb.thinking === 'string' ? cb.thinking : '' };
      } else if (type === 'tool') {
        if (cb.id && run && run.tools && run.tools.has(cb.id)) {
          diag(st, 'stream_event', msg.anon, index, 'tool', 0, 'tool-exists');
          return noop('tool-exists');
        }
        b = { type: 'tool', id: cb.id, name: cb.name, status: 'run', partial: '', t0: nowOf(opts) };
        if (cb.id && run && run.tools) run.tools.set(cb.id, b);
      } else {
        diag(st, 'stream_event', msg.anon, index, typeRaw, 0, 'unsupported-block');
        return noop('unsupported-block');
      }
      msg.byIndex.set(index, b);
      msg.blocks.push(b);
      ai.blocks.push(b);
      tagStream(b, msg, index, false);
      touchBlock(b, opts);
      diag(st, 'stream_event', msg.anon, index, type, lenOfBlock(b), 'stream-start');
      return {
        skipped: null, added: [b], changed: [], startedText: type === 'text' || type === 'thinking',
        toolBlocks: type === 'tool' ? [b] : []
      };
    }

    if (etype === 'content_block_delta') {
      const msg = activeMsg(st);
      const d = e.delta && typeof e.delta === 'object' ? e.delta : {};
      let index = Number.isInteger(e.index) && e.index >= 0 ? e.index : null;
      if (index === null) {
        if (msg.byIndex.size === 1) index = msg.byIndex.keys().next().value;
        else {
          diag(st, 'stream_event', msg.anon, -1, 'unknown', 0, 'missing-index');
          return noop('missing-index');
        }
      }
      let piece = '';
      if (d.type === 'text_delta') piece = typeof d.text === 'string' ? d.text : '';
      else if (d.type === 'thinking_delta') piece = typeof d.thinking === 'string' ? d.thinking : '';
      else if (d.type === 'input_json_delta') piece = typeof d.partial_json === 'string' ? d.partial_json : '';
      else {
        diag(st, 'stream_event', msg.anon, index, typeof d.type === 'string' ? d.type : 'delta', 0, 'unsupported-delta');
        return noop('unsupported-delta');
      }
      let b = msg.byIndex.get(index);
      if (!b) {
        if (d.type === 'text_delta' || d.type === 'thinking_delta') {
          const type = d.type === 'text_delta' ? 'text' : 'thinking';
          b = { type, text: piece };
          msg.byIndex.set(index, b);
          msg.blocks.push(b);
          ai.blocks.push(b);
          tagStream(b, msg, index, false);
          touchBlock(b, opts);
          diag(st, 'stream_event', msg.anon, index, type, piece.length, 'implicit-block');
          return { skipped: null, added: [b], changed: [], startedText: false };
        }
        diag(st, 'stream_event', msg.anon, index, 'tool', piece.length, 'no-block');
        return noop('no-block');
      }
      // 最终快照已给出整块内容，迟到的增量不应追加到快照后。
      if (msg.confirmed.has(b) && (b.type === 'text' || b.type === 'thinking')) {
        diag(st, 'stream_event', msg.anon, index, b.type, piece.length, 'already-confirmed');
        return noop('already-confirmed');
      }
      if (d.type === 'text_delta') {
        if (b.type !== 'text') {
          diag(st, 'stream_event', msg.anon, index, b.type, piece.length, 'type-mismatch');
          return noop('type-mismatch');
        }
        b.text = (b.text || '') + piece;
      } else if (d.type === 'thinking_delta') {
        if (b.type !== 'thinking') {
          diag(st, 'stream_event', msg.anon, index, b.type, piece.length, 'type-mismatch');
          return noop('type-mismatch');
        }
        b.text = (b.text || '') + piece;
      } else {
        if (b.type !== 'tool') {
          diag(st, 'stream_event', msg.anon, index, b.type, piece.length, 'type-mismatch');
          return noop('type-mismatch');
        }
        b.partial = (b.partial || '') + piece;
      }
      touchBlock(b, opts);
      diag(st, 'stream_event', msg.anon, index, b.type, piece.length, 'stream-delta');
      return { skipped: null, added: [], changed: [b], startedText: false };
    }

    if (etype === 'content_block_stop') {
      if (!st.activeKey || !st.messages.has(st.activeKey)) {
        diag(st, 'stream_event', '-', Number.isInteger(e.index) ? e.index : -1, 'block', 0, 'no-active-message');
        return noop('no-active-message');
      }
      const msg = st.messages.get(st.activeKey);
      const index = Number.isInteger(e.index) && e.index >= 0 ? e.index : -1;
      const b = index >= 0 ? msg.byIndex.get(index) : null;
      diag(st, 'stream_event', msg.anon, index, b ? b.type : 'block', b ? lenOfBlock(b) : 0, 'stream-stop');
      return { skipped: null, added: [], changed: [], startedText: false };
    }

    if (etype === 'message_stop') st.streamClosed = true;
    diag(st, 'stream_event', activeLabel(st), -1, etype, 0, etype === 'message_stop' ? 'message-stop' : 'stream-event');
    return { skipped: null, added: [], changed: [], startedText: false };
  }

  // ---------------- assistant ----------------
  function handleAssistant(run, m, ai, opts) {
    opts = opts || {};
    if (!m || typeof m !== 'object') return { skipped: 'invalid-event', added: [], changed: [], tools: [], parent: null };
    const st = stateOf(run);
    if (!ai || !Array.isArray(ai.blocks)) return { skipped: 'no-ai-target', added: [], changed: [], tools: [], parent: null };
    const rawId = m.message && typeof m.message.id === 'string' ? m.message.id : '';
    const dup = eventDup(st, m);
    if (dup) {
      let mid = rawId ? labelForRaw(st, rawId) : (st.activeKey ? activeLabel(st) : '-');
      diag(st, 'assistant', mid, -1, 'event', 0, dup);
      return { skipped: dup, added: [], changed: [], tools: [], parent: null };
    }
    const content = m.message && m.message.content;
    if (!Array.isArray(content)) {
      diag(st, 'assistant', rawId ? labelForRaw(st, rawId) : (st.activeKey ? activeLabel(st) : '-'), -1, 'event', 0, 'invalid-content');
      return { skipped: 'invalid-content', added: [], changed: [], tools: [], parent: null };
    }

    if (m.parent_tool_use_id) {
      const mid = rawId ? labelForRaw(st, rawId) : (st.activeKey && !rawOfActive(st) ? activeLabel(st) : '-');
      const parent = run && run.tools ? run.tools.get(m.parent_tool_use_id) : null;
      if (!parent) {
        diag(st, 'assistant', mid, -1, 'subagent', 0, 'no-parent');
        return { skipped: 'no-parent', added: [], changed: [], tools: [], parent: null };
      }
      parent.children = parent.children || [];
      const added = [], changed = [], tools = [];
      for (let i = 0; i < content.length; i++) {
        const c = content[i];
        if (!c || typeof c !== 'object') continue;
        if (c.type === 'tool_use' || c.type === 'server_tool_use') {
          let b = run.tools.get(c.id);
          const isNew = !b;
          if (isNew) {
            b = { type: 'tool', id: c.id, name: c.name, input: c.input, status: 'run', t0: nowOf(opts) };
            parent.children.push(b);
            run.tools.set(c.id, b);
            added.push(b);
          } else {
            changed.push(b);
          }
          b.input = c.input;
          delete b.partial;
          touchBlock(b, opts);
          tools.push(b);
          diag(st, 'assistant', mid, i, 'tool_use', 0, isNew ? 'subagent-tool-new' : 'subagent-tool-id');
        } else {
          const type = c.type === 'text' ? 'text' : c.type === 'thinking' ? 'thinking' : 'other';
          diag(st, 'assistant', mid, i, type, lenOfContent(c), 'subagent-ignored');
        }
      }
      return { skipped: null, added, changed, tools, parent };
    }

    if (!content.length) {
      const mid = rawId ? labelForRaw(st, rawId) : (st.activeKey && !rawOfActive(st) ? activeLabel(st) : '-');
      diag(st, 'assistant', mid, -1, 'event', 0, 'empty-content');
      return { skipped: 'empty-content', added: [], changed: [], tools: [], parent: null };
    }

    let msg;
    if (rawId) {
      msg = getMsgById(st, rawId);
    } else if (st.activeKey && !st.activeRawId) {
      msg = st.messages.get(st.activeKey) || activeMsg(st);
    } else if (st.lastAssistantKey) {
      const last = st.messages.get(st.lastAssistantKey);
      if (last && !last.rawId) msg = last;
    }
    if (!msg) msg = newAnonMsg(st);
    st.lastAssistantKey = msg.key;
    st.lastMessageKey = msg.key;

    const snapshot = content.length > 1;
    const added = [], changed = [], tools = [];
    for (let i = 0; i < content.length; i++) {
      const c = content[i];
      if (!c || typeof c !== 'object') continue;
      const explicitIdx = Number.isInteger(c.index) && c.index >= 0 ? c.index : null;
      const trueIndex = snapshot ? i : explicitIdx;

      if (c.type === 'tool_use' || c.type === 'server_tool_use') {
        let b = run && run.tools ? run.tools.get(c.id) : null;
        const isNew = !b;
        if (isNew) {
          const idx = trueIndex !== null && !msg.byIndex.has(trueIndex) ? trueIndex : allocIndex(msg, trueIndex !== null ? trueIndex + 1 : 0);
          b = { type: 'tool', id: c.id, name: c.name, input: c.input, status: 'run', t0: nowOf(opts) };
          msg.byIndex.set(idx, b);
          msg.blocks.push(b);
          ai.blocks.push(b);
          confirmBlock(msg, b, idx);
          if (run && run.tools) run.tools.set(c.id, b);
          added.push(b);
          b.input = c.input;
          delete b.partial;
          touchBlock(b, opts);
          tools.push(b);
          diag(st, 'assistant', msg.anon, idx, 'tool_use', 0, 'tool-new');
        } else {
          b.input = c.input;
          delete b.partial;
          touchBlock(b, opts);
          changed.push(b);
          tools.push(b);
          diag(st, 'assistant', msg.anon, trueIndex !== null && msg.byIndex.get(trueIndex) === b ? trueIndex : -1, 'tool_use', 0, 'tool-id');
        }
        continue;
      }

      if (c.type !== 'text' && c.type !== 'thinking') {
        diag(st, 'assistant', msg.anon, trueIndex !== null ? trueIndex : i, typeof c.type === 'string' ? c.type : 'other', lenOfContent(c), 'ignored-block');
        continue;
      }
      const type = c.type;
      const value = type === 'text'
        ? (typeof c.text === 'string' ? c.text : '')
        : (typeof c.thinking === 'string' ? c.thinking : '');

      let target = null, usedIdx = -1, matched = false;
      if (trueIndex !== null) {
        const cand = msg.byIndex.get(trueIndex);
        if (cand && cand.type === type) {
          target = cand; usedIdx = trueIndex; matched = true;
        }
      } else {
        const pick = findUnconfirmedSameType(msg, type);
        if (pick) {
          target = pick.b; usedIdx = pick.idx; matched = true;
        }
      }

      if (matched && target) {
        confirmBlock(msg, target, usedIdx);
        let didChange = false;
        if (target.text !== value) {
          target.text = value;
          touchBlock(target, opts);
          didChange = true;
          changed.push(target);
        }
        diag(st, 'assistant', msg.anon, usedIdx, type, value.length, didChange ? 'matched-updated' : 'matched-same');
      } else {
        let idx;
        if (trueIndex !== null) {
          idx = msg.byIndex.has(trueIndex) ? allocIndex(msg, trueIndex + 1) : trueIndex;
        } else {
          idx = allocIndex(msg, 0);
        }
        const b = { type, text: value };
        msg.byIndex.set(idx, b);
        msg.blocks.push(b);
        ai.blocks.push(b);
        confirmBlock(msg, b, idx);
        touchBlock(b, opts);
        added.push(b);
        diag(st, 'assistant', msg.anon, idx, type, value.length, 'new-block');
      }
    }
    return {
      skipped: null, added, changed, tools, parent: null,
      contextUsage: (m.message && m.message.usage) || null
    };
  }

  // ---------------- result ----------------
  function msgHasNonEmptyText(msg) {
    if (!msg) return false;
    for (const b of msg.byIndex.values()) {
      if (b && b.type === 'text' && typeof b.text === 'string' && b.text.trim()) return true;
    }
    return false;
  }
  function handleResult(run, m, ai, opts) {
    opts = opts || {};
    const base = { skipped: null, added: [], changed: [], fallback: false, missing: null, success: false, aborted: false, finalTextOk: false };
    if (!m || typeof m !== 'object') return Object.assign(base, { skipped: 'invalid-event' });
    const st = stateOf(run);
    if (!ai || !Array.isArray(ai.blocks)) return Object.assign(base, { skipped: 'no-ai-target' });
    const len = typeof m.result === 'string' ? m.result.length : 0;
    const dup = eventDup(st, m);
    if (dup) {
      diag(st, 'result', '-', -1, 'result', len, dup);
      return Object.assign(base, { skipped: dup });
    }
    const success = !m.is_error && (m.subtype === 'success' || m.subtype == null);
    const aborted = !!(opts.aborted) || !!(run && run.stopping) || !!m.aborted;
    if (!success) {
      diag(st, 'result', '-', -1, 'result', len, aborted ? 'aborted' : 'error');
      return Object.assign(base, { success: false, aborted });
    }
    if (aborted) {
      diag(st, 'result', '-', -1, 'result', len, 'aborted');
      return Object.assign(base, { success: true, aborted: true });
    }

    // 最后一次请求可能只收到 message_start 和部分增量。不能把前一条进度当成最终答复。
    let finalMsg = st.lastMessageKey ? st.messages.get(st.lastMessageKey) : null;
    if (!finalMsg && st.activeKey) finalMsg = st.messages.get(st.activeKey);
    const mid = finalMsg ? finalMsg.anon : '-';

    const resultText = typeof m.result === 'string' ? m.result : '';
    if (msgHasNonEmptyText(finalMsg)) {
      // 只修补未确认、可无歧义对齐的单段正文，保留块身份和顺序。
      const texts = finalMsg.blocks.filter((b) => b.type === 'text');
      const b = texts[0];
      if (texts.length === 1 && !finalMsg.confirmed.has(b) && !st.fallbackApplied &&
          resultText.length > b.text.length && resultText.startsWith(b.text)) {
        const idx = b._stream.index;
        b.text = resultText;
        confirmBlock(finalMsg, b, idx);
        touchBlock(b, opts);
        st.fallbackApplied = true;
        diag(st, 'result', mid, idx, 'text', len, 'fallback-result-tail');
        return Object.assign(base, { success: true, fallback: true, changed: [b], finalTextOk: true });
      }
      diag(st, 'result', mid, -1, 'result', len, 'final-text-present');
      return Object.assign(base, { success: true, finalTextOk: true });
    }

    const reliable = resultText.trim().length > 0;

    if (reliable && !st.fallbackApplied) {
      // 最终消息里若有空的正文占位块，直接原地补上，避免出现空块 + 重复正文
      let placeholder = null, placeholderIdx = -1;
      if (finalMsg) {
        for (const [idx, b] of finalMsg.byIndex) {
          if (b && b.type === 'text' && !(b.text || '').trim()) {
            if (placeholderIdx < 0 || idx > placeholderIdx) { placeholder = b; placeholderIdx = idx; }
          }
        }
      }
      if (placeholder) {
        placeholder.text = resultText;
        confirmBlock(finalMsg, placeholder, placeholderIdx);
        touchBlock(placeholder, opts);
        st.fallbackApplied = true;
        diag(st, 'result', mid, placeholderIdx, 'text', resultText.length, 'fallback-result-update');
        return Object.assign(base, { success: true, fallback: true, changed: [placeholder], finalTextOk: true });
      }
      if (!finalMsg) {
        finalMsg = newAnonMsg(st);
        if (!st.activeKey) { st.activeKey = finalMsg.key; st.activeRawId = ''; }
      }
      const idx = allocIndex(finalMsg, 0);
      const b = { type: 'text', text: resultText };
      finalMsg.byIndex.set(idx, b);
      finalMsg.blocks.push(b);
      confirmBlock(finalMsg, b, idx);
      touchBlock(b, opts);
      ai.blocks.push(b);
      st.fallbackApplied = true;
      diag(st, 'result', finalMsg.anon, idx, 'text', resultText.length, 'fallback-result');
      return Object.assign(base, { success: true, fallback: true, added: [b], finalTextOk: true });
    }

    if (reliable && st.fallbackApplied) {
      diag(st, 'result', mid, -1, 'result', len, 'fallback-already-applied');
      return Object.assign(base, { success: true, finalTextOk: true });
    }

    if (!st.missingNoteApplied) {
      st.missingNoteApplied = true;
      diag(st, 'result', mid, -1, 'result', len, 'missing-final-text');
      const b = { type: 'sys', text: '任务已结束，未收到最终答复', note: '查看诊断' };
      b.diag = formatDiagnostics(st, 160);
      ai.blocks.push(b);
      return Object.assign(base, { success: true, missing: b, added: [b], finalTextOk: false });
    }
    diag(st, 'result', mid, -1, 'result', len, 'missing-note-already');
    return Object.assign(base, { success: true, finalTextOk: false });
  }

  // ---------------- 其它事件诊断（只记类型/长度，不记内容） ----------------
  function noteUserEvent(run, m) {
    if (!m || typeof m !== 'object') return;
    const st = stateOf(run);
    const dup = eventDup(st, m);
    if (dup) {
      diag(st, 'user', '-', -1, 'event', 0, dup);
      return;
    }
    const content = m.message && Array.isArray(m.message.content) ? m.message.content : [];
    for (let i = 0; i < content.length; i++) {
      const c = content[i];
      if (!c || typeof c !== 'object') continue;
      const type = typeof c.type === 'string' ? c.type : 'other';
      if (c.type === 'tool_result') {
        diag(st, 'user', '-', i, 'tool_result', textLen(c.content), 'user-tool-result');
      } else if (c.type === 'text') {
        diag(st, 'user', '-', i, 'text', typeof c.text === 'string' ? c.text.length : 0, 'user-text');
      } else {
        diag(st, 'user', '-', i, type, 0, 'user-event');
      }
    }
  }

  return {
    createState,
    handleStreamEvent,
    handleAssistant,
    handleResult,
    noteUserEvent,
    getDiagnostics,
    formatDiagnostics
  };
});
