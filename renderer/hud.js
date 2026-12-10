// PRTS 右栏（HUD）交互：让界面本体能点，而不是另做一层挂件。
//
// 原则：点下去必须有「游戏内」的回应 —— 卡片整块翻色、读数滚动、扫描线刷过、
// 一声很短的合成音效，选中态留在界面上。数据全部取自当前作战（active()），
// 不伪造新数字；没有数据的地方就老实说「本作战还没有消耗」。
//
// 暴露 window.PRTSHud：
//   init({ state, active, sound, onJumpFeed, fmtNum })   由 app.js 在 init 后调用
//   openCard(name)                                       供快捷键 / 外部调用
//   flash(cardName)                                      屏幕外闪一下某张卡
(function () {
  'use strict';

  const q = (s, r) => (r || document).querySelector(s);
  const qa = (s, r) => Array.from((r || document).querySelectorAll(s));

  let ST = null;         // app.js 的 state
  let ACTIVE = null;     // () => 当前会话
  let SND = () => {};
  let JUMP = () => {};   // 跳到对话区某条记录
  let FMT = (v) => String(v);
  let toast = () => {};

  // 子干员：数据由 app.js 从会话模型 s.items 里收集（Task/Agent 块），
  // 这里只负责把它变成右栏的一张卡。DOM 按 tool id 复用，流式期间只改文字。
  let UNITS = null;
  let unitSig = '';
  let unitSid = null;
  let unitRows = [];
  let unitOpen = false;      // 子干员卡默认收起，点标题原地展开
  const unitEls = new Map();

  const $ = (id) => document.getElementById(id);
  let drawer = null;     // 当前展开的抽屉
  const ESC = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const pad2 = (n) => (n < 10 ? '0' : '') + n;
  function durText(ms) {
    const t = Math.max(0, Math.floor((ms || 0) / 1000));
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
    return h ? h + ':' + pad2(m) + ':' + pad2(sec) : pad2(m) + ':' + pad2(sec);
  }
  const ST_TXT = { run: '运行中', wait: '待批准', ok: '完成', err: '失败', stale: '已中断' };

  // ---------------- 小工具 ----------------
  function tap(kind) { try { SND(kind || 'soft'); } catch { /* 没声卡 */ } }

  /** 数字滚动：从旧值滚到新值，700ms 三次缓出，和 FX.countTo 一样的观感 */
  function roll(el, to, fmt) {
    if (!el) return;
    fmt = fmt || FMT;
    const from = Number(el.dataset.v || 0);
    el.dataset.v = String(to);
    if (from === to) { el.textContent = fmt(to); return; }
    const t0 = performance.now(), dur = 620;
    const step = (now) => {
      const u = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - u, 3);
      el.textContent = fmt(from + (to - from) * e);
      if (u < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /** 卡片整块闪一下：给个明确的「我收到了」 */
  function pulse(card, cls) {
    if (!card) return;
    card.classList.remove('hud-pulse');
    void card.offsetWidth;
    card.classList.add('hud-pulse');
    if (cls) {
      card.classList.add(cls);
      setTimeout(() => card.classList.remove(cls), 900);
    }
    setTimeout(() => card.classList.remove('hud-pulse'), 700);
  }

  // ---------------- 抽屉 ----------------
  // 点卡片 → 卡片原位展开一块「详情面板」，再点收回。
  // 不是模态框：主界面照常可用，符合「游戏里点一下出个说明」的手感。
  function closeDrawer() {
    if (!drawer) return;
    const d = drawer;
    drawer = null;
    d.el.classList.remove('open');
    const card = d.card;
    if (card) card.classList.remove('hud-open');
    setTimeout(() => { if (d.el.parentElement) d.el.remove(); }, 200);
  }

  function openDrawer(card, name, html, refresh) {
    if (drawer && drawer.name === name) {
      // 已经在开了：普通点击收回；雷达这种「再来一次」则原地换新内容
      if (refresh) {
        drawer.el.innerHTML = html;
        // 换内容后高度可能变，把抽屉重新带进可视区
        const box = drawer.el.closest('.hud');
        if (box) {
          const r = drawer.el.getBoundingClientRect(), b = box.getBoundingClientRect();
          const over = r.bottom - (b.bottom - 12);
          if (over > 0) box.scrollTop += over;
        }
        return;
      }
      closeDrawer();
      return;
    }
    closeDrawer();
    const el = document.createElement('div');
    el.className = 'hud-drawer';
    el.dataset.card = name;
    el.innerHTML = html;
    card.appendChild(el);
    card.classList.add('hud-open');
    drawer = { el, card, name };
    requestAnimationFrame(() => {
      el.classList.add('open');
      // 舰桥 / 部署区域这些卡在右栏底部，展开后多半露在窗口外。
      // scrollIntoView 对「容器里滚」不够稳，这里自己算：只滚右栏，不动主对话区。
      const box = el.closest('.hud');
      if (box) {
        const r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
        const over = r.bottom - (b.bottom - 12);
        if (over > 0) box.scrollTop += over;
      }
    });
    tap('card');
  }

  // ---------------- 各张卡的详情 ----------------
  function s() { return ACTIVE ? ACTIVE() : null; }

  function cardSanity() {
    const cur = s() || {};
    const win = (ST && ST.config && ST.config.contextWindow) || 200000;
    // 和右栏一致：占用量取上一次请求的输入（含缓存读 / 写），不含输出；
    // 不做截断，超窗口就老实显示负数余量。
    const u = cur.usage || {};
    const used = u.ctxIn || u.context || 0;
    if (!used && (u.turns || 0) > 0) {
      return [
        '<div class="hd-head"><b>理智明细</b><small>SANITY</small><i class="hd-x" data-x>×</i></div>',
        '<div class="hd-kv"><span>上下文窗口</span><b>' + FMT(win) + ' tokens</b></div>',
        '<p class="hd-empty">这条作战是旧版本记的账，没有存下上下文占用，这里不敢报数。再跑一轮就会补上。</p>'
      ].join('');
    }
    const left = win - used;
    const pct = win ? Math.max(0, (left / win) * 100) : 0;
    const bars = 40;
    const filled = Math.round((pct / 100) * bars);
    let strip = '';
    for (let i = 0; i < bars; i++) strip += '<u class="' + (i < filled ? (pct < 15 ? 'c' : pct < 40 ? 'l' : 'f') : '') + '"></u>';
    return [
      '<div class="hd-head"><b>理智明细</b><small>SANITY</small><i class="hd-x" data-x>×</i></div>',
      '<div class="hd-kv"><span>上下文窗口</span><b>' + FMT(win) + ' tokens</b></div>',
      '<div class="hd-kv"><span>已占用</span><b class="' + (left < 0 ? 'bad' : '') + '">' + FMT(used) + '</b></div>',
      '<div class="hd-kv"><span>剩余</span><b class="' + (left <= 0 ? 'bad' : pct < 15 ? 'bad' : pct < 40 ? 'warn' : '') + '">' + (left < 0 ? '已超出 ' + FMT(-left) : FMT(left) + '（' + pct.toFixed(1) + '%）') + '</b></div>',
      '<div class="hd-strip">' + strip + '</div>',
      '<div class="hd-kv"><span>缓存读取 / 新写入</span><b>' + FMT(u.cacheRead || 0) + ' / ' + FMT(u.cacheCreate || 0) + '</b></div>',
      '<p class="hd-note">' + (left < 0
        ? '已占用超过上下文窗口，下一轮会触发自动压缩：较早的对话会被摘要替代，细节可能丢失。'
        : pct < 15
          ? '理智见底，下一条指令很可能触发自动压缩记忆。'
          : pct < 40
            ? '余量不多了，PRTS 会在耗尽前自动压缩记忆。'
            : '理智充足，可以放心继续下达指令。') + '</p>'
    ].join('');
  }

  function cardCost() {
    const cur = s() || {};
    const u = cur.usage || {};
    const totalIn = u.in || 0;
    const cr = u.cacheRead || 0;
    const cc = u.cacheCreate || 0;
    const plain = Math.max(0, totalIn - cr - cc);
    // 老会话没记过缓存字段：显示 —— ，不编一个 0% 出来
    const known = !!u.cacheTracked && totalIn > 0;
    const hit = known ? cr / totalIn : 0;
    const head = '<div class="hd-head"><b>缓存复用</b><small>CACHE</small><i class="hd-x" data-x>×</i></div>';
    if (!totalIn && !u.out && !u.turns) {
      return head + '<p class="hd-empty">本作战还没有产生流量。发条指令，这里就会开始记录。</p>';
    }
    const bars = 32;
    const n = known ? Math.round(hit * bars) : 0;
    let strip = '';
    for (let i = 0; i < bars; i++) strip += '<u class="' + (i < n ? 'f' : '') + '"></u>';
    const lv = !known ? '' : hit >= 0.6 ? 'cold' : hit >= 0.3 ? 'warm' : 'hot';
    const tag = !known
      ? '这条作战是旧版本记的账，没有缓存数据。之后再跑几轮就会有。'
      : hit >= 0.6 ? '命中率高 · 前面的上下文被复用了，每轮只读新增的部分。'
      : hit >= 0.3 ? '命中率中等 · 前缀有一部分在变。'
      : '命中率低 · 每轮都在重读大部分上下文。别频繁改系统提示词。';
    const rows = [
      ['缓存读取', FMT(cr) + '（复用）'],
      ['新写入缓存', FMT(cc)],
      ['未命中（全读）', FMT(plain)]
    ].map(([k, v]) => '<div class="hd-kv"><span>' + k + '</span><b>' + v + '</b></div>').join('');
    return head + [
      '<div class="hd-kv"><span>命中率</span><b class="' + lv + '">' + (known ? (hit * 100).toFixed(1) + '%' : '——') + '</b></div>',
      '<div class="hd-strip">' + strip + '</div>',
      rows,
      '<div class="hd-hr"></div>',
      '<div class="hd-kv"><span>累计输入</span><b>' + FMT(totalIn) + '</b></div>',
      '<div class="hd-kv"><span>累计输出</span><b>' + FMT(u.out || 0) + '</b></div>',
      '<div class="hd-kv"><span>回合数</span><b>' + (u.turns || 0) + '</b></div>',
      '<p class="hd-note">' + tag + '</p>'
    ].join('');
  }

  // 推演：不是转一圈就完事，要真的算点东西出来。
  // 依据全部来自当前作战的真实用量 —— 剩余上下文能撑几轮、按当前速率还能跑多久、
  // 缓存命中率是否健康、有没有正在进行的目标。算不出来就老实说算不出来。
  function forecast() {
    const cur = s() || {};
    const u = cur.usage || {};
    const win = Math.max(8000, (ST && ST.config && ST.config.contextWindow) || 200000);
    const used = u.ctxIn || u.context || 0;
    const left = win - used;
    const turns = u.turns || 0;
    const ctxKnown = used > 0 || !turns;
    const totalIn = u.in || 0;
    const known = !!u.cacheTracked && totalIn > 0;
    const hit = known ? (u.cacheRead || 0) / totalIn : 0;

    // 每轮增长：累计输入 / 回合数。首轮没有上下文，所以这个值偏保守 —— 但比不报好。
    const perTurn = turns > 0 ? Math.max(1, Math.round(totalIn / turns)) : 0;
    const afford = perTurn > 0 ? Math.floor(Math.max(0, left) / perTurn) : 0;

    // 节奏：拿这条作战里已经跑完的回合实际耗时平均
    const items = cur.items || [];
    const runs = items.filter((x) => x.kind === 'ai' && x.result && x.result.ms > 0);
    const avgMs = runs.length ? runs.reduce((a, b) => a + b.result.ms, 0) / runs.length : 0;

    // 增长曲线：接下来 1 / 3 / 5 / 10 轮之后还剩多少
    const curve = [];
    if (ctxKnown && perTurn > 0 && left > 0) {
      for (const k of [1, 3, 5, 10]) {
        const r = left - perTurn * k;
        curve.push([k, r > 0 ? Math.max(0, Math.min(1, r / win)) : 0, r > 0]);
      }
    }

    const rows = [];
    const cls = (r) => (r <= 0 ? 'bad' : r / win < 0.15 ? 'bad' : r / win < 0.4 ? 'warn' : '');
    if (ctxKnown) rows.push(['上下文余量', left < 0 ? '已超出 ' + FMT(-left) : FMT(left) + ' / ' + FMT(win), cls(left)]);
    else rows.push(['上下文余量', '旧作战未记录', '']);
    if (ctxKnown && perTurn > 0) {
      rows.push(['平均每轮增长', '≈ ' + FMT(perTurn), '']);
      rows.push(['还能撑', afford + ' 轮', afford <= 0 ? 'bad' : afford <= 3 ? 'warn' : '']);
      if (avgMs > 0 && afford > 0) {
        const ms = afford * avgMs;
        rows.push(['按这个节奏', ms < 60000 ? '不到 1 分钟' : ms < 3600000 ? '约 ' + Math.round(ms / 60000) + ' 分钟' : '约 ' + (ms / 3600000).toFixed(1) + ' 小时', '']);
      }
    } else if (ctxKnown) {
      rows.push(['平均每轮增长', '没有回合样本', '']);
    }
    rows.push(['缓存命中率', known ? (hit * 100).toFixed(1) + '%' : '——', !known ? '' : hit >= 0.6 ? 'ok' : hit >= 0.3 ? 'warn' : 'bad']);

    // 增长曲线画成四根柱子，比一行字直观
    let chart = '';
    if (curve.length) {
      chart = '<div class="hd-curve">' + curve.map(([k, r, ok]) =>
        '<div class="hd-col' + (ok ? '' : ' dead') + '"><i style="height:' + Math.max(3, Math.round(r * 100)) + '%"></i><span>+' + k + ' 轮</span></div>'
      ).join('') + '</div>';
    }

    // 结论：只讲最要紧的一件事，并给一个能立刻做的动作
    let verdict, act = '';
    if (!turns) verdict = '还没有跑过回合，推演没有样本。发一条指令，回来看这里。';
    else if (!ctxKnown) verdict = '这条作战是旧版本记的账，没有上下文占用数据，推演不出余量。再跑一轮就会补上。';
    else if (left <= 0) {
      verdict = '上下文已经超出窗口，下一轮会触发自动压缩，较早的对话会被摘要替代。';
      act = 'confine';
    } else if (afford <= 3) {
      verdict = '只剩 ' + afford + ' 轮左右的余量，逼近压缩线。长任务建议另开一条作战接着做。';
      act = 'new';
    } else if (known && hit < 0.3) {
      verdict = '缓存命中率只有 ' + (hit * 100).toFixed(0) + '%，大部分上下文每轮都在重读。别在中途改系统提示词或切换模型。';
    } else if (perTurn > 0) {
      verdict = '余量充足：按现在的节奏还能跑 ' + afford + ' 轮' + (avgMs > 0 ? '，约 ' + Math.max(1, Math.round((afford * avgMs) / 60000)) + ' 分钟' : '') + '。';
    } else {
      verdict = '余量充足，可以继续。';
    }

    const body = rows.map(([k, v, c]) => '<div class="hd-kv"><span>' + ESC(k) + '</span><b class="' + (c || '') + '">' + ESC(v) + '</b></div>').join('');
    const actBtn = act === 'new'
      ? '<div class="hd-act"><button type="button" class="hd-btn" data-act="new-op">新建作战继续</button></div>'
      : act === 'confine'
        ? '<div class="hd-act"><button type="button" class="hd-btn" data-act="new-op">另开作战</button></div>'
        : '';
    return [
      '<div class="hd-head"><b>推演结论</b><small>FORECAST</small><i class="hd-x" data-x>×</i></div>',
      body,
      chart,
      '<p class="hd-note">' + ESC(verdict) + '</p>',
      actBtn
    ].join('');
  }

  // 舰桥卡 = 推演 + 遥测读数，合成一块面板：只留一个标题和一个关闭，
  // 不然右栏底部一展开就是两个头、两个 ×，看着像两块错位叠在一起。
  function cardBridge() {
    const cur = s() || {};
    const win = Math.max(8000, (ST && ST.config && ST.config.contextWindow) || 200000);
    const u = cur.usage || {};
    const used = u.ctxIn || u.context || 0;
    const tele = [
      ['航行状态', ESC($('brNav') ? $('brNav').textContent : '航行中'), ''],
      ['天灾预警', ESC($('brCat') ? $('brCat').textContent : '无'), ''],
      ['源石浓度', ESC($('brOri') ? $('brOri').textContent : '0.00%'), ''],
      ['上下文占用', used ? FMT(used) + ' / ' + FMT(win) : '旧作战未记录', ''],
      ['作战代号', ESC(cur.code || 'OP-NEW'), '']
    ].map(([k, v, c]) => '<div class="hd-kv"><span>' + k + '</span><b class="' + c + '">' + v + '</b></div>').join('');
    return forecast(true) + '<div class="hd-hr"></div>' +
      '<div class="hd-sub"><b>舰桥遥测</b><small>TELEMETRY</small></div>' + tele +
      '<div class="hd-scan"><i></i><span>遥测每 2.6 秒刷新一次</span></div>';
  }

  function cardOperator() {
    const cur = s() || {};
    const u = cur.usage || {};
    const turns = u.turns || 0;
    const modelRaw = $('hudModel') ? $('hudModel').textContent : '模型：默认';
    const model = modelRaw.replace(/^模型：/, '');
    const status = $('hudStatus') ? $('hudStatus').textContent.trim() : '待命';
    const cls = $('opClass') ? $('opClass').textContent : '辅助';
    const elite = $('opElite') ? $('opElite').textContent : 'E0';
    const trust = $('opTrust') ? $('opTrust').textContent : '20%';
    // 潜能随累计输入增长：每 50 万 token 点一格，六格封顶
    const pot = Math.min(6, 1 + Math.floor((u.in || 0) / 500000));
    const durMs = cur.createdAt ? Math.max(0, Date.now() - cur.createdAt) : 0;
    const dur = Math.floor(durMs / 3600000) + ' 小时 ' + Math.floor((durMs % 3600000) / 60000) + ' 分';
    return [
      '<div class="hd-head"><b>干员档案</b><small>OPERATOR</small><i class="hd-x" data-x>×</i></div>',
      '<div class="hd-kv"><span>代号</span><b>PRTS</b></div>',
      '<div class="hd-kv"><span>内核</span><b>' + ESC(model) + '</b></div>',
      '<div class="hd-kv"><span>职业</span><b>' + ESC(cls) + ' · 六星</b></div>',
      '<div class="hd-kv"><span>精英化</span><b>' + ESC(elite) + '</b></div>',
      '<div class="hd-kv"><span>潜能</span><b>' + '◆'.repeat(pot) + '◇'.repeat(6 - pot) + '</b></div>',
      '<div class="hd-kv"><span>信赖</span><b>' + ESC(trust) + '</b></div>',
      '<div class="hd-hr"></div>',
      '<div class="hd-kv"><span>状态</span><b>' + ESC(status) + '</b></div>',
      '<div class="hd-kv"><span>本作战回合</span><b>' + turns + '</b></div>',
      '<div class="hd-kv"><span>作战时长</span><b>' + dur + '</b></div>',
      '<p class="hd-note">PRTS 是罗德岛的终端服务系统。职业按当前内核的家族归档，信赖随共同作战的回合增长（每轮 +2%，200% 封顶），潜能按累计处理量点亮。</p>'
    ].join('');
  }

  function cardSanction() {
    const cur = s() || {};
    const mode = (q('#permMode') && q('#permMode').value) || cur.permMode || 'default';
    const map = {
      default: ['三级审批', '每一次读写、每一条命令都要博士逐项批准。'],
      acceptEdits: ['二级审批', '文件编辑自动放行，其余操作仍需批准。'],
      bypassPermissions: ['一级自由裁量', 'PRTS 可自行执行全部操作。权限极宽，只在受控环境使用。'],
      plan: ['仅规划', '只做推演与规划，不执行任何操作。']
    };
    const [lv, note] = map[mode] || map.default;
    const locked = !!cur.sdkSessionId;
    // 许可等级可以直接在抽屉里切换：点一下就走设置里同一个 select，
    // 印章、说明、危险色一起跟着变。作战已锁定后不再允许提权。
    const opts = [
      ['default', 'Ⅲ', '三级审批'],
      ['acceptEdits', 'Ⅱ', '二级审批'],
      ['bypassPermissions', 'Ⅰ', '一级自由裁量'],
      ['plan', 'P', '仅规划']
    ];
    const chips = opts.map(([k, st, nm]) => (
      '<button type="button" class="hd-mode' + (k === mode ? ' on' : '') + (k === 'bypassPermissions' ? ' danger' : '') +
      '" data-act="san-set" data-mode="' + k + '"' + (locked ? ' disabled' : '') + '>' +
      '<b>' + st + '</b><span>' + nm + '</span></button>'
    )).join('');
    return [
      '<div class="hd-head"><b>作战许可</b><small>SANCTION</small><i class="hd-x" data-x>×</i></div>',
      '<div class="hd-kv"><span>许可等级</span><b class="' + (mode === 'bypassPermissions' ? 'bad' : '') + '">' + lv + '</b></div>',
      '<div class="hd-modes">' + chips + '</div>',
      '<div class="hd-kv"><span>作战编号</span><b>' + ESC(cur.code || 'OP-NEW') + '</b></div>',
      '<div class="hd-kv"><span>部署区域</span><b>' + (locked ? '已锁定' : '可更换') + '</b></div>',
      '<div class="hd-kv"><span>规章状态</span><b class="' + (locked ? 'ok' : '') + '">' + (locked ? '生效中' : '待命') + '</b></div>',
      '<p class="hd-note">' + ESC(locked ? '作战已开始，许可等级随部署锁定，下一次作战可重新申请。' : note) + '</p>'
    ].join('');
  }

  function cardTodos() {
    const cur = s() || {};
    const ts = cur.todos || [];
    if (!ts.length) {
      return [
        '<div class="hd-head"><b>任务目标</b><small>OBJECTIVES</small><i class="hd-x" data-x>×</i></div>',
        '<p class="hd-empty">PRTS 规划多步任务时，目标会列在这里。你可以点其中一条，跳到对应的对话位置。</p>'
      ].join('');
    }
    const done = ts.filter((t) => t.status === 'completed').length;
    const rows = ts.map((t, i) => {
      const st = t.status || 'pending';
      const label = st === 'in_progress' && t.activeForm ? t.activeForm : t.content;
      return '<li class="hd-todo ' + st + '"><i>' + String(i + 1).padStart(2, '0') + '</i><span>' + ESC(label) + '</span></li>';
    }).join('');
    return [
      '<div class="hd-head"><b>任务目标</b><small>' + done + ' / ' + ts.length + '</small><i class="hd-x" data-x>×</i></div>',
      '<ul class="hd-todos">' + rows + '</ul>'
    ].join('');
  }

  function cardZone() {
    const cur = s() || {};
    const cwd = cur.cwd || '';
    return [
      '<div class="hd-head"><b>部署区域</b><small>WORKING FOLDER</small><i class="hd-x" data-x>×</i></div>',
      '<div class="hd-path">' + (cwd ? ESC(cwd) : '未选择') + '</div>',
      '<p class="hd-note">' + (cur.sdkSessionId
        ? '作战已开始，部署区域已锁定。新建作战可更换。'
        : 'PRTS 只在这个文件夹内读写。') + '</p>',
      '<div class="hd-act"><button type="button" class="hd-btn" data-act="zone-open">打开文件夹</button>' +
        (cur.sdkSessionId ? '' : '<button type="button" class="hd-btn ghost" data-act="zone-pick">更换</button>') + '</div>'
    ].join('');
  }

  // ---------------- 子干员：右栏卡片 ----------------
  // 一行一个子代理；点卡片开抽屉看最近几次调用。运行中的耗时由 tickUnits
  // 每秒只改一次文字，不重建 DOM。
  function buildUnitRow() {
    const el = document.createElement('li');
    el.className = 'unit-row';
    el.innerHTML =
      '<i class="u-no"></i><div class="u-main">' +
        '<div class="u-top"><b class="u-name"></b><span class="u-st"><i></i><span></span><em class="u-td"></em></span></div>' +
        '<div class="u-sub"><span class="u-type"></span><span class="u-meta"><b>0</b> 次 · <span class="u-dur">—</span></span></div>' +
        '<div class="u-act"><i class="u-tag"></i><span></span></div>' +
      '</div>';
    return {
      el,
      no: el.querySelector('.u-no'),
      name: el.querySelector('.u-name'),
      st: el.querySelector('.u-st'),
      stTxt: el.querySelector('.u-st span'),
      td: el.querySelector('.u-td'),
      type: el.querySelector('.u-type'),
      count: el.querySelector('.u-meta b'),
      dur: el.querySelector('.u-dur'),
      tag: el.querySelector('.u-tag'),
      act: el.querySelector('.u-act span')
    };
  }

  function setText(el, v) {
    const t = String(v == null ? '' : v);
    if (el && el.textContent !== t) el.textContent = t;
  }

  function updateUnitRow(e, r, i) {
    setText(e.no, pad2(i + 1));
    setText(e.name, r.name);
    e.name.title = r.name || '';
    const cls = 'u-st ' + r.st;
    if (e.st.className !== cls) e.st.className = cls;
    setText(e.stTxt, ST_TXT[r.st] || r.st);
    setText(e.type, r.type || '子干员');
    setText(e.count, r.count);
    setText(e.tag, r.lastTag || 'UNIT');
    setText(e.act, r.lastSum || (r.count ? '执行中' : '等待指派'));
    e.el.dataset.unit = r.id;
    const dur = r.st === 'run' || r.st === 'wait'
      ? durText(Date.now() - (r.t0 || Date.now()))
      : r.t0 && r.t1 ? durText(r.t1 - r.t0) : '—';
    setText(e.dur, dur);
    setText(e.td, dur);
  }

  function updateUnitMeta(rows) {
    const c = $('unitCount'), bar = $('unitBar'), sum = $('unitSum');
    if (!c) return;
    const run = rows.filter((r) => r.st === 'run' || r.st === 'wait').length;
    const done = rows.filter((r) => r.st === 'ok').length;
    const bad = rows.filter((r) => r.st === 'err' || r.st === 'stale').length;
    const txt = !rows.length ? '0 名'
      : run ? '运行 ' + run + ' / 共 ' + rows.length
      : '完成 ' + done + ' / 共 ' + rows.length + (bad ? ' · ' + bad + ' 中断' : '');
    c.textContent = txt;
    if (sum) setText(sum, rows.length ? txt : '');
    if (bar) bar.style.transform = 'scaleX(' + (rows.length ? done / rows.length : 0) + ')';
  }

  // 收起 / 展开：收着时留标题 + 最多三条紧凑行 + 进度条，点标题切换（点某条子干员才开抽屉）
  function toggleUnitCard(card) {
    unitOpen = !card.classList.contains('unit-open');
    card.classList.toggle('unit-open', unitOpen);
    card.setAttribute('aria-expanded', unitOpen ? 'true' : 'false');
    if (unitOpen) pulse(card);
  }

  function cardUnits() {
    if (!unitRows.length) {
      return [
        '<div class="hd-head"><b>子干员</b><small>SUB-AGENTS</small><i class="hd-x" data-x>×</i></div>',
        '<p class="hd-empty">本作战还没有派遣子干员。PRTS 并行调查时会在这里列出。</p>'
      ].join('');
    }
    const secs = unitRows.map((r) => {
      const calls = (r.calls || []).map((c) => {
        const m = UNITS && UNITS.meta ? UNITS.meta(c.name, c.input) : { tag: 'TOOL', label: c.name, sum: '' };
        return '<button type="button" class="hd-call ' + (c.status || 'run') + '" data-jump="' + ESC(c.id) + '">' +
          '<i>' + ESC(m.tag) + '</i><span>' + ESC(m.label) + '</span>' +
          '<em>' + ESC(m.sum || '') + '</em><b></b></button>';
      }).join('');
      const dur = r.st === 'run' || r.st === 'wait'
        ? durText(Date.now() - (r.t0 || Date.now()))
        : r.t0 && r.t1 ? durText(r.t1 - r.t0) : '—';
      return '<section class="hd-unit" data-unit="' + ESC(r.id) + '">' +
        '<div class="hd-unit-h"><i class="u-no">' + pad2(r.no) + '</i>' +
        '<b data-jump="' + ESC(r.id) + '">' + ESC(r.name) + '</b>' +
        '<small>' + ESC(r.type || 'UNIT') + '</small></div>' +
        '<div class="hd-kv"><span>状态</span><b class="' + (r.st === 'ok' ? 'ok' : (r.st === 'err' || r.st === 'wait') ? 'bad' : '') + '">' +
        (ST_TXT[r.st] || r.st) + ' · ' + r.count + ' 次调用' + (r.errs ? ' · ' + r.errs + ' 次失败' : '') + '</b></div>' +
        '<div class="hd-kv"><span>耗时</span><b class="hd-dur">' + dur + '</b></div>' +
        (calls ? '<div class="hd-calls">' + calls + '</div>'
          : '<p class="hd-note">' + (r.legacy ? '旧版本记录没有保存子干员的工具调用明细。' : '子干员还没有发起工具调用。') + '</p>') +
        '</section>';
    }).join('');
    return '<div class="hd-head"><b>子干员调度</b><small>' + unitRows.length + ' UNIT</small><i class="hd-x" data-x>×</i></div>' +
      '<div class="hd-units">' + secs + '</div>' +
      '<p class="hd-note">点击调用行可跳回对话中的对应位置。</p>';
  }

  function syncUnits() {
    if (!UNITS || !UNITS.rows) return;
    const cur = s();
    const rows = cur ? (UNITS.rows(cur) || []) : [];
    const sid = cur ? cur.id : '';
    if (unitSid !== sid) {
      unitSid = sid;
      unitOpen = false;   // 换作战回到收起态
      const uc = $('unitCard');
      if (uc) uc.classList.remove('unit-open');
      if (drawer && drawer.name === 'units') closeDrawer();
    }
    const sig = rows.map((r) => [r.id, r.st, r.name, r.type, r.count, r.errs,
      (r.calls || []).length, r.lastTag, r.lastSum].join('~')).join('|');
    if (sig === unitSig) { tickUnits(); return; }
    unitSig = sig;
    unitRows = rows;
    const card = $('unitCard'), list = $('unitList');
    if (!card || !list) return;
    card.hidden = rows.length === 0;
    card.classList.toggle('unit-open', unitOpen);
    const alive = new Set();
    const frag = document.createDocumentFragment();
    rows.forEach((r, i) => {
      alive.add(r.id);
      let e = unitEls.get(r.id);
      if (!e) { e = buildUnitRow(); unitEls.set(r.id, e); }
      updateUnitRow(e, r, i);
      frag.appendChild(e.el);
    });
    for (const id of [...unitEls.keys()]) if (!alive.has(id)) unitEls.delete(id);
    list.replaceChildren(frag);
    updateUnitMeta(rows);
    if (drawer && drawer.name === 'units') {
      const box = drawer.el.closest('.hud');
      const top = box ? box.scrollTop : 0;
      drawer.el.innerHTML = cardUnits();
      if (box) box.scrollTop = top;
    }
  }

  function tickUnits() {
    const now = Date.now();
    for (const r of unitRows) {
      const e = unitEls.get(r.id);
      if (e && (r.st === 'run' || r.st === 'wait')) {
        const d = durText(now - (r.t0 || now));
        setText(e.dur, d);
        setText(e.td, d);
      }
    }
    if (drawer && drawer.name === 'units') {
      qa('.hd-unit', drawer.el).forEach((sec) => {
        const r = unitRows.find((x) => x.id === sec.dataset.unit);
        if (!r || (r.st !== 'run' && r.st !== 'wait')) return;
        const d = sec.querySelector('.hd-dur');
        if (d) setText(d, durText(now - (r.t0 || now)));
      });
    }
  }

  const CARDS = [
    { sel: '.hud-card.operator', name: 'operator', title: '干员档案', build: cardOperator },
    { sel: '.hud-card.sanity-card', name: 'sanity', title: '理智明细', build: cardSanity },
    { sel: '.hud-card.cost-card', name: 'cost', title: '缓存命中', build: cardCost },
    { sel: '.hud-card.bridge-card', name: 'bridge', title: '舰桥遥测', build: cardBridge },
    { sel: '.hud-card.todo-card', name: 'todos', title: '任务目标', build: cardTodos },
    { sel: '.hud-card.unit-card', name: 'units', title: '子干员', build: cardUnits },
    { sel: '.hud-card.zone-card', name: 'zone', title: '部署区域', build: cardZone },
    { sel: '.hud-card.sanction-card', name: 'sanction', title: '作战许可', build: cardSanction }
  ];

  function openCard(name, refresh) {
    const cfg = CARDS.find((c) => c.name === name);
    if (!cfg) return;
    const card = q(cfg.sel);
    if (!card) return;
    pulse(card);
    openDrawer(card, cfg.name, cfg.build(), refresh);
  }

  // ---------------- 直接反馈（不展开抽屉的那些） ----------------
  // 理智数字：点一下「补充」，把它顶回去做一次演出（不写真实数据）
  function sanityRefill(el) {
    const san = q('.sanity');
    if (!san) return;
    pulse(san.closest('.hud-card'));
    tap('refill');
    san.classList.remove('hud-flash');
    void san.offsetWidth;
    san.classList.add('hud-flash');
    setTimeout(() => san.classList.remove('hud-flash'), 1400);
    // 数字先往下掉一点再回到当前值：像「补给已注入」的读数回弹
    const now = $('sanNow');
    if (now) {
      const real = Number(now.dataset.v || now.textContent) || 0;
      roll(now, Math.max(0, real - 18), (v) => String(Math.round(v)));
      setTimeout(() => roll(now, real), 380);
    }
  }

  // 雷达：旋转一圈 + 扫描音
  // 雷达：转两圈，并且把推演结果摊开 —— 光转不给东西等于什么都没做
  function radarSweep() {
    const r = q('.br-radar');
    if (!r) {
      openCard('bridge');
      return;
    }
    r.classList.remove('hud-sweep');
    void r.offsetWidth;
    r.classList.add('hud-sweep');
    setTimeout(() => r.classList.remove('hud-sweep'), 1700);
    const t = q('.br-radar-t');
    if (t) { t.textContent = '推演中'; setTimeout(() => { t.textContent = '推演'; }, 1600); }
    openCard('bridge', true);
  }

  // 源石浓度：读数重新跳一次，条子抖一下
  function oriPulse() {
    const b = $('brOri');
    if (!b) return;
    const card = b.closest('.hud-card');
    pulse(card);
    tap('soft');
    b.classList.remove('hud-spike');
    void b.offsetWidth;
    b.classList.add('hud-spike');
    setTimeout(() => b.classList.remove('hud-spike'), 900);
  }

  // 天灾预警：点一下做一次「警戒」演出
  function calamity() {
    const c = $('brCat');
    if (!c) return;
    const card = c.closest('.hud-card');
    pulse(card);
    tap('alarm');
    c.classList.add('hud-alert');
    const old = c.textContent;
    c.textContent = '扫描中';
    setTimeout(() => { c.textContent = old; c.classList.remove('hud-alert'); }, 1500);
  }

  // ---------------- 事件绑定 ----------------
  function bind() {
    // 用 mousedown 捕获一次统一处理，避免和 app.js 里已有的点击处理打架
    document.addEventListener('click', (e) => {
      const t = e.target;
      if (!t || !t.closest) return;

      // 抽屉内部的按钮 / 关闭
      const dr = t.closest('.hud-drawer');
      if (dr) {
        if (t.closest('[data-x]')) { e.stopPropagation(); closeDrawer(); tap('soft'); return; }
        const j = t.closest('[data-jump]');
        if (j) {
          e.stopPropagation();
          tap('soft');
          try { JUMP(j.dataset.jump); } catch { /* 节点已经被窗口化收掉 */ }
          return;
        }
        const act = t.closest('[data-act]');
        if (act) {
          e.stopPropagation();
          const a = act.dataset.act;
          if (a === 'zone-open') { const b = $('zoneOpen'); if (b) b.click(); }
          if (a === 'zone-pick') { const b = $('zonePick'); if (b) b.click(); }
          if (a === 'new-op') { closeDrawer(); const b = $('newOp'); if (b) b.click(); }
          if (a === 'san-set') {
            // 走设置里同一个 select：值、持久化、危险色都由它统一处理
            const sel = q('#permMode');
            if (sel && !act.disabled) {
              sel.value = act.dataset.mode;
              sel.dispatchEvent(new Event('change', { bubbles: true }));
              openCard('sanction', true);
            }
          }
          return;
        }
        const item = t.closest('.hd-todo');
        if (item) { e.stopPropagation(); tap('soft'); item.classList.toggle('on'); return; }
        return; // 抽屉里的空白不往下传，否则会立刻收回
      }

      // 卡片本体：整块可点
      for (const cfg of CARDS) {
        const card = t.closest(cfg.sel);
        if (!card) continue;
        // 卡片里的真实按钮交给它们自己（更换 / 打开 / 日志开关）
        if (t.closest('button') && !t.closest('.sanity-num') && !t.closest('.br-radar')) {
          // 部署区域的两个按钮不拦
          if (t.id === 'zonePick' || t.id === 'zoneOpen' || t.closest('#logToggle')) { return; }
        }
        // 示波器自己管点击（切通道），不展开干员档案
        if (t.closest('.op-wave')) { return; }
        // 子干员卡：默认收起，点标题原地展开；展开后点某一条子干员才开抽屉
        if (cfg.name === 'units') {
          if (t.closest('.unit-row') && card.classList.contains('unit-open')) {
            e.stopPropagation();
            openCard('units');
            return;
          }
          e.stopPropagation();
          tap('soft');
          toggleUnitCard(card);
          return;
        }
        // 理智 / 雷达 / 浓度这些细部优先
        if (t.closest('#sanNow')) { e.stopPropagation(); sanityRefill(t); return; }
        if (t.closest('.br-radar')) { e.stopPropagation(); radarSweep(); return; }
        if (t.closest('#brOri') || t.closest('.br-bar')) { e.stopPropagation(); oriPulse(); return; }
        if (t.closest('#brCat')) { e.stopPropagation(); calamity(); return; }
        e.stopPropagation();
        openCard(cfg.name);
        return;
      }
    }, true);

    // 点别处收回抽屉（点卡片自己由上面的分支处理）
    document.addEventListener('mousedown', (e) => {
      if (!drawer) return;
      if (e.target.closest('.hud-drawer') || e.target.closest('.hud-open')) return;
      closeDrawer();
    }, true);

    // 键盘：Esc 收回
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !drawer) return;
      // 设置 / 权限弹层盖在抽屉上面时，Esc 归它们处理。
      // 以前这里不看那一层，一次 Esc 会把抽屉和设置一起关掉（权限申请还会被当成驳回）
      const setLayer = document.getElementById('setLayer');
      const reqLayer = document.getElementById('reqLayer');
      if ((setLayer && !setLayer.hidden) || (reqLayer && !reqLayer.hidden)) return;
      closeDrawer();
      e.preventDefault();
      e.stopPropagation();
    });
  }

  // ---------------- 外壳 ----------------
  // 给每张卡加上可点的视觉标记（角上的小箭头 + 悬停高亮）
  function markCards() {
    for (const cfg of CARDS) {
      const card = q(cfg.sel);
      if (!card || card.dataset.hudReady) continue;
      card.dataset.hudReady = '1';
      card.classList.add('hud-live');
      card.setAttribute('tabindex', '0');
      card.setAttribute('role', 'button');
      card.setAttribute('aria-expanded', 'false');
      card.title = (card.title ? card.title + ' · ' : '') + '点击查看' + cfg.title;
      if (!card.querySelector('.hud-more')) {
        const i = document.createElement('i');
        i.className = 'hud-more';
        i.setAttribute('aria-hidden', 'true');
        i.textContent = '▸';
        card.appendChild(i);
      }
    }
  }

  // 第一次打开时给右栏一次「扫过去」的高亮，告诉博士这些都能点。
  // 只做一次（localStorage 记着），之后不再打扰。
  const HINT_KEY = 'prts.hudHintSeen';
  function hintOnce() {
    try { if (localStorage.getItem(HINT_KEY)) return; } catch { return; }
    const cards = qa('.hud-card.hud-live');
    if (!cards.length) return;
    cards.forEach((c, i) => setTimeout(() => {
      c.classList.add('hud-hint');
      setTimeout(() => c.classList.remove('hud-hint'), 620);
    }, 300 + i * 110));
    setTimeout(() => { try { localStorage.setItem(HINT_KEY, '1'); } catch { /* ignore */ } }, 300 + cards.length * 110 + 700);
  }

  function init(cfg) {
    ST = cfg.state;
    ACTIVE = cfg.active;
    SND = cfg.sound || SND;
    FMT = cfg.fmtNum || FMT;
    JUMP = cfg.onJumpFeed || JUMP;
    toast = cfg.toast || toast;
    UNITS = cfg.units || null;
    markCards();
    bind();
    syncUnits();
    setTimeout(hintOnce, 2200);
  }

  /** 外部（快捷键 / 其他模块）用：闪一下某张卡 */
  function flash(name) {
    const cfg = CARDS.find((c) => c.name === name);
    const card = cfg && q(cfg.sel);
    if (card) { pulse(card); tap('soft'); }
  }

  window.PRTSHud = { init, openCard, flash, close: closeDrawer, syncUnits, tickUnits, cards: () => CARDS.map((c) => c.name) };
})();
