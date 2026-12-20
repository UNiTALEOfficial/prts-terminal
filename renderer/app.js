// PRTS Terminal — 渲染进程
(function () {
  'use strict';
  const api = window.prts;
  const MD = window.PRTSMarkdown;
  const STREAM = window.PRTSSdkStream;
  const esc = MD.escape;
  const $ = (id) => document.getElementById(id);

  // ---------------- 状态 ----------------
  const state = {
    config: null,
    info: null,
    list: [],              // 会话摘要
    cache: new Map(),      // id -> 完整会话
    activeId: null,
    runs: new Map(),       // runId -> run ctx
    runBySession: new Map(),
    reqQueue: [],
    pendingFiles: [],
    model: '',
    logLines: 0,
    sending: new Set(),      // 已锁定、正在等待选目录 / 发送前核验的会话
    stopping: false          // 退出握手中：停止接收新任务
  };
  const elOf = new Map();  // item -> element
  const dirty = new Set();
  let flushQueued = false;

  // ---------------- 工具 ----------------
  const now = () => Date.now();
  const pad = (n) => String(n).padStart(2, '0');
  const fmtTime = (t) => { const d = new Date(t); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
  const fmtWhen = (t) => {
    const d = new Date(t), n = new Date();
    if (d.toDateString() === n.toDateString()) return fmtTime(t);
    return pad(d.getMonth() + 1) + '/' + pad(d.getDate());
  };
  const fmtNum = (n) => {
    if (n >= 1e6) { const v = n / 1e6; return (v % 1 ? v.toFixed(2) : v.toFixed(0)) + 'M'; }
    if (n >= 1e4) { const v = n / 1e3; return (v % 1 ? v.toFixed(1) : v.toFixed(0)) + 'K'; }
    return String(n || 0);
  };

  // ---------------- 用量口径 ----------------
  // 老会话存下来的 usage 可能缺字段，读进来先补齐，免得渲染时到处 undefined。
  function normUsage(u) {
    const d = { in: 0, out: 0, turns: 0, context: 0, ctxIn: 0,
      ctxCacheRead: 0, ctxCacheCreate: 0, cacheRead: 0, cacheCreate: 0, cacheTracked: 0 };
    if (!u || typeof u !== 'object') return d;
    for (const k of Object.keys(d)) d[k] = Number(u[k]) || 0;
    // 3.2.0 之前的老会话没记过累计缓存字段：标成「未知」，界面显示 —— 而不是假的 0%
    if (!('cacheRead' in u)) d.cacheTracked = 0;
    return d;
  }

  // 上下文「当前占用」= 最近一次 assistant 消息的输入 token 总量。
  // 以前记的是 in + cache_read + cache_create + output，可这四者里的 output
  // 是这一轮的输出，不属于「已占用的上下文」；而且累积的 in 会一路涨到上亿，
  // 一旦某轮只更新了 result 而没更新 message，context 就停在旧值或干脆是 0。
  // 现在单独用一个 ctxIn 记「最后一次请求实际送进去的 token 数」。
  function applyContextUsage(s, u) {
    if (!s.usage || !u) return false;
    const inp = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
    if (!inp) return false;
    s.usage.ctxIn = inp;
    s.usage.context = inp;
    s.usage.ctxCacheRead = u.cache_read_input_tokens || 0;
    s.usage.ctxCacheCreate = u.cache_creation_input_tokens || 0;
    return true;
  }

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const trunc = (s, n) => (s && s.length > n ? s.slice(0, n) + '\n…（已截断 ' + (s.length - n) + ' 字符）' : s || '');
  const baseName = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || p;
  const midEllipsis = (str, max) => {
    const t = String(str == null ? '' : str);
    if (t.length <= max) return t;
    const head = Math.ceil((max - 1) / 2), tail = Math.floor((max - 1) / 2);
    return t.slice(0, head) + '…' + t.slice(-tail);
  };

  const FX = window.PRTSFX;
  // 4.2.30 实测遥测：只记时长/数量/匿名读数，不记正文/路径/密钥/工具输入
  const tele = { networkWait: null, toolRun: null, queueMs: null, save: null, frameMs: null, runs: 0, sendAt: 0, firstChunk: false, toolStart: 0 };
  try { window.__PRTSTele = tele; } catch (_) {}
  // 布局耗时只留最近一次，供性能面板采样
  try { window.__PRTSLayoutPerf = window.__PRTSLayoutPerf || { last: null, lastAt: 0 }; } catch (_) {}
  function markLayout(ms) { try { const lp = window.__PRTSLayoutPerf; if (lp) { lp.last = +ms.toFixed(2); lp.lastAt = Date.now(); } } catch (_) {} }
  // 共享指针帧：全窗口每帧只排一次，engine / 柔光 / 准星合并到同一帧
  const ptrFrame = (() => {
    let raf = 0; let q = [];
    const flush = () => { raf = 0; const list = q; q = []; for (let i = 0; i < list.length; i++) { try { list[i](); } catch (_) {} } };
    const push = (fn) => { if (!fn) return; if (q.indexOf(fn) < 0) q.push(fn); if (!raf) raf = requestAnimationFrame(flush); };
    return { push };
  })();
  try { window.__prtsPtrFrame = ptrFrame; } catch (_) {}
  function applyReading() {
    document.body.dataset.reading = state.config && state.config.reading === 'comfortable' ? 'comfortable' : 'standard';
  }
  function applyFx() {
    applyReading();
    FX.setLevel('off');
    const b = document.body;
    b.classList.add('ark-ui');
    b.dataset.theme = state.config.theme === 'dark' ? 'dark' : 'light';
    b.dataset.scheme = ['crimson', 'abyss', 'mono'].includes(state.config.scheme) ? state.config.scheme : 'amber';
    b.dataset.fx = state.config.fx === 'off' ? 'off' : state.config.fx === 'normal' ? 'normal' : 'full';
    // 轻量是叠在满配上的一个类：数据里仍算 full，这样所有 :not([data-fx="off"]) 的规则照常，
    // 再由 vessel.css 的 .fx-lite 把持续动画逐条关掉
    b.classList.toggle('fx-lite', state.config.fx === 'lite');
    b.dataset.glass = ['solid', 'fluid', 'liquid', 'holo'].includes(state.config.glass) ? state.config.glass : 'fluid';
    // 全息材质只在选择它时启用背景 Canvas，旧材质继续保持零 Canvas 绘制。
    // 这样「高大上」是一个可选档位，也不会把现有流体/制式用户拖进持续重绘。
    if (b.dataset.glass === 'holo' && state.config.fx !== 'off' && state.config.fx !== 'lite') {
      FX.setLevel(state.config.fx === 'normal' ? 'normal' : 'max');
    } else {
      FX.setLevel('off');
    }
    // 液态玻璃的实心折射：有 WebGL2 就用引擎画（输入框 / 对话框 / 弹层），
    // 没有或动效关掉时退回 liquid.css 的 CSS 玻璃，界面不会坏。
    if (window.PRTSGlass) {
      try {
        let reduce = false;
        try { reduce = matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { /* ignore */ }
        window.PRTSGlass.sync(b.dataset.glass === 'liquid' && b.dataset.fx !== 'off' && !b.classList.contains('fx-lite') && !reduce);
      } catch (e) {}
    }
  }

  // 光标柔光：仅当前材质与档位真的显示它时才写样式；与 engine 共用指针帧。
  function holoCursorWanted() {
    const b = document.body;
    if (b.dataset.fx !== 'full' || b.classList.contains('fx-lite')) return false;
    if (b.dataset.glass !== 'fluid' && b.dataset.glass !== 'liquid') return false;
    try { if (matchMedia('(prefers-reduced-motion: reduce)').matches) return false; } catch (_) {}
    return true;
  }
  function initHoloCursor() {
    const cur = $('holoCursor');
    if (!cur) return;
    let x = 0, y = 0, lastX = -1, lastY = -1, idle = 0;
    const apply = () => {
      if (!holoCursorWanted()) { if (cur.classList.contains('on')) cur.classList.remove('on'); return; }
      if (x !== lastX || y !== lastY) {
        cur.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)';
        lastX = x; lastY = y;
      }
      cur.classList.add('on');
    };
    addEventListener('mousemove', (e) => {
      if (!holoCursorWanted()) { if (cur.classList.contains('on')) cur.classList.remove('on'); return; }
      x = e.clientX; y = e.clientY;
      ptrFrame.push(apply);
      clearTimeout(idle);
      idle = setTimeout(() => cur.classList.remove('on'), 900);
    }, { passive: true });
    addEventListener('mouseleave', () => cur.classList.remove('on'));
  }
  // 直接换字，带一次淡入（代替原来的乱码解码）
  function setText(el, text) {
    if (!el || el.textContent === text) return;
    el.textContent = text;
    el.classList.remove('fade'); void el.offsetWidth; el.classList.add('fade');
  }
  function applySound() {
    if (!window.PRTSSound) return;
    const v = state.config.soundVolume;
    PRTSSound.configure({ enabled: state.config.bootSound !== false, volume: (v == null ? 70 : v) / 100, score: state.config.score });
  }
  function fxBurst() { /* 1.8.0 起不再使用冲击波特效 */ }

  function toast(text, ms = 1800) {
    const t = $('toast');
    t.textContent = text; t.hidden = false;
    t.classList.remove('show'); void t.offsetWidth; t.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (t.hidden = true), ms);
  }
  // A2：系统日志先收进有上限的内存队列；面板展开且窗口可见时每帧至多提交一次 DOM。
  // 计数口径 = 接收到的日志块数（与旧版 state.logLines 一致，不按换行拆分）。
  // 显示端把日志分成约 4000 字一块的 block span，套 content-visibility:auto：
  // 视口外的旧日志不参与排版，追加一批只重排最后一块，避免每次改整段 6 万字符 textContent。
  const LOG_LIMIT = 60000, LOG_KEEP = 40000, LOG_CHUNK = 1200;
  let logText = '';
  let logPending = '';
  let logRaf = 0, logTimer = 0;
  let logTruncated = false;
  const logChunks = [];    // { el, len }，与 logText 一一对应
  function logPanelVisible() { const pre = $('sysLog'); return !!pre && !pre.hidden; }
  function sysLog(text) {
    const chunk = String(text == null ? '' : text);
    logPending += chunk.endsWith('\n') ? chunk : chunk + '\n';
    // 面板没展开 / 窗口隐藏时不能无限堆积
    if (logPending.length > LOG_LIMIT) {
      logPending = logPending.slice(-LOG_KEEP);
      logTruncated = true;
    }
    state.logLines++;
    const lc = $('logCount');
    if (lc) { const n = String(state.logLines); if (lc.textContent !== n) lc.textContent = n; }
    scheduleLog();
  }
  function scheduleLog() {
    if (logRaf || logTimer) return;
    if (!logPanelVisible()) return;
    if (document.hidden || document.visibilityState === 'hidden') return; // 恢复可见时由 visibilitychange 补画
    if (typeof requestAnimationFrame === 'function') {
      logRaf = requestAnimationFrame(() => { logRaf = 0; flushLog(); });
    } else {
      logTimer = setTimeout(() => { logTimer = 0; flushLog(); }, 16);
    }
  }
  function addLogTruncMarker(pre) {
    if (pre.querySelector('.log-trunc')) return;
    const m = document.createElement('span');
    m.className = 'log-trunc';
    m.textContent = '…（较早日志已截断，仅保留最近内容）…\n';
    pre.insertBefore(m, pre.firstChild);
  }
  function appendLogText(pre, text) {
    let rest = text;
    if (!rest) return;
    // 小块并进最后一块（最多 4000 字），避免每帧产生一个节点
    if (logChunks.length) {
      const last = logChunks[logChunks.length - 1];
      const room = LOG_CHUNK - last.len;
      if (room > 0) {
        const take = Math.min(room, rest.length);
        last.el.textContent += rest.slice(0, take);
        last.len += take;
        rest = rest.slice(take);
        if (!rest) return;
      }
    }
    while (rest.length) {
      let take = Math.min(LOG_CHUNK, rest.length);
      if (take < rest.length) {
        const nl = rest.lastIndexOf('\n', take - 1);
        if (nl > 0) take = nl + 1;
      }
      const piece = rest.slice(0, take);
      const el = document.createElement('span');
      el.className = 'log-chunk';
      el.textContent = piece;
      pre.appendChild(el);
      logChunks.push({ el, len: piece.length });
      rest = rest.slice(take);
    }
  }
  function trimLogChunks(pre, count) {
    let cut = count;
    while (cut > 0 && logChunks.length) {
      const c = logChunks[0];
      if (c.len <= cut) {
        cut -= c.len;
        c.el.remove();
        logChunks.shift();
      } else {
        c.el.textContent = c.el.textContent.slice(cut);
        c.len -= cut;
        cut = 0;
      }
    }
  }
  function flushLog() {
    if (logRaf) { cancelAnimationFrame(logRaf); logRaf = 0; }
    if (logTimer) { clearTimeout(logTimer); logTimer = 0; }
    if (!logPending) return;
    const pre = $('sysLog');
    if (!pre || pre.hidden) return;       // 面板未展开：留在内存，展开时一次补画
    // 先读是否贴底，再批量写入；只在原本贴底时跟随，用户回看或选中时不抢位置
    const follow = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 40;
    const fresh = logPending;
    logPending = '';
    const combined = logText + fresh;
    const cut = combined.length > LOG_LIMIT ? combined.length - LOG_KEEP : 0;
    if (cut) logTruncated = true;
    logText = cut ? combined.slice(-LOG_KEEP) : combined;
    if (!logChunks.length) {
      // 第一次补画（或面板隐藏了很久）：把保留内容分块一次挂进去
      if (pre.firstChild) while (pre.firstChild) pre.removeChild(pre.firstChild);
      if (logTruncated) addLogTruncMarker(pre);
      appendLogText(pre, logText);
    } else {
      if (logTruncated) addLogTruncMarker(pre);
      appendLogText(pre, fresh);
      if (cut) trimLogChunks(pre, cut);
    }
    if (follow && pre.scrollTop !== pre.scrollHeight) pre.scrollTop = pre.scrollHeight;
  }

  function newCode() {
    const d = new Date();
    const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    return pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + abc[Math.floor(Math.random() * abc.length)] + Math.floor(Math.random() * 10);
  }
  function newSession() {
    return {
      id: uid(), code: newCode(), title: '', cwd: state.config.defaultCwd || '',
      sdkSessionId: null, createdAt: now(), updatedAt: now(),
      usage: { in: 0, out: 0, turns: 0, context: 0, ctxIn: 0, cacheRead: 0, cacheCreate: 0 },
      todos: [], items: [], permMode: state.config.permissionMode || 'default'
    };
  }
  const active = () => state.cache.get(state.activeId);

  // 部署区域迁移：只有用户在确认框里点了候选 / 新目录之后，主进程才会按会话 ID
  // 迁移并把实际变更报上来。这里只按 ID 同步内存里的那份，右栏、顶栏和附件路径
  // 才不会一直指着旧路径。旧格式 [{ from, to }] 仅作兼容保留，不再主动触发。
  let pendingHealMsg = null;
  function zoneToast(msg) {
    // 这条消息是在开机动画还没结束时发出来的：提示条的层级低于开机画面，
    // 当场弹出来会被盖住、等动画放完又已经超时消失。攒着，进主界面时再说。
    if (document.getElementById('boot')) pendingHealMsg = msg;
    else toast(msg, 4600);
  }
  function applyZonesHealed(payload) {
    const rawList = Array.isArray(payload) ? payload : (payload && Array.isArray(payload.applied) ? payload.applied : []);
    const applied = rawList.filter((x) => x && x.id && x.ok !== false);
    if (!applied.length) {
      // 旧事件格式 [{from, to}]：只同步内存显示，不做任何路径猜测
      const map = new Map(rawList.filter((x) => x && x.from && x.to).map((x) => [x.from, x.to]));
      if (!map.size) return;
      const remap = (p) => {
        if (typeof p !== 'string' || !p) return p;
        for (const [from, to] of map) {
          if (p.length > from.length && p.toLowerCase().startsWith((from + '\\').toLowerCase())) return to + p.slice(from.length);
        }
        return p;
      };
      for (const row of state.list) { const to = map.get(row.cwd); if (to) row.cwd = to; }
      for (const s of state.cache.values()) {
        const to = map.get(s.cwd);
        if (to) s.cwd = to;
        for (const it of s.items || []) {
          if (Array.isArray(it.files)) { it.files = it.files.map(remap); window.PRTSText.bump(it); }
        }
      }
      if (payload && payload.defaultCwd) state.config.defaultCwd = payload.defaultCwd;
      renderHud(); renderHead(); renderList();
      const first = rawList[0];
      const msg = rawList.length === 1
        ? '部署区域已更新：' + baseName(first.from) + ' → ' + baseName(first.to)
        : '部署区域已更新：' + rawList.length + ' 条作战记录已迁移';
      zoneToast(msg);
      return;
    }
    let missingCount = 0;
    for (const a of applied) {
      const id = a.id;
      const row = state.list.find((x) => x.id === id);
      if (row) row.cwd = a.to;
      const s = state.cache.get(id);
      if (!s) continue;
      s.cwd = a.to;
      window.PRTSText.forget(id);
      for (const ch of (a.changes || [])) {
        const it = s.items && s.items[ch.idx];
        if (!it) continue;
        if (Array.isArray(ch.files)) it.files = ch.files.slice();
        if (Array.isArray(ch.filesMissing) && ch.filesMissing.length) it.filesMissing = ch.filesMissing.slice();
        else delete it.filesMissing;
        window.PRTSText.bump(it);
        missingCount += (ch.filesMissing || []).length;
      }
      if (s.id === state.activeId) {
        feedCache.delete(id);
        renderFeed();
      }
    }
    if (payload && !Array.isArray(payload) && payload.defaultCwd) state.config.defaultCwd = payload.defaultCwd;
    renderHud();
    renderHead();
    renderList();            // 侧栏那行「部署区域」的小标签也要跟着换
    const first = applied[0];
    let msg = applied.length === 1
      ? '部署区域已更新：' + baseName(first.from) + ' → ' + baseName(first.to)
      : '部署区域已更新：' + applied.length + ' 条作战记录已迁移';
    if (missingCount) msg += '（' + missingCount + ' 个附件在目标位置未找到，已标为缺失）';
    zoneToast(msg);
  }

  // ---------------- 工具调用的中文名 ----------------
  const TOOL = {
    Bash: ['BASH', '执行命令', (i) => i.command],
    BashOutput: ['BASH', '读取命令输出', (i) => i.bash_id],
    KillShell: ['BASH', '终止命令', (i) => i.shell_id],
    Read: ['READ', '读取文件', (i) => i.file_path],
    Write: ['WRITE', '写入文件', (i) => i.file_path],
    Edit: ['EDIT', '编辑文件', (i) => i.file_path],
    MultiEdit: ['EDIT', '批量编辑', (i) => i.file_path],
    NotebookEdit: ['EDIT', '编辑笔记本', (i) => i.notebook_path],
    Glob: ['SCAN', '检索文件', (i) => i.pattern + (i.path ? '  @ ' + i.path : '')],
    Grep: ['SCAN', '搜索内容', (i) => i.pattern + (i.path ? '  @ ' + i.path : '')],
    LS: ['SCAN', '列出目录', (i) => i.path],
    WebSearch: ['NET', '联网检索', (i) => i.query],
    WebFetch: ['NET', '抓取网页', (i) => i.url],
    TodoWrite: ['PLAN', '更新任务目标', (i) => (i.todos ? i.todos.length + ' 个目标' : '')],
    Task: ['UNIT', '派遣子干员', (i) => i.description || i.subagent_type],
    Agent: ['UNIT', '派遣子干员', (i) => i.description || i.subagent_type],
    ExitPlanMode: ['PLAN', '提交作战计划', () => '等待博士审批'],
    AskUserQuestion: ['ASK', '询问博士', (i) => (i.questions && i.questions[0] ? i.questions[0].question : '')],
    Skill: ['SKILL', '调用技能', (i) => i.command || i.skill],
    ImportedTools: ['LOG', '历史工具调用', (i) => summarizeCalls(i.calls)]
  };
  function summarizeCalls(calls) {
    const n = new Map();
    for (const c of calls || []) n.set(c, (n.get(c) || 0) + 1);
    return [...n].map(([k, v]) => k + (v > 1 ? ' ×' + v : '')).join('，');
  }
  function toolMeta(name, input) {
    const t = TOOL[name];
    let sum = '';
    try { sum = t ? t[2](input || {}) : ''; } catch { sum = ''; }
    if (!t) {
      const mcp = name.match(/^mcp__([^_]+(?:_[^_]+)*)__(.+)$/);
      return { tag: mcp ? 'MCP' : 'TOOL', label: mcp ? mcp[2] : name, sum: sum || shortJson(input) };
    }
    return { tag: t[0], label: t[1], sum: String(sum || '') };
  }
  function shortJson(o) {
    try { const s = JSON.stringify(o); return s && s.length > 140 ? s.slice(0, 140) + '…' : s || ''; } catch { return ''; }
  }
  // 右栏「子干员」的数据源：从当前作战的消息模型里收集 Task/Agent 块。
  // 子调用挂在父块的 children 上，状态与耗时都从块本身读，不依赖对话区 DOM。
  const UNIT_TOOL = new Set(['Task', 'Agent']);
  function collectUnits(s) {
    if (!s) return [];
    // 只有这一条作战真有内核 run 在跑，「运行中」才成立；重启后遗留的
    // status:'run' 是「已中断」，不能一直转圈。
    const live = state.runBySession.has(s.id);
    const out = [];
    const seen = new Set();
    const walk = (b) => {
      if (!b || b.type !== 'tool') return;
      if (UNIT_TOOL.has(b.name) && !seen.has(b.id)) {
        seen.add(b.id);
        const kids = (b.children || []).filter((c) => c && c.type === 'tool');
        const waiting = kids.some((c) => c.status === 'wait');
        let st;
        if (b.status === 'err') st = 'err';
        else if (waiting) st = 'wait';
        else if (b.status === 'run') st = live ? 'run' : 'stale';
        else st = 'ok';
        const inp = b.input || {};
        const last = kids[kids.length - 1];
        let lastTag = '', lastSum = '';
        if (last) { const m = toolMeta(last.name, last.input); lastTag = m.tag; lastSum = m.sum; }
        out.push({
          id: b.id,
          no: out.length + 1,
          name: inp.description || inp.subagent_type || toolMeta(b.name, inp).label,
          type: inp.subagent_type || '',
          st,
          count: kids.length,
          errs: kids.filter((c) => c.status === 'err').length,
          legacy: !Array.isArray(b.children) && !b.t0 && b.status !== 'run',
          t0: b.t0 || 0,
          t1: b.t1 || 0,
          lastTag,
          lastSum,
          // 抽屉只留最近 6 条，够看「它在做什么」，不把整段铺进右栏
          calls: kids.slice(-6).map((c) => ({ id: c.id, name: c.name, input: c.input, status: c.status }))
        });
      }
      // 子代理内部还可能再派遣子代理
      for (const c of b.children || []) walk(c);
    };
    for (const it of s.items || []) {
      if (it.kind !== 'ai') continue;
      for (const b of it.blocks || []) walk(b);
    }
    return out;
  }
  // B2：普通工具的参数碎片/结果不触发全历史扫描；只有子干员相关变化才递增修订号并刷新右栏。
  const unitRev = new Map();
  const unitRowsCache = new Map();
  const unitChild = new WeakSet();     // Task/Agent 的子调用
  function collectUnitsCached(s) {
    if (!s) return [];
    const v = unitRev.get(s.id) || 0;
    const live = state.runBySession.has(s.id);
    const c = unitRowsCache.get(s.id);
    if (c && c.v === v && c.live === live) return c.rows;
    const rows = collectUnits(s);
    unitRowsCache.set(s.id, { v, live, rows });
    return rows;
  }
  function refreshUnits(s) {
    if (!s || !s.id) return;
    unitRev.set(s.id, (unitRev.get(s.id) || 0) + 1);
    if (s.id === state.activeId && window.PRTSHud && window.PRTSHud.syncUnits) {
      try { window.PRTSHud.syncUnits(); } catch { /* 面板还没起来 */ }
    }
  }
  function resultText(content) {
    if (content == null) return '';
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) return content.map((c) => (c.type === 'text' ? c.text : c.type === 'image' ? '[图像]' : JSON.stringify(c))).join('\n');
    return JSON.stringify(content, null, 2);
  }
  function inputDetail(name, input) {
    input = input || {};
    if (name === 'Bash') return '<pre>' + esc(input.command || '') + '</pre>' + (input.description ? '<h6>说明</h6><pre>' + esc(input.description) + '</pre>' : '');
    if (name === 'Edit') return diffHtml(input.old_string, input.new_string);
    if (name === 'MultiEdit' && Array.isArray(input.edits)) return input.edits.map((e) => diffHtml(e.old_string, e.new_string)).join('');
    if (name === 'Write') return '<pre>' + esc(trunc(input.content || '', 6000)) + '</pre>';
    if (name === 'ImportedTools') return '<pre>' + esc((input.calls || []).join('\n')) + '</pre>';
    if (name === 'ExitPlanMode') return '<div class="md">' + MD.render(input.plan || '') + '</div>';
    return '<pre>' + esc(trunc(JSON.stringify(input, null, 2), 6000)) + '</pre>';
  }
  // 截断要在转义之前按原文算：以前切的是拼好的 HTML，切点落在标签中间会把整段 diff 弄花
  function diffSide(s, cls, sign) {
    const lines = String(s || '').split('\n');
    const out = [];
    let used = 0, cut = false;
    for (const l of lines) {
      const room = 8000 - used;
      if (room <= 0) { cut = true; break; }
      const text = l.length > room ? l.slice(0, room) : l;
      if (text !== l) cut = true;
      out.push('<span class="' + cls + '">' + sign + ' ' + esc(text) + '</span>');
      used += text.length;
      if (cut) break;
    }
    if (cut) out.push('<span class="' + cls + '">…（已截断）</span>');
    return out.join('\n');
  }
  function diffHtml(a, b) {
    return '<pre>' + diffSide(a, 'diff-del', '-') + '\n' + diffSide(b, 'diff-add', '+') + '</pre>';
  }

  // ---------------- 渲染：消息 ----------------
  // B1：流式正文的稳定前缀切分。只在代码围栏外、段落/表格/标题/围栏等完整块之后的
  // 空行处分段（列表、引用、缩进续行不切），切出来的前缀用完整 MD.render 一次画好，
  // 每次流式更新只重画变化尾部，结束时再由 finishAI 全量校正一次。
  function safeMdSplit(text) {
    const lines = String(text || '').split('\n');
    let inFence = '', pos = 0, best = 0;
    const isList = (l) => /^\s*([-*+]|\d+[.)])\s+/.test(l);
    const isQuote = (l) => /^\s*>/.test(l);
    for (let i = 0; i < lines.length - 1; i++) {
      const line = lines[i];
      pos += line.length + 1;                    // 到下一行开头
      const fence = line.match(/^\s*(`{3,}|~{3,})/);
      if (fence) {
        const mark = fence[1];
        if (!inFence) inFence = mark;
        else if (line.trim().startsWith(inFence)) inFence = '';
        continue;
      }
      if (inFence) continue;
      if (line.trim() !== '' || i === 0) continue;
      let j = i + 1;
      while (j < lines.length && lines[j].trim() === '') j++;
      if (j >= lines.length) continue;           // 只有尾部空行，留给尾巴
      let k = i - 1;
      while (k >= 0 && lines[k].trim() === '') k--;
      if (k < 0) continue;
      const prev = lines[k], next = lines[j];
      if (isList(prev) || isList(next) || isQuote(prev) || isQuote(next)) continue;
      if (/^\s+/.test(next)) continue;
      best = pos;
    }
    return best;
  }
  function tailInto(d, html) {
    const tmp = document.createElement('div');
    tmp.innerHTML = html;
    const nodes = [];
    while (tmp.firstChild) { const n = tmp.firstChild; d.appendChild(n); nodes.push(n); }
    return nodes;
  }
  function setupLiveText(d, text) {
    const cut = safeMdSplit(text);
    if (cut > 0) {
      const tmp = document.createElement('div');
      tmp.innerHTML = MD.render(text.slice(0, cut));
      while (tmp.firstChild) d.appendChild(tmp.firstChild);
    }
    const tailNodes = tailInto(d, MD.render(text.slice(cut)));
    d._txt = { text, cut, tailNodes, tailText: text.slice(cut) };
  }
  function updateLiveText(d, text, cursor) {
    const st = d._txt;
    if (!st) { d.innerHTML = MD.render(text); d.classList.toggle('cursor', !!cursor); return; }
    if (!text.startsWith(st.text)) {
      // 流式覆盖/修订成不同前缀：退回完整重画，再继续增量
      d.innerHTML = '';
      d._txt = null;
      setupLiveText(d, text);
      d.classList.toggle('cursor', !!cursor);
      return;
    }
    const cut = safeMdSplit(text);
    if (cut > st.cut) {
      const tmp = document.createElement('div');
      tmp.innerHTML = MD.render(text.slice(st.cut, cut));
      const anchor = st.tailNodes[0] || null;
      while (tmp.firstChild) d.insertBefore(tmp.firstChild, anchor);
      st.cut = cut;
    }
    const tailText = text.slice(st.cut);
    if (tailText !== st.tailText) {
      for (const n of st.tailNodes) if (n.parentNode === d) d.removeChild(n);
      st.tailNodes = tailInto(d, MD.render(tailText));
      st.tailText = tailText;
    }
    st.text = text;
    if (d.classList.contains('cursor') !== !!cursor) d.classList.toggle('cursor', !!cursor);
  }
  function finalizeLiveTexts(el) {
    el.querySelectorAll('.md').forEach((d) => {
      d.classList.remove('cursor');
      if (!d._txt) return;
      const text = d._txt.text;
      d._txt = null;
      fillMd(d, text);
    });
  }
  // ---- 单条超大文本分段渲染 ----
  // 100KB 级单条消息以前是一整块文本节点：每次进入视口都要把几千行一次排完（几十到上百毫秒）。
  // 这里只在安全边界切块（Markdown 只在代码围栏/表格/列表/引用之外切，纯文本只在一个换行
  // 之后切且下一行非空），每块套 content-visibility:auto + 估算高度，滚动时只排可见块。
  // 文本内容一字不改：复制、搜索、选区、保存/恢复都仍用原始完整文本。
  const SEG_MIN = 2400;
  const MD_SEG_TARGET = 4200, MD_SEG_MAX = 8000;
  const BUB_SEG_TARGET = 4000, BUB_SEG_MAX = 9000;
  function guessReadFs() {
    try {
      const v = parseFloat(getComputedStyle(document.body).getPropertyValue('--read-fs'));
      if (v > 0) return v;
    } catch (_) {}
    return 14;
  }
  function guessReadLh() {
    try {
      const v = parseFloat(getComputedStyle(document.body).getPropertyValue('--read-lh'));
      if (v > 0) return v;
    } catch (_) {}
    return 1.72;
  }
  function segEst(text, fs, lh, width) {
    const cpl = Math.max(8, Math.floor((width - 4) / fs));
    let lines = 0;
    const ls = String(text).split('\n');
    for (let k = 0; k < ls.length; k++) {
      const ln = ls[k];
      let units = 0;
      for (let i = 0; i < ln.length; i++) {
        const c = ln.charCodeAt(i);
        if (c >= 0x2e80) units += 1;
        else if (c === 9) units += 2;
        else units += 0.56;
      }
      lines += Math.max(1, Math.ceil(units / cpl));
    }
    return Math.max(24, Math.ceil(lines * lh));
  }
  function splitMdChunks(text) {
    if (text.length < SEG_MIN) return null;
    const lines = text.split('\n');
    const n = lines.length;
    if (n < 2) return null;
    const starts = new Array(n);
    let off = 0;
    for (let i = 0; i < n; i++) { starts[i] = off; off += lines[i].length + 1; }
    const isList = (l) => /^\s*([-*+]|\d+[.)])\s+/.test(l);
    const isQuote = (l) => /^\s*>/.test(l);
    const isHeading = (l) => /^#{1,6}\s+/.test(l);
    const isHr = (l) => /^\s*([-*_])(\s*\1){2,}\s*$/.test(l);
    const isTableSep = (l) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
    const fenceLine = new Array(n).fill(false), inFenceAfter = new Array(n).fill(false);
    let inFence = '';
    for (let i = 0; i < n; i++) {
      const line = lines[i], m = line.match(/^\s*(`{3,}|~{3,})/);
      if (m) {
        fenceLine[i] = true;
        if (!inFence) inFence = m[1];
        else if (line.trim().startsWith(inFence)) inFence = '';
      } else if (inFence) fenceLine[i] = true;
      inFenceAfter[i] = !!inFence;
    }
    const tbl = new Array(n).fill(false);
    for (let i = 0; i + 1 < n; i++) {
      if (!fenceLine[i] && lines[i].includes('|') && isTableSep(lines[i + 1])) {
        tbl[i] = true; tbl[i + 1] = true;
        let j = i + 2;
        while (j < n && !fenceLine[j] && lines[j].includes('|') && lines[j].trim()) { tbl[j] = true; j++; }
        i = j - 1;
      }
    }
    const plain = (i) => {
      const l = lines[i];
      return !!l.trim() && !fenceLine[i] && !tbl[i] && !isList(l) && !isQuote(l) && !isHeading(l) && !isHr(l);
    };
    const cuts = [];
    for (let i = 1; i < n; i++) {
      const cur = lines[i], prev = lines[i - 1];
      if (!cur.trim()) continue;
      if (inFenceAfter[i - 1]) continue;
      if (!prev.trim()) {
        let p = i - 2;
        while (p >= 0 && !lines[p].trim()) p--;
        if (p < 0) continue;
        const a = lines[p], b = cur;
        if (isList(a) || isList(b) || isQuote(a) || isQuote(b)) continue;
        if (/^\s+/.test(b)) continue;
        cuts.push({ at: starts[i], mid: false });
        continue;
      }
      if (tbl[i - 1] && tbl[i]) continue;
      if (isList(prev) && isList(cur)) continue;
      if (isQuote(prev) && isQuote(cur)) continue;
      if (isList(prev) && /^\s+/.test(cur)) continue;
      if (plain(i - 1) && plain(i)) { cuts.push({ at: starts[i], mid: true }); continue; }
      if (isHeading(prev) || isHr(prev)) { cuts.push({ at: starts[i], mid: false }); continue; }
      if (fenceLine[prev] && !fenceLine[i]) { cuts.push({ at: starts[i], mid: false }); continue; }
      if (tbl[prev] && !tbl[i]) { cuts.push({ at: starts[i], mid: false }); continue; }
      if ((isList(prev) || isQuote(prev) || plain(i - 1)) &&
          (isHeading(cur) || isHr(cur) || fenceLine[i] || tbl[i] || (!isList(cur) && !isQuote(cur) && !/^\s+/.test(cur)))) {
        cuts.push({ at: starts[i], mid: false });
      }
    }
    if (!cuts.length) return null;
    const out = [];
    const len = text.length;
    let start = 0, ci = 0, prev = null;
    while (start < len) {
      let chosen = null;
      while (ci < cuts.length) {
        const c = cuts[ci];
        if (c.at <= start) { ci++; continue; }
        const d = c.at - start;
        if (d < MD_SEG_TARGET) { prev = c; ci++; continue; }
        if (d <= MD_SEG_MAX) { chosen = c; ci++; }
        else chosen = (prev && prev.at > start) ? prev : c;
        if (chosen === c && d > MD_SEG_MAX) ci++;
        break;
      }
      if (!chosen) break;
      out.push({ text: text.slice(start, chosen.at), mid: chosen.mid });
      start = chosen.at;
      prev = null;
    }
    if (start < len) out.push({ text: text.slice(start), mid: false });
    return out.length >= 2 ? out : null;
  }
  function splitUserChunks(text) {
    if (text.length < SEG_MIN) return null;
    const out = [];
    const len = text.length;
    let start = 0;
    while (len - start > BUB_SEG_MAX) {
      let cut = -1;
      for (let i = Math.min(len - 2, start + BUB_SEG_MAX); i >= start + BUB_SEG_TARGET; i--) {
        if (text.charCodeAt(i) === 10 && text.charCodeAt(i + 1) !== 10) { cut = i; break; }
      }
      if (cut < 0) break;
      out.push({ text: text.slice(start, cut), mid: false });
      start = cut + 1;
    }
    if (start < len) out.push({ text: text.slice(start), mid: false });
    return out.length >= 2 ? out : null;
  }
  function fillMd(d, text) {
    const chunks = splitMdChunks(text);
    if (!chunks) { d.classList.remove('seg'); d.innerHTML = MD.render(text); return; }
    const fs = guessReadFs(), lh = fs * guessReadLh();
    d.classList.add('seg');
    let html = '';
    for (const c of chunks) {
      const seh = segEst(c.text, fs, lh, 840);
      html += '<div class="md-seg' + (c.mid ? ' mid' : '') + '" style="contain-intrinsic-size:auto ' + seh + 'px">' +
        MD.render(c.text) + '</div>';
    }
    d.innerHTML = html;
  }
  function fillUserBubble(b, text) {
    const chunks = splitUserChunks(text);
    if (!chunks) { b.textContent = text; return; }
    const fs = guessReadFs(), lh = fs * guessReadLh();
    const feed = $('feed');
    const avail = feed && feed.clientWidth ? feed.clientWidth - 40 : 660;
    const bw = Math.max(220, Math.min(660, avail) - 30);
    b.classList.add('seg');
    let html = '';
    for (const c of chunks) {
      html += '<div class="segb" style="contain-intrinsic-size:auto ' + segEst(c.text, fs, lh, bw) + 'px"></div>';
    }
    b.innerHTML = html;
    const kids = b.children;
    for (let i = 0; i < kids.length && i < chunks.length; i++) kids[i].textContent = chunks[i].text;
  }
  // 一个内容块画成什么节点；renderItem 和流式增量更新共用。
  function renderBlock(b, last, live) {
    if (b.type === 'text') {
      if (!b.text) return null;
      const d = document.createElement('div');
      d.className = 'md' + (last ? ' cursor' : '');
      if (live) setupLiveText(d, b.text);
      else fillMd(d, b.text);
      return d;
    }
    if (b.type === 'thinking') {
      if (!b.text) return null;
      const d = document.createElement('details');
      d.className = 'think';
      if (b.open) d.open = true;
      const label = last ? '思考中……' : '思考过程';
      d.innerHTML = '<summary>' + label + '</summary><div class="think-body"></div>';
      // 思考正文也是折叠的，同样等展开再塞；思考块动辄几千字，一次全塞进去很亏
      let filled = false;
      const fill = () => {
        if (filled || !b.text) return;
        filled = true;
        d.querySelector('.think-body').textContent = b.text;
      };
      if (b.open) fill();
      d.addEventListener('toggle', () => {
        b.open = d.open;
        if (d.open) fill();
      });
      return d;
    }
    if (b.type === 'tool') return renderTool(b);
    if (b.type === 'sys') return renderSysLine(b);
    return null;
  }
  // 块内容的「指纹」：变了才重画。内容修订号 _rev 是显式的（不可枚举，不写入存档），
  // 同样长度的替换、流式覆盖最终消息都会递增，不再只靠长度和尾巴几个字符猜。
  function touchBlock(b) {
    if (!b || typeof b !== 'object') return;
    const r = (b._rev || 0) + 1;
    Object.defineProperty(b, '_rev', { value: r, writable: true, enumerable: false, configurable: true });
  }
  function blockSig(b) {
    return [b.type, b.status || '', b.open ? 1 : 0, b.err ? 1 : 0, b._rev || 0,
      b.text ? b.text.length : 0, b.text ? b.text.slice(-24) : '',
      b.result != null ? b.result.length : -1, b.partial ? b.partial.length : -1,
      b.children ? b.children.map((c) => (c.status || '') + (c._rev || 0) + (c.result ? c.result.length : 0)).join('') : 0].join('\u0001');
  }
  // 流式增量更新：只重画从第一个变化处往后的块，前面已经画好的文本和工具卡原样保留。
  // 以前每 66ms 整条消息重建一次：长回答时 CPU 满载、滚动位置乱跳、正在选的文字会消失。
  function updateAI(el, item) {
    const body = el.querySelector('.body');
    const blocks = item.blocks || [];
    const prev = el._blk || [];
    let lastTextIdx = -1;
    blocks.forEach((b, i) => { if (b.type === 'text' || b.type === 'thinking') lastTextIdx = i; });
    // B1：块数不变时逐块比对指纹，只重建真正变化的那一块（工具状态变化不再连带重建后续所有块）。
    if (blocks.length === prev.length && !el._ph && prev.length) {
      body.querySelectorAll('.md.cursor').forEach((n) => n.classList.remove('cursor'));
      for (let i = 0; i < blocks.length; i++) {
        const b = blocks[i], p = prev[i];
        const sig = blockSig(b);
        if (p && p.sig === sig) continue;
        const oldNode = p && p.node;
        let node;
        if (item.live && b.type === 'text' && oldNode && oldNode.isConnected && oldNode._txt &&
            typeof b.text === 'string' && b.text.startsWith(oldNode._txt.text)) {
          updateLiveText(oldNode, b.text, false);
          node = oldNode;
        } else {
          node = renderBlock(b, false, !!item.live);
        }
        if (oldNode && oldNode.parentNode === body) {
          if (node) body.replaceChild(node, oldNode); else body.removeChild(oldNode);
        } else if (node) {
          body.appendChild(node);
        }
        prev[i] = { sig, node };
      }
      const lastNode = lastTextIdx >= 0 && prev[lastTextIdx] ? prev[lastTextIdx].node : null;
      if (lastNode && item.live) lastNode.classList.add('cursor');
      el._blk = prev;
      el._live = !!item.live;
      return;
    }
    let from = 0;
    while (from < prev.length && from < blocks.length && prev[from] && prev[from].sig === blockSig(blocks[from])) from++;
    if (from === prev.length && from === blocks.length && !el._ph) return;
    // B1：流式增长中的正文块原地更新变化尾部，保留稳定前缀节点、选区和滚动位置。
    let start = from, reusedNode = null;
    if (from < prev.length && from < blocks.length && item.live) {
      const p = prev[from], b = blocks[from];
      if (p && p.node && p.node.isConnected && b && b.type === 'text' && p.node._txt &&
          typeof b.text === 'string' && b.text.startsWith(p.node._txt.text)) {
        updateLiveText(p.node, b.text, false);
        reusedNode = p.node;
        prev.length = from;
        prev.push({ sig: blockSig(b), node: reusedNode });
        start = from + 1;
      }
    }
    if (!reusedNode) prev.length = from;
    for (let i = start; i < prev.length; i++) {
      const n = prev[i] && prev[i].node;
      if (n && n !== reusedNode && n.parentNode) n.parentNode.removeChild(n);
    }
    if (el._ph) { if (el._ph.parentNode) el._ph.parentNode.removeChild(el._ph); el._ph = null; }
    body.querySelectorAll('.md.cursor').forEach((n) => n.classList.remove('cursor'));
    for (let i = start; i < blocks.length; i++) {
      const node = renderBlock(blocks[i], i === lastTextIdx && !!item.live, !!item.live);
      if (node) body.appendChild(node);
      prev[i] = { sig: blockSig(blocks[i]), node };
    }
    const lastNode = lastTextIdx >= 0 && prev[lastTextIdx] ? prev[lastTextIdx].node : null;
    if (lastNode && item.live) lastNode.classList.add('cursor');
    el._blk = prev;
    el._live = !!item.live;
  }

  function resultLine(r) {
    const line = document.createElement('div');
    line.className = 'result-line';
    const parts = [];
    if (r.imported) parts.push('迁移记录');
    else if (r.aborted) parts.push('作战已中止');
    else if (r.isError) parts.push('作战失败：' + (r.subtype || 'error'));
    else parts.push((r.stars ? '★★★'.slice(0, r.stars) + '☆☆☆'.slice(0, 3 - r.stars) + '  ' : '') + '行动结束');
    if (r.ms != null) parts.push('耗时 ' + (r.ms / 1000).toFixed(1) + 's');
    if (r.turns) parts.push('回合 ' + r.turns);
    line.innerHTML = parts.map((p) => '<span>' + esc(p) + '</span>').join('');
    return line;
  }

  // 消息从「流式」变成「结束」时要补上复制按钮和战果行。以前是整条重画一遍：
  // 一条 1800 个工具块的长回复重画一次要 140ms，正好卡在按完「结束」这一下，
  // 而且作战越长越明显。这里只动真正变了的那几块，头部和战果行就地补。
  function finishAI(el, item) {
    updateAI(el, item);
    finalizeLiveTexts(el);
    el._live = false;
    el.classList.remove('live');
    const head = el.querySelector('.msg-h');
    if (head && !head.querySelector('.msg-acts')) {
      const acts = document.createElement('span');
      acts.innerHTML = msgActs(['copy']);
      const node = acts.firstChild;
      const ts = head.querySelector('.ts');
      if (ts) head.insertBefore(node, ts); else head.appendChild(node);
      bindActs(el, { copy: () => (item.blocks || []).filter((b) => b.type === 'text' && b.text).map((b) => b.text).join('\n\n') });
    }
    const body = el.querySelector('.body');
    if (body && item.result && !body.querySelector('.result-line')) body.appendChild(resultLine(item.result));
    regroupTools(body);
  }

  function renderItem(item) {
    const el = document.createElement('div');
    if (item.kind === 'user') {
      el.className = 'msg user';
      el.innerHTML = '<div class="msg-h"><span class="who">博士</span><span class="who-en">Doctor</span>' + msgActs(['edit', 'copy']) + '<span class="ts">' + fmtTime(item.ts) + '</span></div>' +
        '<div class="bubble"></div>';
      bindActs(el, { copy: () => item.text || '', edit: () => editAgain(item) });
      fillUserBubble(el.querySelector('.bubble'), item.text || '');
      if (item.files && item.files.length) {
        const f = document.createElement('div');
        f.className = 'files';
        f.innerHTML = item.files.map((p) => '<span class="fchip' + (isImage(p) ? ' img' : '') + '" title="' + esc(p) + '" data-path="' + esc(p) + '">' +
          (isImage(p) ? '<i class="fthumb"></i>' : '<i class="ficon">' + esc(extOf(p) || 'FILE') + '</i>') + '<span>' + esc(baseName(p)) + '</span></span>').join('');
        f.querySelectorAll('.fchip.img').forEach((c) => loadThumb(c.dataset.path, c.querySelector('.fthumb')));
        f.querySelectorAll('.fchip').forEach((c) => {
          c.onclick = () => api.fs.openPath(c.dataset.path);
          c.oncontextmenu = (e) => { e.preventDefault(); api.fs.fileMenu(c.dataset.path); };
        });
        el.appendChild(f);
      }
    } else if (item.kind === 'ai') {
      el.className = 'msg ai';
      // 流式输出中的那条不能被 content-visibility 跳过，否则每帧都要重建
      if (item.live) el.classList.add('live');
      el.innerHTML = '<div class="msg-h"><span class="who">PRTS</span><span class="who-en">Terminal response</span>' + (item.live ? '' : msgActs(['copy'])) + '<span class="ts">' + fmtTime(item.ts) + '</span></div><div class="body"></div>';
      bindActs(el, { copy: () => (item.blocks || []).filter((b) => b.type === 'text' && b.text).map((b) => b.text).join('\n\n') });
      const body = el.querySelector('.body');
      const blocks = item.blocks || [];
      let lastTextIdx = -1;
      blocks.forEach((b, i) => { if (b.type === 'text' || b.type === 'thinking') lastTextIdx = i; });
      el._blk = blocks.map((b) => ({ sig: blockSig(b), node: null }));
      blocks.forEach((b, idx) => {
        const node = renderBlock(b, idx === lastTextIdx && !!item.live, !!item.live);
        if (node) { body.appendChild(node); el._blk[idx].node = node; }
      });
      el._live = !!item.live;
      if (item.live && !blocks.some((b) => (b.type === 'text' || b.type === 'thinking') && b.text) && !blocks.some((b) => b.type === 'tool')) {
        const d = document.createElement('div');
        d.className = 'md cursor';
        d.innerHTML = '<span style="color:var(--bone-3)">PRTS 正在处理</span>';
        body.appendChild(d);
        el._ph = d;
      }
      if (item.result) body.appendChild(resultLine(item.result));
      if (!item.live) regroupTools(body);
    } else if (item.kind === 'sys') {
      el.className = 'sysline' + (item.err ? ' err' : '');
      el.textContent = item.text;
    } else if (item.kind === 'error') {      el.className = 'errbox';
      el.innerHTML = '<b>链路异常</b><div></div>' + (item.detail ? '<pre></pre>' : '');
      el.querySelector('div').textContent = item.text;
      if (item.detail) el.querySelector('pre').textContent = item.detail;
    }
    return el;
  }

  const ACT = { copy: ['复制', 'Copy'], edit: ['重新编辑', 'Edit'] };
  function msgActs(keys) {
    return '<span class="msg-acts">' + keys.map((k) => '<button type="button" data-act="' + k + '" title="' + ACT[k][0] + '">' + ACT[k][0] + '</button>').join('') + '</span>';
  }
  function bindActs(el, fns) {
    el.querySelectorAll('[data-act]').forEach((b) => {
      b.onclick = () => {
        const k = b.dataset.act;
        if (k === 'copy') {
          const t = fns.copy();
          if (!t) { toast('没有可复制的文字'); return; }
          navigator.clipboard.writeText(t).then(() => { b.textContent = '已复制'; b.classList.add('ok'); setTimeout(() => { b.textContent = ACT.copy[0]; b.classList.remove('ok'); }, 1200); });
        } else if (fns[k]) fns[k]();
      };
    });
  }
  // 把以前的指令放回输入框（附件一并恢复），方便修改后重新执行
  function editAgain(item) {
    const inp = $('input');
    inp.value = item.text || '';
    autosize();
    if (item.files && item.files.length) addFiles(item.files);
    inp.focus();
    inp.setSelectionRange(inp.value.length, inp.value.length);
  }

  function renderSysLine(b) {
    const d = document.createElement('div');
    d.className = 'sysline flow' + (b.err ? ' err' : '');
    const t = document.createElement('span');
    t.className = 'sl-t';
    t.textContent = b.text;
    d.appendChild(t);
    if (b.note && !b.diag) {
      const n = document.createElement('span');
      n.className = 'sl-n';
      n.textContent = b.note;
      d.appendChild(n);
    }
    if (!b.diag) return d;
    const wrap = document.createElement('div');
    wrap.className = 'sysline-wrap';
    wrap.appendChild(d);
    const det = document.createElement('details');
    det.className = 'sl-diag';
    const sum = document.createElement('summary');
    sum.textContent = b.note || '查看诊断';
    const pre = document.createElement('pre');
    pre.textContent = b.diag;
    det.appendChild(sum);
    det.appendChild(pre);
    wrap.appendChild(det);
    return wrap;
  }

  function isReadTool(b) {
    return !!(b && b.type === 'tool' && ['Read', 'Glob', 'Grep', 'LS'].includes(b.name));
  }
  function regroupTools(body) {
    if (!body) return;
    const oldGroups = [...body.children].filter((n) => n.matches && n.matches('details.tool-grp'));
    for (const g of oldGroups) {
      const list = g.querySelector(':scope > .tg-list');
      if (list) { while (list.firstChild) body.insertBefore(list.firstChild, g); }
      g.remove();
    }
    let run = [];
    const flushRun = () => {
      for (const n of run) n.classList.remove('tg-key');
      if (run.length < 2) { run = []; return; }
      const counts = { ok: 0, err: 0, wait: 0, run: 0 };
      for (const n of run) {
        if (n.classList.contains('err')) { counts.err++; n.classList.add('tg-key'); }
        else if (n.classList.contains('wait')) { counts.wait++; n.classList.add('tg-key'); }
        else if (n.classList.contains('run')) { counts.run++; n.classList.add('tg-key'); }
        else counts.ok++;
      }
      const parts = ['读取 ' + run.length + ' 个文件', '完成 ' + counts.ok];
      if (counts.err) parts.push('失败 ' + counts.err);
      if (counts.wait) parts.push('等待批准 ' + counts.wait);
      if (counts.run) parts.push('执行中 ' + counts.run);
      const d = document.createElement('details');
      d.className = 'tool-grp';
      const sum = document.createElement('summary');
      sum.innerHTML = '<span class="tg-sum">' + esc(parts.join(' · ')) + '</span>';
      const list = document.createElement('div');
      list.className = 'tg-list';
      const first = run[0];
      body.insertBefore(d, first);
      for (const n of run) list.appendChild(n);
      d.appendChild(sum);
      d.appendChild(list);
      run = [];
    };
    const kids = [...body.children];
    for (const n of kids) {
      if (n.matches && n.matches('details.tool[data-read="1"]')) run.push(n);
      else if (run.length) flushRun();
    }
    if (run.length) flushRun();
  }
  function renderTool(b) {
    const m = toolMeta(b.name, b.input);
    const d = document.createElement('details');
    d.className = 'tool ' + (b.status || 'run') + (m.tag === 'UNIT' ? ' sub' : '');
    d.dataset.tool = b.id;
    if (isReadTool(b)) d.dataset.read = '1';
    if (b.open) d.open = true;
    const st = b.status === 'ok' ? '完成' : b.status === 'err' ? (b.denied ? '已驳回' : '失败') : b.status === 'wait' ? '待批准' : '执行中';
    d.innerHTML = '<summary><span class="t-tag">' + m.tag + '</span><span class="t-name">' + esc(m.label) + '</span>' +
      '<span class="t-sum">' + esc(m.sum) + '</span><span class="t-st"><i></i>' + st + '</span></summary>';
    // 明细是折叠的，先不建：真实记录里动辄上千个工具块，一次性把几百 KB 的
    // 参数和回报全塞进 DOM 就是几百毫秒。展开那一下再补，代价小得多。
    const detail = document.createElement('div');
    detail.className = 't-detail';
    let built = false;
    const fill = () => {
      if (built) return;
      built = true;
      let h = '<button type="button" class="t-copy" data-tcopy>复制本条</button>';
      if (b.input) h += '<h6>参数 / Input</h6>' + inputDetail(b.name, b.input);
      else if (b.partial) h += '<h6>参数 / Input</h6><pre>' + esc(trunc(b.partial, 4000)) + '</pre>';
      if (b.result != null) h += '<h6>回报 / Output</h6><pre>' + esc(trunc(b.result, 8000)) + '</pre>';
      detail.innerHTML = h;
      const cp = detail.querySelector('[data-tcopy]');
      if (cp) cp.addEventListener('click', (e) => {
        e.preventDefault(); e.stopPropagation();
        const raw = (b.input != null ? (typeof b.input === 'string' ? b.input : JSON.stringify(b.input, null, 2)) : (b.partial || '')) +
          (b.result != null ? '\n---\n' + b.result : '');
        navigator.clipboard.writeText('[' + (b.name || 'tool') + ']\n' + raw).then(() => {
          cp.textContent = '已复制';
          setTimeout(() => { if (cp.isConnected) cp.textContent = '复制本条'; }, 1200);
        });
      });
    };
    if (b.open) fill();          // 之前手动展开过（保存了状态），直接建
    d.appendChild(detail);
    if (b.children && b.children.length) {
      const c = document.createElement('div');
      c.className = 't-children';
      b.children.forEach((ch) => c.appendChild(renderTool(ch)));
      d.appendChild(c);
    }
    d.addEventListener('toggle', (e) => {
      if (e.target !== d) return;
      b.open = d.open;
      if (d.open) fill();
    });
    return d;
  }

  function nearBottom() {
    const f = $('feed');
    return f.scrollHeight - f.scrollTop - f.clientHeight < 80;
  }
  // A3：滚动分成「跟随末尾 / 阅读历史 / 跳转工具」三种状态。
  // followBottom 只在贴底或主动回到底部时为真；用户上翻、选择文本后不再自动抢滚动。
  let followBottom = true;
  let scrollOpSeq = 0;     // 用户主动滚动序号：旧的锚点校正任务看到变化立即作废
  let progTop = null;      // 最近一次程序写入的 scrollTop，用来区分用户滚动
  let holdUntil = 0;       // 4.1：跨断点锚点保持期间，忽略布局重排触发的 scroll 事件
  let userScrollAt = 0;
  let anchorJob = null;    // 当前展开历史时的锚点校正任务
  function setFeedTop(f, top) {
    const before = f.scrollTop;
    f.scrollTop = top;
    if (f.scrollTop !== before) progTop = f.scrollTop;
  }
  function backBottomEl() {
    let b = $('backBottom');
    if (!b) {
      b = document.createElement('button');
      b.id = 'backBottom';
      b.type = 'button';
      b.className = 'back-bottom';
      b.hidden = true;
      b.addEventListener('click', () => scrollBottom());
      document.body.appendChild(b);
    }
    return b;
  }
  // 启动期（开机自检 / 入场过场及之后一小段排版稳定期）：主界面还在幕后铺记录，
  // 字体、窗口化和 content-visibility 占位落定会改 scrollHeight / scrollTop 并触发
  // 滚动事件，那不是博士在翻记录。用户一旦真的滚动就立即结束这段保护期。
  let startupGuard = true, startupGuardTimer = 0;
  function endStartupGuard() {
    if (!startupGuard) return;
    startupGuard = false;
    if (startupGuardTimer) { clearTimeout(startupGuardTimer); startupGuardTimer = 0; }
  }
  function bootVisible() {
    return !!(document.getElementById('boot') || document.body.classList.contains('booting') || document.body.classList.contains('entering'));
  }
  function showBackBottom(text) {
    if (bootVisible() || startupGuard) { hideBackBottom(); return; }
    const b = backBottomEl();
    b.textContent = text || '有新回复 · 回到底部';
    b.hidden = false;
    const f = $('feed'), r = f.getBoundingClientRect();
    const bw = b.offsetWidth || 132;
    const vw = window.innerWidth || 1200;
    b.style.left = Math.max(8, Math.min(vw - bw - 8, r.right - bw - 12)) + 'px';
    b.style.top = Math.max(8, Math.min((window.innerHeight || 800) - 40, r.bottom - 54)) + 'px';
  }
  // 跨断点调整窗口宽度时保住阅读位置：贴底继续贴底，历史位置按首条可见消息锚定
  let feedAnchor = null;
  function captureFeedAnchor() {
    const f = $('feed');
    if (!f) return;
    if (followBottom) { feedAnchor = null; return; }
    const fr = f.getBoundingClientRect();
    let hit = null;
    for (const m of f.children) {
      if (!m.classList || !m.classList.contains('msg')) continue;
      const r = m.getBoundingClientRect();
      if (r.bottom >= fr.top + 8) { hit = m; break; }
    }
    if (!hit) { feedAnchor = null; return; }
    feedAnchor = { el: hit, off: hit.getBoundingClientRect().top - fr.top };
  }
  let anchorRefreshTimer = 0;
  function queueAnchorCapture() {
    requestAnimationFrame(() => { if (!followBottom) captureFeedAnchor(); });
    // content-visibility 的真实高度、字体度量可能晚几帧才落定，落下后再校正一次锚点
    clearTimeout(anchorRefreshTimer);
    anchorRefreshTimer = setTimeout(() => {
      if (!followBottom && performance.now() - userScrollAt > 60) captureFeedAnchor();
    }, 180);
  }
  function restoreFeedAnchor() {
    const f = $('feed');
    if (!f || followBottom || !feedAnchor || !feedAnchor.el || !feedAnchor.el.isConnected) return;
    const fr = f.getBoundingClientRect();
    const delta = (feedAnchor.el.getBoundingClientRect().top - fr.top) - feedAnchor.off;
    if (Math.abs(delta) > 0.5) setFeedTop(f, f.scrollTop + delta);
  }
  // 4.1：跨断点后布局还会继续变（输入区重测、侧栏收起、content-visibility 真实高度）。
  // 用 feed 相对位置在接下来几百毫秒内持续校正，直到两帧稳定；用户自己滚动就立刻停手。
  // 期间关掉浏览器原生 overflow-anchor，否则原生校正和手动补偿会叠加成双倍位移。
  let holdRaf = 0, holdTimer = 0, holdToken = 0, holdPrevOA = null;
  function holdFeedAnchor() {
    const f = $('feed');
    if (!f || followBottom || !feedAnchor || !feedAnchor.el || !feedAnchor.el.isConnected) return;
    holdUntil = Math.max(holdUntil, performance.now() + 1300);
    const my = ++holdToken;
    const seq = scrollOpSeq;
    const el = feedAnchor.el, off = feedAnchor.off;
    const t0 = performance.now();
    if (holdPrevOA === null) holdPrevOA = f.style.overflowAnchor;
    f.style.overflowAnchor = 'none';
    if (holdRaf) cancelAnimationFrame(holdRaf);
    if (holdTimer) clearTimeout(holdTimer);
    let stable = 0;
    const finish = () => {
      if (my !== holdToken) return;
      if (holdPrevOA !== null) { f.style.overflowAnchor = holdPrevOA; holdPrevOA = null; }
    };
    const apply = () => {
      holdRaf = 0;
      if (my !== holdToken || scrollOpSeq !== seq || followBottom || !el.isConnected) { finish(); return; }
      const fr = f.getBoundingClientRect();
      const delta = (el.getBoundingClientRect().top - fr.top) - off;
      if (Math.abs(delta) > 0.5) {
        setFeedTop(f, f.scrollTop + delta);
        stable = 0;
      } else if (++stable >= 3 && performance.now() - t0 > 120) {
        finish();
        return;
      }
      if (performance.now() - t0 < 1200) holdRaf = requestAnimationFrame(apply);
      else finish();
    };
    apply();
  }
  function hideBackBottom() { const b = $('backBottom'); if (b) b.hidden = true; }
  function scrollBottom() {
    const f = $('feed');
    followBottom = true;
    hideBackBottom();
    setFeedTop(f, f.scrollHeight);
  }

  // 打开作战必须停在最下面，但顺手设一次 scrollTop 不够：消息块用的是
  // content-visibility:auto，视口外的块在布局里只有 260px 的占位高度，
  // 读到的是「估出来的」scrollHeight；等底下的块真的进了视口、按真实高度排完，
  // 位置就停在中间了（博士说的「断在中间」，超长会话实测差了一万多像素）。
  // 占位高度换真实高度要等几帧，所以先连续顶几帧，再在之后补几次。
  // 「连续顶几帧」是有代价的：每一帧读一次 scrollHeight 就要把整个作战流排一遍版，
  // 大会话上一次就是十几毫秒。所以高度连续两帧没变就提前收手，不再空转剩下的帧。
  let pinSeq = 0, pinRaf = 0, lastPinAt = 0;
  function pinBottom() {
    const f = $('feed');
    followBottom = true;
    hideBackBottom();
    if (anchorJob) anchorJob.stop();
    lastPinAt = performance.now();
    const my = ++pinSeq;
    let frames = 0, expected = -1, lastH = -1, stable = 0;
    // 每一帧都把位置顶到底；博士要是自己往上滚了就别再抢他。
    // 「在不在底」要单独算：排版变矮时浏览器会把 scrollTop 收敛下来，
    // 那不是博士滚的，不能当成「他离开了」而停止跟随。
    const settle = () => {
      if (my !== pinSeq) return;
      const atBottom = f.scrollHeight - f.scrollTop - f.clientHeight < 8;
      if (expected >= 0 && f.scrollTop < expected - 4 && !atBottom && !startupGuard) return;
      setFeedTop(f, f.scrollHeight);
      expected = f.scrollTop;
    };
    const late = () => {
      // 字体是异步加载的，字一换度量就变、整棵树跟着长高；窗口刚起来时还会有一两次重排。
      // 补几次，间隔逐渐拉长，够覆盖到这些晚到的布局变化。
      [120, 420, 900, 1600, 2400].forEach((d) => setTimeout(() => { if (my === pinSeq) settle(); }, d));
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (my === pinSeq) settle(); });
    };
    const step = () => {
      settle();
      if (my !== pinSeq) return;
      const h = f.scrollHeight;
      if (h === lastH) stable++; else { lastH = h; stable = 0; }
      // 至少顶 5 帧：前几帧高度可能还没开始变（视口外的块还是占位高度）
      if (stable >= 4 && frames >= 5) { late(); return; }
      if (++frames < 14) { pinRaf = requestAnimationFrame(step); return; }
      late();
    };
    step();
  }

  // 每条作战已经建好的 DOM：切走时整棵树被摘下（不是销毁），切回来直接挂回去。
  // 一份真实的作战（122 条消息 / 2300 个工具块 / 17000 个节点）重建一次要
  // 197ms，而在两块作战之间来回切是常见操作；把树留住只要 72ms，而且
  // 展开的工具明细、滚出视口的 content-visibility 状态全都原样保留
  // （滚动位置不保留：打开一律停在最下面，见 pinBottom）。
  // 只给最近三条留住，超出就丢掉 —— 每条是几 MB 的 DOM，留多了反而吃内存。
  const feedCache = new Map();     // sessionId -> { frag, n, start }
  const FEED_KEEP = 3;
  const readMarks = new Map();     // sessionId -> { item, offset }：切走时阅读位置，切回来恢复
  function captureReadMark() {
    if (!feedOwner) return;
    const feed = $('feed');
    if (followBottom) { readMarks.delete(feedOwner); return; }
    const fr = feed.getBoundingClientRect();
    let hit = null, fallback = null;
    for (const m of feed.querySelectorAll('.msg')) {
      const r = m.getBoundingClientRect();
      if (r.top >= fr.top - 0.5 && r.bottom <= fr.bottom + 0.5) { hit = m; break; }
      if (!fallback && r.bottom > fr.top + 0.5 && r.top < fr.bottom - 0.5) fallback = m;
    }
    // 单条消息比视口还高时没有「完整落在视口里」的块，退而记录第一条相交的消息；
    // offset 会是负数，切回来时按同一个顶部偏移恢复，不会因为找不到 mark 被丢回底部/顶部。
    if (!hit) hit = fallback;
    if (!hit) return;
    let item = null;
    for (const [it, el] of elOf) {
      if (el === hit) { item = it; break; }
    }
    if (!item) return;
    readMarks.set(feedOwner, { item, offset: hit.getBoundingClientRect().top - fr.top });
    while (readMarks.size > 12) readMarks.delete(readMarks.keys().next().value);
  }
  // 窗口化：一条 13 MB 的作战有 160 条消息 / 4000 个工具块 / 4 万个节点，
  // 整份挂进 DOM 之后光是滚动，让新消息进入视口时排一次版就要 200–800ms（实测
  // p95 276ms、最慢 845ms）。只画末尾一段、更早的收成一条「展开」条之后，
  // 同样滚动 p95 落到 20ms 以内。隐藏的条数按「估算节点数」算，不吃 CPU。
  const winStart = new Map();      // sessionId -> 从第几条开始画
  const WIN_MIN = 12, WIN_MAX = 60, WIN_NODES = 7000;
  // 窗口里已经画出来的估算节点数。追加 / 展开 / 收掉时就地加减，省得每次都把
  // 整条作战扫一遍（一条回复里可能有上千个工具块，扫一次比追加一条还贵）。
  const winCost = new Map();
  function textLineCost(text) {
    if (!text) return 0;
    // 粗略估算换行数：<=40 行视为普通段落不计，超过时按节点数计入（上限 1200）
    let n = 0;
    for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10 && ++n > 40) break;
    if (n <= 40) return 0;
    let lines = n;
    for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) lines++;
    return Math.min(1200, lines);
  }
  function itemCost(it) {
    let c = 20;
    if (!it) return c;
    if (it.text) c += it.text.length / 200 + textLineCost(it.text);
    if (it.files) c += it.files.length * 12;
    for (const b of it.blocks || []) {
      c += b.type === 'tool' ? 10 : 4;
      if (b.children) c += b.children.length * 8;
      if (b.text) c += Math.min(400, b.text.length / 400) + textLineCost(b.text);
    }
    return c;
  }
  function winStartFor(s) {
    const n = s.items.length;
    let cost = 0, i = n;
    let huge = 0;
    while (i > 0 && n - i < WIN_MAX) {
      const c = itemCost(s.items[i - 1]);
      const isHuge = c >= 1200;
      // 百 KB 级单条消息本身就要几十毫秒渲染：窗口里最多放两条大消息，
      // 否则打开一条 10 MiB 长作战会先同步渲染一长串大消息，点击后近半秒无反馈。
      if (isHuge && huge >= 2) break;
      const minNeed = isHuge ? 1 : WIN_MIN;
      if (n - i >= minNeed && cost + c > WIN_NODES) break;
      cost += c; i--;
      if (isHuge) huge++;
    }
    return i;
  }
  function moreBar(s, start) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'feed-more';
    b.innerHTML = '<span>更早的 ' + start + ' 条记录</span><small>滚到顶部或点这里展开</small>';
    b.onclick = () => expandEarlier(s);
    return b;
  }
  // A3：手动锚点校正。记录锚点相对视口的 top，插入旧记录后只补偿当前残差；
  // 浏览器原生 overflow-anchor 在补偿期间关掉，避免和手动补偿重复叠加。
  // 初始几帧用 rAF 收敛，之后交给 ResizeObserver 处理迟到排版（content-visibility 真实高度、字体、缩略图）。
  function keepAnchor(el, feed, targetTop, watchEls, restoreOA) {
    if (anchorJob) anchorJob.stop();
    const seq = scrollOpSeq;
    const prevOA = restoreOA !== undefined ? restoreOA : feed.style.overflowAnchor;
    feed.style.overflowAnchor = 'none';
    let done = false, raf = 0, ro = null, stopTimer = 0, onResize = null;
    let lastSet = null, started = 0, quiet = 0;
    const deadline = performance.now() + 4000;
    const job = {
      stop() {
        if (done) return;
        done = true;
        if (raf) cancelAnimationFrame(raf);
        if (stopTimer) clearTimeout(stopTimer);
        if (ro) { try { ro.disconnect(); } catch (_) { /* ignore */ } }
        if (onResize) window.removeEventListener('resize', onResize);
        if (anchorJob === job) {
          anchorJob = null;
          feed.style.overflowAnchor = prevOA;
        }
      }
    };
    anchorJob = job;
    const apply = () => {
      if (done || !el || !el.isConnected) return false;
      const cur = el.getBoundingClientRect().top;
      const delta = cur - targetTop;
      if (Math.abs(delta) > 0.5) {
        setFeedTop(feed, feed.scrollTop + delta);
        lastSet = feed.scrollTop;
        return true;
      }
      return false;
    };
    const tick = () => {
      raf = 0;
      if (done) return;
      if (seq !== scrollOpSeq || !el || !el.isConnected) { job.stop(); return; }
      if (lastSet !== null && Math.abs(feed.scrollTop - lastSet) > 2) { job.stop(); return; }
      const moved = apply();
      started++;
      quiet = moved ? 0 : quiet + 1;
      if (performance.now() > deadline) { job.stop(); return; }
      if (moved || started < 2 || quiet < 3) raf = requestAnimationFrame(tick);
    };
    const wake = () => {
      if (done) return;
      if (seq !== scrollOpSeq || !el || !el.isConnected) { job.stop(); return; }
      // ResizeObserver 回调在布局之后、绘制之前：当场补掉残差，避免先画出一帧跳位
      const moved = apply();
      started++;
      quiet = moved ? 0 : quiet + 1;
      if (performance.now() > deadline) { job.stop(); return; }
      if (!raf) raf = requestAnimationFrame(tick);
    };
    apply();
    raf = requestAnimationFrame(tick);
    if (typeof ResizeObserver === 'function') {
      try {
        ro = new ResizeObserver(wake);
        if (el) ro.observe(el);
        for (const w of watchEls || []) ro.observe(w);
      } catch (_) { ro = null; }
    }
    onResize = wake;
    window.addEventListener('resize', onResize);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (!done) wake(); });
    stopTimer = setTimeout(() => job.stop(), 4200);
  }

  function expandEarlier(s) {
    if (s.id !== state.activeId) return;
    const cur = winStart.get(s.id) || 0;
    if (!cur) return;
    // 一次展开多少按「估算节点数」算，不按条数：一条消息里可能塞着几百个工具块。
    let next = cur, cost = 0, taken = 0;
    while (next > 0 && cost < 3000 && taken < 60) { cost += itemCost(s.items[next - 1]); next--; taken++; }
    if (next === cur) return;
    const feed = $('feed');
    const bar = feed.querySelector('.feed-more');
    // 锚点：第一条真正可见的稳定消息，记录它当前的视口 top
    const fr = feed.getBoundingClientRect();
    let anchorEl = null, anchorTop = 0;
    const msgs = feed.querySelectorAll('.msg');
    const visible = [];
    // 优先第一条完整落在视口里的消息：顶部被裁掉一半的块还在占位高度上，跟着它会让下面正在读的内容跳动
    for (const m of msgs) {
      const r = m.getBoundingClientRect();
      if (r.bottom <= fr.top + 1 || r.top >= fr.bottom - 1) continue;
      visible.push(m);
      if (!anchorEl && r.top >= fr.top - 0.5 && r.bottom <= fr.bottom + 0.5) { anchorEl = m; anchorTop = r.top; }
    }
    if (!anchorEl && visible.length) { anchorEl = visible[0]; anchorTop = visible[0].getBoundingClientRect().top; }
    const before = anchorEl ? 0 : feed.scrollHeight;
    const frag = document.createDocumentFragment();
    const inserted = [];
    for (let i = next; i < cur; i++) {
      const el = renderItem(s.items[i]);
      elOf.set(s.items[i], el);
      itemCostSeen.set(s.items[i], itemCost(s.items[i]));
      frag.appendChild(el);
      inserted.push(el);
    }
    winStart.set(s.id, next);
    winCost.set(s.id, (winCost.get(s.id) || 0) + cost);
    const prevOA = feed.style.overflowAnchor;
    if (anchorEl) feed.style.overflowAnchor = 'none';
    const stBeforeInsert = feed.scrollTop;
    feed.insertBefore(frag, bar ? bar.nextSibling : feed.firstChild);
    if (anchorEl) {
      // 插入瞬间浏览器原生锚定若改过 scrollTop，记成程序写入，别被滚动监听当成用户上翻
      if (feed.scrollTop !== stBeforeInsert) progTop = feed.scrollTop;
    } else {
      feed.style.overflowAnchor = prevOA;
    }
    feedCache.delete(s.id);
    if (!bar) { /* 已经展开到头，没条可拆 */ }
    else if (next === 0) bar.remove();
    else bar.innerHTML = '<span>更早的 ' + next + ' 条记录</span><small>滚到顶部或点这里展开</small>';
    lastExpandAt = performance.now();
    if (anchorEl) keepAnchor(anchorEl, feed, anchorTop, inserted.concat(visible), prevOA);
    else setFeedTop(feed, feed.scrollTop + (feed.scrollHeight - before));
  }
  let lastExpandAt = 0;
  // 从右栏子干员抽屉跳回对话区对应的工具行。只滚 .feed 自己，
  // 不用 scrollIntoView（那会顺带惊动别的滚动容器）。
  function jumpToTool(toolId) {
    const s = active();
    if (!s || !toolId) return false;
    let item = null;
    for (const it of s.items) {
      if (it.kind !== 'ai') continue;
      if ((it.blocks || []).some((b) => b.id === toolId || (b.children || []).some((c) => c.id === toolId))) { item = it; break; }
    }
    if (!item) return false;
    // 这条消息被窗口化收掉了：按预算逐段展开到它回来
    let guard = 0;
    while (elOf.get(item) == null && (winStart.get(s.id) || 0) > 0 && guard++ < 40) expandEarlier(s);
    const host = elOf.get(item);
    if (!host) return false;
    const id = (window.CSS && CSS.escape) ? CSS.escape(toolId) : String(toolId).replace(/["\\]/g, '\\$&');
    const node = host.querySelector('[data-tool="' + id + '"]');
    if (!node) return false;
    // 折叠着的父级 Task 先展开，否则子调用在视口里看不到
    for (let p = node.parentElement; p && p !== host; p = p.parentElement) {
      if (p.tagName === 'DETAILS') p.open = true;
    }
    const feed = $('feed');
    if (anchorJob) anchorJob.stop();
    followBottom = false;
    scrollOpSeq++;
    const r = node.getBoundingClientRect(), f = feed.getBoundingClientRect();
    setFeedTop(feed, feed.scrollTop + (r.top - f.top) - Math.max(80, f.height * 0.32));
    node.classList.remove('jump-hit');
    void node.offsetWidth;
    node.classList.add('jump-hit');
    setTimeout(() => node.classList.remove('jump-hit'), 1500);
    return true;
  }

  // 把当前这条作战的节点搬进 fragment 存起来。
  // 归属要单独记：openSession 是先改 activeId 再 renderAll 的，那时候 feed 里
  // 装的还是上一条作战，用 activeId 会存错人。
  let feedOwner = null;
  function stashFeed() {
    const feed = $('feed');
    if (!feedOwner || !feed.children.length) return;
    // 记下每条消息当前的真实高度：切回来恢复阅读位置时，即使大消息还处于
    // content-visibility 的 260px 占位，也可以只排版视口里那一条，不必把
    // 窗口里所有百 KB 级消息一起强制排版（4 条大消息会卡近半秒）。
    const sized = [];
    for (const k of feed.querySelectorAll('.msg')) {
      const h = k.getBoundingClientRect().height;
      if (h > 1) sized.push([k, Math.round(h)]);
    }
    for (const kv of sized) kv[0].style.containIntrinsicSize = 'auto ' + kv[1] + 'px';
    const frag = document.createDocumentFragment();
    const n = feed.children.length;
    while (feed.firstChild) frag.appendChild(feed.firstChild);
    // 恢复阅读位置时强制显示的那条大消息，收进缓存树后把 content-visibility
    // 交还给样式表（此时节点已脱离布局，不会触发重排）。
    for (const k of frag.querySelectorAll('.msg')) {
      if (k._cvHold) { k.style.contentVisibility = ''; k._cvHold = false; }
    }
    feedCache.set(feedOwner, { frag, n, start: winStart.get(feedOwner) || 0 });
    while (feedCache.size > FEED_KEEP) feedCache.delete(feedCache.keys().next().value);
  }

  function renderFeed() {
    const s = active();
    const feed = $('feed');
    captureReadMark();
    if (anchorJob) anchorJob.stop();
    followBottom = true;
    hideBackBottom();
    elOf.clear();
    dirty.clear();
    if (!s) { feed.replaceChildren(); return; }
    stashFeed();
    // 缓存的树和记录条数必须一一对应：切走期间被追加过的话后半截没有树，
    // 复用会漏掉新消息。对不上就老实整份重画，并且把旧树丢掉。
    // 没算过（第一次打开这条作战）才按节点预算算；算过就沿用 ——
    // 博士手动展开过的记录，切走再切回来不该又被收起来。
    const start = Math.min(winStart.has(s.id) ? winStart.get(s.id) : winStartFor(s), s.items.length);
    winStart.set(s.id, start);
    let winNodes = 0;
    for (let i = start; i < s.items.length; i++) {
      const c = itemCost(s.items[i]);
      itemCostSeen.set(s.items[i], c);
      winNodes += c;
    }
    winCost.set(s.id, winNodes);
    const barCount = start > 0 ? 1 : 0;
    const hit = feedCache.get(s.id);
    const keep = hit && hit.n === s.items.length - start + barCount && hit.start === start ? hit.frag : null;
    if (keep) {
      // 挂回去之前，里面这些节点的 elOf 映射已经清空了，按顺序补回来
      feedCache.delete(s.id);
      feed.replaceChildren(keep);
      const kids = feed.children;
      for (let i = 0; i < kids.length - barCount; i++) elOf.set(s.items[start + i], kids[i + barCount]);
    } else {
      feedCache.delete(s.id);
      feed.replaceChildren();
      const frag = document.createDocumentFragment();
      if (start > 0) frag.appendChild(moreBar(s, start));
      for (let i = start; i < s.items.length; i++) {
        const it = s.items[i];
        const el = renderItem(it);
        elOf.set(it, el);
        frag.appendChild(el);
      }
      feed.replaceChildren(frag);
    }
    feedOwner = s.id;
    $('empty').hidden = s.items.length > 0;
    if (!s.items.length) setGreeting();
    const mark = readMarks.get(s.id);
    const markEl = mark ? elOf.get(mark.item) : null;
    if (mark && markEl && markEl.isConnected) {
      // 切走前正在读历史：回到这条作战时恢复到之前读到的那一行
      followBottom = false;
      const fr = feed.getBoundingClientRect();
      const targetTop = fr.top + mark.offset;
      // 挂回来的缓存树里，滚出视口的大消息只有 260px 的 content-visibility 估算高度，
      // scrollHeight 会被压得很小，直接 setFeedTop 会被浏览器截断（超长记录切回来掉到顶部）。
      // 先让窗口内消息按真实高度排一次，恢复位置后再交还给 content-visibility。
      // 如果 mark 是一条比视口还高、顶部已经滚出视口的大消息（offset<0），视口里只看得到
      // 这一条：只强制排版 markEl 本身，前面的大消息保留占位高度就够了——位置按
      // markEl 自身的视口偏移恢复，和前面几条的高度无关，避免为它们白排几百毫秒。
      let restoreCV = [];
      if (mark.offset < 0) {
        // 这条大消息正是博士在读的：让它一直保持 visible，直到离开这条作战
        // 被 stashFeed 收走。下一帧改回 auto 会让浏览器把几万像素高的内容
        // 重新判一次，实测多出上百毫秒的同步排版。
        markEl._cvHold = true;
        markEl.style.contentVisibility = 'visible';
        restoreCV = null;
      } else {
        for (const k of feed.children) {
          if (k.classList && k.classList.contains('msg')) {
            restoreCV.push([k, k.style.contentVisibility]);
            k.style.contentVisibility = 'visible';
          }
          if (k === markEl) break;
        }
      }
      void feed.offsetHeight;
      setFeedTop(feed, feed.scrollTop + (markEl.getBoundingClientRect().top - targetTop));
      if (restoreCV && restoreCV.length) requestAnimationFrame(() => { for (const kv of restoreCV) kv[0].style.contentVisibility = kv[1]; });
      const watch = [];
      for (const m of feed.querySelectorAll('.msg')) {
        const r = m.getBoundingClientRect();
        if (r.bottom > fr.top && r.top < fr.bottom) watch.push(m);
      }
      keepAnchor(markEl, feed, targetTop, watch);
    } else {
      pinBottom();                                 // 没有阅读记录（或记录已不在窗口里）就停在最下面
    }
  }

  function appendItem(s, item) {
    s.items.push(item);
    if (s.id !== state.activeId) return;
    const stick = followBottom;
    const el = renderItem(item);
    el.classList.add('enter');
    // enter 只为了播一次进场动画；不摘掉的话它会一直把 content-visibility 钉成 visible，
    // 长对话又退回每条都参与布局的老路。
    setTimeout(() => el.classList.remove('enter'), 700);
    elOf.set(item, el);
    $('feed').appendChild(el);
    $('empty').hidden = true;
    const ic = itemCost(item);
    itemCostSeen.set(item, ic);
    winCost.set(s.id, (winCost.get(s.id) || 0) + ic);
    if (stick) { scrollBottom(); trimLiveWindow(s); }
  }

  // 一条作战跑很久时，新消息只往后加、上面的一直留着，DOM 会一路涨到几万节点：
  // content-visibility 只省绘制，滚动总高度、每次刷新要排的版都还在，表现出来就是
  // 「单个作战越跑越卡」。打开时按节点预算窗口化过，跑到一半也要按同一把尺子收。
  // 只在博士就在最底下时收 —— 他往上翻着看的时候抽掉上面的内容等于把人拽走。
  function trimLiveWindow(s) {
    const start = winStart.get(s.id);
    if (!winStart.has(s.id)) return;                      // 这条作战还没画过，没什么可收
    let cost = winCost.get(s.id) || 0;
    if (cost <= WIN_NODES * 1.5) return;
    const items = s.items;
    let next = start, cut = 0;
    while (next < items.length - WIN_MIN && cost - cut > WIN_NODES) {
      cut += itemCost(items[next]);
      next++;
    }
    if (next === start) return;
    const feed = $('feed');
    for (let i = start; i < next; i++) {
      const el = elOf.get(items[i]);
      if (el) { el.remove(); elOf.delete(items[i]); }
    }
    winStart.set(s.id, next);
    winCost.set(s.id, Math.max(0, cost - cut));
    feedCache.delete(s.id);
    let bar = feed.querySelector('.feed-more');
    if (!bar) { bar = moreBar(s, next); feed.insertBefore(bar, feed.firstChild); }
    else {
      if (feed.firstChild !== bar) feed.insertBefore(bar, feed.firstChild);
      bar.innerHTML = '<span>更早的 ' + next + ' 条记录</span><small>滚到顶部或点这里展开</small>';
    }
    scrollBottom();                                       // 收掉的在上面，位置会跳，直接顶回底
  }

  const itemCostSeen = new WeakMap();
  function syncItemCost(s, item) {
    if (!s || !s.id || !item || !winStart.has(s.id)) return;
    const idx = s.items ? s.items.indexOf(item) : -1;
    if (idx < 0 || idx < winStart.get(s.id)) return;
    const nowCost = itemCost(item);
    const old = itemCostSeen.get(item);
    if (old === undefined) { itemCostSeen.set(item, nowCost); return; }
    if (nowCost === old) return;
    itemCostSeen.set(item, nowCost);
    winCost.set(s.id, Math.max(0, (winCost.get(s.id) || 0) + nowCost - old));
    if (winCost.get(s.id) > WIN_NODES * 1.5 && followBottom && s.id === state.activeId) trimLiveWindow(s);
  }
  function markDirty(s, item) {
    // 存盘时靠这个戳判断哪几条动过（见 persist.js）：内容变了就得盖一次
    window.PRTSText.bump(item);
    syncItemCost(s, item);
    // 不在前台的时候内容变了：那条作战存下来的 DOM 树已经过期，直接丢掉。
    // 以前只比对条数，后台跑完的回复（条数不变、内容全变）切回来是半截的。
    if (s.id !== state.activeId) { feedCache.delete(s.id); return; }
    dirty.add(item);
    if (!dirtySince) dirtySince = performance.now();
    if (!flushQueued) {
      flushQueued = true;
      const wait = Math.max(0, 66 - (performance.now() - lastFlush));
      setTimeout(() => requestAnimationFrame(flush), wait);
    }
  }
  let lastFlush = 0, dirtySince = 0;
  function flush() {
    flushQueued = false;
    lastFlush = performance.now();
    if (dirtySince) { tele.queueMs = +(performance.now() - dirtySince).toFixed(1); dirtySince = 0; }
    const tFlush = performance.now();
    const stick = followBottom;
    for (const item of dirty) {
      const old = elOf.get(item);
      if (!old || !old.isConnected) continue;
      // 还在流式输出的 AI 消息走增量更新；结束那一刻也不整条重画 ——
      // 只要补上复制按钮和战果行（见 finishAI），长回复能省一百多毫秒
      if (item.kind === 'ai' && old._live && old._blk) {
        if (item.live) updateAI(old, item); else finishAI(old, item);
        continue;
      }
      const el = renderItem(item);
      old.replaceWith(el);
      elOf.set(item, el);
    }
    dirty.clear();
    markLayout(performance.now() - tFlush);
    if (stick) scrollBottom();
    else if (!followBottom) showBackBottom('有新内容 · 回到底部');
  }

  // ---------------- 渲染：侧栏 / HUD ----------------
  let renamingId = null;
  // A1：作战列表按 sessionId 维护已建好的行（Map），标题 / 时间 / 目录 / 选中 / 运行态分别就地更新。
  // 行数多时再做可见范围渲染：只挂视口 + 上下缓冲约 24–40 行，前后用空 li 占位撑出滚动高度。
  // 搜索结果与 DOM 节点分开：完整结果在 opShown / state.list，右键、F2、Enter、搜索都按完整数据定位。
  const opRows = new Map();          // id -> { li, code, when, t, zone, more, sig, cls, cwd }
  const opSearchCache = new WeakMap(); // 摘要对象 -> 规范化搜索文本
  const opHeights = new Map();       // id -> 实测外高（含 margin）
  const OP_ROW_EST = 64, OP_BUF = 14;
  let opShown = [];                  // 当前搜索后的完整摘要列表
  let opMeasureKey = '';
  function opSearchText(s) {
    let t = opSearchCache.get(s);
    if (t === undefined) {
      t = ((s.title || '') + '\u0001' + (s.code || '') + '\u0001' + (s.cwd || '')).toLowerCase();
      opSearchCache.set(s, t);
    }
    return t;
  }
  function createOpRow(s) {
    const li = document.createElement('li');
    li.dataset.id = s.id;
    li.innerHTML = '<span class="code"></span><span class="when"></span><span class="t"></span>' +
      '<button class="more" title="更多操作（右键也可以）" aria-label="更多操作"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="3" cy="8" r="1.4"/><circle cx="8" cy="8" r="1.4"/><circle cx="13" cy="8" r="1.4"/></svg></button>';
    const row = {
      li,
      code: li.querySelector('.code'),
      when: li.querySelector('.when'),
      t: li.querySelector('.t'),
      zone: null,
      more: li.querySelector('.more'),
      sig: '',
      cls: '',
      cwd: ''
    };
    li.title = '双击重命名';
    li.addEventListener('click', (e) => {
      if (e.target.closest('.more') || e.target.closest('input')) return;
      openSession(li.dataset.id);
    });
    row.more.addEventListener('click', (e) => { e.stopPropagation(); openOpMenu(li.dataset.id, e.currentTarget); });
    li.addEventListener('contextmenu', (e) => { e.preventDefault(); openOpMenu(li.dataset.id, null, e.clientX, e.clientY); });
    return row;
  }
  function updateOpRow(row, s) {
    const code = 'OP ' + (s.code || '');
    const when = fmtWhen(s.updatedAt || s.createdAt);
    const title = s.title || '未命名作战';
    const cwd = s.cwd || '';
    const sig = code + '\u0001' + when + '\u0001' + title + '\u0001' + cwd;
    if (row.sig !== sig) {
      if (row.cwd !== cwd) { opHeights.delete(s.id); row.cwd = cwd; }
      if (row.code.textContent !== code) row.code.textContent = code;
      if (row.when.textContent !== when) row.when.textContent = when;
      if (row.t.textContent !== title) row.t.textContent = title;
      if (cwd) {
        if (!row.zone) {
          row.zone = document.createElement('span');
          row.zone.className = 'zone-tag';
          row.li.insertBefore(row.zone, row.more);
        }
        if (row.zone.title !== cwd) row.zone.title = cwd;
        const bn = baseName(cwd);
        if (row.zone.textContent !== bn) row.zone.textContent = bn;
      } else if (row.zone) {
        row.zone.remove();
        row.zone = null;
      }
      row.sig = sig;
    }
    const cls = 'op-item' + (s.id === state.activeId ? ' active' : '') + (state.runBySession.has(s.id) ? ' running' : '');
    if (row.cls !== cls) { row.li.className = cls; row.cls = cls; }
  }
  function opPrefix(shown) {
    const p = new Array(shown.length + 1);
    p[0] = 0;
    for (let i = 0; i < shown.length; i++) p[i + 1] = p[i] + (opHeights.get(shown[i].id) || OP_ROW_EST);
    return p;
  }
  function opSpacer(ul, cls) {
    let sp = ul.querySelector('li.op-spacer.' + cls);
    if (!sp) {
      sp = document.createElement('li');
      sp.className = 'op-spacer ' + cls;
      sp.setAttribute('aria-hidden', 'true');
    }
    return sp;
  }
  function showListEmpty(ul, html) {
    // 清掉已挂载的行（保留 opRows 里的节点以便搜索清空后复用），只放一条提示
    while (ul.firstChild) ul.removeChild(ul.firstChild);
    const li = document.createElement('li');
    li.className = 'op-empty';
    li.innerHTML = html;
    ul.appendChild(li);
  }
  function measureOpRows(shown, start, end) {
    const ul = $('opList');
    let changed = false;
    for (let i = start; i < end; i++) {
      const id = shown[i].id;
      if (opHeights.has(id)) continue;
      const row = opRows.get(id);
      if (!row || row.li.parentNode !== ul) continue;
      const r = row.li.getBoundingClientRect();
      const cs = getComputedStyle(row.li);
      const h = r.height + (parseFloat(cs.marginBottom) || 0);
      if (h > 0) { opHeights.set(id, h); changed = true; }
    }
    return changed;
  }
  function renderList() {
    if (renamingId) return;
    const ul = $('opList');
    // 左舷底部的计数：记录总数 / 正在运行的作战数
    const oc = $('opCount');
    if (oc) { const n = String(state.list.length); if (oc.textContent !== n) oc.textContent = n; }
    const orun = $('opRun');
    if (orun) { const n = String(state.runBySession.size); if (orun.textContent !== n) orun.textContent = n; }
    const q = ($('opSearch').value || '').trim().toLowerCase();
    const shown = q
      ? state.list.filter((s) => opSearchText(s).includes(q))
      : state.list;
    opShown = shown;
    if (!state.list.length) {
      showListEmpty(ul, '暂无作战记录。');
      return;
    }
    if (!shown.length) {
      showListEmpty(ul, '没有匹配「' + esc(q) + '」的作战记录。');
      return;
    }
    const oldEmpty = ul.querySelector('.op-empty');
    if (oldEmpty) oldEmpty.remove();
    // 宽度 / 缩放 / 字体变化时清空实测高度缓存
    const mkey = (ul.clientWidth || 0) + '|' + (window.devicePixelRatio || 1);
    if (mkey !== opMeasureKey) {
      if (ul.clientWidth) { opHeights.clear(); opMeasureKey = mkey; }
    }
    const p = opPrefix(shown);
    const total = p[shown.length];
    const ch = ul.clientHeight || ul.getBoundingClientRect().height || 600;
    const maxScroll = Math.max(0, total - ch);
    if (ul.scrollTop > maxScroll) ul.scrollTop = maxScroll;
    const st = Math.max(0, ul.scrollTop);
    let start = 0;
    while (start < shown.length && p[start + 1] <= st) start++;
    start = Math.max(0, start - OP_BUF);
    let end = start;
    while (end < shown.length && p[end] < st + ch) end++;
    end = Math.min(shown.length, end + OP_BUF);
    if (end <= start) end = Math.min(shown.length, start + 1);
    // 正在操作的焦点行 / 改名输入框不回收
    const ae = document.activeElement;
    if (ae && ul.contains(ae)) {
      const fli = ae.closest && ae.closest('.op-item');
      if (fli) {
        const fi = shown.findIndex((x) => x.id === fli.dataset.id);
        if (fi >= 0 && fi < start) start = fi;
        else if (fi >= end) end = fi + 1;
      }
    }
    const topSp = opSpacer(ul, 'op-top');
    const botSp = opSpacer(ul, 'op-bot');
    topSp.style.height = p[start] + 'px';
    botSp.style.height = Math.max(0, total - p[end]) + 'px';
    const desired = [topSp];
    for (let i = start; i < end; i++) {
      const s = shown[i];
      let row = opRows.get(s.id);
      if (!row) { row = createOpRow(s); opRows.set(s.id, row); }
      updateOpRow(row, s);
      desired.push(row.li);
    }
    desired.push(botSp);
    // 相同顺序的现有节点原位保留，只有顺序/范围变化时才移动
    for (let i = 0; i < desired.length; i++) {
      const el = desired[i];
      if (ul.children[i] !== el) ul.insertBefore(el, ul.children[i] || null);
    }
    while (ul.children.length > desired.length) ul.removeChild(ul.lastChild);
    if (measureOpRows(shown, start, end)) {
      const p2 = opPrefix(shown);
      topSp.style.height = p2[start] + 'px';
      botSp.style.height = Math.max(0, p2[shown.length] - p2[end]) + 'px';
    }
    const liveIds = new Set();
    for (const s of state.list) liveIds.add(s.id);
    for (const [id, row] of opRows) {
      if (!liveIds.has(id)) {
        opRows.delete(id);
        opHeights.delete(id);
        if (row.li.parentNode) row.li.remove();
      }
    }
  }
  // 把指定 id 的行滚进窗口并挂载（F2 重命名、菜单操作等按完整数据定位时用）
  function ensureOpRow(id) {
    const ul = $('opList');
    let row = opRows.get(id);
    if (row && row.li.parentNode === ul) return row;
    const idx = opShown.findIndex((x) => x.id === id);
    if (idx < 0) return null;
    const p = opPrefix(opShown);
    const ch = ul.clientHeight || 600;
    const rowH = opHeights.get(id) || OP_ROW_EST;
    if (p[idx] < ul.scrollTop + 4 || p[idx] + rowH > ul.scrollTop + ch - 4) {
      ul.scrollTop = Math.max(0, p[idx] - ch * 0.4);
    }
    renderList();
    row = opRows.get(id);
    return row && row.li.parentNode === ul ? row : null;
  }
  function opFirstShownId() {
    const q = ($('opSearch').value || '').trim().toLowerCase();
    const list = q ? state.list.filter((s) => opSearchText(s).includes(q)) : state.list;
    return list.length ? list[0].id : null;
  }

  // ---------------- 作战记录操作菜单（「⋯」按钮或右键） ----------------
  let menuId = null;
  function openOpMenu(id, anchor, x, y) {
    const m = $('opMenu');
    menuId = id;
    const entry = state.list.find((v) => v.id === id) || {};
    const del = m.querySelector('[data-act="delete"]');
    del.classList.remove('arm');
    del.querySelector('b').textContent = '删除作战记录';
    m.querySelector('[data-act="zone"]').disabled = !entry.cwd;
    m.hidden = false;
    const r = anchor ? anchor.getBoundingClientRect() : { left: x, right: x, bottom: y, top: y };
    const w = m.offsetWidth, h = m.offsetHeight;
    m.style.left = Math.max(8, Math.min((anchor ? r.right - w : x), innerWidth - w - 8)) + 'px';
    m.style.top = Math.max(8, Math.min((anchor ? r.bottom + 4 : y), innerHeight - h - 8)) + 'px';
    document.querySelectorAll('.op-item.menu').forEach((el) => el.classList.remove('menu'));
    const li = $('opList').querySelector('.op-item[data-id="' + id + '"]');
    if (li) li.classList.add('menu');
    m.querySelector('button:not(:disabled)').focus();
  }
  function closeOpMenu() {
    $('opMenu').hidden = true;
    menuId = null;
    document.querySelectorAll('.op-item.menu').forEach((el) => el.classList.remove('menu'));
  }
  async function opMenuAct(act, btn) {
    const id = menuId;
    const entry = state.list.find((v) => v.id === id);
    if (!entry) return closeOpMenu();
    if (act === 'delete') {
      if (state.runBySession.has(id)) { closeOpMenu(); toast('作战进行中，无法删除'); return; }
      // 第一次点击变成「确认删除」，再点一次才真正删除
      if (!btn.classList.contains('arm')) { btn.classList.add('arm'); btn.querySelector('b').textContent = '再点一次确认删除'; return; }
      closeOpMenu();
      await removeSession(id);
      toast('已删除 OP ' + entry.code);
      return;
    }
    closeOpMenu();
    if (act === 'rename') {
      const row = ensureOpRow(id);
      if (row) renameSession(id, row.t);
    } else if (act === 'zone') {
      const r = await api.fs.openPath(entry.cwd);
      if (r) toast(r === 'not found' ? '部署区域不存在，可能已被移动或删除' : '无法打开：' + r, 2400);
    } else if (act === 'copy') {
      navigator.clipboard.writeText('OP ' + entry.code).then(() => toast('已复制 OP ' + entry.code));
    }
  }

  async function renameSession(id, span) {
    const entry = state.list.find((x) => x.id === id);
    if (!entry || !span) return;
    const inp = document.createElement('input');
    inp.className = 'op-rename';
    inp.value = entry.title || '';
    inp.maxLength = 60;
    renamingId = id;
    span.replaceWith(inp);
    inp.focus();
    inp.select();
    let done = false;
    const finish = async (save) => {
      if (done) return;
      done = true;
      renamingId = null;
      const title = inp.value.replace(/\s+/g, ' ').trim();
      if (save && title && title !== entry.title) {
        let s = state.cache.get(id);
        if (!s) {
          try { s = await api.sessions.load(id); } catch { s = null; }
          if (!s) {
            // 未落盘的会话被缓存淘汰过：按侧栏摘要重建，改名继续生效
            const sum = state.list.find((x) => x.id === id);
            if (sum) s = {
              id: sum.id, code: sum.code || newCode(), title: sum.title || '', cwd: sum.cwd || '',
              sdkSessionId: null, createdAt: sum.createdAt || now(), updatedAt: sum.updatedAt || now(),
              usage: normUsage(null), todos: [], items: [], permMode: state.config.permissionMode || 'default',
              imported: !!sum.imported, _unsaved: true
            };
          }
          if (s) { s.usage = normUsage(s.usage); state.cache.set(id, s); }
        }
        entry.title = title;
        if (s) { s.title = title; persist(s, true); }
        if (id === state.activeId) renderHead();
        // 保留行节点的增量渲染下，先把输入框换回原来的标题 span，再让 renderList 就地更新文字
        if (inp.isConnected) inp.replaceWith(span);
        renderList();
      } else {
        // 取消或者没改动：把原来的标题元素放回去；改名期间被跳过的列表更新在这里补画
        if (inp.isConnected) inp.replaceWith(span);
        renderList();
      }
    };
    inp.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    inp.addEventListener('blur', () => finish(true));
  }

  function upsertListEntry(s) {
    const entry = { id: s.id, code: s.code, title: s.title, cwd: s.cwd, createdAt: s.createdAt, updatedAt: s.updatedAt };
    const i = state.list.findIndex((x) => x.id === s.id);
    if (i >= 0) state.list.splice(i, 1);
    state.list.unshift(entry);
    renderList();
  }

  // 全局「有没有作战在跑」的状态：舞台特效、主进程托盘、装饰层待机屏都靠它。
  // 抽成独立函数，后台 run 收尾时也要刷一次——以前只在当前作战重画时顺带更新，
  // 用户切去别的作战时舞台一直闪「作战进行中」，托盘也以为还有 run 在跑。
  function syncFeedLive() {
    const f = $('feed');
    if (!f) return;
    const busy = state.runs.size > 0 || state.sending.size > 0;
    const want = busy ? 'off' : 'polite';
    if (f.getAttribute('aria-live') !== want) f.setAttribute('aria-live', want);
  }
  function updateRunPhase() {
    const el = $('runPhase');
    if (!el) return;
    const s = active();
    let t = '', cls = '';
    if (s) {
      const waiting = state.reqQueue.some((r) => { const rr = state.runs.get(r.runId); return !!(rr && rr.sid === s.id); });
      const runId = state.runBySession.get(s.id);
      const run = runId ? state.runs.get(runId) : null;
      if (state.sending.has(s.id)) { t = '提交中…'; cls = 'busy'; }
      else if (waiting) { t = '等待批准'; cls = 'wait'; }
      else if (run) {
        if (run.stopping) { t = '停止中…'; cls = 'stop'; }
        else { t = '正在执行'; cls = 'busy'; }
      } else {
        const items = s.items || [];
        for (let i = items.length - 1; i >= 0; i--) {
          const it = items[i];
          if (it.kind === 'ai') {
            if (it.live) { t = '正在执行'; cls = 'busy'; }
            else if (it.result) {
              t = it.result.aborted ? '已中止' : it.result.isError ? '执行失败' : '已完成';
              cls = it.result.aborted || it.result.isError ? 'warn' : 'ok';
            }
            break;
          }
        }
      }
    }
    el.hidden = !t;
    if (el.textContent !== t) el.textContent = t;
    const cn = 'run-phase' + (cls ? ' ' + cls : '');
    if (el.className !== cn) el.className = cn;
  }
  function updateHudBadge() {
    const s = active();
    let fails = 0;
    if (s) {
      const items = s.items || [];
      for (let i = Math.max(0, items.length - 40); i < items.length; i++) {
        const it = items[i];
        if (it.kind !== 'ai') continue;
        for (const b of it.blocks || []) if (b.type === 'tool' && b.status === 'err' && !b.denied) fails++;
      }
    }
    const n = state.reqQueue.length + fails;
    const badge = $('hudBadge');
    if (badge) { badge.hidden = n <= 0; badge.textContent = n > 99 ? '99+' : String(n); }
    const btn = $('hudToggle');
    if (btn) btn.title = n > 0 ? ('打开状态面板（待处理 ' + n + '）') : '打开状态面板';
  }
  function readSideState() {
    try { return JSON.parse(localStorage.getItem('prts.sideCollapsed') || '{}') || {}; } catch (_) { return {}; }
  }
  function applySideState() {
    const st = readSideState();
    const L = !!st.left, R = !!st.right;
    document.body.classList.toggle('side-left-collapsed', L);
    document.body.classList.toggle('side-right-collapsed', R);
    const narrow = !!(window.matchMedia && matchMedia('(max-width: 1120px)').matches);
    const bl = $('sideLeftBtn'), br = $('sideRightBtn');
    if (bl) { bl.setAttribute('aria-pressed', L ? 'true' : 'false'); bl.title = L ? '展开作战记录栏' : '折叠作战记录栏'; }
    if (br) {
      br.setAttribute('aria-pressed', R ? 'true' : 'false');
      br.title = narrow ? '打开状态面板' : (R ? '展开状态栏' : '折叠状态栏');
    }
    requestAnimationFrame(() => { autoLastH = -1; autoWidth = -1; measureInput(); });
  }
  function toggleSide(which) {
    const st = readSideState();
    st[which] = !st[which];
    try { localStorage.setItem('prts.sideCollapsed', JSON.stringify(st)); } catch (_) {}
    applySideState();
  }
  function setHudDrawer(open, returnFocus) {
    const b = document.body;
    const was = b.classList.contains('hud-drawer-open');
    b.classList.toggle('hud-drawer-open', !!open);
    const bd = $('hudBackdrop'); if (bd) bd.hidden = !open;
    const btn = $('hudToggle'); if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) {
      setTimeout(() => {
        const c = $('hudClose');
        if (c && c.offsetParent !== null) { try { c.focus(); } catch (_) {} }
      }, 30);
    } else if (was && returnFocus) {
      const t = $('hudToggle');
      if (t) { try { t.focus(); } catch (_) {} }
    }
  }
  function renderRunState() {
    const n = state.runs.size;
    tele.runs = n;
    syncFeedLive();
    FX.setBusy(n > 0);
    // 主进程的托盘标题和关窗提示要知道屏幕上在跑几条
    if (api.app && api.app.reportRuns && n !== renderRunState._n) {
      renderRunState._n = n;
      api.app.reportRuns(n);
    }
    // 装饰层的待机画面不能在作战中途弹出来
    document.body.classList.toggle('busy', n > 0);
  }

  function renderHead() {
    const s = active();
    if (!s) return;
    const titleKey = s.id + '|' + (s.title || '');
    if (renderHead.key !== titleKey) {
      renderHead.key = titleKey;
      tickHex();
      setText($('opCode'), 'OP ' + s.code);
      setText($('opTitle'), s.title || '未命名作战');
    }
    const busy = state.runBySession.has(s.id);
    renderRunState();
    updateRunPhase();
    updateHudBadge();
    $('composer').classList.toggle('busy', busy);
    const st = $('opState');
    st.className = 'op-state' + (busy ? ' busy' : '');
    st.querySelector('span').textContent = busy ? '作战进行中' : '待命';
    const hs = $('hudStatus');
    hs.className = 'op-status' + (busy ? ' busy' : '');
    hs.querySelector('span').textContent = busy ? '执行作战中' : '待命';
    $('sendBtn').hidden = busy;
    $('stopBtn').hidden = !busy;
    $('permMode').value = s.permMode || 'default';
    $('permMode').classList.toggle('danger', $('permMode').value === 'bypassPermissions');
  }

  // 上下文窗口的实际上限：配置里写的是「模型能吃多少」，
  // 但真正决定还剩多少的是这个数减去当前占用。超了就是超了，不再夹到 win
  // （以前 Math.min 把溢出抹平，显示永远是 0%，看起来像「不会满」）。
  function hudNumbers(s) {
    const u = normUsage(s && s.usage);
    const win = Math.max(8000, Number(state.config.contextWindow) || 200000);
    const used = u.ctxIn || u.context || 0;
    // 老会话（3.2.0 之前）只存了累计 in，没存「最后一次请求」的输入量，
    // 有的 context 干脆是 0。这种情况不能当成「理智满格」，要显示未知。
    const ctxKnown = used > 0 || !u.turns;
    const left = Math.max(0, win - used);
    const pct = win ? left / win : 0;
    // 缓存命中率 = 累计命中缓存的输入 / 累计输入。老会话没记过缓存量就别硬算成 0%。
    const totalIn = u.in || 0;
    const known = !!u.cacheTracked && totalIn > 0;
    const hit = known ? (u.cacheRead / totalIn) : 0;
    return { u, win, used, left, pct, over: used > win, hit, totalIn, known, ctxKnown };
  }

  // ---------------- 干员档案 / 作战许可 ----------------
  // 职业按模型家族映射：它是「当前干员」的性格标签，不是能力评测。
  // 认不出家族时用模型名做稳定哈希，保证同一个模型每次都是同一个职业。
  const OP_CLASS = {
    anthropic: '辅助', openai: '近卫', google: '狙击', deepseek: '术师',
    qwen: '术师', zhipu: '重装', moonshot: '辅助', xai: '特种',
    meta: '先锋', mistral: '狙击', minimax: '医疗', doubao: '医疗',
    baidu: '术师', yi: '近卫', hunyuan: '重装', spark: '狙击', cohere: '辅助'
  };
  const CLASS_FALLBACK = ['先锋', '近卫', '狙击', '重装', '医疗', '辅助', '术师', '特种'];
  const SANCTION = {
    default: ['Ⅲ', '三级审批', '每次读写需博士确认'],
    acceptEdits: ['Ⅱ', '二级审批', '文件编辑自动放行，其余确认'],
    bypassPermissions: ['Ⅰ', '一级自由裁量', '全部操作自动执行，请谨慎'],
    plan: ['P', '仅规划', '只读推演，不执行任何操作']
  };
  function opClassOf(cur) {
    const fam = cur && cur.id ? MDL.family(cur.id).key : '';
    if (OP_CLASS[fam]) return OP_CLASS[fam];
    const s = (cur && cur.id) || 'prts';
    let h = 7;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) & 0x7fffffff;
    return CLASS_FALLBACK[h % 8];
  }
  function renderOperatorBadge(s) {
    const cur = currentSel();
    const u = normUsage(s && s.usage);
    const turns = u.turns || 0;
    const cls = $('opClass');
    if (cls) cls.textContent = opClassOf(cur);
    const elite = $('opElite');
    if (elite) elite.textContent = turns >= 31 ? 'E2' : turns >= 1 ? 'E1' : 'E0';
    // 信赖：编入队伍即有 20%，每完成一轮 +2%，200% 封顶（约 90 轮）
    const trust = Math.min(200, 20 + turns * 2);
    const tb = $('opTrustBar');
    // 进度条一律用 scaleX：改宽高会让整份对话重新布局，改 transform 只交给合成器
    if (tb) tb.style.transform = 'scaleX(' + (trust / 200) + ')';
    const tv = $('opTrust');
    if (tv) tv.textContent = trust + '%';
    const rate = $('sanRate');
    if (rate) {
      const per = turns > 0 ? Math.round((u.in || 0) / turns) : 0;
      rate.textContent = per > 0 ? '≈ ' + fmtNum(per) : '—';
    }
    // 还能撑几轮：上下文余量 ÷ 每轮消耗（和「推演」用的口径一致）
    const tn = $('sanTurns');
    if (tn) {
      const h = hudNumbers(s);
      const per = turns > 0 ? Math.round((u.in || 0) / turns) : 0;
      tn.textContent = (h.ctxKnown && per > 0)
        ? String(Math.max(0, Math.floor(h.left / per)))
        : '—';
    }
    const mode = (s && s.permMode) || 'default';
    const sg = SANCTION[mode] || SANCTION.default;
    const stamp = $('sanStamp'), lvEl = $('sanLv'), subEl = $('sanSub');
    if (stamp) stamp.textContent = sg[0];
    if (lvEl) lvEl.textContent = sg[1];
    if (subEl) subEl.textContent = sg[2];
    const box = stamp && stamp.closest('.sanction');
    if (box) box.classList.toggle('danger', mode === 'bypassPermissions');
  }

  let lastHudKey = '';
  function renderHud() {
    const s = active();
    if (!s) return;
    updateHudBadge();
    // B2：按数据签名跳过无变化的整块重写（目标列表、工作区、徽章、数字）。
    const provSig = (state.config.providers || []).map((p) => p.id + ':' + (p.models || []).length).join(',');
    const hudKey = JSON.stringify([s.id, s.usage, s.todos, s.cwd, s.sdkSessionId, s.model, s.permMode,
      state.runBySession.has(s.id), state.config.contextWindow || 0, state.config.active || null, provSig, s.code, s.createdAt]);
    if (hudKey === lastHudKey) {
      if (window.PRTSHud && window.PRTSHud.syncUnits) { try { window.PRTSHud.syncUnits(); } catch { /* ignore */ } }
      return;
    }
    lastHudKey = hudKey;
    const h = hudNumbers(s);
    const sanNow = $('sanNow');
    // 有数据时照旧滚数字；没数据就直接写 —，别滚出一串假数字
    if (h.ctxKnown) FX.countTo(sanNow, Math.round(h.left / 1000));
    else { sanNow.textContent = '—'; sanNow.dataset.v = '0'; }
    $('sanMax').textContent = Math.round(h.win / 1000);
    const bar = $('sanBar');
    bar.style.transform = 'scaleX(' + (h.ctxKnown ? h.pct : 0) + ')';
    bar.className = h.ctxKnown ? (h.pct < 0.15 ? 'crit' : h.pct < 0.4 ? 'low' : '') : 'unknown';
    $('sanNote').textContent = !h.ctxKnown
      ? '这条作战是旧版本记的账，没存下上下文占用。再跑一轮就会补上。'
      : h.used
        ? '已占用 ' + fmtNum(h.used) + ' / ' + fmtNum(h.win) + ' tokens' + (h.over ? '（已超出窗口，下一轮会压缩）' : '') + '。'
        : '上下文越满，理智越低；耗尽前 PRTS 会自动压缩记忆。';
    FX.countTo($('stIn'), h.u.in || 0, (v) => fmtNum(Math.round(v)));
    FX.countTo($('stOut'), h.u.out || 0, (v) => fmtNum(Math.round(v)));
    FX.countTo($('stTurns'), h.u.turns || 0);
    // 第四格显示缓存命中率：它比花掉多少更直接地说明这条链路的实际状态
    FX.countTo($('stHit'), h.hit * 100, (v) => (h.known ? v.toFixed(1) + '%' : '—'));
    const hitEl = $('stHit');
    if (hitEl) hitEl.className = h.known ? (h.hit >= 0.6 ? 'ok' : h.hit >= 0.3 ? '' : 'low') : 'none';
    // 命中率细条：和数字同口径，未记录时留空
    const hb = $('hitBar');
    if (hb) {
      hb.style.transform = 'scaleX(' + (h.known ? h.hit : 0) + ')';
      hb.className = h.known && h.hit < 0.3 ? 'low' : '';
    }
    renderModelBtn();

    const ul = $('todos');
    if (!s.todos || !s.todos.length) {
      ul.innerHTML = '<li class="todo-empty">PRTS 规划多步任务时，目标会列在这里。</li>';
    } else {
      ul.innerHTML = '';
      for (const t of s.todos) {
        const li = document.createElement('li');
        li.className = t.status || 'pending';
        li.textContent = t.status === 'in_progress' && t.activeForm ? t.activeForm : t.content;
        ul.appendChild(li);
      }
    }
    // 目标完成度：进度条只算 completed，in_progress 还在路上
    const all = s.todos || [];
    const done = all.filter((t) => t.status === 'completed').length;
    const tc = $('todoCount');
    if (tc) tc.textContent = done + ' / ' + all.length;
    const tbar = $('todoBar');
    if (tbar) tbar.style.transform = 'scaleX(' + (all.length ? done / all.length : 0) + ')';
    $('zonePath').textContent = s.cwd || '未选择';
    $('zonePath').title = s.cwd || '';
    const locked = !!s.sdkSessionId;
    $('zonePick').disabled = locked;
    $('zoneNote').textContent = locked ? '作战已开始，部署区域已锁定。新建作战可更换。' : 'PRTS 只在这个文件夹内工作。';
    renderZoneBtn();
    renderOperatorBadge(s);
    if (window.PRTSHud && window.PRTSHud.syncUnits) {
      try { window.PRTSHud.syncUnits(); } catch { /* 面板还没起来 */ }
    }
  }

  function renderAll() { renderList(); renderHead(); renderHud(); renderFeed(); updateSaveState(); }

  // ---------------- 会话管理 ----------------
  // 打开会话是异步的：慢的加载回来时博士可能已经点了别的作战，
  // 以前会无条件把界面切回旧的那一个（之后发出的指令也跟着错位）。用序号作废过期结果。
  let openSeq = 0;
  // 打开过的会话都留在内存里：只保留最近若干个，长期使用才不会一直涨。
  // 未落盘的新会话、有草稿的会话、正在发送流程里的会话不能被挤掉——挤掉后
  // 侧栏还有记录，内存与磁盘却都没有对应会话。
  // 4.2.31：缓存既限条数也限合计字节；优先淘汰可恢复的非活动视图，
  // 活动 / 在途请求 / 草稿 / 脏写入 / 未落盘的新会话一律保留。
  const CACHE_MAX_ENTRIES = 8;
  const CACHE_MAX_BYTES = 24 * 1024 * 1024;
  const CACHE_STATS = window.__PRTSCacheStats = window.__PRTSCacheStats || {
    entries: 0, bytes: 0, maxEntries: CACHE_MAX_ENTRIES, maxBytes: CACHE_MAX_BYTES,
    evictions: 0, evictedByEntries: 0, evictedByBytes: 0, evictedDerived: 0,
    protectedSkips: {}, lastEviction: null, peakBytes: 0, peakEntries: 0, feedEntries: 0
  };
  function sessionBytes(s) {
    const seen = new Set();
    const walk = (v, d) => {
      if (v === null || v === undefined) return 0;
      const t = typeof v;
      if (t === 'string') return v.length * 2 + 8;
      if (t === 'number') return 8;
      if (t === 'boolean') return 4;
      if (t !== 'object') return 0;
      if (d > 12 || seen.has(v)) return 16;
      seen.add(v);
      if (Array.isArray(v)) { let n = 16; for (let i = 0; i < v.length; i++) n += walk(v[i], d + 1); return n; }
      let n = 32;
      for (const k in v) if (Object.prototype.hasOwnProperty.call(v, k)) n += k.length * 2 + walk(v[k], d + 1);
      return n;
    };
    return walk(s, 0);
  }
  function clearDerivedCache(id) {
    let cleared = 0;
    if (feedCache.delete(id)) cleared++;
    if (winStart.delete(id)) cleared++;
    if (winCost.delete(id)) cleared++;
    if (readMarks.delete(id)) cleared++;
    try {
      if (window.PRTSText && typeof window.PRTSText.forget === 'function') { window.PRTSText.forget(id); cleared++; }
    } catch (_) { /* ignore */ }
    return cleared;
  }
  function cacheProtectedReason(id, s) {
    if (id === state.activeId) return 'active';
    if (state.runBySession.has(id)) return 'running';
    if (state.sending.has(id)) return 'sending';
    if (s && s._unsaved) return 'unsaved';
    if (drafts.has(id)) return 'draft';
    const w = writers.get(id);
    if (w && (w.inflight || w.dirty || w.status === 'failed' || w.retryTimer)) return 'dirty';
    if (saveTimers.has(id) || saveDeadlines.has(id) || idleSaves.has(id)) return 'dirty';
    return '';
  }
  function refreshCacheStats() {
    let bytes = 0, entries = 0;
    for (const s of state.cache.values()) { bytes += sessionBytes(s); entries++; }
    CACHE_STATS.entries = entries;
    CACHE_STATS.bytes = bytes;
    CACHE_STATS.feedEntries = feedCache.size;
    if (bytes > CACHE_STATS.peakBytes) CACHE_STATS.peakBytes = bytes;
    if (entries > CACHE_STATS.peakEntries) CACHE_STATS.peakEntries = entries;
  }
  function trimCache() {
    if (!state.cache.size) { refreshCacheStats(); return; }
    let total = 0;
    const sizes = new Map();
    for (const [id, s] of state.cache) { const b = sessionBytes(s); sizes.set(id, b); total += b; }
    let overEntries = state.cache.size > CACHE_MAX_ENTRIES;
    let overBytes = total > CACHE_MAX_BYTES;
    while (overEntries || overBytes) {
      let victim = null;
      for (const [id, s] of state.cache) {
        const why = cacheProtectedReason(id, s);
        if (why) { CACHE_STATS.protectedSkips[why] = (CACHE_STATS.protectedSkips[why] || 0) + 1; continue; }
        victim = id; break;
      }
      if (!victim) break;
      const b = sizes.get(victim) || 0;
      const reason = overBytes ? 'bytes' : 'entries';
      state.cache.delete(victim);
      total -= b; sizes.delete(victim);
      const derived = clearDerivedCache(victim);
      CACHE_STATS.evictions++;
      if (reason === 'bytes') CACHE_STATS.evictedByBytes++; else CACHE_STATS.evictedByEntries++;
      CACHE_STATS.evictedDerived += derived;
      CACHE_STATS.lastEviction = { bytes: b, reason, derived };
      overEntries = state.cache.size > CACHE_MAX_ENTRIES;
      overBytes = total > CACHE_MAX_BYTES;
    }
    refreshCacheStats();
  }
  // 草稿按作战分开存：以前切换作战时输入框和附件原样留着，
  // 在 A 里写好的指令 / 附件会顺手发到 B 去。
  const drafts = new Map();      // sid -> { text, files }
  function saveDraft() {
    const id = state.activeId;
    if (!id) return;
    const text = $('input').value;
    if (!text && !state.pendingFiles.length) drafts.delete(id);
    else drafts.set(id, { text, files: state.pendingFiles.slice() });
  }
  function loadDraft(id) {
    const d = drafts.get(id);
    $('input').value = d ? d.text : '';
    state.pendingFiles = d ? d.files.slice() : [];
    autosize();
    renderAttach();
  }
  function sessionKnown(id) {
    return !!(id && (state.cache.has(id) || state.list.some((x) => x.id === id)));
  }
  // 读取失败时的持久错误面板：原文件一字不改；可重试，也可先关闭后继续别的作战。
  function hideLoadError() {
    const box = $('loadError');
    if (box) box.hidden = true;
    try { window.__PRTSLoadError = null; } catch (_) { /* ignore */ }
  }
  function showLoadError(id, kind, detail) {
    const box = $('loadError');
    const title = $('loadErrorTitle'), text = $('loadErrorText');
    if (title) title.textContent = kind === 'missing' ? '作战记录不存在或已被移动' : '作战记录读取失败';
    if (text) {
      const base = kind === 'missing'
        ? '原文件未改动。可以重试读取，或从侧栏打开其他作战记录。'
        : '原文件未被修改，PRTS 不会用空内容覆盖它。请检查文件是否被占用或损坏，然后重试。';
      text.textContent = detail ? base + '（' + detail + '）' : base;
    }
    if (box) { box.hidden = false; box.dataset.sessionId = id || ''; box.dataset.kind = kind || 'read'; }
    try { window.__PRTSLoadError = { id: id || '', kind: kind || 'read', detail: detail || '', at: Date.now() }; } catch (_) { /* ignore */ }
    const retry = $('loadRetry'), dismiss = $('loadDismiss');
    if (retry) retry.onclick = () => { hideLoadError(); openSession(id); };
    if (dismiss) dismiss.onclick = () => hideLoadError();
    if (retry) retry.focus();
  }
  async function openSession(id) {
    if (state.activeId === id) return true;
    saveDraft();
    const seq = ++openSeq;
    let s = state.cache.get(id);
    if (!s) {
      let loaded = null, loadErr = null;
      try { loaded = await api.sessions.load(id); } catch (e) { loadErr = e; }
      if (seq !== openSeq) return false;               // 已经切到别的作战了
      // 未落盘的新会话始终留在内存（trimCache 不会淘汰 _unsaved），不会走到这里。
      // 因此读取抛错或文件不存在时绝不能按侧栏摘要捏一份空会话——那样一旦发送就会
      // 把磁盘上原有的记录覆盖成空内容。保留原文件，给出可重试的错误面板。
      if (loadErr || !loaded) {
        const kind = loadErr ? 'read' : 'missing';
        const detail = loadErr && loadErr.message ? String(loadErr.message).slice(0, 160) : '';
        showLoadError(id, kind, detail);
        toast(loadErr ? '作战记录读取失败，原文件未改动，请稍后重试' : '作战记录不存在或已被移动，原文件未改动');
        return false;
      }
      s = loaded;
      s.usage = normUsage(s.usage);
      // 加载后按完整记录增量校正侧栏摘要（头部截断时可能缺字段 / 旧字段）
      const row = state.list.find((x) => x.id === id);
      if (row) {
        let corrected = false;
        for (const k of ['code', 'title', 'cwd', 'createdAt', 'updatedAt', 'imported']) {
          if (loaded[k] !== undefined && row[k] !== loaded[k]) { row[k] = loaded[k]; corrected = true; }
        }
        if (corrected) { try { window.__PRTSSummaryFixed = (window.__PRTSSummaryFixed || 0) + 1; } catch (_) { /* ignore */ } }
      }
      state.cache.set(id, s);
    } else {
      // 命中的放回末尾，淘汰时先挑最久没打开的非活动视图
      state.cache.delete(id);
      state.cache.set(id, s);
    }
    hideLoadError();
    state.activeId = id;
    trimCache();
    // 先画侧栏选中、标题与状态栏这些轻量部分，把正文重建留到下一帧：
    // 超长作战的 Markdown 重建要一两百毫秒，不能让切换的第一帧反馈等它。
    renderList();
    renderHead();
    renderHud();
    updateSaveState();
    loadDraft(id);
    updateSaveState();
    // 旧正文树先收起来（feedOwner 还是上一条作战），这一帧不要同时出现新选中和旧正文
    captureReadMark();
    if (anchorJob) anchorJob.stop();
    hideBackBottom();
    stashFeed();
    feedOwner = null;
    $('feed').replaceChildren();
    $('empty').hidden = true;
    await new Promise((resolve) => {
      if (typeof requestAnimationFrame !== 'function') { setTimeout(resolve, 0); return; }
      requestAnimationFrame(() => setTimeout(resolve, 0));
      setTimeout(resolve, 64);                       // 窗口隐藏、rAF 被节流时兜底
    });
    if (seq !== openSeq) return false;                 // 等待期间又切到别的作战了
    renderFeed();
    updateSaveState();
    const st = document.querySelector('.stage');
    st.classList.remove('swap'); void st.offsetWidth; st.classList.add('swap');
    $('input').focus();
    return true;
  }

  function startNew(keepError) {
    const cur = active();
    if (cur && !cur.items.length && !state.runBySession.has(cur.id)) { $('input').focus(); return; }
    if (!keepError) hideLoadError();
    saveDraft();
    ++openSeq;                                     // 作废还在路上的 openSession，否则它回来会把界面拽回旧作战
    const s = newSession();
    s._unsaved = true;
    state.cache.set(s.id, s);
    // 侧栏也要有这一条：以前只在第一次发送后才出现，
    // 发送前切走的话这个会话就既看不见也删不掉了
    state.list.unshift({ id: s.id, code: s.code, title: s.title, cwd: s.cwd, createdAt: s.createdAt, updatedAt: s.updatedAt, imported: false });
    state.activeId = s.id;
    trimCache();
    renderAll();
    loadDraft(s.id);
    updateSaveState();
    $('input').focus();
  }

  async function removeSession(id) {
    if (state.runBySession.has(id)) { toast('作战进行中，无法删除'); return; }
    clearTimeout(saveTimers.get(id));
    saveTimers.delete(id);
    // 已经排进空闲队列的那次保存要一起撤掉：它手里的还是删除前那份数据，
    // 等 idle 一到就会把刚删掉的作战又写回磁盘（重启后记录复活）
    const idle = idleSaves.get(id);
    if (idle !== undefined) {
      if (window.cancelIdleCallback) cancelIdleCallback(idle);
      idleSaves.delete(id);
    }
    const w = writers.get(id);
    if (w) { clearTimeout(w.retryTimer); writers.delete(id); }
    const gone = await api.sessions.remove(id);
    if (gone === false) { toast('作战记录删除失败，文件可能被占用', 2600); return; }
    ++openSeq;                                     // 正在加载这条作战的话，让它回来时作废
    const old = state.cache.get(id);
    if (old) old._dead = true;                     // persist 的闭包里还攥着它，别再写盘
    state.cache.delete(id);
    state.sending.delete(id);
    clearDerivedCache(id);                         // 缓存片 / 滚动窗口 / 阅读位置 / 拼文本一起丢掉
    drafts.delete(id);
    refreshCacheStats();
    state.list = state.list.filter((x) => x.id !== id);
    if (state.activeId === id) {
      state.activeId = null;
      if (state.list.length) await openSession(state.list[0].id);
      else startNew();
    }
    renderList();
    updateSaveState();
  }

  const saveTimers = new Map();
  const saveDeadlines = new Map(); // sid -> 最长等待计时器：持续流式输出也不能无限推迟保存
  const idleSaves = new Map();     // sid -> 已排进空闲队列的保存句柄（删除作战时要能撤掉）
  // 每条会话的写入状态：rev 只在主进程确认落盘后才推进；同一时刻只允许一个在途写入，
  // 期间的新改动合并到最新脏快照里，等这次回包后再写。
  const writers = new Map();       // sid -> { rev, inflight, dirty, retryTimer, status }
  // B2：保存调度/序列化/补丁体积/全量回退原因/磁盘确认耗时，供性能面板读取（不记正文/路径）
  const savePerf = { serializeMs: 0, patchBytes: 0, writeMs: 0, lastMode: '', lastFullReason: '', fullFallbacks: 0, lastAt: 0 };
  try { window.__PRTSSavePerf = savePerf; } catch (_) { /* ignore */ }
  function utf8Bytes(str) {
    try { return typeof Blob === 'function' ? new Blob([str]).size : String(str).length * 2; } catch (_) { return String(str).length * 2; }
  }
  function writerOf(id) {
    let w = writers.get(id);
    if (!w) { w = { rev: null, inflight: false, dirty: false, retryTimer: 0, status: '', failNotifiedAt: 0, lastError: '' }; writers.set(id, w); }
    return w;
  }
  let lastSaveAnnounced = '';
  function updateSaveState() {
    const el = $('saveState');
    if (!el) return;
    const s = active();
    const w = s && writers.get(s.id);
    let t = '', cls = '';
    if (w && w.inflight) { t = '保存中…'; cls = 'busy'; }
    else if (w && w.status === 'failed') { t = '保存失败'; cls = 'fail'; }
    else if (w && (w.dirty || saveTimers.has(s.id) || idleSaves.has(s.id))) { t = '待保存'; cls = 'wait'; }
    else if (w && w.status === 'ok') { t = '已保存'; cls = 'ok'; }
    const txt = el.querySelector('.ss-text');
    if (txt) { if (txt.textContent !== t) txt.textContent = t; }
    else if (el.textContent !== t) el.textContent = t;
    const full = 'save-state' + (cls ? ' ' + cls : '');
    if (el.className !== full) el.className = full;
    el.hidden = !t;
    const retry = el.querySelector('.ss-retry');
    if (retry) retry.hidden = cls !== 'fail';
    const reason = el.querySelector('.ss-reason');
    if (reason) reason.hidden = !(cls === 'fail');
    el.title = cls === 'fail' ? ('保存失败：' + ((w && w.lastError) || '未知原因')) : '';
    const key = s ? s.id : '';
    if (cls === 'fail' && lastSaveAnnounced !== 'fail:' + key) {
      lastSaveAnnounced = 'fail:' + key;
      srSay('作战记录保存失败，将自动重试：' + ((w && w.lastError) || '请检查磁盘空间'));
    } else if (cls === 'ok' && lastSaveAnnounced === 'fail:' + key) {
      lastSaveAnnounced = 'ok:' + key;
      srSay('作战记录已恢复保存');
    } else if (cls === 'ok' && lastSaveAnnounced.indexOf('fail:') === 0) {
      lastSaveAnnounced = 'ok:' + key;
    }
  }

  function persist(s, immediate) {
    if (!s || !s.id || s._dead) return;
    if (!s.items.length) return;
    const w = writerOf(s.id);
    w.dirty = true;
    clearTimeout(saveTimers.get(s.id));
    saveTimers.delete(s.id);
    const clearDeadline = () => {
      clearTimeout(saveDeadlines.get(s.id));
      saveDeadlines.delete(s.id);
    };
    if (immediate) {
      clearDeadline();
      const idle = idleSaves.get(s.id);
      if (idle !== undefined) {
        if (window.cancelIdleCallback) cancelIdleCallback(idle);
        idleSaves.delete(s.id);
      }
      w.dirty = true;
      kickWriter(s);
      return;
    }
    updateSaveState();
    const longRun = s.items.length > 120;
    // 最长等待：普通会话 5 秒、长会话 10 秒。debounce 每次被新输出重置，
    // 但到了最长等待就强制落盘一次，避免连续输出把保存无限往后推。
    if (!saveDeadlines.has(s.id)) {
      const maxWait = longRun ? 10000 : 5000;
      saveDeadlines.set(s.id, setTimeout(() => {
        saveDeadlines.delete(s.id);
        clearTimeout(saveTimers.get(s.id));
        saveTimers.delete(s.id);
        const idle = idleSaves.get(s.id);
        if (idle !== undefined) { if (window.cancelIdleCallback) cancelIdleCallback(idle); idleSaves.delete(s.id); }
        const cur = state.cache.get(s.id);
        if (cur && !cur._dead) kickWriter(cur);
      }, maxWait));
    }
    const doSave = () => {
      saveTimers.delete(s.id);
      if (idleSaves.has(s.id)) return;             // 已有一次空闲提交排队，不重复安排
      // 长作战一次保存要整份序列化再跨进程送过去（几 MB），压在流式输出中间就是
      // 每两秒一顿的「一卡一卡」。所以等到浏览器空闲再动手。
      const run = () => {
        idleSaves.delete(s.id);
        // 截止定时器保留到真正开始写入这一刻才清，避免繁忙路径把 10 秒上限悄悄推到 12 秒
        clearDeadline();
        kickWriter(s);
      };
      if (longRun && window.requestIdleCallback) {
        idleSaves.set(s.id, requestIdleCallback(run, { timeout: 4000 }));
        updateSaveState();
      } else {
        run();
      }
    };
    // 长作战的保存间隔跟着拉长：记录越大越不值得每 2.5 秒写一次盘
    saveTimers.set(s.id, setTimeout(doSave, longRun ? 8000 : 2500));
  }

  function kickWriter(s) {
    if (!s || s._dead || !state.cache.has(s.id)) return;
    const w = writerOf(s.id);
    if (w.inflight) { w.dirty = true; return; }
    if (!w.dirty) return;
    flushWriter(s);
  }

  // 写入循环：一次只有一个在途请求；只有主进程返回 ok 才推进修订号。
  // 主进程对不上号（缓存缺失 / 冲突）时对齐到它给的修订号后整份重发一次。
  async function flushWriter(s) {
    const w = writerOf(s.id);
    if (w.inflight) { w.dirty = true; return; }
    if (s._dead || !state.cache.has(s.id)) return;
    w.inflight = true;
    w.status = 'busy';
    clearTimeout(w.retryTimer);
    updateSaveState();
    let fullRetried = 0;
    try {
      while (true) {
        if (s._dead || !state.cache.has(s.id)) { w.dirty = false; break; }
        w.dirty = false;
        const tSer = performance.now();
        const r = window.PRTSText.sessionText(s);
        savePerf.serializeMs = +(performance.now() - tSer).toFixed(2);
        if (!r) { w.status = 'failed'; w.dirty = true; w.lastError = '序列化会话失败'; break; }
        let res;
        const usePatch = !!(w.rev && r.from > 0);
        if (!usePatch) savePerf.lastFullReason = !w.rev ? 'first-save' : 'prefix-changed';
        const tWrite = performance.now();
        try {
          if (usePatch) {
            // 4.2.34：PRTSText 直接给出头部与变化尾部，不再为一次增量保存拼出整份 10 MB 文本
            const prefix = r.head != null ? r.head : r.text.slice(0, r.headLen);
            const tail = r.tail != null ? r.tail : r.text.slice(r.from);
            savePerf.patchBytes = utf8Bytes(prefix) + utf8Bytes(tail);
            savePerf.lastMode = 'patch';
            res = await api.sessions.savePatch(s.id, w.rev, r.base, r.headLen, r.from, r.anchor, prefix, tail);
          } else {
            const fullText = r.text;
            savePerf.patchBytes = utf8Bytes(fullText);
            savePerf.lastMode = 'full';
            res = await api.sessions.save(fullText, w.rev ? { baseRev: w.rev } : {});
          }
        } catch (e) {
          res = { ok: false, error: String((e && e.message) || e) };
        }
        savePerf.writeMs = +(performance.now() - tWrite).toFixed(2);
        savePerf.lastAt = Date.now();
        tele.save = +(savePerf.serializeMs + savePerf.writeMs).toFixed(1);
        if (res === true) res = { ok: true };
        if (res && res.ok === true) {
          if (res.rev) w.rev = res.rev;
          w.status = 'ok';
          w.lastError = '';
          s._unsaved = false;
          w.failNotifiedAt = 0;
          if (!w.dirty) break;
          continue;                                 // 在途期间又改了：继续写最新快照
        }
        if (res && (res.needFull || (res.conflict && res.rev)) && fullRetried < 3) {
          // 缓存缺失或修订号过期：以主进程返回的修订号为准，丢掉本地序列化缓存整份重发最新快照。
          // 全量保存也会遇到修订号冲突（本地缓存刚被淘汰、期间别处推进了修订号），同样对齐后重发。
          fullRetried++;
          savePerf.fullFallbacks++;
          savePerf.lastFullReason = res.needFull ? 'needFull' : 'conflict';
          if (res.conflict && res.rev) w.rev = res.rev;
          window.PRTSText.forget(s.id);
          continue;
        }
        // 失败：不推进修订号，保留脏快照等待重试
        w.status = 'failed';
        w.dirty = true;
        w.lastError = String((res && (res.error || res.message)) || (res && res.conflict ? '修订号冲突' : '写入未确认'));
        window.PRTSText.forget(s.id);
        if (!w.failNotifiedAt || Date.now() - w.failNotifiedAt > 20000) {
          w.failNotifiedAt = Date.now();
          toast('作战记录保存失败，请检查磁盘空间', 3200);
        }
        clearTimeout(w.retryTimer);
        w.retryTimer = setTimeout(() => {
          const cur = state.cache.get(s.id);
          if (!cur || cur._dead || writers.get(s.id) !== w || !w.dirty) return;
          if (saveTimers.has(s.id) || idleSaves.has(s.id)) return;
          w.dirty = true;
          kickWriter(cur);
        }, 10000);
        break;
      }
    } finally {
      w.inflight = false;
      if (!w.dirty) { clearTimeout(saveDeadlines.get(s.id)); saveDeadlines.delete(s.id); }
      updateSaveState();
    }
  }

  // ---------------- 发送指令 ----------------
  // 解析当前会话实际要走的链路：
  //  - 会话自己选过 / 首次发送绑定过链路：必须仍然存在、端点没变、有 Key，否则报错，绝不悄悄换到别的链路；
  //  - 从未指定过链路：允许使用主进程的有效默认值。
  function sessionSelection(s) {
    const provs = state.config.providers || [];
    const sel = s && s.model && s.model.providerId ? s.model
      : (s && s.route && s.route.providerId ? { providerId: s.route.providerId, model: s.route.model } : null);
    if (sel && sel.providerId) {
      const p = provs.find((x) => x.id === sel.providerId);
      if (!p) {
        return { ok: false, code: 'PROVIDER_MISSING', error: '这条作战选用的 API 链路已不存在（可能已被删除），请重新选择模型。', openModel: true };
      }
      if (s.route && s.route.endpoint && p.endpoint && s.route.endpoint !== p.endpoint) {
        return { ok: false, code: 'ENDPOINT_CHANGED', error: '这条作战绑定的服务地址已变更，请重新选择模型后再发送。', openModel: true };
      }
      if (!p.hasKey && !api.isDemo) {
        return { ok: false, code: 'NO_KEY', error: '所选链路「' + p.name + '」未填写 API Key，请在终端设置中填写。', openSettings: true };
      }
      const model = sel.model || (s.route && s.route.model) || '';
      const endpoint = (s.route && s.route.endpoint) || p.endpoint || '';
      return { ok: true, sel: { providerId: p.id, model, endpoint } };
    }
    const a = state.config.active;
    if (a && a.providerId) {
      const p = provs.find((x) => x.id === a.providerId);
      if (!p) return { ok: false, code: 'PROVIDER_MISSING', error: '默认 API 链路已失效，请重新选择模型。', openModel: true };
      if (!p.hasKey && !api.isDemo) return { ok: false, code: 'NO_KEY', error: '所选链路「' + p.name + '」未填写 API Key，请在终端设置中填写。', openSettings: true };
      return { ok: true, sel: { providerId: p.id, model: a.model || '', endpoint: p.endpoint || '' } };
    }
    if (!state.config.hasKey && !api.isDemo) {
      return { ok: false, code: 'NO_PROVIDER', error: '请先在终端设置中填写 API Key', openSettings: true };
    }
    return { ok: true, sel: null };
  }

  // 目录核验：返回 'ok' | 'missing' | 'unknown'
  async function checkDir(p) {
    if (!p) return 'missing';
    if (!api.fs || !api.fs.dirsExist) return 'ok';
    try {
      const r = await api.fs.dirsExist([p]);
      if (Array.isArray(r) && r[0] === false) return 'missing';
    } catch { /* 核验失败不阻断发送 */ }
    return 'ok';
  }

  async function send(text) {
    const s = active();
    if (state.stopping) { toast('正在保存并退出，请稍候…', 2200); return; }
    if (!s || state.runBySession.has(s.id) || state.sending.has(s.id)) return;
    text = (text || '').trim();
    const files = state.pendingFiles.slice();
    if (!text && !files.length) return;

    // 链路预检：失效时不发任何请求，草稿、附件、会话选择原样保留
    const pick = sessionSelection(s);
    if (!pick.ok) {
      toast(pick.error, 4200);
      if (pick.openModel) openModelPop();
      else if (pick.openSettings) openSettings();
      return;
    }

    const sid = s.id;
    const rawText = $('input').value;
    const sig = rawText + '\u0000' + files.join('\u0001');
    state.sending.add(sid);
    updateRunPhase();
    try {
      // 缺部署区域：先选目录；目录不存在：只展示建议，不自动改写
      if (!s.cwd) {
        let p = '';
        try { p = await api.fs.pickFolder(state.info && state.info.documents); } catch { p = ''; }
        if (!p) { toast('需要先选择部署区域'); return; }
        const alive = state.cache.get(sid);
        if (!alive || alive._dead) return;                 // 已删除：丢弃
        if (!alive.cwd) alive.cwd = p;
        rememberZone(p);
        if (state.activeId === sid) renderHud();
        // 返回时复核：切走 / 输入或附件变了 / 已经开始运行 → 不发送
        if (state.activeId !== sid) return;
        if (state.runBySession.has(sid)) return;
        if ($('input').value !== rawText || state.pendingFiles.join('\u0001') !== files.join('\u0001')) return;
      } else {
        const ok = await checkDir(s.cwd);
        if (ok === 'missing') {
          if (state.activeId !== sid) return;
          if ($('input').value !== rawText || state.pendingFiles.join('\u0001') !== files.join('\u0001')) return;
          let sug = [];
          try { sug = await api.zones.suggest(s.cwd); } catch { sug = []; }
          if (state.activeId !== sid) return;
          const item = (Array.isArray(sug) ? sug : []).find((x) => x.from && x.from.toLowerCase() === String(s.cwd).toLowerCase());
          if (item) queueZoneSuggestion(item);
          else toast('部署区域不存在：' + s.cwd + '，请重新选择文件夹', 3600);
          return;
        }
        if (state.activeId !== sid) return;
        if ($('input').value !== rawText || state.pendingFiles.join('\u0001') !== files.join('\u0001')) return;
      }
      if (state.runBySession.has(sid)) return;
      if (state.stopping) return;
      const alive = state.cache.get(sid);
      if (!alive || alive._dead) return;

      rememberZone(s.cwd);

      let prompt = text;
      if (s.imported && !s.sdkSessionId) {
        prompt = importedContext(s) + '\n\n【博士的新指令】\n' + prompt;
      }
      if (files.length) prompt += '\n\n【博士附加的文件】\n' + files.map((p) => '- ' + p).join('\n');

      const prevTitle = s.title;
      if (!s.title) s.title = (text || baseName(files[0])).replace(/\s+/g, ' ').slice(0, 40);
      s.updatedAt = now();
      $('input').value = '';
      autosize();
      state.pendingFiles = [];
      drafts.delete(s.id);                            // 发出去的草稿要作废，不然切走再回来又冒出来
      renderAttach();

      const userItem = { kind: 'user', text, files, ts: now() };
      appendItem(s, userItem);
      const ai = { kind: 'ai', ts: now(), blocks: [], live: true };
      appendItem(s, ai);
      scrollBottom();

      const runId = uid();
      const runAt = performance.now();
      const run = { id: runId, sid: s.id, ai, byIndex: new Map(), tools: new Map(), started: now(), ctxSeen: 0, finished: false, stopping: false, sendAt: runAt, firstChunk: 0 };
      STREAM.createState(run);
      updateStreamDiag(run);
      tele.sendAt = runAt; tele.firstChunk = false; tele.networkWait = null; tele.toolRun = null; tele.toolStart = 0;
      state.runs.set(runId, run);
      state.runBySession.set(s.id, runId);
      upsertListEntry(s);
      renderHead();
      renderHud();
      setLink('busy');
      fxBurst($('sendBtn'));
      showBanner('start', s);
      opsToday++;
      persist(s, true);

      // 路由被主进程拒绝（链路已删 / 端点已变 / 无 Key）：撤回本次占位消息，恢复输入与附件，提示重选
      const rollbackStart = (code, error) => {
        state.runs.delete(runId);
        state.runBySession.delete(s.id);
        ai.live = false;
        for (const it of [userItem, ai]) {
          const i = s.items.indexOf(it);
          if (i >= 0) s.items.splice(i, 1);
          const el = elOf.get(it);
          if (el) el.remove();
        }
        feedCache.delete(s.id);
        window.PRTSText.forget(s.id);
        s.title = prevTitle || '';
        s.updatedAt = now();
        persist(s, true);
        if (state.activeId === s.id) {
          if (!$('input').value.trim() && !state.pendingFiles.length) {
            $('input').value = rawText;
            autosize();
            state.pendingFiles = files.slice();
            drafts.set(s.id, { text: rawText, files: files.slice() });
            renderAttach();
          }
          renderAll();
        }
        setLink('err');
        toast(error || '所选 API 链路不可用，请重新选择模型', 4200);
        if (code === 'NO_KEY' || code === 'NO_PROVIDER') openSettings();
        else openModelPop();
      };

      // 启动失败时必须有收尾事件：以前 invoke 被拒绝就什么都不发生，
      // 输入框已经清空、run 已登记，发送按钮和「作战进行中」状态再也回不来。
      const failStart = (msg) => {
        handleEvent({ runId, type: 'error', message: msg });
        handleEvent({ runId, type: 'done', failed: true });
      };
      const routeCodes = new Set(['PROVIDER_MISSING', 'ENDPOINT_CHANGED', 'NO_KEY', 'NO_PROVIDER', 'ROUTE']);
      try {
        const p = api.agent.start({
          runId, uiSessionId: s.id, prompt, cwd: s.cwd,
          resume: s.sdkSessionId || undefined,
          permissionMode: s.permMode || state.config.permissionMode,
          model: pick.sel ? { providerId: pick.sel.providerId, model: pick.sel.model || '', endpoint: pick.sel.endpoint || '' } : undefined,
          effort: s.effort || state.config.effort || 'auto'
        });
        if (p && typeof p.then === 'function') {
          p.then((r) => {
            if (r && r.ok === true) {
              // 首次发送成功后记录实际使用的服务标识、规范化端点和模型，避免以后随全局默认值漂移
              const rt = r.route;
              if (rt && rt.providerId) {
                if (!s.model || !s.model.providerId) s.model = { providerId: rt.providerId, model: rt.model || '' };
                if (!s.route) {
                  s.route = { providerId: rt.providerId, endpoint: rt.endpoint || '', model: rt.model || (s.model && s.model.model) || '' };
                  persist(s, true);
                  if (state.activeId === s.id) renderModelBtn();
                }
              }
              return;
            }
            if (r && r.ok === false) {
              if (r.code && routeCodes.has(r.code)) rollbackStart(r.code, r.error);
              else failStart(r.error || '内核启动失败');
            }
          }).catch((e) => failStart(String((e && e.message) || e)));
        }
      } catch (e) {
        failStart(String((e && e.message) || e));
      }
    } finally {
      state.sending.delete(sid);
      updateRunPhase();
      syncFeedLive();
    }
  }

  // 迁移来的作战没有内核会话，首次续接时把历史对话作为上下文提交
  function importedContext(s) {
    const parts = [];
    for (const it of s.items) {
      if (it.kind === 'user' && it.text) parts.push('博士：' + it.text);
      else if (it.kind === 'ai') {
        const t = (it.blocks || []).filter((b) => b.type === 'text' && b.text).map((b) => b.text).join('\n\n');
        if (t) parts.push('助手：' + t);
      }
    }
    let ctx = parts.join('\n\n');
    const MAX = 30000;
    if (ctx.length > MAX) ctx = '……（更早的内容已省略）\n' + ctx.slice(-MAX);
    return '【以下是这次作战此前在 Claude 桌面版中的对话记录，工具调用细节已丢失。请把它当作上下文继续工作；部署区域是 ' + s.cwd + '】\n\n' + ctx;
  }

  function setLink(kind, text) {
    $('linkDot').className = 'dot ' + (kind || '');
    $('linkText').textContent = text || (kind === 'busy' ? '链路传输中' : kind === 'ok' ? '链路稳定' : kind === 'err' ? '链路异常' : '链路待机');
    const vf = $('vfLink');
    if (vf) {
      const t = kind === 'busy' ? 'TX' : kind === 'ok' ? 'OK' : kind === 'err' ? 'ERR' : 'IDLE';
      if (vf.dataset.t !== t) { vf.dataset.t = t; vf.textContent = t; }
    }
  }

  // ---------------- 事件流处理 ----------------
  // 每轮 run 只有唯一终态：done / 启动失败 / 退出收尾 都走 finishRun，
  // 用 run.finished 保证只收尾一次（重复 done、迟到事件、并发收尾都安全）。
  function finishRun(run, ev) {
    if (!run || run.finished) return false;
    run.finished = true;
    const s = state.cache.get(run.sid);
    if (!s) { state.runs.delete(run.id); state.runBySession.delete(run.sid); syncAborting(); return true; }
    ev = ev || {};
    const ai = run.ai;
    ai.live = false;
    updateStreamDiag(run);
    const seal = (b) => {
      if (!b || b.type !== 'tool') return;
      if (b.status === 'run' || b.status === 'wait') {
        b.status = 'err';
        b.result = b.result || '（未完成）';
        b.t1 = b.t1 || now();
        touchBlock(b);
      }
      (b.children || []).forEach(seal);
    };
    for (const b of ai.blocks) seal(b);
    const resErr = !!(ai.result && ai.result.isError);
    const aborted = !!ev.aborted || !!(ai.result && ai.result.aborted);
    const failed = !!ev.failed || resErr;
    if (!ai.result) ai.result = { aborted, isError: failed, ms: now() - run.started };
    else { ai.result.aborted = aborted; ai.result.isError = !!(ai.result.isError || ev.failed); }
    const hardFail = ai.result.isError && !aborted;
    ai.result.stars = aborted ? 0 : rateRun(ai, hardFail, false);
    if (s.id === state.activeId && !aborted) showBanner(ai.result.stars ? 'end' : 'fail', s, ai.result.stars);
    if (!ai.blocks.length && !aborted && failed) {
      const i = s.items.indexOf(ai);
      if (i >= 0) { s.items.splice(i, 1); const el = elOf.get(ai); if (el) el.remove(); }
    } else markDirty(s, ai);
    if (aborted) appendItem(s, { kind: 'sys', text: '作战已被博士中止' });
    state.runs.delete(run.id);
    state.runBySession.delete(s.id);
    for (const r of state.reqQueue.filter((q) => q.runId === run.id)) cancelRequest(r.runId, r.reqId);
    s.updatedAt = now();
    persist(s, true);
    upsertListEntry(s);
    renderRunState();
    updateRunPhase();
    updateHudBadge();
    syncFeedLive();
    if (s.id === state.activeId) {
      renderHead(); renderHud();
      if (followBottom) pinBottom();
      else showBackBottom('有新回复 · 回到底部');
    }
    if (!state.runs.size) setLink(hardFail || aborted ? 'err' : 'ok');
    else if (hardFail) setLink('err');
    if (document.hidden || s.id !== state.activeId) toast('OP ' + s.code + ' 作战结束');
    if (!document.hasFocus() && !aborted) notifyDone(s, failed);
    syncAborting();
    return true;
  }
  let lastAborting = false;
  function syncAborting() {
    const aborting = state.stopping || [...state.runs.values()].some((r) => r.stopping && !r.finished);
    if (aborting === lastAborting) return;
    lastAborting = aborting;
    try { if (api.app && api.app.reportAborting) api.app.reportAborting(aborting); } catch { /* ignore */ }
  }

  function handleEvent(ev) {
    if (!ev || typeof ev !== 'object') return;
    const run = state.runs.get(ev.runId);
    if (ev.type === 'stderr') { sysLog(ev.text); return; }
    if (ev.type === 'request') {
      // 运行已结束 / 正在收尾冻结 / 退出中：迟到或不再接收的权限申请直接明确拒绝
      if (!run || run.finished || run.closed || state.stopping) {
        try { Promise.resolve(api.agent.reply(ev.runId, ev.reqId, { decision: 'deny' })).catch(() => {}); } catch { /* ignore */ }
        return;
      }
      enqueueRequest(ev, run);
      updateRunPhase(); updateHudBadge();
      return;
    }
    if (ev.type === 'request-cancel') { cancelRequest(ev.runId, ev.reqId); updateRunPhase(); updateHudBadge(); return; }
    if (!run || run.finished) return;
    if (ev.type === 'zone') return;                    // 旧版自动跟随事件：现在只经用户确认迁移
    const s = state.cache.get(run.sid);
    if (!s) return;

    if (ev.type === 'sdk') return handleSdk(run, s, ev.msg);
    if (ev.type === 'error') {
      const msg = String(ev.message || '');
      sysLog('[error] ' + msg);
      run.hadError = true;
      appendItem(s, { kind: 'error', text: explainError(msg), detail: msg.slice(0, 3000) });
      setLink('err');
      return;
    }
    if (ev.type === 'done') {
      finishRun(run, ev);
      return;
    }
  }

  // 窗口不在前台时，用系统通知提醒作战结束；点击通知回到这条作战
  function notifyDone(s, failed) {
    if (api.win.flash) api.win.flash();
    try {
      if (typeof Notification === 'undefined' || Notification.permission === 'denied') return;
      const n = new Notification('PRTS · OP ' + s.code + (failed ? ' 作战失败' : ' 行动结束'), {
        body: (s.title || '未命名作战') + (failed ? '\n展开记录查看错误详情。' : '\n博士，作战已完成，请查看结果。'),
        silent: false
      });
      n.onclick = () => { window.focus(); openSession(s.id); };
    } catch { /* 通知不可用时忽略 */ }
  }

  function explainError(msg) {
    if (/api key|未配置/i.test(msg)) return '未配置 API Key。请在终端设置中填写。';
    if (/git-?bash|CLAUDE_CODE_GIT_BASH_PATH/i.test(msg)) return '找不到 Git Bash。请安装 Git for Windows，或在终端设置中填写 bash.exe 路径。';
    if (/ENOENT|spawn/i.test(msg)) return '内核进程启动失败。请确认已安装 Node.js 18+，并已在项目目录执行过 npm install。';
    if (/Cannot find (module|package)|ERR_MODULE_NOT_FOUND/i.test(msg)) return '缺少依赖。请在项目目录执行 npm install。';
    if (/401|403|authentication|invalid.*key|unauthorized/i.test(msg)) return '鉴权失败。请检查 API Key 和鉴权方式（x-api-key / Bearer）。';
    if (/exited with code|exit code/i.test(msg)) return '内核进程异常退出。展开系统日志可查看详细输出，常见原因是 Base URL 或模型名不正确。';
    return '作战执行出错。详情如下：';
  }

  function blockByToolId(run, id) { return run.tools.get(id); }
  // 脱敏诊断只暴露事件类型 / 匿名消息编号 / 索引 / 类型 / 长度 / 原因（见 sdk-stream.js）
  function updateStreamDiag(run) {
    try { window.__PRTSStreamDiag = STREAM.getDiagnostics(run); } catch (_) { /* ignore */ }
  }
  function logStreamDiag(run) {
    try { sysLog('[sdk-diag] ' + STREAM.formatDiagnostics(run, 1)); } catch (_) { /* ignore */ }
  }

  function handleSdk(run, s, m) {
    if (!m || typeof m !== 'object') return;
    const ai = run.ai;
    switch (m.type) {
      case 'system': {
        if (m.subtype === 'init') {
          if (m.session_id) {
            const first = !s.sdkSessionId;
            s.sdkSessionId = m.session_id;
            if (first && s.id === state.activeId) renderHud();
          }
          if (m.model) { state.model = m.model; if (s.id === state.activeId) renderHud(); }
          sysLog('[init] model=' + (m.model || '?') + ' tools=' + ((m.tools || []).length) + ' cwd=' + (m.cwd || ''));
          setLink('busy');
        } else if (m.subtype === 'compact_boundary') {
          // 压缩提示必须留在对话流里当时的位置：直接 appendItem 会排到整条回复后面，
          // 之后继续输出的内容又跑到它上面，看起来就像这句一直贴在最底下。
          const meta = m.compact_metadata || {};
          const b = { type: 'sys', text: '记忆压缩完成，理智已恢复', note: meta.pre_tokens ? fmtNum(meta.pre_tokens) + ' → ' + fmtNum(meta.post_tokens || 0) + ' tokens' : '' };
          if (meta.post_tokens != null && s.usage) { s.usage.context = meta.post_tokens; s.usage.ctxIn = meta.post_tokens; }
          if (run && run.ai && s.items.indexOf(run.ai) >= 0) {
            run.ai.blocks.push(b);
            markDirty(s, run.ai);
            if (s.id === state.activeId) renderHud();
            persist(s);
          } else {
            appendItem(s, { kind: 'sys', text: b.text });
          }
          sysLog('[compact] ' + (meta.trigger || 'auto') + ' ' + (meta.pre_tokens || '?') + ' -> ' + (meta.post_tokens || '?'));
        } else {
          sysLog('[system] ' + (m.subtype || ''));
        }
        return;
      }
      case 'stream_event': {
        if (m.parent_tool_use_id) return;
        if (run.finished) return;
        const res = STREAM.handleStreamEvent(run, m, ai, { now });
        if (res.skipped) {
          if (/^duplicate/.test(res.skipped)) { updateStreamDiag(run); logStreamDiag(run); }
          return;
        }
        if (res.startedText && !run.firstChunk) {
          run.firstChunk = performance.now();
          tele.firstChunk = true;
          tele.networkWait = +Math.max(0, run.firstChunk - (run.sendAt || tele.sendAt || run.firstChunk)).toFixed(1);
        }
        if (res.added.length || res.changed.length) {
          markDirty(s, ai);
          if (res.added.length) {
            if (s.id === state.activeId) renderHud();
            if (res.toolBlocks && res.toolBlocks.some((b) => UNIT_TOOL.has(b.name))) refreshUnits(s);
          }
          if (res.changed.length) persist(s);
        }
        return;
      }
      case 'assistant': {
        const res = STREAM.handleAssistant(run, m, ai, { now });
        if (res.skipped) {
          if (res.skipped === 'duplicate-uuid' || res.skipped === 'duplicate-ref') {
            updateStreamDiag(run);
            logStreamDiag(run);
            return;
          }
          if (res.skipped === 'empty-content') {
            const u0 = m.message && m.message.usage;
            if (u0 && applyContextUsage(s, u0)) {
              run.ctxSeen = (run.ctxSeen || 0) + 1;
              if (s.id === state.activeId) renderHud();
            }
            markDirty(s, ai);
            persist(s);
          }
          updateStreamDiag(run);
          return;
        }
        if (res.parent) {
          // 子干员（Task）的工具调用挂到父级下
          const unitParent = UNIT_TOOL.has(res.parent.name);
          if (unitParent) {
            for (const b of res.tools || []) unitChild.add(b);
            refreshUnits(s);
          }
          markDirty(s, ai);
          updateStreamDiag(run);
          return;
        }
        for (const b of res.tools || []) {
          if (b.name === 'TodoWrite' && b.input && Array.isArray(b.input.todos)) {
            s.todos = b.input.todos;
            if (s.id === state.activeId) renderHud();
          }
        }
        if ((res.tools || []).some((b) => UNIT_TOOL.has(b.name))) refreshUnits(s);
        const u = m.message && m.message.usage;
        if (u && applyContextUsage(s, u)) {
          run.ctxSeen = (run.ctxSeen || 0) + 1;   // 这一轮拿到过逐条用量，result 的累积值就不要了
          if (s.id === state.activeId) renderHud();
        }
        markDirty(s, ai);
        persist(s);
        updateStreamDiag(run);
        return;
      }
      case 'user': {
        STREAM.noteUserEvent(run, m);
        const content = (m.message && m.message.content) || [];
        if (!Array.isArray(content)) return;
        let unitTouched = false;
        for (const c of content) {
          if (!c || c.type !== 'tool_result') continue;
          const b = blockByToolId(run, c.tool_use_id);
          if (!b) continue;
          // 显示只用到 8000 字符，存全文没有意义：一次几 MB 的命令输出会让会话文件
          // 一直涨、每次保存都要整份序列化。留 4 倍余量够翻看就行。
          b.result = trunc(resultText(c.content), 32000);
          b.status = c.is_error ? 'err' : 'ok';
          b.t1 = now();
          if (b.t0) tele.toolRun = Math.max(0, Math.round(Number(b.t1) - Number(b.t0)));
          touchBlock(b);
          if (c.is_error && /驳回|denied|reject/i.test(b.result)) b.denied = true;
          if (UNIT_TOOL.has(b.name) || unitChild.has(b)) unitTouched = true;
        }
        markDirty(s, ai);
        if (unitTouched) refreshUnits(s);
        persist(s, true);
        return;
      }
      case 'result': {
        const res = STREAM.handleResult(run, m, ai, { now, aborted: !!run.stopping });
        updateStreamDiag(run);
        if (res.skipped) { logStreamDiag(run); return; }
        s.usage = normUsage(s.usage);
        const u = m.usage || {};
        // 累计（作战消耗那张卡）用：整条会话总共送进去多少
        s.usage.in += (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
        s.usage.out += u.output_tokens || 0;
        // 累计缓存量要和上面的 in 同一口径，命中率 = 累计缓存读 / 累计输入
        if ('cache_read_input_tokens' in u || 'cache_creation_input_tokens' in u) {
          s.usage.cacheRead += u.cache_read_input_tokens || 0;
          s.usage.cacheCreate += u.cache_creation_input_tokens || 0;
          s.usage.cacheTracked = 1;
        }
        s.usage.turns += m.num_turns || 0;
        // 上下文（理智那张卡）用「最近一次请求的输入量」，不含输出。
        // result 里的 usage 是一整轮累积的，拿它当占用量会虚高，
        // 所以只有这一轮一条 assistant 消息都没收到（拿不到明细）时才退回用它。
        if (!run.ctxSeen) {
          applyContextUsage(s, u) || applyContextUsage(s, (m.modelUsage && Object.values(m.modelUsage)[0]) || null);
        }
        ai.result = { isError: !!m.is_error, subtype: m.subtype, ms: m.duration_ms, turns: m.num_turns };
        if (res.fallback || res.missing) logStreamDiag(run);
        if (m.is_error && m.subtype !== 'success') {
          appendItem(s, { kind: 'error', text: '作战未能完成（' + m.subtype + '）', detail: (m.errors || []).join('\n') || m.result || '' });
          setLink('err');
        } else if (m.is_error && m.result) {
          appendItem(s, { kind: 'error', text: explainError(String(m.result)), detail: String(m.result) });
          setLink('err');
        }
        markDirty(s, ai);
        if (s.id === state.activeId) renderHud();
        persist(s, true);
        return;
      }
      default:
        return;
    }
  }

  // ---------------- 弹层叠放 ----------------
  // 每个弹层显示时重新编号 z-index，保证最后打开的压在最上面；Esc 只作用于最顶层可见弹层。
  let layerTopZ = 50;
  function bringLayer(el) {
    if (!el) return;
    const others = [...document.querySelectorAll('.layer:not([hidden])')].filter((x) => x !== el);
    let z = 50;
    for (const o of others) o.style.zIndex = String(++z);
    layerTopZ = z + 1;
    el.style.zIndex = String(layerTopZ);
  }
  function topLayer() {
    const vis = [...document.querySelectorAll('.layer:not([hidden])')];
    if (!vis.length) return null;
    vis.sort((a, b) => (parseInt(b.style.zIndex, 10) || 50) - (parseInt(a.style.zIndex, 10) || 50));
    return vis[0];
  }

  // ---------------- 权限申请 / 提问 ----------------
  let dialogReturnFocus = null;
  let srLastText = '', srLastAt = 0;
  function srSay(text) {
    const el = $('srLive');
    if (!el || !text) return;
    const nowT = performance.now();
    if (text === srLastText && nowT - srLastAt < 1500) return;
    srLastText = text; srLastAt = nowT;
    el.textContent = '';
    setTimeout(() => { if ($('srLive') === el) el.textContent = text; }, 30);
  }
  function restoreDialogFocus() {
    const el = dialogReturnFocus;
    dialogReturnFocus = null;
    if (el && typeof el.focus === 'function' && document.contains(el)) {
      try { el.focus(); } catch { /* ignore */ }
    }
  }
  function reqFocusables() {
    const dlg = $('reqDialog');
    if (!dlg) return [];
    return [...dlg.querySelectorAll('button, input, select, textarea, [href], [tabindex]:not([tabindex="-1"])')]
      .filter((x) => !x.disabled && x.offsetParent !== null);
  }
  function enqueueRequest(ev, run) {
    if (!run) {
      // 作战已经结束才到的迟到事件：直接拒绝，不弹层，也不占队列
      try { Promise.resolve(api.agent.reply(ev.runId, ev.reqId, { decision: 'deny' })).catch(() => {}); } catch { /* ignore */ }
      return;
    }
    if (state.reqQueue.some((r) => r.runId === ev.runId && r.reqId === ev.reqId)) return;
    const b = run.tools.get && [...run.tools.values()].reverse().find((x) => x.name === ev.toolName && x.status === 'run');
    if (b) { b.status = 'wait'; const s = state.cache.get(run.sid); if (s) { markDirty(s, run.ai); if (UNIT_TOOL.has(b.name) || unitChild.has(b)) refreshUnits(s); } }
    state.reqQueue.push(ev);
    updateRunPhase(); updateHudBadge();
    if (state.reqQueue.length === 1) showRequest();
  }
  function cancelRequest(runId, reqId) {
    const i = state.reqQueue.findIndex((r) => r.runId === runId && r.reqId === reqId);
    if (i < 0) return;
    state.reqQueue.splice(i, 1);
    updateRunPhase(); updateHudBadge();
    if (i === 0) { $('reqLayer').hidden = true; restoreDialogFocus(); if (state.reqQueue.length) setTimeout(showRequest, 120); }
  }
  function dropRequest(req) {
    req._done = true;
    const i = state.reqQueue.indexOf(req);
    if (i >= 0) state.reqQueue.splice(i, 1);
    updateRunPhase(); updateHudBadge();
    $('reqLayer').hidden = true;
    if (!state.reqQueue.length) restoreDialogFocus();
    if (state.reqQueue.length) setTimeout(showRequest, 120);
  }
  async function answer(req, result) {
    if (!req || req._done || req._submitting) return false;
    if (state.reqQueue[0] !== req) return false;
    req._submitting = true;
    const btns = $('reqBtns');
    btns.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    let ok;
    try {
      ok = await api.agent.reply(req.runId, req.reqId, result);
    } catch {
      // 回复通道失败：复位按钮允许重试，不把请求从队列里丢掉
      req._submitting = false;
      btns.querySelectorAll('button').forEach((b) => { b.disabled = false; });
      toast('回复提交失败，请重试', 2600);
      return false;
    }
    req._submitting = false;
    if (ok === false) {
      // 运行已结束 / 请求已失效：主进程不会再等这个回复，直接清掉
      dropRequest(req);
      return false;
    }
    req._done = true;
    const run = state.runs.get(req.runId);
    if (run) {
      const b = [...run.tools.values()].reverse().find((x) => x.name === req.toolName && x.status === 'wait');
      if (b) { b.status = 'run'; const s = state.cache.get(run.sid); if (s) { markDirty(s, run.ai); if (UNIT_TOOL.has(b.name) || unitChild.has(b)) refreshUnits(s); } }
    }
    dropRequest(req);
    return true;
  }

  function showRequest() {
    const req = state.reqQueue[0];
    if (!req) return;
    const run = state.runs.get(req.runId);
    const s = run && state.cache.get(run.sid);
    if (s && s.id !== state.activeId) openSession(s.id);
    const body = $('reqBody'), btns = $('reqBtns');
    btns.innerHTML = '';
    if (req.kind === 'question') return showQuestion(req, body, btns);

    const m = toolMeta(req.toolName, req.input);
    const plan = req.toolName === 'ExitPlanMode';
    $('reqTitle').textContent = plan ? '作战计划审批' : '权限申请';
    $('reqSub').textContent = plan ? 'Plan review' : 'Authorization required';
    body.innerHTML = '<div class="tool-line"><span class="t-tag">' + m.tag + '</span><b>' + esc(m.label) + '</b></div>' +
      '<p class="why">' + (plan ? 'PRTS 已完成规划，批准后将开始执行。' : 'PRTS 申请执行以下操作' + (s ? '（OP ' + esc(s.code) + '）' : '') + '：') + '</p>' +
      inputDetail(req.toolName, req.input);
    const mk = (cls, html, fn) => { const b = document.createElement('button'); b.className = cls; b.innerHTML = html; b.addEventListener('click', fn); btns.appendChild(b); return b; };
    mk('btn-deny', '驳回', () => answer(req, { decision: 'deny' }));
    if (!plan) mk('btn-ghost', '本次作战始终批准 ' + esc(m.label), () => answer(req, { decision: 'always' }));
    const ok = mk('btn-exec sm', '<span><b>批准</b><small>Approve</small></span>', () => answer(req, { decision: 'allow' }));
    if ($('reqLayer').hidden) dialogReturnFocus = document.activeElement;
    bringLayer($('reqLayer'));
    $('reqLayer').hidden = false;
    srSay((plan ? '作战计划审批：' : '权限申请：') + m.label);
    const safe = btns.querySelector('.btn-deny') || ok;
    setTimeout(() => { try { (safe || $('reqDialog') || ok).focus(); } catch { /* ignore */ } }, 30);
  }

  function showQuestion(req, body, btns) {
    $('reqTitle').textContent = 'PRTS 询问';
    $('reqSub').textContent = 'Input required';
    const qs = (req.input && req.input.questions) || [];
    body.innerHTML = '';
    qs.forEach((q, qi) => {
      const box = document.createElement('div');
      box.className = 'q-block';
      box.innerHTML = '<h4>' + esc(q.question) + (q.multiSelect ? '<span class="q-chip">可多选</span>' : '') + '</h4>';
      (q.options || []).forEach((o) => {
        const lab = document.createElement('label');
        lab.className = 'q-opt';
        lab.innerHTML = '<input type="' + (q.multiSelect ? 'checkbox' : 'radio') + '" name="q' + qi + '"><span>' + esc(o.label) + '</span>' + (o.description ? '<span class="d">' + esc(o.description) + '</span>' : '');
        lab.querySelector('input').value = o.label;
        box.appendChild(lab);
      });
      const other = document.createElement('input');
      other.className = 'q-other';
      other.placeholder = '其他（自行填写）';
      other.dataset.q = qi;
      box.appendChild(other);
      body.appendChild(box);
    });
    const deny = document.createElement('button');
    deny.className = 'btn-deny'; deny.textContent = '跳过';
    deny.onclick = () => answer(req, { decision: 'deny' });
    const ok = document.createElement('button');
    ok.className = 'btn-exec sm'; ok.innerHTML = '<span><b>提交</b><small>Submit</small></span>';
    ok.onclick = () => {
      const answers = {};
      qs.forEach((q, qi) => {
        const picked = [...body.querySelectorAll('input[name="q' + qi + '"]:checked')].map((i) => i.value);
        const other = body.querySelector('.q-other[data-q="' + qi + '"]').value.trim();
        if (other) picked.push(other);
        answers[q.question] = picked.join(', ');
      });
      answer(req, { decision: 'allow', answers });
    };
    btns.append(deny, ok);
    if ($('reqLayer').hidden) dialogReturnFocus = document.activeElement;
    bringLayer($('reqLayer'));
    $('reqLayer').hidden = false;
    srSay('PRTS 询问：请回答问题');
    setTimeout(() => {
      const first = body.querySelector('input') || deny || ok || $('reqDialog');
      try { first.focus(); } catch { /* ignore */ }
    }, 30);
  }

  // ---------------- 设置 ----------------
  const SIMPLE = ['fastModel', 'maxThinkingTokens', 'contextWindow', 'permissionMode', 'defaultCwd', 'gitBashPath', 'systemAppend', 'fx', 'reading', 'theme', 'scheme', 'glass', 'closeAction', 'memoryScope'];
  const MEM_SCOPES = ['all', 'preferences', 'off'];
  function renderConfigStatus() {
    const cs = (state.config && state.config.configStatus) || {};
    const banner = $('configBanner'), txt = $('configBannerText'), err = $('configSaveErr');
    const bad = !!cs.protected || ['read-error', 'parse-error', 'structure-error'].includes(cs.state);
    if (banner) {
      banner.hidden = !bad;
      if (bad && txt) {
        txt.textContent = (cs.error || '配置文件无法读取或已损坏，已停止写入以保护原文件') +
          (cs.backup ? '。原文件已备份到：' + cs.backup : '') +
          (cs.backupError ? '（备份失败：' + cs.backupError + '）' : '') +
          '。可手动修复后重启，或点击下面按钮备份原文件并恢复默认配置。';
      }
    }
    if (err) {
      const e = cs.lastSaveError;
      err.hidden = !e;
      if (e) err.textContent = '最近一次配置保存失败：' + e;
    }
  }
  function openSettings() {
    const f = $('setForm');
    const c = state.config;
    for (const k of SIMPLE) if (f.elements[k]) f.elements[k].value = c[k] != null ? c[k] : '';
    f.elements.memoryScope.value = MEM_SCOPES.includes(c.memoryScope) ? c.memoryScope : 'all';
    f.elements.gpuCompat.checked = c.gpuCompat === true;
    f.elements.bootAnimation.checked = !!c.bootAnimation;
    f.elements.fx.value = ['off', 'normal', 'lite'].includes(c.fx) ? c.fx : 'full';
    if (f.elements.reading) f.elements.reading.value = c.reading === 'comfortable' ? 'comfortable' : 'standard';
    f.elements.theme.value = c.theme === 'dark' ? 'dark' : 'light';
    f.elements.scheme.value = ['crimson', 'abyss', 'mono'].includes(c.scheme) ? c.scheme : 'amber';
    f.elements.glass.value = ['solid', 'fluid', 'liquid', 'holo'].includes(c.glass) ? c.glass : 'fluid';
    f.elements.closeAction.value = ['tray', 'quit'].includes(c.closeAction) ? c.closeAction : 'ask';
    f.elements.backgroundRun.checked = c.backgroundRun !== false;
    f.elements.autoUpdate.checked = c.autoUpdate !== false;
    $('updCur').textContent = 'v' + ((state.info && state.info.version) || '?');
    $('updState').textContent = '';
    $('updOpen').hidden = true;
    $('updOpen').dataset.url = '';
    f.elements.bootSound.checked = c.bootSound !== false;
    f.elements.score.value = c.score === 'ambient' ? 'ambient' : 'lifeline';
    f.elements.soundVolume.value = c.soundVolume != null ? c.soundVolume : 70;
    $('volOut').textContent = f.elements.soundVolume.value + '%';
    const bm = state.info && state.info.bootMusic;
    $('soundState').textContent = bm ? '已检测到开机音乐：' + baseName(bm.file) : '未放入开机音乐，只播放合成音效';
    closeProvEditor();
    renderConfigStatus();
    renderProviders();
    renderMemory();
    bringLayer($('setLayer'));
    $('setLayer').hidden = false;
    if (!c.providers.length) openProvEditor(null);
  }
  function formPatch() {
    const f = $('setForm');
    const p = {};
    for (const k of SIMPLE) if (f.elements[k]) p[k] = f.elements[k].value.trim();
    p.memoryScope = MEM_SCOPES.includes(p.memoryScope) ? p.memoryScope : 'all';
    p.gpuCompat = !!f.elements.gpuCompat.checked;
    p.bootAnimation = f.elements.bootAnimation.checked;
    p.bootSound = f.elements.bootSound.checked;
    p.backgroundRun = f.elements.backgroundRun.checked;
    p.autoUpdate = f.elements.autoUpdate.checked;
    p.closeAction = ['tray', 'quit'].includes(f.elements.closeAction.value) ? f.elements.closeAction.value : 'ask';
    p.soundVolume = parseInt(f.elements.soundVolume.value, 10);
    p.score = f.elements.score.value === 'ambient' ? 'ambient' : 'lifeline';
    return p;
  }
  async function saveSettings() {
    const patch = formPatch();
    const gpuChanged = patch.gpuCompat !== (state.config.gpuCompat === true);
    let r;
    try { r = await api.config.set(patch); }
    catch (e) { r = { ok: false, error: String((e && e.message) || e) }; }
    if (r && r.config) state.config = r.config;
    else if (r && r.config === undefined && r.ok !== false) state.config = r;
    if (!r || r.ok === false) {
      renderConfigStatus();
      const msg = (r && r.error) || '主进程无响应';
      if ($('configSaveErr')) { $('configSaveErr').hidden = false; $('configSaveErr').textContent = '保存失败：' + msg; }
      srSay('设置保存失败：' + msg);
      toast('保存失败：' + msg, 4200);
      return;
    }
    $('setLayer').hidden = true;
    try { if (window.PRTSSound && PRTSSound.stopPreview) PRTSSound.stopPreview(); } catch { /* ignore */ }
    toast(gpuChanged ? '终端设置已保存（显卡兼容选项将在下次启动生效）' : '终端设置已保存');
    applySound();
    applyFx();
    renderHud();
    renderModelBtn();
    renderConfigStatus();
  }

  // 发现新版本：独立的提示层，不再占用权限申请那套弹窗（否则「稍后」会把审批队列一起藏掉）。
  // 只打开 Release 页面，不自动下载、不自动安装。
  function promptUpdate(info) {
    if (!info || !info.hasUpdate) return;
    $('updNoteTitle').textContent = '发现新版本 v' + info.latest;
    $('updNoteSub').textContent = 'Update available';
    const body = $('updNoteBody');
    body.innerHTML = '';
    const lead = document.createElement('p');
    lead.className = 'why';
    lead.textContent = '当前版本 v' + info.current + '，GitHub 上已发布 v' + info.latest + '。';
    body.appendChild(lead);
    const notes = String(info.notes || '').split(/\r?\n/)
      .map((s) => s.trim()).filter((s) => s && !/^#{1,6}\s/.test(s)).slice(0, 10);
    if (notes.length) {
      const ul = document.createElement('ul');
      ul.className = 'upd-notes';
      for (const n of notes) {
        const li = document.createElement('li');
        li.textContent = n.replace(/^[-*]\s*/, '');
        ul.appendChild(li);
      }
      body.appendChild(ul);
    }
    const btns = $('updNoteBtns');
    btns.innerHTML = '';
    const later = document.createElement('button');
    later.className = 'btn-deny';
    later.textContent = '稍后';
    later.onclick = () => { $('updNoteLayer').hidden = true; };
    const go = document.createElement('button');
    go.className = 'btn-exec sm';
    go.innerHTML = '<span><b>前往下载</b><small>Open</small></span>';
    go.onclick = async () => {
      $('updNoteLayer').hidden = true;
      let r = null;
      try { r = await api.update.open(info.url); } catch (e) { r = { ok: false, error: String((e && e.message) || e) }; }
      if (!r || !r.ok) toast('打不开浏览器，请手动访问 ' + info.url, 6000);
    };
    btns.append(later, go);
    bringLayer($('updNoteLayer'));
    $('updNoteLayer').hidden = false;
    setTimeout(() => go.focus(), 30);
  }

  async function renderMemory() {
    const box = $('memList');
    const st = $('memStatus');
    if (!api.memory) { box.textContent = ''; if (st) st.textContent = ''; return; }
    let info = null;
    try { info = await api.memory.info(); } catch (e) { info = null; }
    if (!info || !Array.isArray(info.files)) { box.innerHTML = '<div class="prov-empty">读取记忆信息失败。</div>'; if (st) st.textContent = ''; return; }
    if (st) {
      const scope = info.scope || (state.config && state.config.memoryScope) || 'all';
      const scopeText = scope === 'off' ? '已关闭：不读取记忆，也不授权内核访问记忆目录' : scope === 'preferences' ? '仅偏好与项目约定' : '全部记忆';
      const injected = Array.isArray(info.injected) ? info.injected.length : 0;
      const meta = info.meta || {};
      let t = '当前范围：' + scopeText + '；本次注入 ' + injected + ' 条';
      if (info.files.length) t += '（目录共 ' + info.files.length + ' 条）';
      if (meta.truncated) t += '；已达字节/字符上限，部分内容被截断';
      if (meta.skipped && meta.skipped.length) t += '；因类型不在范围而跳过 ' + meta.skipped.length + ' 条';
      if (meta.failed && meta.failed.length) t += '；读取失败 ' + meta.failed.length + ' 条';
      if (meta.bytes != null && meta.limitBytes) t += '；' + fmtNum(meta.bytes) + ' / ' + fmtNum(meta.limitBytes) + ' 字节';
      st.textContent = t;
    }
    box.innerHTML = info.files.length ? '' : '<div class="prov-empty">还没有记忆。</div>';
    for (const f of info.files) {
      const d = document.createElement('div');
      d.className = 'mem-item' + (f.error ? ' bad' : '');
      d.innerHTML = '<b></b><span></span>';
      d.querySelector('b').textContent = f.name;
      d.querySelector('span').textContent = (f.description || '') + (f.error ? '（读取失败：' + f.error + '）' : '');
      box.appendChild(d);
    }
  }

  // ---------------- API 链路管理 ----------------
  let editingId = null;
  const MDL = window.PRTSModels;
  const KEY_STORAGE_TEXT = {
    encrypted: '已加密保存',
    plain: '未加密保存（系统安全存储不可用）',
    session: '仅本次使用（未写入磁盘）',
    unreadable: '密钥无法解密，请重新填写',
    missing: '未填 Key'
  };
  function keyStateText(p) {
    const ks = p.keyStorage || (p.hasKey ? 'encrypted' : 'missing');
    const label = KEY_STORAGE_TEXT[ks] || KEY_STORAGE_TEXT.missing;
    if (!p.hasKey && ks !== 'unreadable') return '未填 Key';
    if (!p.keyHint) return label;
    return (ks === 'encrypted' || ks === 'plain' || ks === 'session' ? 'Key ' + p.keyHint + ' · ' : 'Key ' ) + label;
  }
  function renderProviders() {
    const box = $('provList');
    const list = state.config.providers || [];
    const encOff = state.config.encryptionAvailable === false;
    box.innerHTML = (list.length ? '' : '<div class="prov-empty">还没有 API 链路。点下面「添加 API」开始。</div>') +
      (encOff ? '<div class="row-note pv-encwarn">系统安全存储当前不可用：新填写的 API Key 无法加密落盘。可在编辑链路时勾选「仅本次使用」，密钥只留在内存中。</div>' : '');
    for (const p of list) {
      const fams = {};
      for (const m of p.models || []) fams[m.family] = (fams[m.family] || 0) + 1;
      const famHtml = Object.keys(fams).slice(0, 6).map((k) => {
        const f = MDL.FAMILIES.find((x) => x[0] === k);
        return '<span class="pv-fam" style="--c:' + (f ? f[3] : '#9a9890') + '">' + esc(f ? f[1] : '其他') + ' ' + fams[k] + '</span>';
      }).join('');
      const el = document.createElement('div');
      el.className = 'prov-card' + (p.error ? ' bad' : p.models && p.models.length ? ' good' : '') + (p.keyStorage === 'unreadable' ? ' bad' : '');
      el.innerHTML =
        '<div class="pv-top"><i class="pv-led"></i><b class="pv-name"></b><span class="pv-vendor"></span>' +
        '<span class="pv-btns"><button type="button" data-act="scan" class="btn-ghost sm">侦测</button>' +
        '<button type="button" data-act="test" class="btn-ghost sm">测试模型</button>' +
        '<button type="button" data-act="edit" class="btn-ghost sm">编辑</button>' +
        '<button type="button" data-act="del" class="btn-ghost sm danger">删除</button></span></div>' +
        '<div class="pv-meta"><span class="pv-url"></span><span class="pv-key"></span>' +
        '<span>' + (p.models && p.models.length ? p.models.length + ' 个模型' : '未获取模型') + '</span>' +
        (p.fetchedAt ? '<span>' + fmtWhen(p.fetchedAt) + ' 侦测</span>' : '') + '</div>' +
        (famHtml ? '<div class="pv-fams">' + famHtml + '</div>' : '') +
        (p.error ? '<div class="pv-err"></div>' : '') +
        '<div class="pv-add"><input placeholder="手动添加模型 ID（列表里没有时用）" spellcheck="false"><button type="button" data-act="addm" class="btn-ghost sm">添加</button></div>';
      el.querySelector('.pv-name').textContent = p.name;
      el.querySelector('.pv-vendor').textContent = p.vendor || '待侦测';
      el.querySelector('.pv-url').textContent = p.baseUrl || 'https://api.anthropic.com（官方）';
      el.querySelector('.pv-key').textContent = keyStateText(p);
      if (p.error) el.querySelector('.pv-err').textContent = '侦测失败：' + p.error;
      el.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-act]');
        if (!b) return;
        const act = b.dataset.act;
        if (act === 'edit') openProvEditor(p);
        if (act === 'del') {
          if (!confirm('删除链路「' + p.name + '」？')) return;
          try {
            state.config = await api.providers.remove(p.id);
          } catch (err) { toast('删除失败：' + String((err && err.message) || err), 3200); }
          renderProviders(); renderModelBtn();
        }
        if (act === 'scan') scanProvider(p.id, el);
        if (act === 'test') {
          const sel = state.config.active && state.config.active.providerId === p.id ? state.config.active.model : '';
          const model = sel || ((p.models || [])[0] && p.models[0].id) || 'claude-sonnet-4-5';
          if (!confirm('测试模型「' + model + '」会向该链路发送一个很小的真实请求（max_tokens 16），可能产生少量费用。\n这是一次协议连通性测试，结果与名称推断分开显示。继续？')) return;
          b.disabled = true;
          const oldText = b.textContent; b.textContent = '测试中…';
          let res = null;
          try { res = await api.providers.test(p.id, model); }
          catch (err) { res = { ok: false, error: String((err && err.message) || err) }; }
          finally { if (b.isConnected) { b.disabled = false; b.textContent = oldText; } }
          const protoOk = !!(res && res.ok && res.protocol === true);
          const detail = res ? (protoOk ? '协议验证通过（' + (res.ms || 0) + 'ms，模型 ' + (res.model || model) + '）' : '协议验证未通过：' + (res.error || (res.body || '').slice(0, 120) || ('HTTP ' + (res.status || 0)))) : '主进程无响应';
          toast(detail, 5200);
          let line = el.querySelector('.pv-test');
          if (!line) { line = document.createElement('div'); line.className = 'row-note pv-test'; el.appendChild(line); }
          line.textContent = '测试结果：' + detail;
        }
        if (act === 'addm') {
          const v = el.querySelector('.pv-add input').value.trim();
          if (!v) return;
          try {
            state.config = await api.providers.addModel(p.id, v);
            renderProviders(); renderModelBtn();
            toast('已添加模型 ' + MDL.pretty(v));
          } catch (err) { toast('添加失败：' + String((err && err.message) || err), 3200); }
        }
      });
      box.appendChild(el);
    }
  }
  async function scanProvider(id, card) {
    if (card) card.classList.add('scanning');
    try {
      const r = await api.providers.detect(id);
      if (r && r.config) state.config = r.config;
      renderProviders(); renderModelBtn();
      if (r && r.ok) { toast('侦测完成：' + (r.vendor || '') + '，' + ((r.models || []).length) + ' 个可用模型'); setLink('ok'); }
      else if (r && r.stale) toast(r.error || '链路配置已修改，本次侦测结果已丢弃', 3200);
      else toast('侦测失败：' + ((r && r.error) || ''), 3200);
      return r || { ok: false, error: '主进程无响应' };
    } catch (e) {
      toast('侦测失败：' + String((e && e.message) || e), 3200);
      return { ok: false, error: String((e && e.message) || e) };
    } finally {
      if (card && card.isConnected) card.classList.remove('scanning');
    }
  }
  function openProvEditor(p) {
    editingId = p ? p.id : null;
    $('peTitle').textContent = p ? '编辑链路：' + p.name : '新增链路';
    $('peName').value = p ? p.name : '';
    $('peBase').value = p ? p.baseUrl : '';
    $('peAuth').value = p ? p.authMode : 'x-api-key';
    $('peKey').value = '';
    $('peKey').placeholder = p && p.hasKey ? '已保存 ' + p.keyHint + '，留空表示不修改' : 'sk-…';
    $('peOut').textContent = '';
    const encOff = state.config.encryptionAvailable === false;
    if ($('peSessionRow')) {
      $('peSessionRow').hidden = !encOff;
      $('peSessionOnly').checked = encOff && !!(p && p.keyStorage === 'session');
    }
    $('provEdit').hidden = false;
    $('provAdd').hidden = true;
    setTimeout(() => $(p ? 'peName' : 'peBase').focus(), 30);
  }
  function closeProvEditor() { $('provEdit').hidden = true; $('provAdd').hidden = false; editingId = null; }
  async function saveProvEditor() {
    const d = { id: editingId || undefined, name: $('peName').value, baseUrl: $('peBase').value, authMode: $('peAuth').value, apiKey: $('peKey').value };
    const encOff = state.config.encryptionAvailable === false;
    if (encOff && $('peSessionOnly') && $('peSessionOnly').checked && !$('peSessionRow').hidden) d.sessionOnly = true;
    const out = $('peOut');
    if (!editingId && !d.apiKey.trim()) { out.className = 'test-out err'; out.textContent = '请填写 API Key'; return; }
    out.className = 'test-out';
    out.textContent = '正在保存并侦测服务方与模型……';
    let r;
    try { r = await api.providers.save(d); }
    catch (e) { out.className = 'test-out err'; out.textContent = '保存失败：' + String((e && e.message) || e); return; }
    if (!r) { out.className = 'test-out err'; out.textContent = '保存失败：主进程无响应'; return; }
    if (r.needsConfirm) {
      const ok = confirm('服务地址已变更，且未填写新的 API Key。\n继续将清空旧密钥并需要重新授权，原有模型列表也会清空。\n确定继续？');
      if (!ok) {
        if (r.config) state.config = r.config;
        out.className = 'test-out err';
        out.textContent = '已取消：链路配置未修改。';
        renderProviders(); renderModelBtn();
        return;
      }
      d.confirmRebind = true;
      out.className = 'test-out';
      out.textContent = '正在重新授权并侦测服务方与模型……';
      try { r = await api.providers.save(d); }
      catch (e) { out.className = 'test-out err'; out.textContent = '保存失败：' + String((e && e.message) || e); return; }
      if (!r) { out.className = 'test-out err'; out.textContent = '保存失败：主进程无响应'; return; }
    }
    if (r.error) {
      if (r.config) state.config = r.config;
      out.className = 'test-out err';
      out.textContent = '保存失败：' + r.error;
      renderProviders(); renderModelBtn();
      return;
    }
    if (r.config) state.config = r.config;
    if (!r.id) { out.className = 'test-out err'; out.textContent = '保存失败：未返回链路 ID'; return; }
    let res;
    try { res = await api.providers.detect(r.id); }
    catch (e) { res = { ok: false, error: String((e && e.message) || e) }; }
    if (res && res.config) state.config = res.config;
    if (res && res.ok) {
      closeProvEditor();
      toast('链路已接入：' + (res.vendor || '') + '，' + ((res.models || []).length) + ' 个可用模型', 2600);
      setLink('ok');
    } else {
      out.className = 'test-out err';
      out.textContent = '已保存，但' + (res && res.stale ? (res.error || '侦测结果已过期') : '侦测失败：' + ((res && res.error) || '')) + '\n仍可在卡片里手动添加模型 ID。';
      editingId = r.id;
    }
    renderProviders(); renderModelBtn();
  }

  // ---------------- 模型选择器 ----------------
  function currentSel() {
    const s = active();
    let sel = null;
    if (s && s.model && s.model.providerId) sel = { providerId: s.model.providerId, model: s.model.model || (s.route && s.route.model) || '' };
    else if (s && s.route && s.route.providerId) sel = { providerId: s.route.providerId, model: s.route.model || '' };
    else sel = state.config.active;
    if (!sel || !sel.providerId) return null;
    const p = (state.config.providers || []).find((x) => x.id === sel.providerId);
    if (!p) return { p: { id: sel.providerId, name: '链路已失效', missing: true }, m: null, id: sel.model || '', missing: true };
    const m = (p.models || []).find((x) => x.id === sel.model);
    return { p, m, id: sel.model || '', missing: false };
  }
  function renderModelBtn() {
    const cur = currentSel();
    const name = $('modelName'), prov = $('modelProv'), dot = $('modelDot');
    let fullModel = '';
    if (!cur) {
      fullModel = state.config.providers && state.config.providers.length ? '选择模型' : '添加 API';
      name.textContent = fullModel;
      prov.textContent = 'Model';
      dot.style.setProperty('--c', '#77766f');
    } else if (cur.missing) {
      fullModel = '链路已失效';
      name.textContent = fullModel;
      prov.textContent = '请重新选择';
      dot.style.setProperty('--c', '#c25b4e');
    } else {
      fullModel = cur.id ? (cur.m ? cur.m.display : MDL.pretty(cur.id)) : '默认模型';
      name.textContent = midEllipsis(fullModel, 22);
      prov.textContent = cur.p.name;
      dot.style.setProperty('--c', MDL.family(cur.id || 'claude').color);
    }
    name.title = fullModel;
    const ef = currentEffort();
    const efMeta = MDL.EFFORTS.find((x) => x[0] === ef);
    const effEl = $('modelEff');
    effEl.hidden = ef === 'auto';
    effEl.textContent = efMeta ? efMeta[1] : '';
    effEl.dataset.v = ef;
    $('modelBtn').title = cur && cur.id ? cur.id + '  @ ' + cur.p.name + '（Ctrl+M 切换）' : '选择模型（Ctrl+M）';
    if ($('hudModel')) {
      const hv = cur ? (cur.id ? (cur.m ? cur.m.display : MDL.pretty(cur.id)) : '默认') : '未选择';
      $('hudModel').textContent = '模型：' + midEllipsis(hv, 24);
      $('hudModel').title = hv;
    }
    // 换模型 = 换干员：职业徽记跟着内核家族走
    const sNow = active();
    if (sNow && $('opClass')) renderOperatorBadge(sNow);
  }
  function currentEffort() { const s = active(); return (s && s.effort) || state.config.effort || 'auto'; }
  function renderEffort() {
    const seg = $('effortSeg');
    const ef = currentEffort();
    seg.innerHTML = '';
    for (const [v, cn, en, tip] of MDL.EFFORTS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'mpe-b' + (v === ef ? ' on' : '');
      b.dataset.v = v;
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', v === ef ? 'true' : 'false');
      b.title = tip;
      b.innerHTML = '<b>' + cn + '</b><small>' + en + '</small>';
      b.addEventListener('click', () => setEffort(v));
      seg.appendChild(b);
    }
    const cur = currentSel();
    const id = cur && cur.id;
    const note = $('effortNote');
    if (ef === 'auto') note.textContent = '自动：由内核决定是否思考' + (state.config.maxThinkingTokens > 0 ? '（设置里的思考预算 ' + state.config.maxThinkingTokens + ' 仍生效）' : '') + '。';
    else if (ef === 'off') note.textContent = '已关闭扩展思考。';
    else if (id && MDL.supportsAdaptive(id)) note.textContent = (cur.m ? cur.m.display : MDL.pretty(id)) + ' 支持自适应思考，将按「' + MDL.EFFORTS.find((x) => x[0] === ef)[1] + '」档调节思考深度。';
    else note.textContent = (id ? (cur.m ? cur.m.display : MDL.pretty(id)) : '当前模型') + ' 使用固定思考预算：约 ' + MDL.BUDGET[ef].toLocaleString() + ' tokens。' + (id && !/claude/i.test(id) ? '非 Claude 模型是否生效取决于中转。' : '');
  }
  async function setEffort(v) {
    const s = active();
    if (s) { s.effort = v; persist(s); }
    try {
      const r = await api.config.set({ effort: v });
      state.config = (r && r.config) || r;
    } catch (e) { toast('保存失败：' + String((e && e.message) || e), 3200); }
    renderEffort();
    renderModelBtn();
    const meta = MDL.EFFORTS.find((x) => x[0] === v);
    toast('推理强度：' + meta[1]);
  }
  let popItems = [], popIdx = 0, popHotEl = null, mdlLastSig = '';
  let popTotal = 0, popRowOf = [], mdlVm = null;
  const MDL_VM_MIN = 60, MDL_ROW_ITEM = 50, MDL_ROW_GH = 32, MDL_ROW_NONE = 40, MDL_VM_BUF = 400;
  const modelIdxCache = { src: null, list: [] };
  function modelIndex() {
    const provs = state.config.providers || [];
    if (modelIdxCache.src === provs) return modelIdxCache.list;
    const list = provs.map((p) => ({
      p,
      nameL: String(p.name || '').toLowerCase(),
      name: p.name || '',
      vendor: p.vendor || '',
      hasModels: (p.models || []).length > 0,
      error: p.error,
      models: (p.models || []).map((m) => ({
        m,
        id: String(m.id || ''),
        idL: String(m.id || '').toLowerCase(),
        disp: m.display || MDL.pretty(m.id),
        dispL: String(m.display || '').toLowerCase()
      }))
    }));
    modelIdxCache.src = provs;
    modelIdxCache.list = list;
    return list;
  }
  // ---------------- 部署区域选择器 ----------------
  const ZONE_KEY = 'prts.recentZones';
  const ZONE_HIDE_KEY = 'prts.hiddenZones';
  const zoneKey = (p) => String(p || '').replace(/[\\/]+$/, '').toLowerCase();
  const readLs = (k) => { try { return JSON.parse(localStorage.getItem(k) || '[]'); } catch { return []; } };
  function rememberZone(p) {
    if (!p) return;
    const arr = [p].concat(readLs(ZONE_KEY).filter((x) => zoneKey(x) !== zoneKey(p))).slice(0, 12);
    localStorage.setItem(ZONE_KEY, JSON.stringify(arr));
    localStorage.setItem(ZONE_HIDE_KEY, JSON.stringify(readLs(ZONE_HIDE_KEY).filter((x) => x !== zoneKey(p))));
  }
  function forgetZone(p) {
    localStorage.setItem(ZONE_KEY, JSON.stringify(readLs(ZONE_KEY).filter((x) => zoneKey(x) !== zoneKey(p))));
    localStorage.setItem(ZONE_HIDE_KEY, JSON.stringify(readLs(ZONE_HIDE_KEY).filter((x) => x !== zoneKey(p)).concat([zoneKey(p)]).slice(-50)));
  }
  function recentZones() {
    const saved = readLs(ZONE_KEY);
    const hidden = new Set(readLs(ZONE_HIDE_KEY));
    const fromOps = state.list.slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).map((x) => x.cwd);
    const out = [], seen = new Set();
    for (const p of saved.concat(fromOps, [state.config.defaultCwd])) {
      const k = zoneKey(p);
      if (!p || seen.has(k) || hidden.has(k)) continue;
      seen.add(k); out.push(p);
      if (out.length >= 10) break;
    }
    return out;
  }
  function renderZoneBtn() {
    const s = active();
    const cwd = s && s.cwd;
    const locked = !!(s && s.sdkSessionId);
    const zfull = cwd ? baseName(cwd) : '选择文件夹';
    $('zoneName').textContent = midEllipsis(zfull, 20);
    $('zoneName').title = zfull;
    $('zoneSub').textContent = cwd ? midEllipsis(cwd, 36) : 'Working folder';
    $('zoneSub').title = cwd || '';
    $('zoneBtn').title = (cwd ? '部署区域：' + cwd : '选择部署区域') + '（Ctrl+O）';
    $('zoneBtn').classList.toggle('unset', !cwd);
    $('zoneLock').hidden = !locked;
  }
  let zoneItems = [], zoneHot = 0;
  function openZonePop() {
    const pop = $('zonePop');
    if (pop.parentElement !== document.body) document.body.appendChild(pop);   // 脱离输入框的 clip-path
    const r = $('zoneBtn').getBoundingClientRect();
    const w = Math.min(440, innerWidth - 24);
    pop.style.width = w + 'px';
    pop.style.left = Math.max(12, Math.min(r.left, innerWidth - w - 12)) + 'px';
    pop.style.bottom = (innerHeight - r.top + 10) + 'px';
    pop.style.maxHeight = Math.min(480, r.top - 60) + 'px';
    renderZoneList();
    pop.hidden = false;
    $('zoneBtn').setAttribute('aria-expanded', 'true');
    $('zoneWrap').classList.add('open');
    ($('zpList').querySelector('.zp-item.hot') || $('zpPick')).focus({ preventScroll: true });
  }
  function closeZonePop() {
    $('zonePop').hidden = true;
    $('zoneBtn').setAttribute('aria-expanded', 'false');
    $('zoneWrap').classList.remove('open');
  }
  function renderZoneList() {
    const s = active();
    const cur = s && s.cwd;
    const locked = !!(s && s.sdkSessionId);
    $('zpCur').innerHTML = cur
      ? '<span>当前</span><b>' + esc(cur) + '</b>' + (locked ? '<i>LOCKED</i>' : '')
      : '<span>当前</span><b class="none">未选择，执行前需要指定</b>';
    $('zpNote').textContent = locked ? '作战已开始，选择其他文件夹将新建作战' : 'PRTS 只在这个文件夹内工作';
    $('zpOpen').hidden = !cur;
    const list = $('zpList');
    list.innerHTML = '';
    zoneItems = recentZones();
    $('zpCount').textContent = zoneItems.length + ' RECENT';
    if (!zoneItems.length) {
      list.innerHTML = '<div class="mp-none">还没有使用过的文件夹。点「选择其他文件夹……」。</div>';
      return;
    }
    zoneHot = Math.max(0, zoneItems.findIndex((p) => zoneKey(p) === zoneKey(cur)));
    zoneItems.forEach((p, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'mp-item zp-item' + (zoneKey(p) === zoneKey(cur) ? ' cur' : '') + (i === zoneHot ? ' hot' : '');
      b.dataset.path = p;
      b.innerHTML = '<svg viewBox="0 0 16 16" class="zp-ico" aria-hidden="true"><path d="M1.5 3.5h4.2l1.4 1.6h7.4v8.4H1.5z"/></svg>'
        + '<span class="mp-n">' + esc(baseName(p)) + '</span><span class="mp-id">' + esc(p) + '</span>'
        + '<span class="zp-x" role="button" title="从列表中移除（不会删除文件夹）" aria-label="移除">×</span>';
      b.onclick = (e) => {
        if (e.target.closest('.zp-x')) { forgetZone(p); renderZoneList(); return; }
        if (b.classList.contains('gone')) { toast('文件夹不存在，可能已被移动或删除'); return; }
        setZone(p);
      };
      b.onmouseenter = () => hotZone(i);
      list.appendChild(b);
    });
    // 标出已经不存在的文件夹。结果回来时列表可能已经被重建 / 移除过几项，
    // 所以按路径对应，而不是按下标（以前会把存在与否标错到别的目录上）。
    if (api.fs.dirsExist) {
      const snapshot = zoneItems.slice();
      api.fs.dirsExist(snapshot).then((ok) => {
        const gone = new Set();
        snapshot.forEach((p, i) => { if (!ok[i]) gone.add(zoneKey(p)); });
        list.querySelectorAll('.zp-item').forEach((el) => {
          if (el.dataset.path && gone.has(zoneKey(el.dataset.path))) { el.classList.add('gone'); el.title = '文件夹不存在'; }
        });
      }).catch(() => {});
    }
  }
  function hotZone(i) {
    const els = $('zpList').querySelectorAll('.zp-item');
    if (!els.length) return;
    zoneHot = (i + els.length) % els.length;
    els.forEach((el, k) => el.classList.toggle('hot', k === zoneHot));
    els[zoneHot].scrollIntoView({ block: 'nearest' });
  }
  function setZone(p) {
    closeZonePop();
    if (!p) return;
    let s = active();
    if (s && zoneKey(s.cwd) === zoneKey(p)) return;
    if (!s || s.sdkSessionId || state.runBySession.has(s.id)) {
      // 作战已开始时不能更换目录（SDK 会话与目录绑定），改为新建作战
      saveDraft();
      ++openSeq;
      s = newSession();
      s._unsaved = true;
      s.cwd = p;
      state.cache.set(s.id, s);
      state.list.unshift({ id: s.id, code: s.code, title: s.title, cwd: s.cwd, createdAt: s.createdAt, updatedAt: s.updatedAt, imported: false });
      state.activeId = s.id;
      renderAll();
      loadDraft(s.id);
      toast('已在「' + baseName(p) + '」开启新作战');
    } else {
      s.cwd = p;
      renderHud();
      toast('部署区域：' + baseName(p));
    }
    rememberZone(p);
    $('input').focus();
  }
  async function pickZone() {
    const s = active();
    closeZonePop();
    const p = await api.fs.pickFolder((s && s.cwd) || state.config.defaultCwd || (state.info && state.info.documents));
    if (p) setZone(p);
  }

  // ---------------- 部署区域建议（P0-2） ----------------
  // 名称 / 时间 / 附件线索只用来排序候选；是否迁移由博士确认，取消则原文件一字不动。
  const ZONE_STATUS = {
    missing: '原路径不存在（文件夹可能被改名、移动，或所在磁盘未挂载）',
    file: '原路径现在是一个普通文件，不是文件夹',
    permission: '没有权限访问原路径',
    offline: '原路径所在位置暂时不可用（磁盘未挂载或离线）'
  };
  const zoneQueue = [];
  let zoneCursor = null;
  function queueZoneSuggestion(item) {
    if (!item || !item.from) return;
    if (zoneCursor && zoneCursor.from === item.from) return;
    if (zoneQueue.some((x) => x.from === item.from)) return;
    zoneQueue.push(item);
    if (!zoneCursor) showNextZoneSuggestion();
  }
  function showNextZoneSuggestion() {
    if (zoneCursor) return;
    if (!zoneQueue.length) return;
    if (document.getElementById('boot') || document.body.classList.contains('booting')) return;
    showZoneDialog(zoneQueue.shift());
  }
  function closeZoneDialog() {
    const layer = $('zoneLayer');
    if (layer) layer.hidden = true;
    zoneCursor = null;
    if (zoneQueue.length) setTimeout(showNextZoneSuggestion, 150);
  }
  function showZoneDialog(item) {
    const layer = $('zoneLayer');
    if (!layer || !item) return;
    zoneCursor = item;
    $('zoneTitle').textContent = '部署区域需要确认';
    $('zoneSub').textContent = 'Working folder check';
    const body = $('zoneBody');
    body.innerHTML = '';
    const p = document.createElement('p');
    p.className = 'why';
    p.textContent = (ZONE_STATUS[item.status] || ZONE_STATUS.missing) + '。PRTS 不会自动改写任何记录，请核对新的文件夹后再选择，或暂不处理。';
    body.appendChild(p);
    const orig = document.createElement('div');
    orig.className = 'tool-line';
    orig.innerHTML = '<span class="t-tag">原路径</span><b></b>';
    orig.querySelector('b').textContent = item.from;
    body.appendChild(orig);
    const sess = Array.isArray(item.sessions) ? item.sessions : [];
    if (sess.length) {
      const names = sess.slice(0, 4).map((x) => {
        const row = state.list.find((r) => r.id === x.id);
        return row && row.code ? 'OP ' + row.code : (x.title || x.id);
      });
      const info = document.createElement('p');
      info.className = 'why';
      info.textContent = '受影响记录：' + sess.length + ' 条（' + names.join('、') + (sess.length > 4 ? ' 等' : '') + '）';
      body.appendChild(info);
    }
    const cands = Array.isArray(item.candidates) ? item.candidates : [];
    if (cands.length) {
      const h = document.createElement('p');
      h.className = 'why';
      h.textContent = '以下只是按名称 / 附件线索排序的候选，并非自动认定：';
      body.appendChild(h);
      for (const c of cands) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'btn-ghost sm zone-cand';
        row.style.display = 'block';
        row.style.width = '100%';
        row.style.margin = '4px 0';
        row.style.textAlign = 'left';
        row.innerHTML = '<b></b><small style="display:block;opacity:.75"></small>';
        row.querySelector('b').textContent = c.path;
        row.querySelector('small').textContent = '依据：' + ((c.basis && c.basis.length) ? c.basis.join('；') : '名称相近') + '（评分 ' + (c.score != null ? Number(c.score).toFixed(2) : '?') + '）';
        row.onclick = () => confirmZoneMove(item, c.path);
        body.appendChild(row);
      }
    } else {
      const none = document.createElement('p');
      none.className = 'why';
      none.textContent = '没有可自动推荐的候选文件夹，可以手动选择其他文件夹。';
      body.appendChild(none);
    }
    const btns = $('zoneBtns');
    btns.innerHTML = '';
    const skip = document.createElement('button');
    skip.className = 'btn-deny';
    skip.textContent = '暂不处理';
    skip.onclick = () => closeZoneDialog();
    const pickBtn = document.createElement('button');
    pickBtn.className = 'btn-ghost';
    pickBtn.textContent = '选择其他文件夹…';
    pickBtn.onclick = async () => {
      if (!item.token) { toast('该建议已过期，请重新选择部署区域', 3000); closeZoneDialog(); return; }
      let p2 = '';
      try { p2 = await api.fs.pickFolder(item.from || state.config.defaultCwd || ''); } catch { p2 = ''; }
      if (p2) confirmZoneMove(item, p2);
    };
    btns.append(skip, pickBtn);
    bringLayer(layer);
    layer.hidden = false;
  }
  async function confirmZoneMove(item, to) {
    if (!item || !to) return;
    if (!item.token) { toast('该建议已过期，请重新选择部署区域', 3000); closeZoneDialog(); return; }
    const btns = $('zoneBtns');
    btns.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    let r;
    try { r = await api.zones.confirm({ token: item.token, to, sessionIds: (item.sessions || []).map((x) => x.id) }); }
    catch (e) { r = { ok: false, error: String((e && e.message) || e), applied: [], skipped: [] }; }
    if (r && r.ok) {
      closeZoneDialog();
      if (r.applied && r.applied.length) applyZonesHealed({ applied: r.applied, defaultCwd: r.defaultCwd });
      if (r.skipped && r.skipped.length) toast('已迁移 ' + r.applied.length + ' 条，跳过 ' + r.skipped.length + ' 条（期间记录有变动）', 4200);
    } else {
      btns.querySelectorAll('button').forEach((b) => { b.disabled = false; });
      toast((r && r.error) || '迁移失败', 3600);
      if (r && r.error && /过期/.test(r.error)) closeZoneDialog();
    }
  }

  function openModelPop() {
    if (!state.config.providers || !state.config.providers.length) { openSettings(); return; }
    const pop = $('modelPop');
    if (pop.parentElement !== document.body) document.body.appendChild(pop);   // 脱离输入框的 clip-path
    const r = $('modelBtn').getBoundingClientRect();
    const w = Math.min(460, innerWidth - 24);
    pop.style.width = w + 'px';
    pop.style.left = Math.max(12, Math.min(r.right - w, innerWidth - w - 12)) + 'px';
    pop.style.bottom = (innerHeight - r.top + 10) + 'px';
    pop.style.maxHeight = Math.min(560, r.top - 60) + 'px';
    pop.hidden = false;
    $('modelBtn').setAttribute('aria-expanded', 'true');
    $('mdlWrap').classList.add('open');
    $('modelSearch').value = '';
    renderEffort();
    renderModelList(true);
    setTimeout(() => $('modelSearch').focus(), 20);
  }
  function closeModelPop() {
    $('modelPop').hidden = true;
    $('modelBtn').setAttribute('aria-expanded', 'false');
    $('mdlWrap').classList.remove('open');
  }
  function mdlRowHtml(r, cur) {
    if (r.t === 'gh') {
      return '<div class="mp-gh" style="top:' + r.top + 'px"><i></i><b>' + esc(r.name) + '</b><span>' + esc(r.sub) + '</span></div>';
    }
    if (r.t === 'none') return '<div class="mp-none" style="top:' + r.top + 'px">' + r.text + '</div>';
    return '<button type="button" class="mp-item' + (cur && cur.p.id === r.pid && cur.id === r.mid ? ' cur' : '') +
      '" style="--c:' + esc(r.fam.color) + ';top:' + r.top + 'px" data-pi="' + r.pi + '" title="' + esc(r.title) + '">' +
      '<i class="mp-fam"></i><span class="mp-n">' + esc(r.disp) + '</span><span class="mp-id">' + esc(r.mid) + '</span>' +
      '<span class="mp-tag ' + (r.native ? 'nat' : 'rel') + '">' + (r.native ? '原生' : '需中转转换') + '</span></button>';
  }
  function makeMdlRow(r, cur) {
    const t = document.createElement('div');
    t.innerHTML = mdlRowHtml(r, cur);
    return t.firstElementChild;
  }
  // 虚拟列表：只挂视口上下缓冲范围内的行，其余用 spacer 占位；键盘导航仍按完整结果走。
  function mountModelVm(force) {
    const vm = mdlVm;
    if (!vm) return;
    const list = $('modelList');
    const st = list.scrollTop, vh = list.clientHeight || 400;
    const lo = st - MDL_VM_BUF, hi = st + vh + MDL_VM_BUF;
    let l = 0, r = vm.rows.length;
    while (l < r) { const m = (l + r) >> 1; if (vm.rows[m].top + vm.rows[m].h <= lo) l = m + 1; else r = m; }
    const start = l;
    let e = start;
    while (e < vm.rows.length && vm.rows[e].top < hi) e++;
    const end = e - 1;
    if (end < start) {
      for (const [, el] of vm.mounted) el.remove();
      vm.mounted.clear();
      vm.start = -1; vm.end = -2;
      return;
    }
    if (!force && start === vm.start && end === vm.end) return;
    for (const [idx, el] of vm.mounted) {
      if (idx < start || idx > end) { el.remove(); vm.mounted.delete(idx); }
    }
    let cursor = vm.spacer.nextSibling;
    for (let i = start; i <= end; i++) {
      let el = vm.mounted.get(i);
      if (!el) { el = makeMdlRow(vm.rows[i], vm.cur); vm.mounted.set(i, el); }
      if (el !== cursor) list.insertBefore(el, cursor);
      else cursor = cursor.nextSibling;
    }
    vm.start = start; vm.end = end;
    const ri = popRowOf[popIdx];
    const hot = ri != null ? (vm.mounted.get(ri) || null) : null;
    if (popHotEl && popHotEl !== hot) popHotEl.classList.remove('hot');
    if (hot) hot.classList.add('hot');
    popHotEl = hot;
  }
  function ensureVmPopRow() {
    const vm = mdlVm;
    if (!vm) return;
    const ri = popRowOf[popIdx];
    if (ri == null) return;
    const list = $('modelList');
    const row = vm.rows[ri];
    const vh = list.clientHeight || 400;
    const st = list.scrollTop;
    if (row.top < st) list.scrollTop = Math.max(0, row.top - 4);
    else if (row.top + row.h > st + vh) list.scrollTop = Math.min(Math.max(0, vm.totalH - vh), row.top + row.h - vh + 4);
    else if (vm.mounted.get(ri)) return;
    mountModelVm(true);
  }
  function renderModelList(force) {
    const q = $('modelSearch').value.trim().toLowerCase();
    const cur = currentSel();
    const list = $('modelList');
    const groups = [];
    const keys = [];
    let countAll = 0;
    for (const g of modelIndex()) {
      const matched = !q ? g.models : g.models.filter((m) => m.idL.includes(q) || m.dispL.includes(q) || g.nameL.includes(q));
      if (!g.hasModels) {
        groups.push({ g, matched: null });
        keys.push('E:' + g.name);
      } else if (matched.length) {
        groups.push({ g, matched });
        keys.push(g.name + ':' + matched.map((m) => m.id).join(','));
        countAll += matched.length;
      }
    }
    const sig = q + '\u0001' + (cur ? cur.p.id + '/' + cur.id : '') + '\u0001' + keys.join('\u0002');
    if (!force && sig === mdlLastSig) { return; }
    mdlLastSig = sig;
    // 一次拼成 HTML 再交给解析器：500 条模型逐条 createElement + 绑监听要 100ms+
    // （正好卡在搜索框输入上）。模型很多时再叠一层虚拟列表：只挂视口附近的条目，
    // 行高固定、spacer 撑出总高，搜索/键盘导航仍在完整结果上进行。
    bindModelListOnce();
    popItems = [];
    popMeta = [];
    popHotEl = null;
    popTotal = 0;
    popRowOf = [];
    mdlVm = null;
    list.classList.remove('vm');
    const useVm = countAll > MDL_VM_MIN;
    const rows = [];
    let top = 4;
    let total = 0, curPi = -1;
    let html = '';
    const noneText = (p) => (p.error ? '侦测失败，可在「管理 API」里手动添加模型' : '尚未获取模型，点下方「重新侦测」');
    for (const grp of groups) {
      const p = grp.g.p;
      const sub = (p.vendor || '') + '　' + (p.models || []).length + ' 个';
      if (!useVm) {
        html += '<div class="mp-group"><div class="mp-gh"><i></i><b>' + esc(p.name) + '</b><span>' +
          esc(sub) + '</span></div>';
        if (!grp.g.hasModels) {
          html += '<div class="mp-none">' + noneText(p) + '</div></div>';
          continue;
        }
        for (const entry of grp.matched) {
          const m = entry.m;
          const idxNow = total++;
          const fam = MDL.family(m.id);
          const native = MDL.compat(m.id) === 'native';
          const title = fam.name + '  ' + entry.id + (native ? '' : String.fromCharCode(10) + 'PRTS 内核使用 Claude 协议，非 Claude 模型需要中转支持 Claude 格式转换');
          if (cur && cur.p.id === p.id && cur.id === m.id) curPi = idxNow;
          html += '<button type="button" class="mp-item' + (cur && cur.p.id === p.id && cur.id === m.id ? ' cur' : '') +
            '" style="--c:' + esc(fam.color) + '" data-pi="' + idxNow + '" title="' + esc(title) + '">' +
            '<i class="mp-fam"></i><span class="mp-n">' + esc(entry.disp) + '</span><span class="mp-id">' + esc(entry.id) + '</span>' +
            '<span class="mp-tag ' + (native ? 'nat' : 'rel') + '">' + (native ? '原生' : '需中转转换') + '</span></button>';
          popMeta.push({ p, m, entry });
        }
        html += '</div>';
        continue;
      }
      rows.push({ t: 'gh', top, h: MDL_ROW_GH, name: p.name || '', sub });
      top += MDL_ROW_GH;
      if (!grp.g.hasModels) {
        rows.push({ t: 'none', top, h: MDL_ROW_NONE, text: noneText(p) });
        top += MDL_ROW_NONE;
        continue;
      }
      for (const entry of grp.matched) {
        const m = entry.m;
        const idxNow = total++;
        const fam = MDL.family(m.id);
        const native = MDL.compat(m.id) === 'native';
        const title = fam.name + '  ' + entry.id + (native ? '' : String.fromCharCode(10) + 'PRTS 内核使用 Claude 协议，非 Claude 模型需要中转支持 Claude 格式转换');
        if (cur && cur.p.id === p.id && cur.id === m.id) curPi = idxNow;
        const ri = rows.length;
        rows.push({ t: 'item', top, h: MDL_ROW_ITEM, pi: idxNow, pid: p.id, mid: m.id, disp: entry.disp, fam, native, title });
        popRowOf[idxNow] = ri;
        popMeta.push({ p, m, entry });
        top += MDL_ROW_ITEM;
      }
    }
    popTotal = total;
    $('modelCount').textContent = total + ' 个模型';
    popIdx = curPi >= 0 ? curPi : 0;
    if (useVm && rows.length) {
      list.classList.add('vm');
      const vm = { rows, totalH: top + 10, start: -1, end: -2, mounted: new Map(), spacer: null, cur };
      mdlVm = vm;
      list.innerHTML = '';
      const sp = document.createElement('div');
      sp.className = 'mp-vm-spacer';
      sp.style.height = vm.totalH + 'px';
      sp.setAttribute('aria-hidden', 'true');
      list.appendChild(sp);
      vm.spacer = sp;
      mountModelVm(true);
      markPop(true);
    } else {
      list.innerHTML = html;
      if (total) popItems = Array.from(list.querySelectorAll('.mp-item'));
      markPop(true);
    }
  }
  let mdlBound = false;
  let popMeta = [];
  function bindModelListOnce() {
    if (mdlBound) return;
    mdlBound = true;
    const list = $('modelList');
    list.addEventListener('click', (e) => {
      const it = e.target && e.target.closest ? e.target.closest('.mp-item') : null;
      if (!it) return;
      const ref = popMeta[+it.dataset.pi];
      if (ref) pickModel(ref.p.id, ref.m.id);
    });
    list.addEventListener('mousemove', (e) => {
      const it = e.target && e.target.closest ? e.target.closest('.mp-item') : null;
      if (!it) return;
      const idx = +it.dataset.pi;
      if (idx === popIdx) return;
      popIdx = idx;
      markPop();
    });
    list.addEventListener('scroll', () => { if (mdlVm) mountModelVm(false); }, { passive: true });
  }
  function markPop(scroll) {
    const vm = mdlVm;
    if (vm) {
      if (scroll) ensureVmPopRow();
      const ri = popRowOf[popIdx];
      const next = (ri != null && vm.mounted.get(ri)) || null;
      if (popHotEl && popHotEl !== next) popHotEl.classList.remove('hot');
      if (next && next !== popHotEl) next.classList.add('hot');
      popHotEl = next;
      return;
    }
    const next = popItems[popIdx] || null;
    if (popHotEl && popHotEl !== next) popHotEl.classList.remove('hot');
    if (next && next !== popHotEl) next.classList.add('hot');
    popHotEl = next;
    if (scroll && next) next.scrollIntoView({ block: 'nearest' });
  }
  async function pickModel(providerId, model) {
    const sel = { providerId, model };
    const s = active();
    if (s) { s.model = sel; delete s.route; persist(s, true); }
    try {
      const r = await api.config.set({ active: sel });
      state.config = (r && r.config) || r;
    } catch (e) { toast('保存失败：' + String((e && e.message) || e), 3200); }
    closeModelPop();
    renderModelBtn();
    renderEffort();
    const cur = currentSel();
    toast('已切换至 ' + (cur && cur.m ? cur.m.display : MDL.pretty(model)));
    fxBurst($('modelBtn'));
  }

  // ---------------- 输入区 ----------------
  // B3：同帧多次 autosize 合并到一次测量；只在缩小/首次/宽度变化时才折叠回 auto，
  // 高度没变不写回，避免每次按键都「写 height → 读 scrollHeight → 写 height」两次强制布局。
  let autoLastH = -1, autoLastLen = -1, autoWidth = -1, autoLastCap = -1, lastFeedH = -1, autoQueued = false, autoDirty = false, autoRO = null, autoResizeBound = false;
  let composerExpanded = false;
  const FEED_RESERVE = 240;
  function composerCap() {
    const t = $('input'), feed = $('feed');
    if (!t || !feed) return 260;
    if (composerExpanded) return Math.max(260, Math.min(720, (window.innerHeight || 660) - 240));
    // 4.1：输入区按剩余高度增长。用「现有正文高 + 现有输入高 − 正文保留量」再与 260 取小
    const avail = feed.clientHeight + t.offsetHeight;
    return Math.min(260, Math.max(96, Math.round(avail - FEED_RESERVE)));
  }
  function measureInput() {
    const t = $('input');
    if (!t) return;
    const cap = composerCap();
    if (t.style.maxHeight !== cap + 'px') t.style.maxHeight = cap + 'px';
    const w = t.clientWidth;
    if (w !== autoWidth || cap !== autoLastCap) { autoWidth = w; autoLastCap = cap; autoLastH = -1; }
    const len = t.value.length;
    if (autoLastH < 0 || len < autoLastLen || !t.style.height) t.style.height = 'auto';
    const h = Math.min(t.scrollHeight, cap);
    const px = h + 'px';
    if (h !== autoLastH || t.style.height !== px) t.style.height = px;
    autoLastH = h;
    autoLastLen = len;
  }
  function setComposerExpanded(on) {
    composerExpanded = !!on;
    const c = $('composer'), btn = $('cmpExpand'), t = $('input');
    if (c) c.classList.toggle('expanded', composerExpanded);
    if (btn) {
      btn.textContent = composerExpanded ? '收起' : '展开';
      btn.setAttribute('aria-expanded', composerExpanded ? 'true' : 'false');
      btn.title = composerExpanded ? '收起编辑（Esc）' : '展开编辑（Esc 收起）';
    }
    autoLastCap = -1; autoLastH = -1; autoWidth = -1;
    measureInput();
    if (t) { try { t.focus(); } catch (_) {} }
  }
  function autosize() {
    const t = $('input');
    if (!t) return;
    if (!autoResizeBound) {
      autoResizeBound = true;
      window.addEventListener('resize', () => { autoWidth = -1; autoLastH = -1; autoLastCap = -1; lastFeedH = -1; measureInput(); });
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { autoWidth = -1; autoLastH = -1; autoLastCap = -1; measureInput(); });
      if (!autoRO && typeof ResizeObserver === 'function') {
        try {
          autoRO = new ResizeObserver(() => {
            if (t.clientWidth !== autoWidth) measureInput();
            const f = $('feed');
            if (f && f.clientHeight !== lastFeedH) {
              lastFeedH = f.clientHeight;
              autoLastH = -1; autoLastCap = -1;
              requestAnimationFrame(measureInput);
            }
          });
          autoRO.observe(t);
          if ($('feed')) autoRO.observe($('feed'));
        } catch (_) { autoRO = null; }
      }
    }
    if (autoQueued) { autoDirty = true; return; }
    autoQueued = true;
    measureInput();
    requestAnimationFrame(() => {
      autoQueued = false;
      if (autoDirty) { autoDirty = false; measureInput(); }
    });
  }
  function renderAttach() {
    const box = $('attach');
    box.innerHTML = '';
    state.pendingFiles.forEach((p, i) => {
      const c = document.createElement('span');
      c.className = 'fchip' + (isImage(p) ? ' img' : '');
      c.title = p;
      c.innerHTML = (isImage(p) ? '<i class="fthumb"></i>' : '<i class="ficon">' + esc(extOf(p) || 'FILE') + '</i>') +
        '<span>' + esc(baseName(p)) + '</span><button type="button" aria-label="移除">×</button>';
      if (isImage(p)) loadThumb(p, c.querySelector('.fthumb'));
      c.querySelector('button').onclick = () => { state.pendingFiles.splice(i, 1); renderAttach(); };
      c.oncontextmenu = (e) => { e.preventDefault(); api.fs.fileMenu(p); };
      box.appendChild(c);
    });
    requestAnimationFrame(measureInput);
  }
  function addFiles(paths, quiet) { return addFilesTo(state.activeId, paths, quiet); }
  // 按会话归属添加附件：异步选择 / 拖放 / 粘贴返回时，会话可能已经切走或被删。
  //  - 会话已删除：丢弃；
  //  - 仍是当前会话：写入输入区的待发送列表；
  //  - 已切到别的会话：只写回原会话的草稿，不污染当前输入区。
  function addFilesTo(sid, paths, quiet) {
    if (!sid || !paths || !paths.length) return 0;
    if (sid === state.activeId && state.cache.has(sid)) {
      let n = 0;
      for (const p of paths) if (p && !state.pendingFiles.includes(p)) { state.pendingFiles.push(p); n++; }
      renderAttach();
      if (n && !quiet) toast('已附加 ' + n + ' 个' + (paths.every(isImage) ? '图片' : '文件'));
      return n;
    }
    if (!sessionKnown(sid)) return 0;
    const d = drafts.get(sid) || { text: '', files: [] };
    let n = 0;
    for (const p of paths) if (p && !d.files.includes(p)) { d.files.push(p); n++; }
    if (d.text || d.files.length) drafts.set(sid, d); else drafts.delete(sid);
    return n;
  }
  const IMG_RE = /\.(png|jpe?g|gif|webp|bmp|svg|ico|heic|avif)$/i;
  const isImage = (p) => IMG_RE.test(String(p || ''));
  const extOf = (p) => { const m = String(p || '').match(/\.([a-z0-9]{1,5})$/i); return m ? m[1].toUpperCase() : ''; };
  const thumbCache = new Map();
  function loadThumb(p, el) {
    if (!el || !api.fs.thumb) return;
    const put = (url) => { if (url) { el.style.backgroundImage = 'url("' + url + '")'; el.classList.add('on'); } };
    if (thumbCache.has(p)) return put(thumbCache.get(p));
    api.fs.thumb(p).then((url) => {
      if (!url) return;                            // 读失败不缓存，下次还能重试
      // 缩略图是 data URL，一张几十 KB；没有上限的话长时间用下来只增不减
      if (thumbCache.size > 120) thumbCache.delete(thumbCache.keys().next().value);
      thumbCache.set(p, url);
      put(url);
    }).catch(() => {});
  }
  // 拖入 / 粘贴的 File：有磁盘路径就直接用；没有（截图、网页图片）就先存成文件
  async function filesToPaths(list) {
    const out = [];
    for (const f of list) {
      let p = '';
      try { p = api.fs.pathForFile(f); } catch { p = ''; }
      if (!p && f.size >= 0 && api.fs.saveAttachment) {
        if (f.size > 50 * 1024 * 1024) { toast('「' + (f.name || '文件') + '」超过 50MB，未附加', 2600); continue; }
        const ext = (f.type && f.type.split('/')[1] || 'bin').replace('jpeg', 'jpg').replace(/[^a-z0-9]/gi, '');
        const name = f.name && f.name !== 'image.png' ? f.name : 'paste.' + ext;
        p = await api.fs.saveAttachment(name, new Uint8Array(await f.arrayBuffer()));
      }
      if (p) out.push(p);
    }
    return out;
  }

  // ---------------- PRTS 元素：广播、问候、舰桥、作战横幅、过渡 ----------------
  const GREET_SUB = [
    'PRTS 已就绪，等待博士的指令。',
    '罗德岛本舰航行正常，今日暂无天灾预警。',
    '医疗部提醒：请博士注意休息，理智不是无限的。',
    '基建系统运转正常，控制中枢已就位。',
    '所有干员待命中。博士，今天打算做什么？',
    '凯尔希医生留言：别把任务都堆到最后一刻。',
    'PRTS 可以读写部署区域内的文件、执行命令、联网检索；修改前会先向你申请批准。'
  ];
  function setGreeting() {
    const h = new Date().getHours();
    const g = h < 5 ? '博士，夜深了。' : h < 11 ? '博士，早上好。' : h < 14 ? '博士，中午好。' : h < 18 ? '博士，下午好。' : '博士，晚上好。';
    setText($('greet'), g + (h < 5 ? '请注意休息。' : 'PRTS 已就绪。'));
    $('greetSub').textContent = GREET_SUB[(Math.random() * GREET_SUB.length) | 0];
  }

  let opsToday = 0;
  function tickerLines() {
    const n = (state.config.providers || []).length;
    const models = (state.config.providers || []).reduce((a, p) => a + (p.models || []).length, 0);
    const cur = currentSel();
    return [
      '罗德岛本舰航行中　当前坐标：加密',
      '天灾预警：未来 72 小时内无天灾信号',
      '已接入 ' + n + ' 条 API 链路，共 ' + models + ' 个可用模型',
      cur && cur.id ? '当前决策模型：' + (cur.m ? cur.m.display : MDL.pretty(cur.id)) : '尚未选择决策模型',
      '今日已执行作战 ' + opsToday + ' 次',
      '源石结晶浓度正常　矿石病监测在线',
      '基建：贸易站订单已结算，制造站运转中',
      '医疗部：请博士按时作息',
      '作战记录共 ' + state.list.length + ' 条，已加密归档',
      'PRTS 运行正常　神经链路稳定',
      '装饰：在对话区拖拽可见框选　标题栏右侧 ✦ 有更多玩法'
    ];
  }
  let tickIdx = 0;
  function nextTicker() {
    const L = tickerLines();
    tickIdx = (tickIdx + 1) % L.length;
    setText($('ticker'), L[tickIdx]);
  }
  // 4.3 标题栏装饰读数：去掉随机假数字，改为按当前运行数与真实读数的确定性映射
  function tickBridge() {
    const busy = state.runs.size > 0;
    const turns = (active() && active().usage && active().usage.turns) || 0;
    const pct = Math.min(3, 0.4 + (busy ? 0.8 : 0) + Math.min(1.2, turns * 0.01));
    $('brOri').textContent = pct.toFixed(2) + '%';
    $('brOriBar').style.transform = 'scaleX(' + Math.min(1, pct * 0.30) + ')';
    $('brNav').textContent = busy ? '作战中' : '航行中';
    $('brNav').className = busy ? 'warn' : 'ok';
    $('brPos').textContent = '加密';
    tickHex();
  }
  /** 标题栏右侧十六进制读数：作战代号/记录条数的确定性映射（装饰条，不再随机） */
  let hexTick = 0;
  function tickHex() {
    const s = active();
    const base = s ? (parseInt(String(s.code).replace(/\D/g, ''), 10) || 0) : 0;
    hexTick = (hexTick + 1) & 0xff;
    const items = s && s.items ? s.items.length : 0;
    const v = ('000' + ((base * 137 + items * 29 + hexTick * 11) & 0xffff).toString(16).toUpperCase()).slice(-4);
    const el = $('shHex');
    if (el) el.textContent = '0x' + v;
    const rx = $('shRx');
    if (rx) rx.textContent = String(state.runs.size);
  }

  /** 活仪表（4.1.3）：右舷示波器、右缘阅读游标、可点抬头遥测。
      一条 rAF 驱动画布，页面隐藏或动效关闭时只画一条静线；读数类照常更新。 */
  function initLive() {
    const bodyEl = document.body;
    const reduceMotion = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
    const fxOff = () => bodyEl.dataset.fx === 'off' || bodyEl.classList.contains('fx-lite') || reduceMotion();
    const feed = $('feed');

    /* ---------- 右栏卡片：给每条卡加一根扫描线（4.2.1，见 fluid.css） ---------- */
    document.querySelectorAll('.hud-card').forEach((el) => {
      if (!el.querySelector(':scope > .hc-scan')) el.insertAdjacentHTML('afterbegin', '<i class="hc-scan" aria-hidden="true"></i>');
    });

    /* ---------- 主框装饰：数据雨的字符内容 ---------- */
    document.querySelectorAll('[data-rain]').forEach((el, i) => {
      const n = 84 + i * 24;
      let seg = '';
      for (let k = 0; k < n; k++) {
        seg += Math.floor(Math.random() * 256).toString(16).toUpperCase().padStart(2, '0') + ' ';
      }
      // 两段相同的内容，配合 -50% / 0 的循环位移才不会在接缝处跳一下
      el.textContent = seg + seg;
    });

    /* ---------- 光标交互：准星 / 坐标轴 / 透镜 / 点击声呐 ---------- */
    const curFx = $('vCurFx'), vRing = $('vRing'), shCur = $('shCur');
    if (curFx && vRing) {
      // 准星层挂在 body 上、固定铺满窗口（4.2.4），stage 只用来限定框选的起点
      const stageEl = document.querySelector('.stage') || curFx.parentElement;
      const hasCur = 'has-curfx';
      let cx = 0, cy = 0, rx = 0, ry = 0, seen = false;
      let ringRaf = 0, liveT = 0, lastCur = 0;
      const px = (k, v) => curFx.style.setProperty(k, v.toFixed(1) + 'px');

      function ringStep() {
        ringRaf = 0;
        if (fxOff()) return;
        const dx = cx - rx, dy = cy - ry;
        if (Math.abs(dx) < .4 && Math.abs(dy) < .4) { rx = cx; ry = cy; }
        else { rx += dx * .26; ry += dy * .26; }
        px('--rx', rx); px('--ry', ry);
        if (Math.abs(cx - rx) > .4 || Math.abs(cy - ry) > .4) ringRaf = requestAnimationFrame(ringStep);
      }
      function kickRing() {
        if (!ringRaf && !document.hidden) ringRaf = requestAnimationFrame(ringStep);
      }

      // 整窗一层 fixed inset:0，clientX/Y 就是层内坐标，不用再量矩形
      // 4.4：与 engine / 柔光共用同一帧，pointermove 只记坐标，合并到 rAF 里写一次样式
      let pendX = 0, pendY = 0, pendTyping = false, pendOn = false;
      const applyMove = () => {
        if (fxOff()) return;
        if (!pendOn) return;
        const x = pendX, y = pendY;
        if (x < -2 || y < -2 || x > window.innerWidth + 2 || y > window.innerHeight + 2) return;
        cx = x; cy = y;
        if (!seen) { rx = x; ry = y; seen = true; }
        if (!document.body.classList.contains(hasCur)) document.body.classList.add(hasCur);
        curFx.classList.toggle('typing', pendTyping);
        document.body.classList.toggle('typing', pendTyping);
        px('--mx', cx); px('--my', cy);
        curFx.classList.add('on', 'live');
        clearTimeout(liveT);
        liveT = setTimeout(() => curFx.classList.remove('live'), 1400);
        const now = performance.now();
        if (shCur && now - lastCur > 60) {
          lastCur = now;
          const hx = Math.round(cx * 1.6).toString(16).toUpperCase().padStart(4, '0');
          const hy = Math.round(cy * 1.6).toString(16).toUpperCase().padStart(4, '0');
          shCur.textContent = hx + '·' + hy;
        }
        kickRing();
      };
      document.addEventListener('mousemove', (e) => {
        if (fxOff()) return;
        if (mDown) return;
        pendX = e.clientX; pendY = e.clientY; pendOn = true;
        // 输入框里用原生 I 型光标，准星整套让位，免得两套指针打架
        pendTyping = !!(e.target instanceof Element && e.target.closest('input, textarea, [contenteditable=""], [contenteditable="true"]'));
        ptrFrame.push(applyMove);
      }, { passive: true });
      document.addEventListener('mouseleave', () => {
        // 走到顶栏的窗口拖拽区时页面收不到 mousemove，准星让位给系统箭头；
        // seen 一并清掉，回来时环就地重画，不会从旧位置滑一段过来
        pendOn = false;
        curFx.classList.remove('on', 'live');
        vRing.classList.remove('hot', 'down');
        seen = false;
        if (shCur) shCur.textContent = '----·----';
      });
      // 窗口失焦（Alt+Tab 切走 / 最小化）时鼠标可能停在窗外松手，准星和
      // 按下的环会一直停在原处；收起来，回来靠 mousemove 自然恢复
      window.addEventListener('blur', () => {
        pendOn = false;
        curFx.classList.remove('on', 'live');
        vRing.classList.remove('hot', 'down');
        seen = false;
      });

      // 指到能点的东西：准星张开
      document.addEventListener('mouseover', (e) => {
        const t = e.target;
        if (!(t instanceof Element)) return;
        vRing.classList.toggle('hot', !!t.closest(
          'button, a, select, .op-item, .op-card, .hud-card, .sh-load, .v-cursor, .op-wave'
        ));
      });
      document.addEventListener('mousedown', () => { if (!fxOff()) vRing.classList.add('down'); });
      document.addEventListener('mouseup', () => vRing.classList.remove('down'));

      // 点击声呐：在窗口里点哪儿，就从哪儿荡开一圈
      let marqJustDone = false;
      document.addEventListener('click', (e) => {
        if (fxOff() || !seen || marqJustDone) { marqJustDone = false; return; }
        const x = e.clientX, y = e.clientY;
        if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) return;
        const rip = document.createElement('i');
        rip.className = 'vd-rip';
        rip.style.left = x + 'px';
        rip.style.top = y + 'px';
        curFx.appendChild(rip);
        setTimeout(() => rip.remove(), 760);
      });

      /* ---------- 框选：按住左键拉出一个选择框 ---------- */
      const marqEl = $('vMarq'), marqCnt = $('vMarqCnt');
      const NO_MARQ = 'button, a, input, textarea, select, summary, .fchip, .v-cursor, .op-wave, .sh-load, .feed-more';
      let mDown = false, mON = false, mX0 = 0, mY0 = 0, mSel = [], mBox = null;

      function dropMarq() {
        // 类切换是节流的，最后一次同步之后可能还有别的记录挂着 .marq，一并清掉
        feed.querySelectorAll('.msg.marq').forEach((m) => m.classList.remove('marq'));
        mSel = [];
        mBox = null;
        curFx.classList.remove('sel');
        if (marqCnt) marqCnt.textContent = '';
      }
      // 拖框时每次 mousemove 都会走到 paintMarq。以前这里对每条记录都做一次
      // getBoundingClientRect()，而上一行刚改过选框的宽高（会让整份对话的布局失效），
      // 于是每一帧都强制重排一次整份消息列表 —— 记录一多，框就拖不动。
      // 现在按下鼠标时把记录矩形量一次，拖动期间只做算术；滚动过再补量一次。
      let mRects = [], mBase = null, mScrolled = false;
      function snapshotRects() {
        mRects = [];
        feed.querySelectorAll('.msg').forEach((m) => {
          const q = m.getBoundingClientRect();
          if (q.width) mRects.push({ m, t: q.top, b: q.bottom, l: q.left, r: q.right });
        });
        mScrolled = false;
      }
      function paintMarq(x, y) {
        const r = mBase || curFx.getBoundingClientRect();
        const x0 = Math.min(mX0, x), y0 = Math.min(mY0, y);
        const w = Math.abs(x - mX0), h = Math.abs(y - mY0);
        const L = r.left + x0, T = r.top + y0, R = L + w, B = T + h;
        mBox = { L, T, R, B };
        // 以前这里每帧读一次 feed.scrollTop 来判断列表有没有滚动过；
        // 读完选框刚写过的样式就得先做一次同步布局才拿得到值，1500 条记录时
        // 这一下就是 5ms。改成由 scroll 事件打标记，拖动期间不再有强制布局。
        if (!mRects.length || mScrolled) { mScrolled = false; snapshotRects(); }
        const hit = [];
        for (const q of mRects) {
          if (q.b > T && q.t < B && q.r > L && q.l < R) hit.push(q.m);
        }
        // 读完了再写：写宽高会让布局失效，之后任何一次布局查询都会立刻重排
        marqEl.style.transform = 'translate3d(' + x0 + 'px,' + y0 + 'px,0)';
        marqEl.style.width = w + 'px';
        marqEl.style.height = h + 'px';
        mSel = hit;
        syncSel(false);
        const txt = hit.length ? 'SEL ' + String(hit.length).padStart(2, '0') : 'SEL 00';
        if (marqCnt && marqCnt.textContent !== txt) marqCnt.textContent = txt;
      }
      /* 给命中的记录挂 .marq（左侧那道琥珀轨）。拖动时命中集合几乎每帧都在变，
         而每改一次 class 都要让这些记录重新算样式、重画一遍 —— 框一大就是
         一帧几十次。这里限到 60ms 一次，松手时再强制同步一次。 */
      let mClsT = 0;
      function syncSel(force) {
        const now = performance.now();
        if (!force && now - mClsT < 60) return;
        mClsT = now;
        const hitSet = new Set(mSel);
        mRects.forEach((q) => {
          const on = hitSet.has(q.m);
          if (on !== q.m.classList.contains('marq')) q.m.classList.toggle('marq', on);
        });
      }

      /* 框的上下边决定选区的上下边：从框顶那一行的行首，选到框底那一行的行尾。
         以前是「整条记录从头选到尾」，框只盖住半条也会把整条选上。 */
      function caretAt(x, y) {
        try {
          const r = document.caretRangeFromPoint(x, y);
          return r && r.startContainer && feed.contains(r.startContainer) ? r : null;
        } catch (_) { return null; }
      }
      // 一条记录里落在框内的所有行
      function rectsOf(el, box) {
        const out = [];
        const rr = document.createRange();
        const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
        let node;
        while ((node = tw.nextNode())) {
          const txt = node.nodeValue;
          if (!txt || !txt.trim()) continue;
          // 文本节点自己没有 getClientRects，要借一个 Range 量每一行的位置
          rr.selectNodeContents(node);
          const rects = rr.getClientRects ? rr.getClientRects() : [];
          for (let i = 0; i < rects.length; i++) {
            const q = rects[i];
            if (q.width < 2 || q.height < 2) continue;
            if (q.bottom <= box.T || q.top >= box.B) continue;
            if (q.right <= box.L || q.left >= box.R) continue;
            out.push(q);
          }
        }
        return out;
      }
      function lineRange(box) {
        // 起止点只取决于首尾两条记录的首行和末行；以前把框里每条记录的每一行
        // 都量一遍，选区一长，松手那一下就顿一下。
        const msgs = [];
        feed.querySelectorAll('.msg').forEach((m) => {
          const mq = m.getBoundingClientRect();
          if (!mq.width || mq.bottom <= box.T || mq.top >= box.B) return;
          msgs.push(m);
        });
        if (!msgs.length) return null;
        const head = rectsOf(msgs[0], box);
        const tail = msgs.length > 1 ? rectsOf(msgs[msgs.length - 1], box) : head;
        if (!head.length || !tail.length) return null;
        const first = head[0], last = tail[tail.length - 1];
        const a = caretAt(first.left + 2, (first.top + first.bottom) / 2)
               || caretAt(box.L + 2, box.T + 2);
        const z = caretAt(last.right - 2, (last.top + last.bottom) / 2)
               || caretAt(box.R - 2, box.B - 2);
        if (!a || !z) return null;
        const rg = document.createRange();
        rg.setStart(a.startContainer, a.startOffset);
        rg.setEnd(z.startContainer, z.startOffset);
        return rg;
      }

      stageEl.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || fxOff()) return;
        const t = e.target;
        if (!(t instanceof Element) || t.closest(NO_MARQ)) return;
        // 右缘是滚动条，按住拖那儿是在滚，不能当框选
        const sc = t.closest('.feed');
        if (sc) {
          const q = sc.getBoundingClientRect();
          if (e.clientX > q.right - 18) return;
        }
        e.preventDefault();
        const r = curFx.getBoundingClientRect();
        mBase = r;
        mX0 = e.clientX - r.left;
        mY0 = e.clientY - r.top;
        mDown = true; mON = false;
        mRects = []; mScrolled = false;
        snapshotRects();
        dropMarq();
        const s = window.getSelection();
        if (s && s.rangeCount) s.removeAllRanges();
      });

      // 鼠标回报率高的设备一次拖动能推上千个 mousemove，逐个重绘选框等于每毫秒
      // 重排一次。这里合并到每帧最多算一次。
      let mRaf = 0, mX = 0, mY = 0;
      function stepMarq() {
        const r = mBase || curFx.getBoundingClientRect();
        const x = mX - r.left, y = mY - r.top;
        if (!mON) {
          if (Math.abs(x - mX0) < 5 && Math.abs(y - mY0) < 5) return;
          mON = true;
          // 整层是 opacity:0 的，靠 .on 才显形；没先移动过鼠标就直接按下时
          // 也要把选框带出来
          curFx.classList.add('sel', 'on');
        }
        paintMarq(x, y);
      }
      // 拖动中列表滚动了（触控板、拖到边缘）就下一帧重量一次矩形
      feed.addEventListener('scroll', () => { if (mDown) mScrolled = true; }, { passive: true });
      document.addEventListener('mousemove', (e) => {
        if (!mDown) return;
        mX = e.clientX; mY = e.clientY;
        if (mRaf) return;
        mRaf = requestAnimationFrame(() => { mRaf = 0; if (mDown) stepMarq(); });
      });

      document.addEventListener('mouseup', () => {
        if (!mDown) return;
        if (mRaf) { cancelAnimationFrame(mRaf); mRaf = 0; stepMarq(); }
        mDown = false;
        const wasOn = mON;
        mON = false;
        marqJustDone = wasOn;
        if (!wasOn) return;
        curFx.classList.remove('sel');
        if (!mSel.length) { dropMarq(); return; }
        syncSel(true);
        // 框的上下边就是选区的上下边；实在量不出来再退回「整条记录」
        let rg = mBox ? lineRange(mBox) : null;
        mBox = null;
        if (!rg) {
          const first = mSel[0], last = mSel[mSel.length - 1];
          const a = first.querySelector('.bubble, .body') || first;
          const z = last.querySelector('.bubble, .body') || last;
          try {
            rg = document.createRange();
            rg.setStart(a, 0);
            rg.setEnd(z, z.childNodes.length);
          } catch (_) { rg = null; }
        }
        if (rg) {
          try {
            const s = window.getSelection();
            s.removeAllRanges();
            s.addRange(rg);
          } catch (_) { /* 空消息之类，选不上就算了 */ }
        }
      });
      // Esc 清掉框选
      document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' || !mSel.length) return;
        dropMarq();
        const s = window.getSelection();
        if (s && s.rangeCount) s.removeAllRanges();
      });
    }

    /* ---------- 右舷示波器 ---------- */
    const cv = $('fxWave');
    const g2 = cv && cv.getContext ? cv.getContext('2d') : null;
    const MODES = ['CH1 链路', 'CH2 脉冲', 'CH3 噪声'];
    let mode = 0, phase = 0, cw = 0, chh = 0, dpr = 1, lastDraw = 0, waveRaf = 0;
    let accent = '#45bfd6';

    function readAccent() {
      const v = getComputedStyle(bodyEl).getPropertyValue('--amber').trim();
      if (v) accent = v;
    }
    function waveVisible() {
      if (!cv) return false;
      if (cv.offsetParent === null) return false;
      const r = cv.getBoundingClientRect();
      return r.width > 2 && r.height > 2;
    }
    function sizeWave() {
      if (!cv) return;
      if (!waveVisible()) return;
      const r = cv.getBoundingClientRect();
      dpr = Math.min(1.5, window.devicePixelRatio || 1);
      cw = Math.max(40, Math.round(r.width));
      chh = Math.max(20, Math.round(r.height));
      cv.width = Math.round(cw * dpr);
      cv.height = Math.round(chh * dpr);
      if (g2) g2.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    function baseline() {
      if (!g2) return;
      g2.clearRect(0, 0, cw, chh);
      g2.strokeStyle = 'rgba(241,239,233,0.10)';
      g2.lineWidth = 1;
      g2.beginPath();
      g2.moveTo(0, chh / 2);
      g2.lineTo(cw, chh / 2);
      g2.stroke();
    }
    function paintWave(t) {
      if (!g2) return;
      baseline();
      const mid = chh / 2;
      const a = (mid - 5) * (0.85 + 0.15 * Math.sin(t * 0.9));
      g2.beginPath();
      for (let x = 0; x <= cw; x += 1) {
        const u = x / cw;
        let y;
        if (mode === 0) {
          y = Math.sin(u * 12.6 + t * 2.1) * 0.55
            + Math.sin(u * 33.2 - t * 3.4) * 0.22
            + Math.sin(u * 5.1 + t * 0.8) * 0.23;
        } else if (mode === 1) {
          const ph = (u * 2.4 - t * 0.5) % 1;
          const p = ph > 0.60 && ph < 0.78 ? Math.sin((ph - 0.60) / 0.18 * Math.PI) : 0;
          y = p * 0.95 + Math.sin(u * 44 + t * 1.4) * 0.045;
        } else {
          y = (Math.sin(u * 91 + t * 6.3) * 0.5 + Math.sin(u * 173 - t * 4.1) * 0.28)
            * (0.35 + 0.65 * Math.abs(Math.sin(t * 0.7)));
        }
        const yy = mid - y * a;
        if (x === 0) g2.moveTo(x, yy); else g2.lineTo(x, yy);
      }
      g2.save();
      g2.strokeStyle = accent;
      g2.lineWidth = 1.1;
      g2.shadowColor = accent;
      g2.shadowBlur = 6;
      g2.stroke();
      g2.restore();
      const hx = ((t * 0.34) % 1) * cw;
      g2.strokeStyle = accent;
      g2.globalAlpha = 0.32;
      g2.beginPath();
      g2.moveTo(hx, 1);
      g2.lineTo(hx, chh - 1);
      g2.stroke();
      g2.globalAlpha = 1;
    }
    function flatWave() {
      if (!g2) return;
      baseline();
      g2.strokeStyle = accent;
      g2.globalAlpha = 0.35;
      g2.lineWidth = 1;
      g2.beginPath();
      g2.moveTo(0, chh / 2);
      g2.lineTo(cw, chh / 2);
      g2.stroke();
      g2.globalAlpha = 1;
    }
    function loopWave(ts) {
      waveRaf = 0;
      if (!g2 || document.hidden || fxOff() || bodyEl.classList.contains('booting') || !waveVisible()) return;
      if (ts - lastDraw >= 33) {
        lastDraw = ts;
        phase = ts / 1000;
        paintWave(phase);
      }
      waveRaf = requestAnimationFrame(loopWave);
    }
    function syncWave() {
      if (!cv || !g2) return;
      const want = !document.hidden && !fxOff() && !bodyEl.classList.contains('booting') && waveVisible();
      if (want) {
        if (!waveRaf) { lastDraw = 0; waveRaf = requestAnimationFrame(loopWave); }
      } else {
        if (waveRaf) { cancelAnimationFrame(waveRaf); waveRaf = 0; }
        if (!document.hidden && !bodyEl.classList.contains('booting') && waveVisible()) { sizeWave(); flatWave(); }
      }
    }
    function kickWave() { syncWave(); }
    if (cv && g2) {
      sizeWave();
      readAccent();
      cv.title = '示波器 · ' + MODES[mode] + '（点击切换通道）';
      cv.addEventListener('click', () => {
        mode = (mode + 1) % MODES.length;
        cv.title = '示波器 · ' + MODES[mode] + '（点击切换通道）';
        if (document.hidden || fxOff()) flatWave(); else syncWave();
      });
      const ro = new ResizeObserver(() => {
        if (!waveVisible()) return;
        sizeWave();
        if (!waveRaf) syncWave();
      });
      ro.observe(cv);
      syncWave();
      setInterval(readAccent, 1500);
      // 档位 / 轻量 / 开机状态变化都重新评估是否调度波形
      new MutationObserver(() => syncWave()).observe(bodyEl, { attributes: true, attributeFilter: ['data-fx', 'class'] });
      document.addEventListener('visibilitychange', () => syncWave());
      window.addEventListener('resize', () => syncWave());
    }

    /* ---------- 右缘阅读游标 ---------- */
    const cur = $('vCursor'), read = $('vRead'), readWrap = read ? read.parentElement : null;
    let pendingSync = 0;
    function syncCursor() {
      pendingSync = 0;
      if (!cur || !feed) return;
      const max = feed.scrollHeight - feed.clientHeight;
      const p = max > 4 ? Math.min(1, Math.max(0, feed.scrollTop / max)) : 1;
      cur.style.setProperty('--p', p.toFixed(4));
      const pct = Math.round(p * 100);
      if (read) read.textContent = max > 4 && pct < 99 ? pct + '%' : 'END';
      cur.classList.toggle('at-end', max <= 4 || p > 0.985);
      if (readWrap) readWrap.classList.toggle('at-end', max <= 4 || p > 0.985);
    }
    function queueSync() {
      if (pendingSync) return;
      pendingSync = requestAnimationFrame(syncCursor);
    }
    if (cur && feed) {
      cur.addEventListener('click', (e) => {
        scrollOpSeq++;
        if (anchorJob) anchorJob.stop();
        if (e.shiftKey) { followBottom = false; pinSeq++; setFeedTop(feed, 0); }
        else scrollBottom();
        queueSync();
      });
      feed.addEventListener('scroll', queueSync, { passive: true });
      const mo = new MutationObserver(queueSync);
      mo.observe(feed, { childList: true, subtree: true, characterData: true });
      window.addEventListener('resize', queueSync);
      syncCursor();
    }

    /* ---------- 抬头遥测：实测 网络 / 工具 / 排队 / 保存 ---------- */
    const loadBox = $('shLoadBox'), loadLabel = $('shLoadLabel'), loadNum = $('shLoadNum');
    const loadBars = $('shLoad'), vfBars = $('vfLoad'), frameEl = $('shFrame');
    const CHS = [
      { k: '网络', max: 5000, get: () => tele.networkWait },
      { k: '工具', max: 5000, get: () => tele.toolRun },
      { k: '排队', max: 200, get: () => tele.queueMs },
      { k: '保存', max: 500, get: () => tele.save }
    ];
    let vch = 0;
    function setBars(host, n) {
      if (!host) return;
      const us = host.querySelectorAll('u');
      for (let i = 0; i < us.length; i++) us[i].classList.toggle('on', i < n);
    }
    function fmtDur(v) {
      if (v == null || !isFinite(Number(v))) return '—';
      const n = Number(v);
      if (n < 1000) return Math.round(n) + 'ms';
      return (n / 1000).toFixed(1) + 's';
    }
    function paintTele() {
      const c = CHS[vch];
      const v = c.get();
      const has = v != null && isFinite(Number(v));
      if (loadLabel) loadLabel.textContent = c.k;
      if (loadNum) loadNum.textContent = has ? fmtDur(v) : '—';
      setBars(loadBars, has ? Math.max(1, Math.min(8, Math.round(Math.max(0.06, Math.min(1, Number(v) / c.max)) * 8))) : 0);
      if (loadBox) loadBox.title = '性能读数（点击或按 Enter 切换）：网络等待 ' + fmtDur(tele.networkWait) + ' · 工具执行 ' + fmtDur(tele.toolRun) + ' · 排队绘制 ' + fmtDur(tele.queueMs) + ' · 本地保存 ' + fmtDur(tele.save);
      if (vfBars) setBars(vfBars, Math.max(2, Math.min(6, 2 + state.runs.size)));
      if (frameEl) frameEl.textContent = tele.frameMs != null && isFinite(Number(tele.frameMs)) ? ('000' + (Math.round(Number(tele.frameMs) * 10) & 0xffff).toString(16).toUpperCase()).slice(-4) : '—';
    }
    if (loadBox && loadBars) {
      const cyc = () => { vch = (vch + 1) % CHS.length; paintTele(); };
      loadBox.addEventListener('click', cyc);
      loadBox.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); cyc(); } });
      paintTele();
      setInterval(() => { if (!document.hidden) paintTele(); }, 1000);
    } else if (frameEl) {
      frameEl.textContent = '—';
    }
  }

  let bannerT = 0;
  function showBanner(kind, s, stars) {    if ((state.config.fx || 'full') === 'off') return;
    const b = $('opBanner');
    const map = {
      start: ['作战开始', 'Operation start'],
      end: ['行动结束', 'Mission complete'],
      fail: ['作战失败', 'Mission failed']
    };
    $('obCn').textContent = map[kind][0];
    $('obEn').textContent = map[kind][1];
    $('obCode').textContent = 'OP ' + (s ? s.code : '');
    $('obStars').innerHTML = kind === 'end' ? [1, 2, 3].map((i) => '<i class="' + (i <= stars ? 'on' : '') + '" style="animation-delay:' + (0.35 + i * 0.12) + 's">★</i>').join('') : '';
    b.className = 'op-banner ' + kind;
    b.hidden = false;
    void b.offsetWidth;
    b.classList.add('show');
    clearTimeout(bannerT);
    bannerT = setTimeout(() => { b.classList.remove('show'); b.classList.add('hide'); bannerT = setTimeout(() => (b.hidden = true), 500); }, kind === 'start' ? 1100 : 1700);
  }
  function rateRun(ai, failed, aborted) {
    if (aborted) return 0;
    if (failed) return 0;
    let errs = 0;
    for (const b of ai.blocks || []) if (b.type === 'tool' && b.status === 'err' && !b.denied) errs++;
    return errs === 0 ? 3 : errs <= 2 ? 2 : 1;
  }

  // 性能面板（Ctrl+Shift+F，5.2）：默认隐藏，固定容量环形缓冲，只记时长/数量/尺寸/匿名读数
  let fpsEl = null, fpsStop = null;
  function toggleFps() {
    if (fpsEl) {
      if (fpsStop) { try { fpsStop(); } catch (_) {} }
      fpsStop = null;
      fpsEl.remove(); fpsEl = null;
      tele.frameMs = null;
      const fe = $('shFrame'); if (fe) fe.textContent = '—';
      return;
    }
    fpsEl = document.createElement('div');
    fpsEl.className = 'fps-meter';
    document.body.appendChild(fpsEl);
    const CAP_F = 480, CAP_Q = 120, CAP_L = 60, CAP_S = 30;
    const ring = (n) => {
      const a = new Float64Array(n);
      let p = 0, len = 0;
      return {
        push(v) { if (v == null || !isFinite(v)) return; a[p] = Number(v); p = (p + 1) % n; if (len < n) len++; },
        values() { const out = []; for (let k = 0; k < len; k++) out.push(a[(p - len + k + n) % n]); return out; },
        clear() { p = 0; len = 0; }
      };
    };
    const fInt = ring(CAP_F), qRing = ring(CAP_Q), lRing = ring(CAP_L), sRing = ring(CAP_S);
    const pct = (arr, q) => {
      if (!arr.length) return null;
      const a = arr.slice().sort((x, y) => x - y);
      return +a[Math.max(0, Math.min(a.length - 1, Math.ceil(q * a.length) - 1))].toFixed(1);
    };
    let slowTasks = 0, frames = 0, prev = 0, lastT = 0, raf = 0, timer = 0, stopped = false;
    let po = null;
    if (typeof PerformanceObserver === 'function') {
      try {
        po = new PerformanceObserver((list) => { for (const e of list.getEntries()) if (e.duration > 50) slowTasks++; });
        po.observe({ entryTypes: ['longtask'] });
      } catch (_) { po = null; }
    }
    const resetBaseline = () => {
      fInt.clear(); qRing.clear(); lRing.clear(); sRing.clear();
      slowTasks = 0; frames = 0; prev = 0; lastT = 0;
    };
    const sample = () => {
      const lp = window.__PRTSLayoutPerf;
      if (lp && typeof lp.last === 'number') lRing.push(lp.last);
      if (tele.queueMs != null) qRing.push(tele.queueMs);
      if (tele.save != null) sRing.push(tele.save);
    };
    const flushStats = (now) => {
      sample();
      const ivs = fInt.values();
      const fps = Math.round(frames * 1000 / Math.max(1, now - lastT));
      const p50 = pct(ivs, 0.5), p95 = pct(ivs, 0.95);
      tele.frameMs = p50;
      const qp = pct(qRing.values(), 0.95), lp = pct(lRing.values(), 0.95);
      const sv = sRing.values();
      const svLast = sv.length ? sv[sv.length - 1] : null;
      const canv = document.querySelectorAll('canvas');
      let maxPx = 0;
      canv.forEach((c) => { maxPx = Math.max(maxPx, (c.width | 0) * (c.height | 0)); });
      const fxName = document.body.classList.contains('fx-lite') ? '轻量' : ({ full: '满配', max: '满配', normal: '标准', lite: '轻量', off: '关闭' }[state.config.fx || 'full'] || '满配');
      fpsEl.className = 'fps-meter' + (fps < 40 ? ' bad' : fps < 55 ? ' mid' : '');
      fpsEl.innerHTML = '<b>' + fps + '</b> FPS<small>帧间隔 P50 ' + (p50 == null ? '—' : p50 + 'ms') + ' / P95 ' + (p95 == null ? '—' : p95 + 'ms') +
        ' · &gt;50ms ' + slowTasks + ' · 排队 P95 ' + (qp == null ? '—' : qp + 'ms') +
        ' · 布局 P95 ' + (lp == null ? '—' : lp + 'ms') + ' · 保存 ' + (svLast == null ? '—' : svLast + 'ms') +
        ' · 画布 ' + canv.length + (maxPx ? '（' + Math.round(Math.sqrt(maxPx)) + 'px）' : '') + ' · 特效 ' + fxName + '</small>';
      frames = 0; lastT = now; fInt.clear(); slowTasks = 0;
      const fe = $('shFrame'); if (fe) fe.textContent = p50 == null ? '—' : ('000' + (Math.round(p50 * 10) & 0xffff).toString(16).toUpperCase()).slice(-4);
    };
    const tick = (now) => {
      if (!fpsEl || stopped) return;
      if (prev) fInt.push(now - prev);
      prev = now;
      if (!lastT) lastT = now;
      frames++;
      if (now - lastT >= 1000) flushStats(now);
      raf = requestAnimationFrame(tick);
    };
    const stopTick = () => {
      stopped = true;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      if (timer) { clearInterval(timer); timer = 0; }
    };
    const startTick = () => {
      stopped = false;
      prev = 0; lastT = 0;
      raf = requestAnimationFrame(tick);
      timer = setInterval(sample, 400);
    };
    const onVis = () => {
      if (!fpsEl) return;
      if (document.hidden) stopTick();
      else { resetBaseline(); startTick(); }
    };
    document.addEventListener('visibilitychange', onVis);
    startTick();
    fpsStop = () => {
      stopTick();
      document.removeEventListener('visibilitychange', onVis);
      if (po) { try { po.disconnect(); } catch (_) {} po = null; }
    };
  }

  /* ---------- 动效档位 ----------
     4.2.1 起不再自动降级：以前进主界面后会量一段帧间隔，慢了就偷偷把配置
     改成 lite 再弹一句「这台机器带不动」。满配的常驻动画已经全部挪到合成器
     （transform / opacity）上，剩下的开销不值得再牺牲观感。真跑不动的机器
     请自己在 设置 → 界面动效 里选轻量。 */
  function enterMain() {
    FX.hold(false);
    // 第一步：主界面仍隐藏，在空背景上放一条「PRTS / ONLINE」的反色状态带
    const fx = document.createElement('div');
    fx.className = 'enter-fx';
    let ticks = '';
    for (let i = 0; i < 12; i++) ticks += '<i' + (i < 7 ? ' class="on"' : '') + '></i>';
    fx.innerHTML =
      '<i class="ef-rule t"></i><i class="ef-rule b"></i>' +
      '<div class="ef-band">' +
        '<i class="ef-sq"></i>' +
        '<b class="ef-main">PRTS</b>' +
        '<i class="ef-div"></i>' +
        '<em class="ef-online">ONLINE</em>' +
        '<span class="ef-cn">罗德岛终端服务已上线</span>' +
        '<i class="ef-fill"></i>' +
        '<span class="ef-ticks">' + ticks + '</span>' +
        '<span class="ef-tag">LINK OK</span>' +
      '</div>';
    document.body.appendChild(fx);
    const off = (state.config.fx || 'full') === 'off';
    const INTRO = off ? 0 : 1360;
    if (window.PRTSSound && state.config.bootSound !== false) {
      setTimeout(() => PRTSSound.online(), 200);
      setTimeout(() => { PRTSSound.fadeMusic(2.5); PRTSSound.fadeScore(3); }, INTRO + 1200);
    }
    // 第二步：带子收起的同时主界面入场。
    // 主界面第一帧要把四块玻璃板铺一遍，约 300ms；以前卡在带子收完那一刻，
    // 正好压住入场动画的起手，看上去像「先卡一下再演」。
    // 现在提前 240ms 摘掉 booting，让这一帧的重活发生在带子还在收的时候。
    const CUT = Math.max(0, INTRO - 240);
    setTimeout(() => {
      document.body.classList.remove('booting');
      document.body.classList.add('entering');
      setTimeout(() => {
        document.body.classList.remove('entering');
        // 过场结束后再留一段排版稳定期（content-visibility 真实高度、字体度量落定）；
        // 期间用户一滚动（wheel / 触摸 / 点击 / 键盘 / 选中文本）会提前结束。
        if (startupGuard && !startupGuardTimer) startupGuardTimer = setTimeout(endStartupGuard, 3000);
      }, 1800);
      if (pendingHealMsg) { const m = pendingHealMsg; pendingHealMsg = null; setTimeout(() => toast(m, 5200), 700); }
      if (zoneQueue.length) setTimeout(showNextZoneSuggestion, 900);
    }, CUT);
    setTimeout(() => fx.remove(), Math.max(INTRO, CUT) + 80);
  }


  // ---------------- 启动自检 ----------------
  const GLYPH = '▮▯▰▱/\\<>[]{}=+*#%&0123456789ABCDEFΣΔΛΞΨΩ';
  function decode(el, text, ms, isSkipped) {
    return new Promise((resolve) => {
      const t0 = performance.now();
      const chars = [...text];
      const step = () => {
        if (isSkipped()) { el.textContent = text; return resolve(); }
        const k = Math.min(1, (performance.now() - t0) / ms);
        const n = Math.floor(k * chars.length);
        let s = chars.slice(0, n).join('');
        for (let i = n; i < chars.length; i++) s += chars[i] === ' ' ? ' ' : GLYPH[(Math.random() * GLYPH.length) | 0];
        el.textContent = s;
        if (k < 1) requestAnimationFrame(step); else resolve();
      };
      step();
    });
  }

  // 管理员身份运行 → Windows 会拦掉从资源管理器拖进来的文件。拖入是跨进程 OLE 拖拽，
  // 普通权限的资源管理器没法往高权限窗口投递，页面连 dragenter 都收不到。
  // 这不是 bug，但不说清楚的话看起来就是「又拖不进来了」。
  let warnedElevated = false;
  function warnElevated() {
    if (warnedElevated || !(state.info && state.info.elevated)) return;
    warnedElevated = true;
    toast('当前以管理员身份运行，Windows 会拦掉从资源管理器拖入的文件。改用「附加文件」，或完全退出后重新双击「启动 PRTS」', 7000);
  }

  function boot() {
    const el = $('boot');
    // 版本号（开机画面的 Build 行、舰体底带右端）统一跟着 package.json 走，
    // 别再手改 index.html —— 3.7.6 之后连着几个版本都忘了改，界面上一直停在旧号。
    const ver = state.info && state.info.version;
    if (ver && ver !== 'demo') {
      const bb = $('bootBuild');
      if (bb) bb.textContent = 'Boot sequence  Build ' + ver;
      const vv = document.querySelector('.vf-ver');
      if (vv) vv.textContent = 'v' + ver;
    }
    if (api.isDemo || !ver || ver === 'demo') {
      const vv = document.querySelector('.vf-ver');
      if (vv) vv.textContent = '演示模式';
    }
    if (!state.config.bootAnimation) { el.remove(); enterMain(); warnElevated(); return; }
    const p = (state.config.providers || [])[0];
    let host = 'api.anthropic.com';
    try { if (p && p.baseUrl) host = new URL(p.baseUrl).host; } catch { /* ignore */ }
    if ((state.config.providers || []).length > 1) host += ' 等 ' + state.config.providers.length + ' 条';
    let entered = false;
    const go = () => { if (!entered) { entered = true; enterMain(); warnElevated(); } };
    setTimeout(go, 30000);   // 保险：动画异常时也能进入
    // 开机动画完全结束（闸门打开并移除）之后，主界面才开始入场
    const bm = state.info && state.info.bootMusic;
    // 先把 AudioContext 建出来：音频服务进程要 150ms 左右才起来，
    // 放在这里（画面还没开始动）打断不了任何一帧
    if (state.config.bootSound !== false) PRTSSound.warm();
    window.PRTSBoot.run({
      host, hasKey: !!state.config.hasKey, count: state.list.length,
      version: (state.info && state.info.version) || '',
      sound: state.config.bootSound !== false,
      score: state.config.score === 'ambient' ? 'ambient' : 'lifeline',
      musicUrl: state.config.bootSound !== false && bm ? bm.url : '',
      onDone: () => { go(); setTimeout(() => $('input').focus(), 900); }
    });
  }

  // ---------------- 退出 / 重载前保存握手 ----------------
  function waitFor(pred, ms, step) {
    return new Promise((resolve) => {
      const t0 = Date.now();
      const tick = () => {
        let ok = false;
        try { ok = !!pred(); } catch { ok = false; }
        if (ok) return resolve(true);
        if (Date.now() - t0 >= ms) return resolve(false);
        setTimeout(tick, step || 40);
      };
      tick();
    });
  }
  let quitHandling = false;
  let rescanState = null;
  function closeSettings() {
    $('setLayer').hidden = true;
    try { if (window.PRTSSound && PRTSSound.stopPreview) PRTSSound.stopPreview(); } catch { /* ignore */ }
    applySound();                      // 试听只是临时预览：关闭/取消后恢复上次保存的音量与配乐
  }
  async function onQuitRequest(payload) {
    if (quitHandling) return;
    quitHandling = true;
    state.stopping = true;
    syncAborting();
    try {
      // 1) 停止接收新任务并收尾冻结：中止在跑的内核运行，最多等 2.5 秒让它们发出终态
      for (const run of [...state.runs.values()]) {
        if (run.finished) continue;
        run.stopping = true;
        try { api.agent.stop(run.id); } catch { /* ignore */ }
      }
      syncAborting();
      await waitFor(() => state.runs.size === 0, 2500);
      for (const run of [...state.runs.values()]) finishRun(run, { type: 'done', aborted: true });
      // 2) 清掉还挂着的权限申请 / 提问（明确拒绝，不让内核空等）
      for (const req of [...state.reqQueue]) {
        try { await Promise.resolve(api.agent.reply(req.runId, req.reqId, { decision: 'deny' })); } catch { /* ignore */ }
        dropRequest(req);
      }
      // 3) 提交所有脏数据并等待主进程写入确认
      const list = [...state.cache.values()].filter((s) => s && !s._dead && s.items && s.items.length);
      for (const s of list) {
        clearTimeout(saveTimers.get(s.id)); saveTimers.delete(s.id);
        const idle = idleSaves.get(s.id);
        if (idle !== undefined) { try { if (window.cancelIdleCallback) cancelIdleCallback(idle); } catch { /* ignore */ } idleSaves.delete(s.id); }
        persist(s, true);
      }
      await waitFor(() => list.every((s) => {
        const w = writers.get(s.id);
        return !w || (!w.inflight && !w.dirty && w.status !== 'failed');
      }), 9000);
      const failed = list.filter((s) => {
        const w = writers.get(s.id);
        return w && (w.inflight || w.dirty || w.status === 'failed');
      });
      const result = failed.length
        ? { ok: false, error: failed.length + ' 条作战记录未能写入磁盘（可能磁盘已满或被占用）' }
        : { ok: true };
      try { await api.app.quitReady(result); } catch { /* ignore */ }
    } finally {
      quitHandling = false;
    }
  }
  function onQuitCancel() {
    state.stopping = false;
    quitHandling = false;
    syncAborting();
    toast('已取消退出，可以继续操作', 2200);
  }

  // ---------------- 初始化 ----------------
  async function init() {
    const bootT0 = performance.now();
    const bootMarks = {};
    try { window.__PRTSBootMarks = bootMarks; } catch (_) { /* ignore */ }
    const mark = (k) => { if (bootMarks[k] === undefined) bootMarks[k] = Math.round((performance.now() - bootT0) * 10) / 10; };
    mark('shell');                                   // 首个可见外壳
    if (api.isDemo) $('demoBadge').hidden = false;
    // 后台扫描在首屏之后才触发；事件监听先挂好，建议回来时直接排队。
    if (api.zones && api.zones.onHealed) api.zones.onHealed(applyZonesHealed);
    if (api.zones && api.zones.onSuggested) api.zones.onSuggested((list) => {
      mark('zonesDone');
      if (Array.isArray(list)) list.forEach(queueZoneSuggestion);
    });
    // 4.2.31：配置、应用信息、历史摘要互不依赖，并行读取，不串行等三次 IPC。
    const [cfg, info, list] = await Promise.all([
      api.config.get().catch(() => null),
      api.app.info().catch(() => null),
      api.sessions.list().catch(() => [])
    ]);
    state.config = cfg || state.config;
    mark('configReady');
    if (state.config && state.config.configStatus && state.config.configStatus.protected) {
      sysLog('[warn] 配置文件异常，已停止写入以保护原文件：' + (state.config.configStatus.error || ''));
      toast('配置文件异常，已停止写入；请到终端设置查看或恢复配置', 6000);
    }
    state.info = info || {};
    if (state.info && state.info.elevated) {
      sysLog('[warn] PRTS 以管理员身份运行：Windows 不允许把文件从资源管理器拖进管理员窗口，页面收不到 drop 事件。');
      sysLog('       「附加文件」和 Ctrl+V 粘贴不受影响；想恢复拖入就完全退出后重新双击「启动 PRTS」。');
    }
    state.list = Array.isArray(list) ? list : [];
    mark('historyReady');                            // 历史摘要就绪
    FX.init('off');
    applyFx();
    if (state.config.bootAnimation) FX.hold(true);
    applySound();
    initHoloCursor();
    boot();
    mark('boot');
    // 开机画面先跑起来，作战记录稍后再铺。
    // 一次把整条记录渲染出来要两百毫秒以上，压在动画最前面就是「一打开就卡」。
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

    const chips = [
      '读一下部署区域里的项目，告诉我它是做什么的',
      '搜索本周的 AI 新闻，整理成一份中文简报',
      '把部署区域里的图片按拍摄月份归档到子文件夹',
      '写一个 Python 脚本，批量把 docx 转成 PDF'
    ];
    const box = $('chips');
    for (const c of chips) {
      const b = document.createElement('button');
      b.className = 'chip'; b.type = 'button'; b.textContent = c;
      b.onclick = () => { $('input').value = c; autosize(); $('input').focus(); };
      box.appendChild(b);
    }

    if (state.list.length) {
      const ok = await openSession(state.list[0].id);
      if (!ok && !state.activeId) startNew(true);   // 首条记录读取失败时保留错误面板并开新作战
    } else startNew();
    mark('readable');                                // 当前记录可读
    if ($('input')) $('input').focus();
    mark('inputReady');                              // 可输入
    requestAnimationFrame(() => mark('firstFrame'));
    // 部署区域建议放到首屏之后：空闲时再扫描，不挡启动与首条记录显示。
    const kickZones = () => {
      mark('zonesScheduled');
      if (!api.zones || !api.zones.background) { mark('zonesDone'); return; }
      Promise.resolve(api.zones.background()).then(() => mark('zonesDone')).catch(() => mark('zonesDone'));
    };
    if (window.requestIdleCallback) requestIdleCallback(kickZones, { timeout: 1200 });
    else setTimeout(kickZones, 300);
    setLink(state.config.hasKey ? '' : 'err', state.config.hasKey ? '链路待机' : '未配置 API Key');

    // 时钟
    setText($('ticker'), tickerLines()[0]);
    // 定时器统一走 every()：窗口收进托盘 / 最小化 / 被完全遮住时不进回调。
    // 以前这三个定时器一直在写 DOM，后台挂着也在每秒触发布局和重绘。
    const every = (ms, fn) => {
      let t = 0;
      const fire = () => { if (!document.hidden) fn(); };
      const start = setInterval(fire, ms);
      // 回到前台立刻补一次，不然读数和时钟要等下一拍才动
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) { clearTimeout(t); return; }
        clearTimeout(t); t = setTimeout(fn, 60);
      });
      return start;
    };
    every(7000, nextTicker);
    tickBridge(); every(2600, tickBridge);
    const tick = () => {
      const d = new Date();
      const hms = pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
      $('clock').textContent = hms;
      const vfc = $('vfClock');
      if (vfc) vfc.textContent = hms;
      // 作战时长 + 天灾信使倒计时：同一拍里算，走时一致
      const s = active();
      const dur = $('sanDur');
      if (dur) {
        const ms = s && s.createdAt ? Math.max(0, Date.now() - s.createdAt) : 0;
        const hh = Math.floor(ms / 3600000), mm = Math.floor((ms % 3600000) / 60000), ss = Math.floor((ms % 60000) / 1000);
        const t = hh >= 24
          ? Math.floor(hh / 24) + '天 ' + pad(hh % 24) + ':' + pad(mm)
          : pad(hh) + ':' + pad(mm) + ':' + pad(ss);
        if (dur.dataset.t !== t) { dur.dataset.t = t; dur.textContent = t; }
      }
      const eta = $('brEta');
      if (eta) {
        // 信使预报：以作战创建时刻为相位、8 小时一个窗口，纯装饰读数
        const base = (s && s.createdAt) || 0;
        const period = 8 * 3600000;
        const left = period - ((((Date.now() - base) % period) + period) % period);
        const t = pad(Math.floor(left / 3600000)) + ':' + pad(Math.floor((left % 3600000) / 60000)) + ':' + pad(Math.floor((left % 60000) / 1000));
        if (eta.dataset.t !== t) {
          eta.dataset.t = t;
          eta.textContent = left < 3600000 ? '预警 ' + t : t;
          eta.className = left < 3600000 ? 'warn' : 'ok';
        }
      }
      if (window.PRTSHud && window.PRTSHud.tickUnits) window.PRTSHud.tickUnits();
    };
    tick(); every(1000, tick);

    // 右栏交互：卡片本体可点，点开是原位展开的详情抽屉
    if (window.PRTSHud) {
      try {
        window.PRTSHud.init({
          state, active, fmtNum,
          units: { rows: collectUnitsCached, meta: toolMeta },
          onJumpFeed: jumpToTool,
          sound: (k) => { if (state.config.bootSound !== false && window.PRTSSound) window.PRTSSound.tap(k); }
        });
      } catch (e) { console.warn('右栏交互初始化失败', e); }
    }

    // 事件
    api.agent.onEvent(handleEvent);
    if (api.app && api.app.onQuitRequest) api.app.onQuitRequest(onQuitRequest);
    if (api.app && api.app.onQuitCancel) api.app.onQuitCancel(onQuitCancel);
    // 主进程那边改了关闭方式（托盘菜单 / 关窗时勾了「记住」）就同步到设置里
    if (api.app && api.app.onPolicy) api.app.onPolicy((p) => { if (p && state.config) state.config.closeAction = p.closeAction; });
    if (api.app && api.app.onToast) api.app.onToast((t) => toast(t, 2600));
    if (api.update && api.update.onAvailable) api.update.onAvailable((info) => promptUpdate(info));
    $('winMin').onclick = () => api.win.minimize();
    $('winMax').onclick = () => api.win.toggleMax();
    $('winClose').onclick = () => api.win.close();
    // 收进托盘 / 完全退出：这两个按钮不经过关闭策略，是博士明确的意图
    $('trayNow').onclick = () => {
      if (api.app && api.app.hideToTray) { closeSettings(); api.app.hideToTray(); }
    };
    $('quitNow').onclick = () => {
      const running = state.runs.size;
      const msg = running ? '还有 ' + running + ' 场作战在进行，退出会中止它们。确定完全退出？' : '确定完全退出 PRTS？';
      if (running && !confirm(msg)) return;
      if (api.app && api.app.quit) api.app.quit();
    };
    $('newOp').onclick = startNew;
    $('openSettings').onclick = openSettings;
    $('setClose').onclick = $('setCancel').onclick = closeSettings;
    $('setSave').onclick = saveSettings;
    if ($('configRecover')) $('configRecover').onclick = async () => {
      if (!confirm('将先把当前无法读取/损坏的配置文件备份为 .corrupt-时间戳 副本，然后重置为默认配置（API 链路与密钥需要重新填写）。\n确定恢复？')) return;
      let r = null;
      try { r = await api.config.recover(); } catch (e) { r = { ok: false, error: String((e && e.message) || e) }; }
      if (r && r.config) state.config = r.config;
      renderConfigStatus();
      if (r && r.ok) {
        renderProviders(); renderMemory(); renderModelBtn(); renderHud();
        toast('已备份原文件并恢复默认配置，请重新填写 API 链路', 4200);
      } else toast('恢复失败：' + ((r && r.error) || '未知错误'), 4200);
    };
    $('provAdd').onclick = () => openProvEditor(null);
    $('memOpen').onclick = () => api.memory && api.memory.open();
    $('peCancel').onclick = closeProvEditor;
    $('peSave').onclick = saveProvEditor;
    $('peKey').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveProvEditor(); } });
    $('modelBtn').onclick = () => ($('modelPop').hidden ? openModelPop() : closeModelPop());
    let mdlComposing = false;
    $('modelSearch').addEventListener('compositionstart', () => { mdlComposing = true; });
    $('modelSearch').addEventListener('compositionend', () => { mdlComposing = false; renderModelList(); });
    $('modelSearch').addEventListener('input', (e) => { if (mdlComposing || (e && e.isComposing)) return; renderModelList(); });
    $('modelSearch').addEventListener('keydown', (e) => {
      if (e.isComposing || mdlComposing) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); if (popTotal > 0) popIdx = Math.min(popTotal - 1, popIdx + 1); markPop(true); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); popIdx = Math.max(0, popIdx - 1); markPop(true); }
      else if (e.key === 'Enter') { e.preventDefault(); const ref = popMeta[popIdx]; if (ref) pickModel(ref.p.id, ref.m.id); }
      else if (e.key === 'Escape') { e.preventDefault(); closeModelPop(); $('input').focus(); }
      else if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        const keys = MDL.EFFORTS.map((x) => x[0]);
        const i = keys.indexOf(currentEffort()) + (e.key === 'ArrowRight' ? 1 : -1);
        setEffort(keys[Math.max(0, Math.min(keys.length - 1, i))]);
      }
    });
    $('modelManage').onclick = () => { closeModelPop(); openSettings(); };
    $('modelRescan').onclick = async () => {
      const btn = $('modelRescan');
      if (btn.dataset.busy === '1') { // 再次点击 = 取消排队中的链路（已在进行的请求返回后不再继续后续链路）
        rescanState = null;
        btn.dataset.busy = '';
        btn.dataset.cancel = '';
        btn.textContent = '重新侦测';
        toast('已取消排队中的链路侦测', 2200);
        renderModelList();
        return;
      }
      const token = {};
      rescanState = token;
      btn.dataset.busy = '1';
      btn.textContent = '侦测中……（点击取消）';
      const list = (state.config.providers || []).slice();
      let idx = 0;
      const worker = async () => {
        while (idx < list.length && rescanState === token) {
          const p = list[idx++];
          try { await scanProvider(p.id); } catch (e) { toast('侦测失败（' + p.name + '）：' + ((e && e.message) || e), 3000); }
        }
      };
      try {
        await Promise.all([worker(), worker()]);
        if (rescanState === token) toast('全部链路侦测完成');
      } finally {
        if (rescanState === token) {
          rescanState = null;
          btn.dataset.busy = '';
          btn.dataset.cancel = '';
          btn.textContent = '重新侦测';
        }
        renderModelList();
      }
    };
    document.addEventListener('mousedown', (e) => { if (!$('modelPop').hidden && !e.target.closest('#mdlWrap') && !e.target.closest('#modelPop')) closeModelPop(); });
    $('resetPrompt').onclick = () => ($('setForm').elements.systemAppend.value = state.config.defaultSystemAppend || '');
    $('setForm').elements.soundVolume.addEventListener('input', (e) => ($('volOut').textContent = e.target.value + '%'));
    $('soundTest').onclick = () => {
      if (!window.PRTSSound) return;
      const f = $('setForm');
      PRTSSound.configure({ enabled: true, volume: parseInt(f.elements.soundVolume.value, 10) / 100, score: f.elements.score.value });
      PRTSSound.test();
      toast('试听中……关闭或取消设置后会恢复为上次保存的音效配置', 2200);
    };
    $('soundOpen').onclick = () => api.app.openSounds && api.app.openSounds();
    $('pickDefaultCwd').onclick = async () => { const p = await api.fs.pickFolder(); if (p) $('setForm').elements.defaultCwd.value = p; };
    $('updCheck').onclick = async () => {
      const btn = $('updCheck');
      btn.disabled = true;
      $('updState').textContent = '检查中……';
      $('updOpen').hidden = true;
      try {
        const r = await api.update.check();
        if (!r) {
          $('updState').textContent = '检查失败：主进程无响应';
        } else if (r.status === 'update' || (r.ok && r.hasUpdate)) {
          $('updState').textContent = '有新版本 v' + r.latest + '（当前 v' + r.current + '）';
          $('updOpen').dataset.url = r.url || '';
          $('updOpen').hidden = !r.url;
        } else if (r.status === 'latest') {
          $('updState').textContent = '已是最新版本（v' + r.current + '）';
        } else if (r.status === 'uncomparable') {
          $('updState').textContent = '无法比较版本号（当前 ' + (r.current || '?') + '，最新 ' + (r.latest || '?') + '）';
        } else if (r.status === 'metadata') {
          $('updState').textContent = '检查失败：发布信息异常' + (r.error ? '（' + r.error + '）' : '');
        } else if (r.status === 'network') {
          $('updState').textContent = '检查失败：网络不可用' + (r.error ? '（' + r.error + '）' : '');
        } else if (!r.ok) {
          $('updState').textContent = '检查失败：' + (r.error || '未知错误');
        } else {
          $('updState').textContent = '已是最新版本（v' + (r.current || '?') + '）';
        }
      } catch (e) {
        $('updState').textContent = '检查失败：' + ((e && e.message) || e);
      } finally {
        btn.disabled = false;
      }
    };
    $('updOpen').onclick = async () => {
      const url = $('updOpen').dataset.url;
      if (!url) return;
      let r = null;
      try { r = await api.update.open(url); } catch (e) { r = { ok: false, error: String((e && e.message) || e) }; }
      if (r && r.ok === false) toast('无法打开更新页面：' + (r.error || '未知错误'), 2800);
    };
    $('setForm').addEventListener('submit', (e) => { e.preventDefault(); saveSettings(); });

    $('composer').addEventListener('submit', (e) => { e.preventDefault(); send($('input').value); });
    $('sideLeftBtn').onclick = () => toggleSide('left');
    $('sideRightBtn').onclick = () => {
      const narrow = !!(window.matchMedia && matchMedia('(max-width: 1120px)').matches);
      if (narrow) setHudDrawer(!document.body.classList.contains('hud-drawer-open'), true);
      else toggleSide('right');
    };
    $('hudToggle').onclick = () => setHudDrawer(!document.body.classList.contains('hud-drawer-open'), true);
    $('hudClose').onclick = () => setHudDrawer(false, true);
    $('hudBackdrop').onclick = () => setHudDrawer(false, true);
    $('cmpExpand').onclick = () => setComposerExpanded(!composerExpanded);
    $('saveState').addEventListener('click', (e) => {
      const s = active();
      if (e.target.closest('.ss-retry')) {
        if (!s) return;
        const w = writerOf(s.id);
        w.dirty = true;
        if (w.retryTimer) { clearTimeout(w.retryTimer); w.retryTimer = 0; }
        persist(s, true);
        updateSaveState();
        toast('正在重试保存…', 1600);
      } else if (e.target.closest('.ss-reason')) {
        const w = s && writers.get(s.id);
        const why = (w && w.lastError) || '未知原因';
        sysLog('[save] 保存失败原因：' + why);
        toast('保存失败：' + why, 3600);
      }
    });
    $('input').addEventListener('input', autosize);
    $('input').addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && composerExpanded && $('modelPop').hidden && $('zonePop').hidden) {
        e.preventDefault(); e.stopPropagation();
        setComposerExpanded(false);
        return;
      }
      if (e.key === 'ArrowUp' && !e.target.value && !e.isComposing) {
        const s = active();
        const last = s && s.items.slice().reverse().find((it) => it.kind === 'user' && it.text);
        if (last) { e.preventDefault(); e.target.value = last.text; autosize(); }
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        if (!state.runBySession.has(state.activeId) && !state.sending.has(state.activeId)) send($('input').value);
      }
    });
    $('stopBtn').onclick = () => {
      const runId = state.runBySession.get(state.activeId);
      if (!runId) return;
      const run = state.runs.get(runId);
      if (run) { run.stopping = true; syncAborting(); updateRunPhase(); }
      api.agent.stop(runId);
    };
    $('attachBtn').onclick = async () => {
      const sid = state.activeId;
      const s = active();
      let paths = [];
      try { paths = await api.fs.pickFiles(s && s.cwd); } catch { paths = []; }
      if (paths && paths.length) addFilesTo(sid, paths);
    };
    $('permMode').onchange = (e) => {
      const s = active();
      if (s) s.permMode = e.target.value;
      e.target.classList.toggle('danger', e.target.value === 'bypassPermissions');
      if (e.target.value === 'bypassPermissions') toast('注意：PRTS 将不经确认执行所有操作', 2600);
      // 作战许可印章跟着换
      if (s) renderOperatorBadge(s);
    };
    $('zonePick').onclick = async () => {
      const s = active();
      if (!s || s.sdkSessionId) return;
      const p = await api.fs.pickFolder(s.cwd);
      if (p) { s.cwd = p; rememberZone(p); renderHud(); }
    };
    $('zoneOpen').onclick = () => { const s = active(); if (s && s.cwd) api.fs.openPath(s.cwd); };
    $('zoneBtn').onclick = () => ($('zonePop').hidden ? openZonePop() : closeZonePop());
    $('zpPick').onclick = pickZone;
    $('zpOpen').onclick = () => { const s = active(); closeZonePop(); if (s && s.cwd) api.fs.openPath(s.cwd); };
    $('zonePop').addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); hotZone(zoneHot + (e.key === 'ArrowDown' ? 1 : -1)); }
      else if (e.key === 'Enter') { e.preventDefault(); if (zoneItems[zoneHot]) setZone(zoneItems[zoneHot]); }
      else if (e.key === 'Escape') { e.preventDefault(); closeZonePop(); $('zoneBtn').focus(); }
    });
    document.addEventListener('mousedown', (e) => { if (!$('zonePop').hidden && !e.target.closest('#zoneWrap') && !e.target.closest('#zonePop')) closeZonePop(); });
    $('logToggle').onclick = () => {
      $('sysLog').hidden = !$('sysLog').hidden;
      if (!$('sysLog').hidden) flushLog();
    };
    document.addEventListener('visibilitychange', () => { if (!document.hidden) scheduleLog(); });
    // 输入时防抖：每敲一个字就重建几百条列表会明显掉帧
    let searchT = 0;
    $('opSearch').addEventListener('input', () => { clearTimeout(searchT); searchT = setTimeout(renderList, 120); });
    $('opSearch').addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.target.value = ''; renderList(); $('input').focus(); }
      else if (e.key === 'Enter') {
        // 按完整数据取第一条结果，不受 120ms 防抖或虚拟窗口当前挂载了哪几行影响
        clearTimeout(searchT);
        const id = opFirstShownId();
        if (id) { openSession(id); e.target.blur(); }
      }
    });
    $('opList').addEventListener('dblclick', (e) => {
      const li = e.target.closest('.op-item');
      if (li && !e.target.closest('.more') && !e.target.closest('input')) renameSession(li.dataset.id, li.querySelector('.t'));
    });

    // 拖入文件
    const cmp = $('composer');
    const hasFiles = (e) => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
    let dragDepth = 0;
    const dragOff = () => { dragDepth = 0; $('dropLayer').hidden = true; cmp.classList.remove('drag'); };
    document.addEventListener('dragenter', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth++;
      $('dropLayer').hidden = false;
      cmp.classList.add('drag');
    });
    document.addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
    document.addEventListener('dragleave', (e) => { if (hasFiles(e) && --dragDepth <= 0) dragOff(); });
    document.addEventListener('drop', async (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragOff();
      const sid = state.activeId;
      const files = await filesToPaths([...e.dataTransfer.files]);
      if (files.length) addFilesTo(sid, files);
      else if (sid === state.activeId) toast('没有读到文件。文件夹不能直接拖入，请拖入里面的文件', 2600);
      if (sid === state.activeId) $('input').focus();
    });
    window.addEventListener('blur', dragOff);
    // Ctrl+V 粘贴截图 / 复制的文件
    $('input').addEventListener('paste', async (e) => {
      const files = [...((e.clipboardData && e.clipboardData.files) || [])];
      if (!files.length) return;
      e.preventDefault();
      const sid = state.activeId;
      const paths = await filesToPaths(files);
      if (paths.length) addFilesTo(sid, paths);
    });
    // 作战记录菜单
    $('opMenu').addEventListener('click', (e) => { const b = e.target.closest('[data-act]'); if (b && !b.disabled) opMenuAct(b.dataset.act, b); });
    $('opMenu').addEventListener('keydown', (e) => {
      const items = [...$('opMenu').querySelectorAll('button:not(:disabled)')];
      const i = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); closeOpMenu(); }
    });
    document.addEventListener('mousedown', (e) => {
      if ($('opMenu').hidden) return;
      const t = e.target;
      if (t && t.closest && (t.closest('#opMenu') || t.closest('.op-item .more'))) return;
      closeOpMenu();
    });
    window.addEventListener('resize', () => { if (!$('opMenu').hidden) closeOpMenu(); });
    $('opList').addEventListener('scroll', () => {
      if (!$('opMenu').hidden) closeOpMenu();
      if (!renamingId) renderList();
    }, { passive: true });
    if (typeof ResizeObserver === 'function') {
      let opRaf = 0;
      const ro = new ResizeObserver(() => {
        if (opRaf) return;
        opRaf = requestAnimationFrame(() => { opRaf = 0; if (!renamingId) renderList(); });
      });
      ro.observe($('opList'));
    }
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { opHeights.clear(); if (!renamingId) renderList(); });
    // 滚到顶部自动往前展开一批（窗口化：见 renderFeed 上方）。pinBottom 会把
    // scrollTop 反复顶到底，刚打开的那一下位置也接近顶部，所以留一个冷静期。
    // A3：用户主动滚动 / 选择文本立即取消自动贴底和锚点校正
    $('feed').addEventListener('wheel', (e) => {
      scrollOpSeq++;
      if (anchorJob) anchorJob.stop();
      if (e.deltaY < 0) { followBottom = false; pinSeq++; }
    }, { passive: true });
    $('feed').addEventListener('pointerdown', () => {
      scrollOpSeq++;
      if (anchorJob) anchorJob.stop();
    }, { passive: true });
    $('feed').addEventListener('touchstart', () => {
      scrollOpSeq++;
      if (anchorJob) anchorJob.stop();
    }, { passive: true });
    document.addEventListener('selectionchange', () => {
      const sel = window.getSelection && window.getSelection();
      if (!sel || sel.isCollapsed || !sel.anchorNode) return;
      const f = $('feed');
      if (f && sel.anchorNode.parentElement && f.contains(sel.anchorNode)) {
        followBottom = false;
        scrollOpSeq++;
        endStartupGuard();
        if (anchorJob) anchorJob.stop();
      }
    });
    $('feed').addEventListener('keydown', (e) => {
      if (e.key === 'PageUp' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'PageDown' || e.key === 'ArrowDown' || e.key === 'End' || e.key === ' ') {
        userScrollAt = performance.now();
        endStartupGuard();
      }
      if (e.key === 'PageUp' || e.key === 'ArrowUp' || e.key === 'Home') {
        scrollOpSeq++; followBottom = false; pinSeq++;
        if (anchorJob) anchorJob.stop();
      } else if (e.key === 'PageDown' || e.key === 'ArrowDown' || e.key === 'End' || e.key === ' ') {
        scrollOpSeq++;
        if (anchorJob) anchorJob.stop();
      }
    });
    const markUserScroll = () => { userScrollAt = performance.now(); endStartupGuard(); };
    $('feed').addEventListener('wheel', markUserScroll, { passive: true });
    $('feed').addEventListener('touchstart', markUserScroll, { passive: true });
    $('feed').addEventListener('pointerdown', markUserScroll, { passive: true });
    $('feed').addEventListener('scroll', () => {
      const f = $('feed');
      // 恢复阅读位置时保持 visible 的大消息一旦滚出视口，就把 content-visibility 交还
      // 样式表；否则后续流式输出/滚动时这条几万像素高的旧消息仍会跟着排版。
      for (const k of f.querySelectorAll('.msg')) {
        if (!k._cvHold) continue;
        const r = k.getBoundingClientRect();
        const fr = f.getBoundingClientRect();
        if (r.bottom < fr.top - 120 || r.top > fr.bottom + 120) {
          k._cvHold = false;
          k.style.contentVisibility = '';
        }
      }
      const nowT = performance.now();
      if (nowT < holdUntil && nowT - userScrollAt > 200) {
        // 窗口尺寸变化 / 输入区重测 / content-visibility 触发的滚动，不是博士在滚
        return;
      }
      if (progTop !== null && Math.abs(f.scrollTop - progTop) < 4) {
        progTop = null;
      } else if ((startupGuard || bootVisible()) && nowT - userScrollAt > 200) {
        // 启动期排版落定（字体 / content-visibility / 窗口化高度）也会改 scrollTop：
        // 不是博士在滚，不能停掉 pinBottom 或弹出「回到底部」；继续把记录顶到底。
        progTop = null;
        if (followBottom) pinBottom();
        return;
      } else {
        // 非程序写入：用户滚动（滚轮、拖滚动条、触控板等）
        progTop = null;
        scrollOpSeq++;
        if (anchorJob) anchorJob.stop();
        pinSeq++;
        followBottom = f.scrollHeight - f.scrollTop - f.clientHeight < 80;
        if (followBottom) { hideBackBottom(); feedAnchor = null; }
        else {
          queueAnchorCapture();
          const bb = $('backBottom');
          if (!bb || bb.hidden) showBackBottom('回到底部');
        }
      }
      const s = active();
      if (!s || f.scrollTop > 60) return;
      if (performance.now() - lastExpandAt < 1200) return;
      if (performance.now() - lastPinAt < 1500) return;
      if ((winStart.get(s.id) || 0) > 0) expandEarlier(s);
    }, { passive: true });

    // 本地文件链接
    $('feed').addEventListener('click', async (e) => {
      const a = e.target.closest('a.file-link');
      if (!a) return;
      e.preventDefault();
      const r = await api.fs.openPath(a.dataset.path);
      if (r) toast(r === 'not found' ? '文件不存在，可能已被移动或删除' : '无法打开：' + r, 2400);
    });
    // 文件链接右键：打开 / 在文件夹中显示 / 复制路径
    $('feed').addEventListener('contextmenu', (e) => {
      const a = e.target.closest('a.file-link');
      if (!a || !a.dataset.path) return;
      e.preventDefault();
      api.fs.fileMenu(a.dataset.path);
    });
    // 代码复制 / 长代码折叠 / 行内代码复制
    $('feed').addEventListener('click', (e) => {
      const more = e.target.closest('[data-more]');
      if (more) {
        const box = more.closest('.code-box');
        if (!box) return;
        const on = !box.classList.contains('expanded');
        box.classList.toggle('expanded', on);
        more.setAttribute('aria-expanded', on ? 'true' : 'false');
        more.textContent = on ? '收起代码' : ('展开全部 ' + (more.dataset.total || '') + ' 行');
        return;
      }
      const b = e.target.closest('[data-copy]');
      if (b) {
        const box = b.closest('.code-box') || b.closest('pre');
        const code = box ? box.querySelector('pre code') || box.querySelector('code') : null;
        navigator.clipboard.writeText(code ? code.innerText : '').then(() => { b.textContent = '已复制'; setTimeout(() => { if (b.isConnected) b.textContent = '复制'; }, 1200); });
        return;
      }
      const ic = e.target.closest('code');
      if (ic && !ic.closest('pre')) {
        const sel = window.getSelection && window.getSelection();
        if (sel && !sel.isCollapsed && sel.anchorNode && ic.contains(sel.anchorNode)) return;
        e.preventDefault();
        navigator.clipboard.writeText(ic.textContent || '').then(() => toast('已复制行内代码', 1200));
      }
    });
    // 关闭窄窗状态抽屉：Esc / 宽屏恢复 / 点击关闭与遮罩
    let resizeRaf = 0;
    window.addEventListener('resize', () => {
      if (!followBottom && feedAnchor && feedAnchor.el) holdUntil = Math.max(holdUntil, performance.now() + 1400);
      if (resizeRaf) return;
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        const f = $('feed');
        const keep = !followBottom && feedAnchor && feedAnchor.el && feedAnchor.el.isConnected;
        if (f && followBottom) setFeedTop(f, f.scrollHeight);
        autoLastCap = -1; autoLastH = -1; autoWidth = -1; lastFeedH = -1;
        measureInput();
        const narrow = !!(window.matchMedia && matchMedia('(max-width: 1120px)').matches);
        if (!narrow && document.body.classList.contains('hud-drawer-open')) setHudDrawer(false, false);
        applySideState();
        if (f && !followBottom) {
          if (keep) { restoreFeedAnchor(); holdFeedAnchor(); }
          else captureFeedAnchor();
        }
      });
    });

    // 快捷键
    document.addEventListener('keydown', (e) => {
      // Esc 只作用于当前最顶层的可见弹层，不穿透到下层
      if (e.key === 'Tab') {
        const top = topLayer();
        if (top && top.id === 'reqLayer') {
          const list = reqFocusables();
          if (list.length) {
            const first = list[0], last = list[list.length - 1];
            if (!top.contains(document.activeElement)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); return; }
            if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); return; }
            if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); return; }
          }
        }
      }
      if (e.key === 'Escape') {
        const top = topLayer();
        if (top) {
          if (top.id === 'reqLayer') {
            const req = state.reqQueue[0];
            if (req && req.kind === 'permission') { e.preventDefault(); answer(req, { decision: 'deny' }); }
            return;                         // 提问层不响应 Esc，也不影响下层
          }
          e.preventDefault();
          if (top.id === 'setLayer') closeSettings(); else top.hidden = true;
          return;
        }
      }
      // 弹层开着的时候，快捷键不能作用到被盖住的主界面（否则新建 / 搜索 / 选模型
      // 全都发生在博士看不见的地方）
      if (topLayer()) return;
      if (e.key === 'Escape' && document.body.classList.contains('hud-drawer-open')) {
        e.preventDefault(); setHudDrawer(false, true); return;
      }
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'f') { e.preventDefault(); toggleFps(); return; }
      if (e.ctrlKey && e.key === ',') { e.preventDefault(); openSettings(); return; }
      // 选模型 / 选部署区域是纯开关，不涉及输入，光标在输入框里也要能用 ——
      // 按钮上写着 Ctrl+M / Ctrl+O，而启动后焦点基本一直在输入框里，以前按了没反应
      if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'm') { e.preventDefault(); $('modelPop').hidden ? openModelPop() : closeModelPop(); return; }
      if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        if ($('zonePop').hidden) openZonePop(); else closeZonePop();
        return;
      }
      // 焦点在输入框 / 搜索框里时不抢键：以前的 Ctrl+N、F2 会把正在打的字截走
      const t = e.target;
      if (t && (t.isContentEditable || /^(input|textarea|select)$/i.test(t.tagName))) return;
      if (e.ctrlKey && e.key.toLowerCase() === 'n') { e.preventDefault(); startNew(); }
      if (e.ctrlKey && e.key.toLowerCase() === 'k') { e.preventDefault(); $('opSearch').focus(); $('opSearch').select(); }
      if (e.key === 'F2' && state.activeId) {
        const row = ensureOpRow(state.activeId);
        if (row) { e.preventDefault(); renameSession(state.activeId, row.t); }
      }
    });
    window.addEventListener('resize', () => { if (!$('modelPop').hidden) closeModelPop(); if (!$('zonePop').hidden) closeZonePop(); });
    window.addEventListener('beforeunload', () => { for (const s of state.cache.values()) persist(s, true); });
    applySideState();
    initLive();
    $('input').focus();
  }

  init().catch((e) => { console.error(e); document.body.insertAdjacentHTML('beforeend', '<pre style="position:fixed;bottom:0;left:0;color:#f66;z-index:999">' + esc(e.stack || e) + '</pre>'); });
})();
