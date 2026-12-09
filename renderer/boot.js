// PRTS 开机序列：系统重构（满屏代码）→ 冻结 → 破碎成粒子 → 聚合成罗德岛标志 → 欢迎 → 闸门开场
(function () {
  'use strict';
  const AMBER = [240, 161, 42], CYAN = [141, 185, 201], BONE = [241, 239, 233];
  const MONO = '"Cascadia Code","Cascadia Mono","JetBrains Mono",Consolas,monospace';
  const rnd = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[(Math.random() * arr.length) | 0];
  const hex = (n) => Math.floor(Math.random() * 16 ** n).toString(16).toUpperCase().padStart(n, '0');
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

  // ================= 代码生成器（PRTS 题材） =================
  const MODS = ['PRTS CORE', 'NEURAL LINK', 'ORIGINIUM ARTS', 'ORIPATHY MONITOR', 'CATASTROPHE RADAR', 'INFRASTRUCTURE', 'OPERATOR ARCHIVE', 'MEDICAL DEPT', 'LOGISTICS', 'TACTICAL KERNEL', 'RECRUITMENT', 'SANITY GRID', 'HULL CONTROL', 'LUNGMEN UPLINK', 'ENGINEERING', 'INTEL ARCHIVE'];
  const PKG = ['prts', 'operators', 'medical', 'infrastructure', 'originium', 'catastrophe', 'tactics', 'logistics', 'archive', 'hull'];
  const OPS = ['Amiya', "Kal'tsit", 'Closure', 'Exusiai', 'Texas', 'SilverAsh', 'Saria', 'Eyjafjalla', 'Skadi', 'Ch\'en', 'Hoshiguma', 'Ifrit', 'Mostima', 'Surtr', 'Mudrock', 'Ptilopsis', 'Shining', 'Nightingale', 'Kroos', 'Lappland', 'Siege', 'Thorns', 'Blaze', 'Gavial', 'Warfarin', 'Silence'];
  const CODES = ['R001', 'R002', 'LM-07', 'RI-13', 'KZ-02', 'LT-05', 'AA-19', 'SR-11'];
  const REGIONS = ['Lungmen', 'Chernobog', 'Kazimierz', 'Laterano', 'Siracusa', 'Victoria', 'Yan', 'Columbia', 'Ursus', 'Sargon', 'Iberia', 'Kjerag', 'Leithanien', 'Minos', 'Rim Billiton'];
  const ROOMS = ['controlCenter', 'tradingPost', 'factory', 'powerPlant', 'dormitory', 'receptionRoom', 'office', 'workshop', 'trainingRoom'];
  const FNS = ['rebuildNeuralLink', 'calibrateOriginiumArts', 'syncOperatorArchive', 'restoreSanityGrid', 'recompileTacticalKernel', 'mountMedicalDept', 'scanOripathy', 'forecastCatastrophe', 'rebootInfrastructure', 'reindexOperationLog', 'sealContaminatedDeck', 'deploySquad', 'settleTradingPost', 'decryptIntelArchive', 'patchHullSegment', 'wakeControlCenter'];
  const CN = ['PRTS：重建神经网络第 ' + 0 + ' 层', '检测感染者矿石病指数', '预测天灾移动路径', '同步干员档案与信赖度', '结算贸易站订单（龙门币）', '校准源石技艺适配层', '恢复博士的理智上限', '封锁受污染舱段', '唤醒控制中枢', '重新编译战术决策内核', '挂载医疗部病历库', '更新公开招募标签池', '修补舰体外壳装甲', '解密罗德岛机密档案', '校验凯尔希医生的访问权限', '重新排列作战记录索引'];
  const cn = () => pick(CN).replace(/第 0 层/, '第 ' + ((Math.random() * 12) | 1) + ' 层');
  const v = () => pick(['crew', 'squad', 'sector', 'deck', 'shard', 'node', 'link', 'report', 'ledger', 'ward']) + '_' + hex(2).toLowerCase();
  const LINES = [
    () => 'const ' + v() + ' = await operators.recall("' + pick(CODES) + '", { elite: ' + ((Math.random() * 3) | 0) + ', trust: ' + (50 + ((Math.random() * 150) | 0)) + ' });',
    () => 'const doctor = await prts.authenticate("Doctor", { clearance: "S" });',
    () => 'if (oripathy.scan(' + v() + ').infection > ' + rnd(0.05, 0.4).toFixed(2) + ') quarantine.seal("Deck-' + ((Math.random() * 20) | 1) + '");',
    () => 'catastrophe.forecast("' + pick(REGIONS) + '", { radius_km: ' + (40 + ((Math.random() * 200) | 0)) + ', window_h: ' + (6 + ((Math.random() * 66) | 0)) + ' });',
    () => 'sanity.restore(doctor, { amount: ' + (60 + ((Math.random() * 80) | 0)) + ', source: "' + pick(['Originite Prime', 'Sanity Potion', 'Natural']) + '" });',
    () => 'base.' + pick(ROOMS) + '.assign(["' + pick(OPS) + '", "' + pick(OPS) + '", "' + pick(OPS) + '"]);',
    () => 'recruit.slot(' + ((Math.random() * 4) | 1) + ').tags(["' + pick(['Top Operator', 'Senior Operator', 'Healing', 'DPS', 'Defense', 'Crowd-Control', 'Support']) + '", "' + pick(['Ranged', 'Melee', 'Fast-Redeploy', 'Shift', 'Nuker']) + '"]);',
    () => 'lmd.ledger += await tradingPost.settle(orders, { rate: ' + rnd(0.9, 1.6).toFixed(2) + ' });',
    () => 'rhodes.hull.integrity = await engineering.patch("Bow-' + String((Math.random() * 99) | 0).padStart(2, '0') + '");',
    () => 'prts.log("' + pick(['博士已接入终端', '神经链路稳定', '本舰航行正常', '医疗部待命', '基建产出已收取', '作战记录已归档']) + '");',
    () => 'if (reunion.detect(' + pick(REGIONS).toLowerCase().replace(/\s/g, '') + '.outskirts)) alert.raise("整合运动活动迹象", { level: ' + ((Math.random() * 3) | 1) + ' });',
    () => 'const op = squad.deploy("' + pick(OPS) + '", { tile: [' + ((Math.random() * 9) | 0) + ', ' + ((Math.random() * 6) | 0) + '], cost: ' + (8 + ((Math.random() * 20) | 0)) + ' });',
    () => 'dorm.mood.recover(operators.filter((o) => o.morale < ' + ((Math.random() * 12) | 0) + '));',
    () => 'assert(originium.crystal.density < ' + rnd(0.01, 0.05).toFixed(3) + ', "源石结晶浓度超标");',
    () => 'neural.layer(' + ((Math.random() * 12) | 0) + ').weights.load("/prts/kernel/' + hex(4).toLowerCase() + '.bin");',
    () => 'medical.ward(' + ((Math.random() * 9) | 1) + ').attending = "' + pick(["Kal'tsit", 'Ptilopsis', 'Shining', 'Nightingale', 'Warfarin', 'Silence']) + '";',
    () => 'archive.decrypt("' + pick(['Babel', 'Chernobog Incident', 'Originium Research', 'Project ' + hex(3)]) + '", { key: 0x' + hex(8) + ' });',
    () => 'tactics.simulate(stage("' + pick(['1-7', '4-4', '6-16', 'H8-4', 'CE-5', 'LS-5', 'AP-5', 'Annihilation']) + '"), { squad, retries: ' + ((Math.random() * 5) | 0) + ' });'
  ];
  function codeBlock() {
    const L = [];
    L.push('// ' + cn());
    if (Math.random() < 0.35) L.push('import { ' + pick(PKG) + ', ' + pick(PKG) + ' } from "@rhodes/' + pick(PKG) + '";');
    L.push('export async function ' + pick(FNS) + hex(1) + '(' + v() + ', opts = {}) {');
    const n = 3 + ((Math.random() * 6) | 0);
    for (let i = 0; i < n; i++) {
      const r = Math.random();
      if (r < 0.12) { L.push('  for (const o of operators.onDuty()) {'); L.push('    ' + pick(LINES)()); L.push('  }'); }
      else if (r < 0.2) L.push('  // ' + cn());
      else L.push('  ' + pick(LINES)());
    }
    L.push('  return prts.commit(' + pick(['"' + pick(PKG) + '"', 'opts', 'doctor']) + ');');
    L.push('}');
    L.push('');
    return L;
  }
  // 缓存：每行的着色片段、每个片段的宽度（避免每帧重复正则与 measureText）
  const tokCache = new Map(), wCache = new Map();
  function tokensCached(line) {
    let t = tokCache.get(line);
    if (!t) { t = tokens(line); if (tokCache.size > 4000) tokCache.clear(); tokCache.set(line, t); }
    return t;
  }
  function widthOf(g, s) {
    let w = wCache.get(s);
    if (w === undefined) { w = g.measureText(s).width; if (wCache.size > 8000) wCache.clear(); wCache.set(s, w); }
    return w;
  }
  const KW = /\b(import|from|export|async|function|await|const|let|new|if|for|return|assert)\b/g;
  function tokens(line) {
    // 返回 [text, color] 片段
    if (/^\s*\/\//.test(line)) return [[line, '#5f5e58']];
    const out = [];
    const re = /("[^"]*")|(\b0x[0-9A-F]+\b|\b\d+(\.\d+)?\b)|(\b(?:import|from|export|async|function|await|const|let|new|if|for|of|return|assert)\b)|(\b(?:prts|doctor|operators|squad|rhodes)\b)/g;
    let last = 0, m;
    while ((m = re.exec(line))) {
      if (m.index > last) out.push([line.slice(last, m.index), '#a9a79f']);
      out.push([m[0], m[1] ? '#9bcf7e' : m[2] ? '#a9d3e0' : m[4] ? '#e7a35b' : '#f0a12a']);
      last = re.lastIndex;
    }
    if (last < line.length) out.push([line.slice(last), '#a9a79f']);
    return out;
  }

  // ================= 标志目标点 =================
  function drawFallbackLogo(g, S) {
    // 内置近似标志：罗德岛菱形徽记 + 字样（放入 assets/logo.png 即可替换为原版）
    const c = S / 2;
    g.save();
    g.translate(c, c * 0.86);
    g.strokeStyle = '#fff'; g.fillStyle = '#fff';
    g.lineJoin = 'miter';
    const dia = (r, w) => { g.lineWidth = w; g.beginPath(); g.moveTo(0, -r); g.lineTo(r, 0); g.lineTo(0, r); g.lineTo(-r, 0); g.closePath(); g.stroke(); };
    dia(S * 0.33, S * 0.018);
    dia(S * 0.23, S * 0.03);
    g.beginPath(); g.moveTo(0, -S * 0.1); g.lineTo(S * 0.1, 0); g.lineTo(0, S * 0.1); g.lineTo(-S * 0.1, 0); g.closePath(); g.fill();
    g.lineWidth = S * 0.012;
    for (const [x1, y1, x2, y2] of [[0, -S * 0.42, 0, -S * 0.35], [0, S * 0.35, 0, S * 0.42], [-S * 0.42, 0, -S * 0.35, 0], [S * 0.35, 0, S * 0.42, 0]]) { g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); }
    g.restore();
    g.fillStyle = '#fff';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '700 ' + Math.round(S * 0.075) + 'px Bahnschrift, "Arial Narrow", sans-serif';
    spaced(g, 'RHODES ISLAND', c, S * 0.9, S * 0.03);
  }
  function spaced(g, text, cx, y, sp) {
    const chars = [...text];
    const widths = chars.map((ch) => g.measureText(ch).width);
    const total = widths.reduce((a, b) => a + b, 0) + sp * (chars.length - 1);
    let x = cx - total / 2;
    g.textAlign = 'left';
    chars.forEach((ch, i) => { g.fillText(ch, x, y); x += widths[i] + sp; });
  }
  function loadLogo() {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = window.PRTS_LOGO_URL || ('assets/logo.png?t=' + Date.now());
    });
  }
  /** 采样标志像素 → 目标点（以画面中心为原点） */
  function logoTargets(img, S, step) {
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d', { willReadFrequently: true });
    if (img) {
      const r = Math.min(S / img.width, S / img.height) * 0.92;
      const w = img.width * r, h = img.height * r;
      g.drawImage(img, (S - w) / 2, (S - h) / 2, w, h);
    } else drawFallbackLogo(g, S);
    const d = g.getImageData(0, 0, S, S).data;
    // 判断背景：PNG 透明用 alpha；不透明图片用与角落颜色的差异
    const cr = d[0], cg = d[1], cb = d[2], ca = d[3];
    const pts = [];
    for (let y = 0; y < S; y += step) for (let x = 0; x < S; x += step) {
      const i = (y * S + x) * 4, a = d[i + 3];
      if (a < 90) continue;
      if (ca > 200 && Math.abs(d[i] - cr) + Math.abs(d[i + 1] - cg) + Math.abs(d[i + 2] - cb) < 60) continue;
      let pr = d[i], pg = d[i + 1], pb = d[i + 2];
      if (pr + pg + pb < 180) { pr = 233; pg = 231; pb = 225; }      // 深色笔画在暗背景上改成骨白
      pts.push({ x: x - S / 2, y: y - S / 2, r: pr, g: pg, b: pb, fromImg: !!img });
    }
    return { pts, canvas: c };
  }

  // ================= 时间轴（毫秒） =================
  // 所有动画都由「距开机的时间」直接算出，不按帧累加：掉帧不会变慢，高刷屏也不会变快
  // rebuild 从 3200 拉到 5200：以前三块屏还没写完就被冻结截断了，
  // 现在是「再开一块 → 写满 → 收回 → 屏幕全黑」，最后一屏收干净才进冻结。
  // 整段压到 7.5 秒：原来 11 秒，博士的机器上等完整段就是「看不了」。
  // 重构段仍然够把九行自检滚完，收尾的锁定段留 1.6 秒。
  const TL = { prelude: 700, rebuild: 3000, freeze: 300, burst: 620, gather: 1250, lock: 1600 };
  TL.tFreeze = TL.prelude + TL.rebuild;
  TL.tBurst = TL.tFreeze + TL.freeze;
  TL.tGather = TL.tBurst + TL.burst;
  TL.tLock = TL.tGather + TL.gather;
  TL.tEnd = TL.tLock + TL.lock;
  const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);
  // 过冲缓动：锁定框先用这个「啪」地扣上来
  const easeBack = (t) => { const c1 = 2.2, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
  const SND = () => window.PRTSSound || null;

  // ================= 版面：各元素占用固定区域，互不重叠 =================
  function layout(W, H) {
    const top = 96, bottom = H - 72;                 // 上下信息条之间
    const textH = 118;                               // 标志下方文字块：标题 + 副标题 + 欢迎语
    const gap = 34;
    const S = Math.max(150, Math.floor(Math.min(W * 0.34, bottom - top - textH - gap, 520)));
    const block = S + gap + textH;
    const y0 = top + Math.max(0, (bottom - top - block) / 2);
    const paneTop = 104, paneBot = H - 252;          // 代码窗格；底部留给进度区
    const bandH = Math.min(132, Math.max(96, (paneBot - paneTop) * 0.3));
    const bandY = (paneTop + paneBot) / 2;           // 标题带：代码在这里让出位置
    return { S, cx: W / 2, cy: y0 + S / 2, textTop: y0 + S + gap, paneTop, paneBot, bandY, bandH };
  }

  // ================= 主流程 =================
  async function run(opts) {
    const root = document.getElementById('boot');
    const cv = document.getElementById('bootCv');
    if (!root || !cv) return opts.onDone && opts.onDone();
    // 注意：不要设 willReadFrequently，否则整段动画都会退回 CPU 绘制
    const g = cv.getContext('2d', { alpha: true });
    // 注意力都在这段动画上，1.5 倍分辨率对文字锐度的提升看不出来，但像素量多 30%。
    // 4K / 高缩放屏上这一项直接决定掉不掉帧。
    // 开机画面是满屏的短线 + 渐变文字，1 倍分辨率已经够锐；高 DPI 屏上再乘 1.3
    // 等于像素量翻倍，软件渲染时直接掉到个位数帧率。
    let DPR = Math.min(devicePixelRatio || 1, 1.15);
    let W = 0, H = 0, L = null;
    const size = () => {
      W = innerWidth; H = innerHeight;
      cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
      cv.style.width = W + 'px'; cv.style.height = H + 'px';
      g.setTransform(DPR, 0, 0, DPR, 0, 0);
      L = layout(W, H);
    };
    size();

    const $ = (i) => document.getElementById(i);
    const center = root.querySelector('.boot-center');
    const title = $('bootTitle'), sub = $('bootSub2'), pctEl = $('bootPct'), segs = $('bootSegs'), logEl = $('bootLog'), wel = $('bootWelcome');
    $('bootTid').textContent = 'Terminal ID PRTS-' + hex(4) + '-' + hex(4);
    const clk = () => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); $('bootClock').textContent = d.getFullYear() + '.' + p(d.getMonth() + 1) + '.' + p(d.getDate()) + '  ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()); };
    clk();
    const clkT = setInterval(clk, 1000);
    for (let i = 0; i < 40; i++) segs.appendChild(document.createElement('i'));
    let lastOn = -1;
    const setPct = (p) => {
      p = Math.max(0, Math.min(100, p));
      pctEl.textContent = String(Math.round(p)).padStart(3, '0') + '%';
      const on = Math.round(p / 100 * 40);
      if (on === lastOn) return;
      lastOn = on;
      for (let i = 0; i < 40; i++) segs.children[i].classList.toggle('on', i < on);
    };
    // 画布铺满整个窗口，文字块却装在 .boot-frame 里（inset: 22px）。以前直接把画布坐标
    // 赋给 top，整块文字就被往下推了 22px，副标题的底边正好压死在标题带下沿那条线上。
    const FRAME_INSET = 22;
    const placeBand = () => { center.style.top = (L.bandY - FRAME_INSET) + 'px'; };
    placeBand();
    const onResize = () => { size(); if (!root.classList.contains('reveal')) placeBand(); else center.style.top = (L.textTop - FRAME_INSET) + 'px'; };
    addEventListener('resize', onResize);

    // 调试：?boott=毫秒 把画面定格在该时刻（用于检查版面）
    const qs = new URLSearchParams(location.search);
    const freezeAt = qs.has('boott') ? Math.max(0, +qs.get('boott') || 0) : null;
    const snd = freezeAt == null && opts.sound !== false ? SND() : null;

    let done = false, closing = false, raf = 0, onKey = null;
    const close = (skipped) => {
      if (closing) return;
      closing = true; done = true;
      cancelAnimationFrame(raf);
      clearInterval(clkT);
      removeEventListener('resize', onResize);
      // 键盘监听不清掉的话，onKey → close 这条链路会把整个 run() 的闭包拖住：
      // 全分辨率画布快照、W×H 的 ImageData、二十多张离屏画布、粒子数组，
      // 4K 下是上百 MB，要等用户随便按一个键才释放
      if (onKey) { document.removeEventListener('keydown', onKey); onKey = null; }
      if (snd) { if (skipped) snd.bootCut(); snd.gate(); }
      // 闸门开始打开时主界面要重新登场，开机期间对它的隐藏在这之前解除
      document.body.classList.add('boot-gate');
      root.classList.add('open');
      setTimeout(() => { root.remove(); opts.onDone && opts.onDone(); }, 880);
    };
    if (freezeAt == null) {
      root.addEventListener('click', () => close(true));
      onKey = () => { close(true); };
      document.addEventListener('keydown', onKey);
    }

    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      root.classList.add('reveal');
      center.style.top = '50%';
      title.textContent = 'PRTS'; wel.textContent = '欢迎回来，博士'; setPct(100);
      setTimeout(() => close(false), 1200);
      return;
    }

    const logoP = loadLogo();
    if (snd && opts.musicUrl) snd.playMusic(opts.musicUrl);
    const host = opts.host || 'api.anthropic.com';
    const steps = [
      ['神经链路握手', 'OK'], ['重建 PRTS 战术决策内核', 'OK'], ['矿石病监测系统', 'ONLINE'], ['天灾预警雷达', 'CLEAR'],
      ['基建系统 / 控制中枢', 'OK'], ['同步干员档案', 'OK'], ['建立上行链路 ' + host, opts.hasKey ? 'READY' : 'NO KEY'],
      ['同步作战记录 ' + (opts.count || 0) + ' 条', 'OK'], ['博士身份认证', 'VERIFIED']
    ];
    let stepIdx = 0;
    const pushLog = (t, s) => {
      const li = document.createElement('li');
      li.innerHTML = '<span class="p">&gt;</span><span class="t"></span><span class="s"></span>';
      li.querySelector('.t').textContent = t;
      const se = li.querySelector('.s');
      se.textContent = '[ ' + s + ' ]';
      if (s === 'NO KEY') se.classList.add('warn');
      logEl.appendChild(li);
      // 只保留放得下的整行，避免最上面一行被切掉一半
      const fit = Math.max(1, Math.floor(logEl.clientHeight / 21));
      while (logEl.children.length > fit) logEl.firstChild.remove();
    };

    // ---------- 弧形代码墙：窗格不是平铺的字栏，而是三块斜着围过来的全息屏 ----------
    // 横向按圆柱投影（正弦展开、余弦压缩），纵向以每块屏自己的中线为基准往里收，
    // 越靠外侧收得越紧、越暗；再画上屏的左右立边和投影底板，一眼就是「围成一圈」。
    const WALL_K = 0.80;
    const WALL_R = () => (W / 2) / Math.sin(WALL_K);
    const wallU = (x) => ((x - W / 2) / (W / 2)) * WALL_K;
    const wallX = (x) => W / 2 + WALL_R() * Math.sin(wallU(x));
    const wallS = (x) => Math.cos(wallU(x));                                    // 横向压缩
    const wallK = (x) => Math.pow(Math.abs(wallU(x)) / WALL_K, 1.8);            // 0 中间 → 1 两端
    const wallH = (x) => 1 - 0.17 * wallK(x);                                   // 纵向收
    const wallA = (x) => 1 - 0.52 * Math.pow(Math.abs(wallU(x)) / WALL_K, 1.5); // 两端变暗
    const PV = () => (L.paneTop + L.paneBot) / 2;                               // 屏的竖向中线
    // ---------- 阶段 A：系统重构（很多小窗开了又关） ----------
    // 以前是三五块一样高、并排贴满的窗格，看久了像一堵钉死的墙。现在换成一群大小不一、
    // 前后叠着的小窗口：每个槽位有自己的景深（近的更大更亮、压在远的上面），每次重开都换
    // 位置、换宽度、换行数，屏幕上始终有一大片窗口在不停地开开关关。
    const RAINW = 74;                                  // 左右留给字符瀑布的边距（含外框 22px）
    const fs = W > 1400 ? 12 : 11, lh = Math.round(fs * 1.45);
    const HDR = 20;                                    // 标题栏
    const GUT = 26;                                    // 左侧行号槽
    const FOOT = 14;                                   // 底部状态栏（进度条 + 十六进制读数）
    const CHROME = HDR + FOOT;                         // 上下两条边一共占掉的高度
    // 标题带（SYSTEM REBUILD 那行字）上下两条泳道：窗口只排在带子外面，不会被末尾那道
    // 带羽化的擦除拦腰截断。留 26px 是因为羽化半径就是 22。
    const laneTop = [L.paneTop + lh * 2 + 6, L.bandY + L.bandH / 2 + 12];
    const laneBot = [L.bandY - L.bandH / 2 - 12, L.paneBot - 4];
    const WMAX = Math.max(220, Math.min(400, Math.round(W * 0.27)));   // 最宽的一扇窗
    const maxRows = Math.max(3, Math.floor((Math.min(210, (L.paneBot - L.paneTop) * 0.62) - CHROME - 4) / lh));
    const NWIN = Math.round(Math.min(20, Math.max(12, W / 80)));       // 同时存在的窗口槽位
    const OPEN = 240, HOLD = 130, SHUT = 260, GAP = 90;
    const FOOT_TAGS = ['SYNC', 'LINK', 'BUS', 'RX', 'TX', 'ACK', 'CRC', 'IDLE'];
    const CLOSE_EVERY = 34, CLOSE_TAIL = 170;          // 收场：一扇接一扇地熄，不要一次全灭
    let rebuiltTotal = 0;                              // 累计写完的代码块（跨窗口只增不减）
    const windows = [];
    for (let i = 0; i < NWIN; i++) windows.push(makeWin(i));
    const closeAt = (p) => TL.rebuild - CLOSE_TAIL - SHUT - p.order * CLOSE_EVERY;

    function makeWin(i) {
      // 每个槽位固定一张离屏画布：正文一行一行写进来，每帧只做一次 drawImage。
      // 画布按最宽 / 最高的窗口开，重开时只复用其中一块，不重新分配。
      const oc = document.createElement('canvas');
      oc.width = Math.ceil(WMAX * DPR);
      oc.height = Math.ceil((HDR + maxRows * lh + FOOT + 4) * DPR);
      const og = oc.getContext('2d');
      og.setTransform(DPR, 0, 0, DPR, 0, 0);
      og.textBaseline = 'top';
      const p = {
        i, oc, og, cyc: 0,
        depth: Math.random(),                        // 0 最远 → 1 最近
        s: 0, x: 0, y: 0, w: 0, h: 0, rows: 4, rot: 0, order: 0,
        n: 0, cur: '', queue: [], typed: 0, curX: 0, total: 0,
        idx: (Math.random() * 99) | 0, mod: pick(MODS),
        state: 'wait', cStart: 0, tShut: 0, need: 1, rate: 1, typeDur: 700
      };
      p.s = 0.66 + 0.54 * p.depth;
      newCycle(p, rnd(0, 1500));                     // 一组错开的出场时刻，两秒内就能铺满
      p.state = 'wait';
      return p;
    }

    // 一扇窗的完整生命周期：啪地弹开 → 一行行写代码 → 停一下 → 淡出收起 → 空一小会儿换个地方再来
    function newCycle(p, start) {
      p.cStart = start; p.state = 'open'; p.cyc++;
      p.n = 0; p.cur = ''; p.queue = []; p.typed = 0; p.curX = 0; p.total = 0;
      p.idx = (Math.random() * 99) | 0; p.mod = pick(MODS);
      p.w = Math.round(WMAX * rnd(0.58, 1));
      // 横向用低差异序列铺开：单看是随机的，整体又不会挤成一堆或空出一大片
      const q = (p.i * 0.6180339887 + p.cyc * 0.4142135624) % 1;
      const lane = (p.i + p.cyc) % 2;
      const laneH = Math.max(lh * 4, laneBot[lane] - laneTop[lane]);
      // 能塞几行取决于这块屏被景深缩了多少：近的屏大，行数反而要收一点才不会顶出泳道
      const fits = Math.floor((laneH / p.s - CHROME - 4) / lh);
      p.rows = Math.max(2, Math.min(maxRows, Math.round(Math.max(2, fits) * rnd(0.55, 1))));
      p.h = HDR + p.rows * lh + FOOT + 4;
      const fw = p.w * p.s;
      p.x = q * (W + fw * 0.24) - fw * 0.12 + rnd(-18, 18); // 两边各允许探出去一点
      p.y = laneTop[lane] + rnd(0, Math.max(0, laneH - p.h * p.s));
      p.rot = rnd(-0.014, 0.014);                    // 一点点歪，叠起来才不像一摞贴纸
      p.order = Math.max(0, Math.min(NWIN - 1, Math.round((p.x + fw / 2) / W * (NWIN - 1))));
      // 这一块要写多少字：按行数估总量，正好写到屏底就收
      p.need = Math.round(p.rows * 46 * rnd(0.65, 1));
      p.typeDur = rnd(430, 820);
      p.rate = p.need / p.typeDur;
      // 清屏 → 铺底（行号槽、状态栏、四角括号）→ 标题栏和读数；正文之后一行一行往里写
      paintChrome(p);
    }

    // 一扇窗的外壳：底、行号槽、状态栏、四角括号。每个周期重开时画一次。
    function paintChrome(p) {
      const og = p.og, w = p.w, h = p.h;
      og.clearRect(0, 0, p.oc.width, p.oc.height);
      og.fillStyle = 'rgb(7,8,10)';
      og.fillRect(0, 0, w, h);
      // 左侧行号槽
      og.fillStyle = 'rgb(14,15,17)';
      og.fillRect(0, HDR + 1, GUT, p.rows * lh);
      og.fillStyle = 'rgba(240,161,42,.16)';
      og.fillRect(GUT, HDR + 1, 1, p.rows * lh);
      // 底部状态栏
      og.fillStyle = 'rgba(255,255,255,.032)';
      og.fillRect(0, h - FOOT, w, FOOT);
      og.fillStyle = 'rgba(240,161,42,.20)';
      og.fillRect(0, h - FOOT, w, 1);
      // 四角括号：整块屏像被一个读取框套住，比一圈完整的描边更像仪器
      const bl = Math.min(11, w * 0.16);
      og.strokeStyle = 'rgba(240,161,42,' + (0.30 + 0.42 * p.depth).toFixed(3) + ')';
      og.lineWidth = 1;
      og.beginPath();
      og.moveTo(0.5, 0.5 + bl); og.lineTo(0.5, 0.5); og.lineTo(0.5 + bl, 0.5);
      og.moveTo(w - 0.5 - bl, 0.5); og.lineTo(w - 0.5, 0.5); og.lineTo(w - 0.5, 0.5 + bl);
      og.moveTo(w - 0.5, h - 0.5 - bl); og.lineTo(w - 0.5, h - 0.5); og.lineTo(w - 0.5 - bl, h - 0.5);
      og.moveTo(0.5 + bl, h - 0.5); og.lineTo(0.5, h - 0.5); og.lineTo(0.5, h - 0.5 - bl);
      og.stroke();
      og.strokeStyle = 'rgba(240,161,42,.07)';
      og.strokeRect(0.5, 0.5, w - 1, h - 1);
      paintHdr(p); paintFoot(p);
    }

    // 标题栏：运行指示 + 模块名 + 已写行数，下沿一排仪表刻度。只重画这一条。
    function paintHdr(p) {
      const og = p.og, w = p.w;
      og.clearRect(0, 0, p.oc.width, HDR);
      og.fillStyle = 'rgb(7,8,10)';
      og.fillRect(0, 0, w, HDR);
      og.fillStyle = 'rgba(255,255,255,.045)';
      og.fillRect(0, 1, w, HDR - 1);
      og.fillStyle = 'rgba(240,161,42,.9)';
      og.fillRect(0, 0, w, 1);                       // 顶边那道亮线
      og.fillRect(0, 0, 3, HDR);                     // 左边那道标记
      og.fillStyle = 'rgba(240,161,42,.13)';
      for (let x = 4; x < w - 6; x += 13) og.fillRect(x, HDR - 3, 1, 3);   // 下沿刻度
      og.font = '600 9.5px ' + MONO;
      og.textAlign = 'left';
      const right = String(p.total).padStart(3, '0');
      const rw = og.measureText(right).width;
      og.fillStyle = 'rgba(240,161,42,.9)';
      og.fillRect(9, 8, 4, 4);                       // 运行指示方块
      let head = String(p.idx).padStart(2, '0') + '·' + p.mod;
      while (head.length > 4 && og.measureText(head).width > w - rw - 38) head = head.slice(0, -2);
      og.fillStyle = 'rgba(240,161,42,.85)';
      og.fillText(head, 17, 5.5);
      og.textAlign = 'right';
      og.fillStyle = 'rgba(122,120,113,.85)';
      og.fillText(right, w - 9, 5.5);
      og.textAlign = 'left';
      og.fillStyle = 'rgba(240,161,42,.22)';
      og.fillRect(0, HDR, w, 1);
      og.font = fs + 'px ' + MONO;
    }

    // 底部状态栏：左边一条进度（本屏写了多少行），右边一串跟着跳的十六进制读数
    function paintFoot(p) {
      const og = p.og, w = p.w, y = p.h - FOOT;
      og.clearRect(0, y, p.oc.width, FOOT);
      og.fillStyle = 'rgba(255,255,255,.032)';
      og.fillRect(0, y, w, FOOT);
      og.fillStyle = 'rgba(240,161,42,.20)';
      og.fillRect(0, y, w, 1);
      const bw = Math.max(16, w * 0.34);
      const prog = Math.min(1, p.n / Math.max(1, p.rows));          // 本屏写完没有，只会涨不会退
      og.fillStyle = 'rgba(255,255,255,.06)';
      og.fillRect(7, y + 6, bw, 3);
      og.fillStyle = 'rgba(240,161,42,' + (0.45 + 0.4 * p.depth).toFixed(3) + ')';
      og.fillRect(7, y + 6, Math.max(2, bw * prog), 3);
      og.font = '600 8px ' + MONO;
      og.textAlign = 'right';
      og.fillStyle = 'rgba(240,161,42,.55)';
      og.fillText('0x' + ((p.total * 40503) % 65536).toString(16).toUpperCase().padStart(4, '0'), w - 7, y + 3.5);
      // 中间夹一个随窗口变化的状态词：全是 SYNC 会显得像复印件
      const lx = 7 + bw + 7, rx = w - 7 - 22;
      if (rx - lx > 20) {
        og.textAlign = 'left';
        og.fillStyle = 'rgba(122,120,113,.8)';
        og.fillText(FOOT_TAGS[(p.i + p.cyc) % FOOT_TAGS.length], lx, y + 3.5);
      }
      og.textAlign = 'left';
      og.font = fs + 'px ' + MONO;
    }

    // 写一个字符（或结束一行）。每一行只画一次，写进那扇窗的离屏画布。
    function typeOne(p) {
      if (!p.queue.length) { p.queue = codeBlock(); p.queue.push(null); }
      const target = p.queue[0];
      if (target === null) {
        // 一整块写完：换个模块名接着写，行数不清零（清零在 newCycle 里）
        p.queue.shift();
        if (Math.random() < 0.5) { p.idx = (p.idx + 1) % 99; p.mod = pick(MODS); }
        paintHdr(p);
        return;
      }
      p.typed++;
      if (p.cur.length < target.length) { p.cur += target[p.cur.length]; return; }
      const oy = HDR + 1 + (p.n % p.rows) * lh;
      paintRow(p, oy);
      typeRow(p, oy);
      // 一行落定：标题栏和状态栏的读数 +1（小窗写不满一整块，按行计数才不会一直停在 000）
      p.n++; p.total++; rebuiltTotal++; p.cur = ''; p.queue.shift();
      if (Math.random() < 0.14) { p.idx = (p.idx + 1) % 99; p.mod = pick(MODS); paintHdr(p); }
      paintFoot(p);
    }

    // 重新铺一行：行号槽底色 + 左边那道竖线 + 正文底色。底色是不透明的，
    // 所以直接盖上去就行，不用 clearRect（清成透明会在窗体上挖个洞）。
    function paintRow(p, oy) {
      const og = p.og;
      og.fillStyle = 'rgb(14,15,17)';
      og.fillRect(0, oy, GUT, lh);
      og.fillStyle = 'rgba(240,161,42,.16)';
      og.fillRect(GUT, oy, 1, lh);
      og.fillStyle = 'rgb(7,8,10)';
      og.fillRect(GUT + 1, oy, Math.max(0, p.w - GUT - 1), lh);
    }
    // 行号 + 这一行的着色文字。写完之后把超出窗体右边的部分擦掉，字不会从窗子里漏出去。
    function typeRow(p, oy) {
      const og = p.og;
      og.fillStyle = 'rgba(240,161,42,.30)';
      og.font = '600 8.5px ' + MONO;
      og.textAlign = 'right';
      og.fillText(String(p.n + 1).padStart(2, '0'), GUT - 6, oy + 4);
      og.textAlign = 'left';
      og.font = fs + 'px ' + MONO;
      let x = GUT + 7;
      for (const [tx, col] of tokensCached(p.cur)) { og.fillStyle = col; og.fillText(tx, x, oy); x += widthOf(og, tx); }
      if (p.w < WMAX) og.clearRect(p.w, oy, WMAX + 1, lh);
      p.curX = x;
    }

    // 收场：冻结前的最后一段时间里，所有窗按位置从左到右依次收掉，不再开新的；
    // 屏幕彻底空下来才让粒子炸开——碎的是空屏幕和标题，不是一屏没写完的字。
    function advance(p, rt) {
      let guard = 0;
      if (p.state === 'gone') return;                 // 收场之后这扇窗就不再参与任何计算
      if (rt >= closeAt(p)) {
        if (p.state !== 'shut') { p.state = 'shut'; p.tShut = closeAt(p); }
        if (rt - p.tShut >= SHUT) { p.state = 'gone'; p.n = 0; p.cur = ''; return; }
        return;
      }
      while (guard++ < 80) {
        if (p.state === 'wait') {
          if (rt < p.cStart) return;                  // 还没轮到出场，或者刚关掉在空档里
          p.state = 'open';
          continue;
        }
        if (p.state === 'open') {
          if (rt - p.cStart < OPEN) return;
          p.state = 'type'; p.tType = p.cStart + OPEN;
          continue;
        }
        if (p.state === 'type') {
          const want = Math.min(p.need, Math.floor((rt - p.tType) * p.rate));
          while (p.typed < want) typeOne(p);
          if (p.typed >= p.need) { p.state = 'hold'; p.tHold = rt; }
          break;
        }
        if (p.state === 'hold') {
          if (rt - p.tHold < HOLD) break;
          p.state = 'shut'; p.tShut = p.tHold + HOLD;
          continue;
        }
        // shut
        if (rt - p.tShut < SHUT) break;
        if (p.tShut + SHUT + GAP + OPEN + 560 > closeAt(p)) { p.state = 'gone'; p.n = 0; p.cur = ''; break; }
        newCycle(p, p.tShut + SHUT + GAP);
        p.state = 'wait';
      }
      // 正在输入的一行也写进同一张画布。只在打字的时候刷新：停机 / 关闭阶段去清它会把最后一行抹掉。
      if (p.state !== 'type') return;
      const oy = HDR + 1 + (p.n % p.rows) * lh;
      paintRow(p, oy);
      typeRow(p, oy);
    }

    // 这一帧该以什么样的状态画这扇窗：s = 缩放（弹开 / 收起），a = 整体透明度
    function winLife(p, rt) {
      if (p.state === 'gone' || p.state === 'wait') return null;
      if (p.state === 'open') { const u = easeOut(clamp01((rt - p.cStart) / OPEN)); return { s: 0.84 + 0.16 * u, a: u, u, popping: true }; }
      if (p.state === 'shut') { const u = ease(clamp01((rt - p.tShut) / SHUT)); return { s: 1 - 0.12 * u, a: 1 - u, u: 1 - u, popping: false }; }
      return { s: 1, a: 1, u: 1, popping: false };
    }

    let scanPat = null;

    // 四角读取框 + 一行读数。u 是这一轮锁定走到的比例，越往后越淡。
    function drawLock(x, y, w, h, u, p, rt) {
      const a = (1 - u * u) * 0.85;
      if (a <= 0.01) return;
      const grow = 1 + (1 - easeOut(Math.min(1, u * 4))) * 0.05;
      const cx = x + w / 2, cy = y + h / 2;
      const ww = w * grow, hh = h * grow;
      const x0 = cx - ww / 2, y0 = cy - hh / 2;
      const L2 = Math.min(24, ww * 0.22);
      g.save();
      g.strokeStyle = 'rgba(240,161,42,' + (a * 0.9).toFixed(3) + ')';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(x0, y0 + L2); g.lineTo(x0, y0); g.lineTo(x0 + L2, y0);
      g.moveTo(x0 + ww - L2, y0); g.lineTo(x0 + ww, y0); g.lineTo(x0 + ww, y0 + L2);
      g.moveTo(x0 + ww, y0 + hh - L2); g.lineTo(x0 + ww, y0 + hh); g.lineTo(x0 + ww - L2, y0 + hh);
      g.moveTo(x0 + L2, y0 + hh); g.lineTo(x0, y0 + hh); g.lineTo(x0, y0 + hh - L2);
      g.stroke();
      // 框外侧那几根短线，像准星在找焦点
      g.strokeStyle = 'rgba(240,161,42,' + (a * 0.35).toFixed(3) + ')';
      g.beginPath();
      g.moveTo(x0 - 5, y0 + L2); g.lineTo(x0 - 5, y0);
      g.moveTo(x0 + ww + 5, y0 + hh - L2); g.lineTo(x0 + ww + 5, y0 + hh);
      g.stroke();
      // 读数标签
      const lbl = 'SCAN 0x' + (((p.total * 40503) ^ (Math.floor(rt / 1500) * 7919)) % 4096).toString(16).toUpperCase().padStart(3, '0');
      g.font = '600 9px ' + MONO;
      g.textAlign = 'left';
      g.fillStyle = 'rgba(240,161,42,' + (a * 0.85).toFixed(3) + ')';
      const ly = y0 > 18 ? y0 - 6 : y0 + hh + 14;
      g.fillText(lbl, x0, ly);
      // 左上一个跳动的方块，表示这一帧确实在读
      if (Math.floor(rt / 160) % 2) { g.fillStyle = 'rgba(240,161,42,' + a.toFixed(3) + ')'; g.fillRect(x0 - 14, ly - 1, 5, 5); }
      g.restore();
    }

    function drawWindows(rt) {
      // 远的先画、近的压在上面；每扇窗的位置 / 大小 / 朝向都不一样，叠起来才有纵深
      const list = [];
      for (const p of windows) { const lf = winLife(p, rt); if (lf) list.push([p, lf]); }
      list.sort((a, b) => a[0].depth - b[0].depth);
      const blink = Math.floor(rt / 130) % 2;
      for (const [p, lf] of list) {
        const sc = p.s * lf.s;
        g.save();
        g.globalAlpha = lf.a * (0.58 + 0.42 * p.depth);
        g.translate(p.x + (p.w * p.s) / 2, p.y + (p.h * p.s) / 2);
        g.rotate(p.rot);
        g.scale(sc, sc);
        g.translate(-p.w / 2, -p.h / 2);
        // 投影：叠在别的窗口上时有一层暗底，前后关系才立得住
        g.fillStyle = 'rgba(0,0,0,.45)';
        g.fillRect(4, 6, p.w, p.h);
        g.drawImage(p.oc, 0, 0, Math.ceil(p.w * DPR), Math.ceil(p.h * DPR), 0, 0, p.w, p.h);
        // 左边缘那道能量条：本屏这一轮写到第几行，右边缘不放东西，免得两头抢视线
        const prog = Math.min(1, p.n / Math.max(1, p.rows));
        g.fillStyle = 'rgba(240,161,42,.5)';
        g.fillRect(0, HDR + 1, 2, Math.max(2, p.rows * lh * prog));
        // 正文区里慢慢往下扫的一道光，正在写字的窗才有
        if (p.state === 'type') {
          const sy = HDR + 1 + ((rt * 0.19 + p.i * 31) % Math.max(1, p.rows * lh));
          g.fillStyle = 'rgba(240,161,42,.05)';
          g.fillRect(GUT + 1, sy - 7, p.w - GUT - 2, 7);
          g.fillStyle = 'rgba(240,161,42,.16)';
          g.fillRect(GUT + 1, sy, p.w - GUT - 2, 1);
        }
        // 刚弹开的一瞬间：四个角往外撑一下、亮一下
        if (lf.popping && lf.u < 1) {
          const e = 1 - lf.u, r = 2 + 7 * e, ln = Math.min(14, p.w * 0.2);
          g.globalAlpha = e * 0.9 * (0.58 + 0.42 * p.depth);
          g.strokeStyle = 'rgba(240,161,42,.95)';
          g.lineWidth = 1 / sc;
          g.beginPath();
          g.moveTo(-r, -r + ln); g.lineTo(-r, -r); g.lineTo(-r + ln, -r);
          g.moveTo(p.w + r - ln, -r); g.lineTo(p.w + r, -r); g.lineTo(p.w + r, -r + ln);
          g.moveTo(p.w + r, p.h + r - ln); g.lineTo(p.w + r, p.h + r); g.lineTo(p.w + r - ln, p.h + r);
          g.moveTo(-r + ln, p.h + r); g.lineTo(-r, p.h + r); g.lineTo(-r, p.h + r - ln);
          g.stroke();
          g.globalAlpha = lf.a * (0.58 + 0.42 * p.depth);
        }
        // 光标：只在正在打字的时候闪
        if (p.state === 'type' && blink) {
          g.fillStyle = 'rgba(240,161,42,.9)';
          g.fillRect(p.curX, HDR + 1 + (p.n % p.rows) * lh, fs * 0.55, lh - 2);
        }
        g.restore();
      }
      // 锁定框：每隔一会儿挑一扇窗，套上四角读取框和一行读数——屏幕上就「有东西在扫」
      const li = Math.floor(rt / 1500), lu = (rt % 1500) / 1500;
      const lp = windows[(li * 7 + 3) % windows.length];
      const ll = lp ? winLife(lp, rt) : null;
      if (ll && lu < 0.74) {
        const s2 = lp.s * ll.s;
        drawLock(lp.x + (lp.w * lp.s) / 2 - (lp.w * s2) / 2 - 7,
                 lp.y + (lp.h * lp.s) / 2 - (lp.h * s2) / 2 - 7,
                 lp.w * s2 + 14, lp.h * s2 + 14, lu / 0.74, lp, rt);
      }
      // 整块代码区再压一层极淡的横向扫描纹（一次 fillRect 铺满，不是一条条画）
      if (!scanPat) {
        const c = document.createElement('canvas'); c.width = 2; c.height = 3;
        const cg = c.getContext('2d');
        cg.fillStyle = 'rgba(0,0,0,.18)';
        cg.fillRect(0, 0, 2, 1);
        scanPat = g.createPattern(c, 'repeat');
      }
      g.fillStyle = scanPat;
      g.fillRect(0, L.paneTop, W, L.paneBot - L.paneTop);
      // 同步扫描：一道横贯全屏的细光定期自上而下刷过，刷到哪就把那一带重新“读”一遍
      const SP = 2600, su = (rt % SP) / SP;
      if (su < 0.62) {
        const sy = L.paneTop + (L.paneBot - L.paneTop) * (su / 0.62);
        const tail = 30;
        const sg = g.createLinearGradient(0, sy - tail, 0, sy);
        sg.addColorStop(0, 'rgba(240,161,42,0)');
        sg.addColorStop(0.72, 'rgba(240,161,42,.055)');
        sg.addColorStop(1, 'rgba(240,161,42,.13)');
        g.fillStyle = sg;
        g.fillRect(0, sy - tail, W, tail);
        g.fillStyle = 'rgba(240,161,42,.42)';
        g.fillRect(0, sy, W, 1);
      }
      // 标题带让位：把那条走廊直接擦成透明，代码不会出现在标题底下
      g.save();
      g.globalCompositeOperation = 'destination-out';
      const bt = L.bandY - L.bandH / 2, bb = L.bandY + L.bandH / 2, feather = 12;
      const bg2 = g.createLinearGradient(0, bt - feather, 0, bb + feather);
      const f0 = feather / (L.bandH + feather * 2);
      bg2.addColorStop(0, 'rgba(0,0,0,0)'); bg2.addColorStop(f0, 'rgba(0,0,0,1)'); bg2.addColorStop(1 - f0, 'rgba(0,0,0,1)'); bg2.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = bg2; g.fillRect(0, bt - feather, W, L.bandH + feather * 2);
      g.restore();
    }
    function drawBand(t) {
      // 标题带的边框、刻度和游标
      const bt = L.bandY - L.bandH / 2, bb = L.bandY + L.bandH / 2;
      g.fillStyle = 'rgba(240,161,42,.55)';
      g.fillRect(0, bt, W, 1); g.fillRect(0, bb, W, 1);
      g.fillStyle = 'rgba(240,161,42,.28)';
      for (let x = (t * 0.06) % 24; x < W; x += 24) { g.fillRect(x, bt - 4, 1, 4); g.fillRect(W - x, bb, 1, 4); }
      const mx = ((t * 0.45) % (W + 200)) - 100;
      const mg = g.createLinearGradient(mx - 120, 0, mx, 0);
      mg.addColorStop(0, 'rgba(141,185,201,0)'); mg.addColorStop(1, 'rgba(141,185,201,.9)');
      g.fillStyle = mg; g.fillRect(mx - 120, bt - 1, 120, 2); g.fillRect(W - mx, bb - 1, 120, 2);
    }
    function drawScan(t) {
      const sy = ((t / 7) % (H + 200)) - 100;
      const gr = g.createLinearGradient(0, sy - 70, 0, sy);
      gr.addColorStop(0, 'rgba(141,185,201,0)'); gr.addColorStop(1, 'rgba(141,185,201,.14)');
      g.fillStyle = gr; g.fillRect(0, sy - 70, W, 70);
      g.fillStyle = 'rgba(141,185,201,.35)'; g.fillRect(0, sy, W, 1);
    }
    // 开场前的「静」：一条细线从中心拉开，一颗菱形徽记随之撑开，浮尘缓缓上升
    function drawDust(t, alpha) {
      if (alpha <= 0.002) return;
      for (let i = 0; i < 72; i++) {
        const x = (i * 197.3) % W;
        const sp = 0.014 + (i % 7) * 0.005;
        const y = H - ((i * 89.7 + t * sp) % (H + 80));
        g.fillStyle = 'rgba(198,224,240,' + (alpha * (0.06 + (i % 5) * 0.035)).toFixed(3) + ')';
        g.fillRect(x, y, 1, (i % 3) + 1);
      }
    }
    function drawPrelude(t) {
      const bt = L.bandY - L.bandH / 2, bb = L.bandY + L.bandH / 2;
      const ex = easeOut(clamp01(t / 560)) * (W / 2 - 36);
      const lineA = 1 - clamp01((t - 640) / 260);
      // 中线先出来，上下沿随后跟上
      g.fillStyle = 'rgba(240,161,42,' + (0.9 * lineA).toFixed(3) + ')';
      g.fillRect(W / 2 - ex, L.bandY, ex * 2, 1);
      g.fillStyle = 'rgba(240,161,42,' + (0.34 * lineA).toFixed(3) + ')';
      g.fillRect(W / 2 - ex * 0.88, bt, ex * 1.76, 1);
      g.fillRect(W / 2 - ex * 0.88, bb, ex * 1.76, 1);
      // 两端的定位块
      if (lineA > 0) {
        g.fillStyle = 'rgba(240,161,42,' + (0.75 * lineA).toFixed(3) + ')';
        g.fillRect(W / 2 - ex, L.bandY - 5, 2, 11);
        g.fillRect(W / 2 + ex - 2, L.bandY - 5, 2, 11);
      }
      // 菱形徽记：撑开 → 收拢消失
      const k = clamp01((t - 90) / 430);
      if (k > 0) {
        const grow = easeOut(k), fade = 1 - clamp01((t - 660) / 220);
        if (fade > 0.01) {
          const r = L.bandH * 0.22 * grow;
          g.save();
          g.translate(W / 2, L.bandY);
          g.rotate(Math.PI / 4);
          g.strokeStyle = 'rgba(240,161,42,' + (0.85 * fade).toFixed(3) + ')';
          g.lineWidth = 2;
          g.strokeRect(-r, -r, r * 2, r * 2);
          g.strokeStyle = 'rgba(240,161,42,' + (0.4 * fade).toFixed(3) + ')';
          g.lineWidth = 1;
          g.strokeRect(-r * 1.9, -r * 1.9, r * 3.8, r * 3.8);
          g.restore();
        }
      }
      drawDust(t, 1 - clamp01((t - 760) / 200) * 0.55);
      drawIgnite(t);
      drawFloor(t, 0.9 * (1 - clamp01((t - 700) / 260)), H * 0.70);
    }

    // ================= 3D 层：透视地面 / 全息球 / 轨道 / 锁定准星 =================
    // 注意：这是拼 rgba() 用的「241,239,233」字符串，别和文件顶部那个数组常量混了。
    // 以前两者同名，run() 里的 const 把外层的数组遮蔽掉，粒子颜色取到 '2','4','1'。
    const BONE_S = '241,239,233';
    // 透视地面：相机高 1 个单位、焦距跟着屏高，线从灭点向观众滚动
    function drawFloor(t, alpha, horizonY, opt) {
      if (alpha <= 0.004) return;
      const o = opt || {};
      const cx = W / 2, f = Math.max(380, H * 0.58), camH = 1;
      const zNear = 1.0, zFar = 26, step = 1.15;
      const dir = o.up ? -1 : 1;                          // 天花板 = 地面上下翻转
      const scroll = (t * 0.00042) % step;               // 地面朝观众滚动
      g.save();
      // 横线：越近越稀越亮，贴到地平线的淡出，避免糊成一条
      for (let k = 0; k < 34; k++) {
        const z = zNear + k * step - scroll;
        if (z <= zNear) continue;
        const y = horizonY + dir * (f * camH) / z;
        if (y > H + 2 || y < -2) continue;
        const fade = clamp01(((y - horizonY) * dir) / 22) * (1 - clamp01((z - 11) / 15));
        if (fade <= 0.01) continue;
        g.fillStyle = 'rgba(' + BONE_S + ',' + (alpha * fade * (o.dim || 0.26)).toFixed(3) + ')';
        g.fillRect(0, y, W, 1);
      }
      // 竖线：全部收向灭点 (cx, 地平线)
      const yN = horizonY + dir * (f * camH) / zNear, yF = horizonY + dir * (f * camH) / zFar;
      for (let j = -15; j <= 15; j++) {
        if (j === 0) continue;
        const xN = cx + (f * j * 1.55) / zNear, xF = cx + (f * j * 1.55) / zFar;
        if ((xN < -60 && xF < -60) || (xN > W + 60 && xF > W + 60)) continue;
        const a = alpha * 0.13 * (1 - Math.abs(j) / 22);
        if (a <= 0.004) continue;
        g.strokeStyle = 'rgba(' + BONE_S + ',' + a.toFixed(3) + ')';
        g.lineWidth = 1;
        g.beginPath(); g.moveTo(xF, yF); g.lineTo(xN, yN); g.stroke();
      }
      // 中轴：一条橙色导轨，从灭点铺到脚下
      if (!o.noRail) {
        const ax = alpha * 0.5;
        g.strokeStyle = 'rgba(240,161,42,' + ax.toFixed(3) + ')';
        g.lineWidth = 1;
        g.beginPath(); g.moveTo(cx, yF); g.lineTo(cx, yN); g.stroke();
        g.fillStyle = 'rgba(240,161,42,' + (alpha * 0.16).toFixed(3) + ')';
        g.fillRect(cx - 30, yF, 60, 1);
      }
      g.restore();
    }

    // 重构阶段的「机房」：代码墙贴在圆柱内壁上，墙背后是一张上下对称的透视网格，
    // 天花板与地面一起收向标题带所在的那条地平线——有没有这张网，3D 的感觉差很多。
    function drawHall(t, alpha) {
      if (alpha <= 0.004) return;
      const hy = L.bandY;
      drawFloor(t, alpha, hy, { dim: 0.13, noRail: true });                 // 地面
      drawFloor(t + 900, alpha * 0.8, hy, { up: true, dim: 0.10, noRail: true });   // 天花板
      // 圆柱屏的上下沿：两条随墙一起弯过去的边线，把「屏」框出来
      for (const [yy, a] of [[L.paneTop - 34, 0.5], [L.paneBot + 26, 0.38]]) {
        g.strokeStyle = 'rgba(' + BONE_S + ',' + (alpha * a * 0.3).toFixed(3) + ')';
        g.lineWidth = 1;
        g.beginPath();
        for (let i = 0; i <= 40; i++) {
          const x = (W * i) / 40;
          const ay = yy + (1 - wallH(x)) * (L.paneBot - L.paneTop) * 0.5 * (yy < hy ? -1 : 1);
          const sx = wallX(x);
          if (i) g.lineTo(sx, ay); else g.moveTo(sx, ay);
        }
        g.stroke();
      }
    }

    // 全息球：几条经线 + 几条纬线，经线宽度随自转变化，看起来在转
    function drawGlobe(t, alpha, scale) {
      if (alpha <= 0.004) return;
      const cx = L.cx, cy = L.cy, R = L.S * 0.56 * (scale || 1);
      g.save();
      g.lineWidth = 1;
      for (let i = 0; i < 5; i++) {
        const ph = t * 0.00022 + (i * Math.PI) / 5;
        const w = Math.max(1, Math.abs(Math.cos(ph)) * R);
        const near = Math.sin(ph) > 0 ? 1 : 0.4;
        g.strokeStyle = 'rgba(' + BONE_S + ',' + (alpha * 0.26 * near).toFixed(3) + ')';
        g.beginPath(); g.ellipse(cx, cy, w, R, 0, 0, Math.PI * 2); g.stroke();
      }
      for (let i = -2; i <= 2; i++) {
        const yy = (i / 3.4) * R, rr = Math.sqrt(Math.max(1, R * R - yy * yy));
        g.strokeStyle = 'rgba(' + BONE_S + ',' + (alpha * 0.16).toFixed(3) + ')';
        g.beginPath(); g.ellipse(cx, cy + yy, rr, Math.max(1, rr * 0.11), 0, 0, Math.PI * 2); g.stroke();
      }
      g.restore();
    }

    // 轨道：倾斜的圆在正交投影下就是椭圆；上半圈当远侧压暗，再挂一颗带拖尾的卫星
    const ORBITS = [
      { r: 0.74, sq: 0.26, rot: 0.30, spd: 0.00019, dir: 1, a: 0.55, sat: 0.0011 },
      { r: 0.88, sq: 0.19, rot: 1.95, spd: 0.00013, dir: -1, a: 0.42, sat: 0.0008 },
      { r: 0.58, sq: 0.44, rot: -0.55, spd: 0.00029, dir: 1, a: 0.30, sat: 0 },
    ];
    function drawOrbits(t, alpha, grow) {
      if (alpha <= 0.004) return;
      const cx = L.cx, cy = L.cy;
      g.save();
      ORBITS.forEach((o, i) => {
        const R = L.S * o.r * (grow == null ? 1 : grow);
        const rot = o.rot + t * o.spd * o.dir;
        g.save();
        g.translate(cx, cy);
        g.rotate(rot);
        g.lineWidth = 1;
        g.strokeStyle = 'rgba(' + BONE_S + ',' + (alpha * o.a * 0.35).toFixed(3) + ')';
        g.beginPath(); g.ellipse(0, 0, R, R * o.sq, 0, Math.PI, Math.PI * 2); g.stroke();
        g.strokeStyle = 'rgba(' + BONE_S + ',' + (alpha * o.a).toFixed(3) + ')';
        g.beginPath(); g.ellipse(0, 0, R, R * o.sq, 0, 0, Math.PI); g.stroke();
        if (o.sat) {
          const ph = t * o.sat * o.dir + i * 2.1;
          const near = Math.sin(ph) > 0 ? 1 : 0.3;
          g.strokeStyle = 'rgba(240,161,42,' + (alpha * 0.30 * near).toFixed(3) + ')';
          g.beginPath();
          for (let k = 1; k <= 9; k++) {
            const p2 = ph - k * 0.055 * o.dir;
            const x2 = Math.cos(p2) * R, y2 = Math.sin(p2) * R * o.sq;
            if (k === 1) g.moveTo(x2, y2); else g.lineTo(x2, y2);
          }
          g.stroke();
          g.fillStyle = 'rgba(240,161,42,' + (alpha * 0.95 * near).toFixed(3) + ')';
          const sx = Math.cos(ph) * R, sy = Math.sin(ph) * R * o.sq;
          g.fillRect(sx - 1.5, sy - 1.5, 3, 3);
        }
        g.restore();
      });
      g.restore();
    }

    // 开场点火：三圈六边形冲击波，随镜头展开成透视压扁的形状
    function drawIgnite(t) {
      const cx = W / 2, cy = L.bandY;
      for (let i = 0; i < 3; i++) {
        const u = clamp01((t - 80 - i * 180) / 950);
        if (u <= 0 || u >= 1) continue;
        const r = 10 + easeOut(u) * (L.bandH * 1.05 + i * 34);
        const a = (1 - u) * (1 - u) * 0.7;
        g.strokeStyle = 'rgba(240,161,42,' + a.toFixed(3) + ')';
        g.lineWidth = 1.6 * (1 - u) + 0.4;
        g.beginPath();
        for (let k = 0; k <= 6; k++) {
          const ang = u * 0.7 + (k * Math.PI) / 3 - Math.PI / 6;
          const x = cx + Math.cos(ang) * r, y = cy + Math.sin(ang) * r * 0.62;
          if (k) g.lineTo(x, y); else g.moveTo(x, y);
        }
        g.closePath(); g.stroke();
      }
    }

    // 重构阶段：一道竖直的扫描光束从左扫到右（径向渐变做软边，不留矩形接缝）
    function drawVertScan(t) {
      const u = (t / 2800) % 1;
      const x = -120 + easeInOut(u) * (W + 240);
      const midY = (L.paneTop + L.paneBot) / 2, ry = (L.paneBot - L.paneTop) * 0.62;
      g.save();
      g.translate(x, midY);
      g.scale(1, ry / 120);
      const grd = g.createRadialGradient(0, 0, 0, 0, 0, 120);
      grd.addColorStop(0, 'rgba(' + BONE_S + ',.075)');
      grd.addColorStop(0.45, 'rgba(' + BONE_S + ',.028)');
      grd.addColorStop(1, 'rgba(' + BONE_S + ',0)');
      g.fillStyle = grd;
      g.fillRect(-120, -120, 240, 240);
      g.restore();
      g.fillStyle = 'rgba(240,161,42,.30)';
      g.fillRect(x, midY - ry * 0.82, 1, ry * 1.64);
    }
    const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

    // 两侧的字符瀑布：每列一串十六进制，按各自速度向下滚，越靠边越暗。
    // 每列单独摊到一张离屏画布上，只有字符换了一批（约 110ms）才重画，平时每帧只贴两张图。
    const RAIN = [];
    function rainCol(i) {
      let c = RAIN[i];
      if (!c) c = RAIN[i] = { seed: (i * 2654435761) % 4294967296, spd: 0.034 + ((i * 37) % 13) * 0.0075, bucket: -1, cv: null };
      return c;
    }
    function rainPaint(c, i, rows, fs, lh, alpha, edge, bucket) {
      if (!c.cv || c.cv.height !== rows * lh * DPR) {
        c.cv = document.createElement('canvas');
        c.cv.width = Math.ceil(14 * DPR); c.cv.height = Math.ceil(rows * lh * DPR);
      }
      const rg = c.cv.getContext('2d');
      rg.setTransform(DPR, 0, 0, DPR, 0, 0);
      rg.clearRect(0, 0, 14, rows * lh);
      rg.font = '600 ' + fs + 'px ' + MONO;
      rg.textBaseline = 'top';
      for (let k = 0; k < rows; k++) {
        const s = ((k * 7 + i * 13 + bucket + (c.seed % 97)) >>> 0) % 16;
        const fade = 0.35 + 0.65 * (k / rows);
        const a = (0.05 + 0.24 * edge * edge) * fade;
        const hot = s === 15 && fade > 0.8;
        rg.fillStyle = (hot ? 'rgba(240,161,42,' : 'rgba(' + BONE_S + ',') + (hot ? Math.min(0.9, a * 3.4) : a).toFixed(3) + ')';
        rg.fillText('0123456789ABCDEF'[s], 0, k * lh);
      }
      c.bucket = bucket;
    }
    function drawRain(t, alpha) {
      if (alpha <= 0.004) return;
      const fs = 9, lh = 14, gapX = 11, rows = Math.ceil((L.paneBot - L.paneTop) / lh) + 2;
      const bucket = Math.floor(t / 110);
      const H2 = rows * lh;
      const cols = Math.max(1, Math.floor((RAINW - 34) / gapX));
      g.save();
      g.beginPath(); g.rect(0, L.paneTop, W, L.paneBot - L.paneTop); g.clip();   // 只落在代码区，不压顶栏
      for (let side = 0; side < 2; side++) {
        for (let i = 0; i < cols; i++) {
          const c = rainCol(i + side * 8);
          const x = side ? W - 34 - i * gapX : 34 + i * gapX;
          const edge = 1 - i / Math.max(1, cols);
          if (c.bucket !== bucket) rainPaint(c, i + side * 8, rows, fs, lh, alpha, edge, bucket);
          const off = (t * c.spd) % H2;
          // 两侧的瀑布也贴在弧面上：越靠外越压窄、越暗，跟着墙一起往后弯
          const sw = 14 * wallS(x), hv = H2 * wallH(x);
          const xs = wallX(x + 7) - sw / 2;                        // 以列中心为锚做横向压缩
          const yTop = PV() + (L.paneTop - PV()) * wallH(x);       // 顶边随纵向压缩往下走
          g.globalAlpha = alpha * wallA(x);
          // 上下各贴一次，滚出画布的那截从另一头接上
          g.drawImage(c.cv, 0, 0, c.cv.width, c.cv.height, xs, yTop + off - hv, sw, hv);
          g.drawImage(c.cv, 0, 0, c.cv.width, c.cv.height, xs, yTop + off, sw, hv);
        }
      }
      g.globalAlpha = 1;
      g.restore();
    }

    // 锁定阶段：在准星环内缓慢扫过的雷达扇区
    // 半径必须收在 R 以内——早先扫到 0.92S 时扇形一路糊出屏幕，右上角看着像一块污渍
    function drawRadarSweep(t, alpha) {
      if (alpha <= 0.004) return;
      const cx = L.cx, cy = L.cy, R = L.S * 0.62 + 8;
      const a0 = t * 0.00075;
      // 径向渐变：圆心几乎透明，越靠外越亮，扫过时像一束光掠过全息球面
      const grd = g.createRadialGradient(0, 0, R * 0.1, 0, 0, R);
      grd.addColorStop(0, 'rgba(240,161,42,0)');
      grd.addColorStop(0.7, 'rgba(240,161,42,' + (alpha * 0.026).toFixed(3) + ')');
      grd.addColorStop(1, 'rgba(240,161,42,' + (alpha * 0.078).toFixed(3) + ')');
      g.save();
      g.translate(cx, cy);
      for (let i = 0; i < 3; i++) {
        const end = a0 - i * 0.1, start = end - 0.22;
        g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, R, start, end); g.closePath();
        g.globalAlpha = 1 - i * 0.32;
        g.fillStyle = grd; g.fill();
      }
      g.globalAlpha = 1;
      // 前沿那道亮线只画外半段，不拉出一条穿过标志的硬边
      g.strokeStyle = 'rgba(240,161,42,' + (alpha * 0.42).toFixed(3) + ')';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(Math.cos(a0) * R * 0.24, Math.sin(a0) * R * 0.24);
      g.lineTo(Math.cos(a0) * R, Math.sin(a0) * R);
      g.stroke();
      g.restore();
    }

    // ---------- 粒子 / 标志 ----------
    let parts = null, targets = null, logoCanvas = null, logoImg = null, glowLogo = null, snapshot = null;
    function prepareParticles() {
      // 冻结画面：把标题也画进画布，让它和代码一起碎掉
      g.save();
      g.font = '700 ' + Math.round(Math.max(30, Math.min(64, W * 0.05))) + 'px ' + getComputedStyle(title).fontFamily;
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#f1efe9';
      spaced(g, 'SYSTEM REBUILD', W / 2, L.bandY - 8, Math.max(30, Math.min(64, W * 0.05)) * 0.34);
      g.restore();
      snapshot = document.createElement('canvas');
      snapshot.width = cv.width; snapshot.height = cv.height;
      snapshot.getContext('2d').drawImage(cv, 0, 0);
      const sc = document.createElement('canvas');
      // 半分辨率采样改成 0.42：粒子本来就是毛边光点，看不出差别，
      // 但读回的像素少了 30%，冻结那一帧的卡顿跟着降下来
      const Q = 0.42;
      const SW = Math.round(W * Q), SH = Math.round(H * Q);
      sc.width = SW; sc.height = SH;
      const sg = sc.getContext('2d', { willReadFrequently: true });
      sg.drawImage(cv, 0, 0, SW, SH);
      const img = sg.getImageData(0, 0, SW, SH).data;
      parts = [];
      for (let y = 0; y < SH; y++) for (let x = 0; x < SW; x++) {
        const i = (y * SW + x) * 4;
        if (img[i + 3] < 50 || img[i] + img[i + 1] + img[i + 2] < 140) continue;
        parts.push({ x0: x / Q, y0: y / Q, r: img[i], g: img[i + 1], b: img[i + 2] });
      }
      const MAXP = W * H > 2.5e6 ? 6500 : 5200;
      for (let i = parts.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; const tmp = parts[i]; parts[i] = parts[j]; parts[j] = tmp; }
      if (parts.length > MAXP) parts.length = MAXP;
      while (parts.length < 2600) parts.push({ x0: rnd(0, W), y0: rnd(L.paneTop, L.paneBot), r: 170, g: 170, b: 160 });
    }
    async function prepareTargets() {
      logoImg = await logoP;
      const S = L.S;
      const r = logoTargets(logoImg, S, Math.max(2, Math.round(S / 150)));
      targets = r.pts; logoCanvas = r.canvas;
      const TAU = 230;
      parts.forEach((p, i) => {
        const t = targets.length ? targets[(i * 7919) % targets.length] : { x: 0, y: 0, r: 255, g: 255, b: 255 };
        p.tx = L.cx + t.x + rnd(-0.6, 0.6);
        p.ty = L.cy + t.y + rnd(-0.6, 0.6);
        p.cr = !t.fromImg ? (Math.abs(t.x) + Math.abs(t.y) < S * 0.11 || Math.random() < 0.18 ? AMBER : BONE) : [t.r, t.g, t.b];
        const ang = Math.atan2(p.y0 - L.cy, p.x0 - L.cx) + rnd(-0.7, 0.7), spd = rnd(0.12, 0.62);
        // 爆散位移的解析解：x(t) = x0 + v·τ·(1 − e^(−t/τ))
        p.dx = Math.cos(ang) * spd * TAU; p.dy = Math.sin(ang) * spd * TAU;
        p.delay = rnd(0, 0.3);
        p.size = rnd(1, 2.1);
        p.ph = rnd(0, 6.28);
        p.swr = rnd(30, 90);
        const k = 1 - Math.exp(-TL.burst / TAU);
        p.sx = p.x0 + p.dx * k; p.sy = p.y0 + p.dy * k;
      });
    }

    // 粒子层：直接写像素缓冲（加色混合、自动截断），每帧只上传粒子覆盖的区域，再一次贴图。
    // 比几千个矩形路径交给 GPU 逐个细分快得多。
    let pcv = null, pctx = null, pimg = null, pd = null, bx0 = 0, by0 = 0, bx1 = 0, by1 = 0, PW = 0, PH = 0;
    function pBegin() {
      if (!pcv || PW !== Math.ceil(W) || PH !== Math.ceil(H)) {
        PW = Math.ceil(W); PH = Math.ceil(H);
        pcv = document.createElement('canvas'); pcv.width = PW; pcv.height = PH;
        pctx = pcv.getContext('2d');
        pimg = pctx.createImageData(PW, PH); pd = pimg.data;
        bx0 = 0; by0 = 0; bx1 = PW; by1 = PH;
      }
      // 清掉上一帧用过的区域
      for (let y = by0; y < by1; y++) pd.fill(0, (y * PW + bx0) * 4, (y * PW + bx1) * 4);
      bx0 = PW; by0 = PH; bx1 = 0; by1 = 0;
    }
    function pPlot(x, y, r, gg, b, a, size) {
      const xi = x | 0, yi = y | 0;
      if (xi < 0 || yi < 0 || xi >= PW - 2 || yi >= PH - 2) return;
      if (xi < bx0) bx0 = xi; if (yi < by0) by0 = yi;
      if (xi + 2 > bx1) bx1 = xi + 2; if (yi + 2 > by1) by1 = yi + 2;
      const A = a * 255;
      let i = (yi * PW + xi) * 4;
      pd[i] += r; pd[i + 1] += gg; pd[i + 2] += b; pd[i + 3] += A;
      if (size >= 1.6) {
        const A2 = A * 0.55;
        pd[i + 4] += r; pd[i + 5] += gg; pd[i + 6] += b; pd[i + 7] += A2;
        i += PW * 4;
        pd[i] += r; pd[i + 1] += gg; pd[i + 2] += b; pd[i + 3] += A2;
        pd[i + 4] += r; pd[i + 5] += gg; pd[i + 6] += b; pd[i + 7] += A2 * 0.6;
      }
    }
    function pEnd() {
      if (bx1 <= bx0 || by1 <= by0) return;
      pctx.putImageData(pimg, 0, 0, bx0, by0, bx1 - bx0, by1 - by0);
      g.save();
      g.globalCompositeOperation = 'lighter';
      g.drawImage(pcv, bx0, by0, bx1 - bx0, by1 - by0, bx0, by0, bx1 - bx0, by1 - by0);
      g.restore();
    }

    function drawBurst(t) {
      const k = 1 - Math.exp(-t / 230), al = 0.95 - (t / TL.burst) * 0.25;
      const wob = Math.min(1, t / TL.burst) * 6;
      pBegin();
      for (const p of parts) {
        const x = p.x0 + p.dx * k + Math.sin(p.ph + t * 0.006) * wob, y = p.y0 + p.dy * k + Math.cos(p.ph + t * 0.005) * wob;
        pPlot(x, y, p.r, p.g, p.b, al, p.size);
      }
      pEnd();
      // 冲击环 + 速度线 + 六边形余波
      const u = t / TL.burst, rr = easeOut(u) * Math.max(W, H) * 0.7;
      g.strokeStyle = 'rgba(240,161,42,' + (0.5 * (1 - u)).toFixed(3) + ')';
      g.lineWidth = 2 + 10 * (1 - u);
      g.beginPath(); g.arc(L.cx, L.cy, rr, 0, Math.PI * 2); g.stroke();
      // 速度线：从中心往外飞、越飞越淡的短划
      g.strokeStyle = 'rgba(' + BONE_S + ',' + (0.16 * (1 - u)).toFixed(3) + ')';
      g.lineWidth = 1;
      g.beginPath();
      for (let i = 0; i < 48; i++) {
        const ang = (i / 48) * Math.PI * 2 + i * 0.7;
        const r0 = easeOut(u) * Math.max(W, H) * (0.22 + (i % 7) * 0.075);
        const r1 = r0 + 26 + (i % 5) * 16;
        g.moveTo(L.cx + Math.cos(ang) * r0, L.cy + Math.sin(ang) * r0);
        g.lineTo(L.cx + Math.cos(ang) * r1, L.cy + Math.sin(ang) * r1);
      }
      g.stroke();
      // 六边形余波：比圆环慢半拍，跟着地面一起压扁
      for (let k = 0; k < 2; k++) {
        const w = clamp01((t - k * 150) / (TL.burst + 380));
        if (w <= 0 || w >= 1) continue;
        const r2 = easeOut(w) * Math.max(W, H) * 0.42;
        g.strokeStyle = 'rgba(240,161,42,' + (0.20 * (1 - w) * (1 - w) * (1 - w)).toFixed(3) + ')';
        g.lineWidth = 1.2 * (1 - w) + 0.3;
        g.beginPath();
        for (let i = 0; i <= 6; i++) {
          const ang = (i * Math.PI) / 3 + w * 0.5 - Math.PI / 6;
          const x = L.cx + Math.cos(ang) * r2, y = L.cy + Math.sin(ang) * r2 * 0.6;
          if (i) g.lineTo(x, y); else g.moveTo(x, y);
        }
        g.closePath(); g.stroke();
      }
    }
    // 汇聚阶段：从屏幕边缘往中心收的光条，制造「被吸进去」的速度感。
    // 早先是一上来就 56 根纯白实心线，像有人拿指甲在屏幕上刮了几道——现在改成：
    // 淡入 420ms、数量收到 44、中心留 60px 空当（不在正中糊成一团）、
    // 每根都用渐变尾巴（头亮尾隐），读起来是一道道被吸进去的光，不是硬线。
    function drawStreaks(t, alpha) {
      if (alpha <= 0.004) return;
      const cx = L.cx, cy = L.cy, R = Math.hypot(W, H) * 0.55;
      const ramp = 1 - Math.pow(1 - clamp01(t / 420), 2);
      g.save();
      g.lineWidth = 1;
      for (let i = 0; i < 44; i++) {
        const ang = (i / 44) * Math.PI * 2 + (i % 3) * 0.13;
        const u = (t / 900 + i * 0.137) % 1;
        const r0 = 60 + (1 - u) * (1 - u) * R;
        const len = 24 + (i % 5) * 16 + u * 62;
        const a = alpha * ramp * 0.62 * Math.min(1, u * 2.6) * (1 - u * 0.5);
        if (a <= 0.006) continue;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        const x1 = cx + ca * r0, y1 = cy + sa * r0;
        const x0 = cx + ca * (r0 + len), y0 = cy + sa * (r0 + len);
        const warm = i % 7 === 0;
        const rgb = warm ? '240,161,42' : BONE_S;
        const gr = g.createLinearGradient(x0, y0, x1, y1);
        gr.addColorStop(0, 'rgba(' + rgb + ',0)');
        gr.addColorStop(0.72, 'rgba(' + rgb + ',' + (a * (warm ? 1.2 : 0.72)).toFixed(3) + ')');
        gr.addColorStop(1, 'rgba(' + rgb + ',' + (a * 0.95).toFixed(3) + ')');
        g.strokeStyle = gr;
        g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
      }
      g.restore();
    }
    function drawGather(t, fadeOut) {
      const kk = t / TL.gather;
      pBegin();
      const wob = 6 * Math.max(0, 1 - kk * 1.4);
      for (const p of parts) {
        const u = clamp01((kk - p.delay) / 0.7);
        const e = ease(u);
        const sw = (1 - e) * p.swr, a = u * 6 + p.ph;
        const bx = p.sx + Math.sin(p.ph + (TL.burst + t) * 0.006) * wob, by = p.sy + Math.cos(p.ph + (TL.burst + t) * 0.005) * wob;
        // 旋涡：越靠前越绕，最后一瞬才落到位，比直线吸附更有「汇聚」的感觉
        const spin = (1 - e) * (1.7 + (p.ph % 1) * 1.1);
        const cs = Math.cos(spin), sn = Math.sin(spin);
        const vx = (p.tx - bx) * e, vy = (p.ty - by) * e;
        const x = bx + vx * cs - vy * sn + Math.cos(a) * sw;
        const y = by + vx * sn + vy * cs + Math.sin(a) * sw;
        const c = p.cr;
        const tw = u >= 1 ? 0.6 + 0.4 * Math.sin(t * 0.008 + p.ph * 7) : 0.92;
        pPlot(x, y, p.r + (c[0] - p.r) * e, p.g + (c[1] - p.g) * e, p.b + (c[2] - p.b) * e, tw * fadeOut, u >= 1 ? 1.5 : p.size);
      }
      pEnd();
    }
    function drawLogo(alpha, scale) {
      if (!glowLogo) {
        const S = L.S, pad = 60;
        glowLogo = document.createElement('canvas');
        glowLogo.width = S + pad * 2; glowLogo.height = S + pad * 2;
        const gl = glowLogo.getContext('2d');
        gl.shadowColor = 'rgba(240,161,42,.6)'; gl.shadowBlur = 30;
        gl.drawImage(tint(logoCanvas, logoImg), pad, pad, S, S);
        glowLogo.pad = pad;
      }
      g.save();
      g.globalAlpha = alpha;
      const sc = scale == null ? 1 : scale;
      if (sc !== 1) { g.translate(L.cx, L.cy); g.scale(sc, sc); g.translate(-L.cx, -L.cy); }
      g.drawImage(glowLogo, L.cx - L.S / 2 - glowLogo.pad, L.cy - L.S / 2 - glowLogo.pad);
      g.restore();
    }
    // 锁定后从标志中心荡开的三圈脉冲
    function drawPulse(t) {
      for (let i = 0; i < 3; i++) {
        const u = clamp01((t - i * 340) / 1400);
        if (u <= 0 || u >= 1) continue;
        const r = L.S * (0.32 + easeOut(u) * 0.86);
        const a = 0.4 * (1 - u) * (1 - u);
        g.strokeStyle = (i % 2 ? 'rgba(141,185,201,' : 'rgba(240,161,42,') + a.toFixed(3) + ')';
        g.lineWidth = 2.4 * (1 - u) + 0.4;
        g.beginPath(); g.arc(L.cx, L.cy, r, 0, Math.PI * 2); g.stroke();
      }
    }
    function drawHud(t) {
      // 锁定框、侧弧、刻度和读数：全部限制在标志左右两侧，不会压到下方文字
      const S = L.S, cx = L.cx, cy = L.cy;
      const k = easeOut(clamp01(t / 420));
      // 锁定框带一点过冲：先冲过头再收回，像真的「锁住」
      const kb = easeBack(clamp01(t / 480));
      const hx = S / 2 + 16 + (1 - kb) * S * 0.62, hy = S / 2 + 14 + (1 - kb) * S * 0.5, arm = 22;
      g.save();
      g.strokeStyle = 'rgba(240,161,42,' + (0.9 * Math.min(1, kb)).toFixed(3) + ')';
      g.lineWidth = 2;
      for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const x = cx + sx * hx, y = cy + sy * hy;
        g.beginPath(); g.moveTo(x, y - sy * arm); g.lineTo(x, y); g.lineTo(x - sx * arm, y); g.stroke();
      }
      const R = S * 0.62, spin = t * 0.0006;
      g.strokeStyle = 'rgba(141,185,201,' + (0.65 * k).toFixed(3) + ')';
      g.lineWidth = 1.5;
      for (const base of [0, Math.PI]) {
        g.beginPath(); g.arc(cx, cy, R, base - 0.55 + Math.sin(spin) * 0.08, base + 0.55 + Math.sin(spin) * 0.08); g.stroke();
        for (let i = -6; i <= 6; i++) {
          const a = base + i * 0.08 + Math.sin(spin) * 0.08, l = i % 3 === 0 ? 9 : 4;
          g.beginPath(); g.moveTo(cx + Math.cos(a) * (R + 3), cy + Math.sin(a) * (R + 3)); g.lineTo(cx + Math.cos(a) * (R + 3 + l), cy + Math.sin(a) * (R + 3 + l)); g.stroke();
        }
      }
      // 外圈虚线准星：两圈反向转，锁定时逐段点亮
      const R2 = R + 26;
      g.lineWidth = 1;
      for (let ring = 0; ring < 2; ring++) {
        const rr = R2 + ring * 16;
        const dir = ring ? -1 : 1;
        const base = t * 0.00042 * dir + (ring ? 0.9 : 0);
        g.save();
        g.strokeStyle = 'rgba(' + BONE_S + ',' + ((ring ? 0.2 : 0.32) * k).toFixed(3) + ')';
        g.setLineDash(ring ? [2, 26] : [16, 12]);
        g.beginPath();
        g.arc(cx, cy, rr, base, base + Math.PI * 1.42);
        g.stroke();
        g.restore();
      }
      // 缓慢转动的十字准星，只在环内转
      g.save();
      g.translate(cx, cy);
      g.rotate(t * 0.00017);
      g.strokeStyle = 'rgba(240,161,42,' + (0.3 * k).toFixed(3) + ')';
      g.lineWidth = 1;
      const rc = R2 + 34;
      g.beginPath();
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        g.moveTo(Math.cos(a) * (rc - 12), Math.sin(a) * (rc - 12));
        g.lineTo(Math.cos(a) * rc, Math.sin(a) * rc);
      }
      g.stroke();
      g.restore();
      // 全息扫描：一个椭圆扫描盘从上往下扫过标志，像全息投影在逐层成像
      const su = clamp01(t / 650);
      if (su < 1) {
        const yy = cy - S * 0.5 + S * easeOut(su);
        const dy = (yy - cy) / (S * 0.5);
        const rx = S * 0.52 * Math.sqrt(Math.max(0.02, 1 - dy * dy)), ry = rx * 0.22;
        // 走到下沿时收掉，免得在标志下面留一圈浮着的环
        const va = clamp01((0.82 - su) / 0.3);
        g.save();
        g.strokeStyle = 'rgba(160,230,255,' + (0.75 * va).toFixed(3) + ')';
        g.lineWidth = 1.5;
        g.beginPath(); g.ellipse(cx, yy, rx, Math.max(2, ry), 0, 0, Math.PI * 2); g.stroke();
        g.strokeStyle = 'rgba(141,185,201,' + (0.22 * va).toFixed(3) + ')';
        g.lineWidth = 1;
        for (let k = 1; k <= 3; k++) {
          g.beginPath(); g.ellipse(cx, yy - k * 7, rx * (1 - k * 0.045), Math.max(1, ry * (1 - k * 0.05)), 0, 0, Math.PI * 2); g.stroke();
        }
        g.restore();
      }
      // 读数：两侧放得下才画
      g.font = '600 10.5px ' + MONO; g.textBaseline = 'middle';
      const lx = cx - R - 26, rx = cx + R + 26;
      const left = ['SYNC   ' + (100 * k).toFixed(1) + '%', 'NODE   RI-' + String(7 + Math.floor(t / 400) % 3).padStart(2, '0'), 'LINK   ESTABLISHED'];
      const rightTxt = ['LAT  ' + (12 + Math.round(Math.sin(t * 0.004) * 3)) + ' MS', 'CORE PRTS-' + (opts.version || '1.7'), 'AUTH DOCTOR / S'];
      const wL = Math.max(...left.map((s) => g.measureText(s).width)), wR = Math.max(...rightTxt.map((s) => g.measureText(s).width));
      if (lx - wL > 30 && rx + wR < W - 30) {
        g.fillStyle = 'rgba(233,231,225,' + (0.75 * k).toFixed(3) + ')';
        g.textAlign = 'right'; left.forEach((s, i) => g.fillText(s, lx, cy - 18 + i * 18));
        g.textAlign = 'left'; rightTxt.forEach((s, i) => g.fillText(s, rx, cy - 18 + i * 18));
        g.fillStyle = 'rgba(240,161,42,' + (0.6 * k).toFixed(3) + ')';
        g.fillRect(lx - wL, cy - 34, wL, 1); g.fillRect(rx, cy - 34, wR, 1);
      }
      g.restore();
    }
    function drawGlitch(t) {
      // 冻结瞬间：画面切片错位 + 色偏
      const u = t / TL.freeze, n = 9, sh = H / n;
      g.clearRect(0, 0, W, H);
      for (let i = 0; i < n; i++) {
        const off = (Math.random() < 0.6 ? 1 : 0) * (Math.random() - 0.5) * 60 * (1 - u);
        g.drawImage(snapshot, 0, i * sh * DPR, snapshot.width, sh * DPR, off, i * sh, W, sh);
      }
      g.save(); g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.25 * (1 - u);
      g.drawImage(snapshot, 0, 0, snapshot.width, snapshot.height, 6, 0, W, H);
      g.restore();
    }

    function ensureParticles() {
      if (parts) return;
      // 冻结那一刻的定格画面：三块屏都已经收完、屏幕空着，只剩标题和地面网格。
      // 冻结点上的这一帧也就是爆散的底图，粒子就是从这张空屏幕上飞出去的。
      for (const p of windows) advance(p, TL.rebuild);
      // 屏已经全关掉了，这一帧只需要标题带和地面网格
      g.clearRect(0, 0, W, H); drawBand(TL.rebuild);
      while (stepIdx < steps.length) { pushLog(steps[stepIdx][0], steps[stepIdx][1]); stepIdx++; }
      setPct(100);
      prepareParticles();
    }
    let targetsP = null;
    const ensureTargets = () => (targetsP || (targetsP = prepareTargets()));

    // ---------- 主循环：一个时间轴驱动所有阶段 ----------
    const t0 = performance.now() - (freezeAt || 0);
    let phase = '';
    const enter = (ph) => {
      if (phase === ph) return false;
      phase = ph;
      return true;
    };
    // 音频图放到第一帧画出来之后再建：AudioContext 自身要一百多毫秒，
    // 挡在第一帧前面，画面就起不来。晚建的部分由 lag 补回去。
    let sndStarted = !snd;
    const startSnd = () => {
      if (sndStarted) return;
      sndStarted = true;
      snd.bootStart(TL, opts.score, performance.now() - t0);
    };
    // 渲染能力兜底：连续 9 帧都慢于 ~22fps，说明这台机器（或这个窗口）已经
    // 带不动这段动画了。与其让博士盯着幻灯片，不如定格到收尾画面，再开闸。
    let lastFrameAt = 0;
    const dts = [];
    // 慢了先多给一点耐心，别直接跳到结尾：博士要的是这段动画，不是让它消失。
    // 第一次判慢只是把容忍线放宽（有些机器 30Hz + 合成排队就是 30ms 一帧，
    // 画完全看得下去）；反复慢到 10fps 以下才认输，定格到收尾画面。
    let degraded = false;
    const degradeBoot = () => { degraded = true; dts.length = 0; };
    const bailSlow = () => {
      if (done || closing) return;
      root.classList.add('reveal');
      center.style.top = '50%';
      title.textContent = 'PRTS';
      sub.textContent = 'PRIMITIVE RHODES ISLAND TERMINAL SERVICE';
      wel.textContent = '欢迎回来，博士';
      wel.classList.add('lit');
      setPct(100);
      try { g.clearRect(0, 0, W, H); } catch (_) { /* ignore */ }
      setTimeout(() => close(false), 900);
    };

    let lastDrawAt = 0;
    // 兜底：开机动画的每一帧都在这里递归排下一帧。只要 frameBody 里任何一处
    // 抛异常（曾经是音频调度传入负数时间），整条链就断了、画面永远停在原地。
    // 包一层 catch，出错也照常排下一帧，宁可丢一帧也不能让开机卡死。
    function frame(now) {
      const p = frameBody(now);
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          if (done) return;
          if (raf) cancelAnimationFrame(raf);   // 防止在同一帧里排了两条循环
          raf = requestAnimationFrame(frame);
        });
      }
    }
    async function frameBody(now) {
      if (done) return;
      const t = freezeAt != null ? freezeAt : now - t0;
      if (freezeAt == null) {
        if (lastFrameAt) {
          const dt = now - lastFrameAt;
          // 后台标签页的 rAF 本来就会停，不算；可见状态下再慢也要计数——
          // 软件渲染一帧能到 300ms，正是最该兜底的情况
          if (dt > 0 && dt < 8000 && !document.hidden) { dts.push(dt); if (dts.length > 7) dts.shift(); }
          // 中位数慢过 ~18fps 才认为真的很慢。阈值放到 55ms：30Hz 屏幕、
          // 省电模式、或者合成偶尔排队都会让帧间隔到 30ms 左右，
          // 那些情况动画完全看得下去，不该被截断。
          if (t < TL.tGather && dts.length >= 7) {
            const med = [...dts].sort((a, b) => a - b)[3];
            const lim = degraded ? 100 : 55;
            if (med > lim) {
              if (!degraded) degradeBoot();
              else { bailSlow(); return; }
            }
          }
        }
        lastFrameAt = now;
        // 这段序列慢到 52 秒一个循环，60fps 对观感没有任何增益，
        // 但每一帧都要重画整屏网格和几百行代码。压到 ~35fps，绘制成本直接少四成。
        if (lastDrawAt && now - lastDrawAt < 28) { raf = requestAnimationFrame(frame); return; }
        lastDrawAt = now;
      }
      // 标题下面那块椭圆暗底只服务「SYSTEM REBUILD」那一行字。冻结点一到标题就清空了，
      // 底盘却还留在画面正中，于是标志正在成形时中间糊着一团黑斑——从这里起一并撤掉。
      if (t >= TL.tFreeze && center.style.background !== 'none') center.style.background = 'none';
      if (freezeAt != null && freezeAt >= TL.tFreeze) { ensureParticles(); await ensureTargets(); }
      if (t < TL.tFreeze) {
        const rt = Math.max(0, t - TL.prelude);          // 重构阶段自身的时间
        if (enter('A')) { title.textContent = ' '; }
        if (rt > 0 && title.textContent === ' ') title.textContent = 'SYSTEM REBUILD';
        for (const p of windows) advance(p, rt);
        g.clearRect(0, 0, W, H);
        drawPrelude(t);
        if (rt > 0) {
          const fadeIn = clamp01(rt / 280);
          g.save(); g.globalAlpha = fadeIn;
          drawHall(rt, 0.85);
          drawWindows(rt);
          drawBand(rt);
          g.restore();
          drawScan(t);
          drawRain(rt, fadeIn * 0.9);
          drawVertScan(rt);
          setPct(rt / TL.rebuild * 100);
          const want = Math.min(steps.length, Math.floor(rt / TL.rebuild * steps.length));
          while (stepIdx < want) { pushLog(steps[stepIdx][0], steps[stepIdx][1]); stepIdx++; }
          // 屏幕收完之后不再报「000 个模块」，改成一句收束，让这段空场有理由存在。
          // 要等最后一块也真的关掉（closeAt + SHUT）再换字，不然字变了屏还在。
          const closing = rt >= TL.rebuild - CLOSE_TAIL;
          sub.textContent = closing
            ? '重构完成　移交粒子重建'
            : 'PRTS 系统重构中　' + String(rebuiltTotal).padStart(3, '0') + ' 个模块已重建';
        }
      } else if (t < TL.tBurst) {
        if (enter('B')) {
          ensureParticles();
          while (stepIdx < steps.length) { pushLog(steps[stepIdx][0], steps[stepIdx][1]); stepIdx++; }
          setPct(100);
          title.textContent = ''; sub.textContent = '';
          // 标题下面的暗色底盘是给标题垫底的，标题清空后它还留在画面正中，
          // 一眼看过去就是标志成形的过程中间糊了一块黑斑——跟着一起撤掉
          center.style.background = 'none';
          root.classList.add('flash');
          setTimeout(() => root.classList.remove('flash'), 300);
          if (snd) snd.bootFreeze();
          ensureTargets();                         // 异步载入标志，爆散期间完成
        }
        drawGlitch(t - TL.tFreeze);
      } else if (t < TL.tGather || !targets) {
        if (enter('C')) { ensureParticles(); if (snd) snd.bootBurst(TL.burst); g.clearRect(0, 0, W, H); }
        if (!targets) { await ensureTargets(); if (done) return; }
        g.fillStyle = 'rgba(18,19,22,.38)'; g.fillRect(0, 0, W, H);
        drawFloor(t - TL.tBurst, 0.55, H * 0.70);
        g.globalCompositeOperation = 'lighter';
        drawBurst(Math.min(TL.burst, t - TL.tBurst));
        g.globalCompositeOperation = 'source-over';
      } else if (t < TL.tLock) {
        if (enter('D')) { ensureParticles(); await ensureTargets(); if (done) return; if (snd) snd.bootGather(TL.gather); }
        const gt = t - TL.tGather, gu = clamp01(gt / TL.gather);
        g.fillStyle = 'rgba(18,19,22,.3)'; g.fillRect(0, 0, W, H);
        drawFloor(t, 0.5 * (1 - gu * 0.55), H * 0.70);
        drawGlobe(t, 0.85 * gu, 0.55 + 0.45 * gu);
        drawStreaks(gt, 1 - gu * gu);
        g.globalCompositeOperation = 'lighter';
        drawGather(gt, 1);
        g.globalCompositeOperation = 'source-over';
      } else if (t < TL.tEnd) {
        const lt = t - TL.tLock;
        if (enter('E')) {
          ensureParticles(); await ensureTargets(); if (done) return;
          if (snd) snd.bootLock();
          root.style.setProperty('--lcy', L.cy + 'px');
          root.classList.add('flash-soft', 'reveal');
          center.style.top = (L.textTop - FRAME_INSET) + 'px';
          const q = freezeAt != null ? 0 : 1;
          decodeFixed(title, 'PRTS', 520 * q, snd);
          decodeFixed(sub, 'PRIMITIVE RHODES ISLAND TERMINAL SERVICE', 820 * q);
          wel.classList.add('lit');
          decodeFixed(wel, '欢迎回来，博士', 560 * q, snd, 420 * q);
        }
        g.clearRect(0, 0, W, H);
        const fa = clamp01(lt / 380);
        // 地面沉下去，让位给标志；球体从汇聚段接上来，轨道再慢一拍出现
        drawFloor(lt + TL.tLock, 0.4 * (1 - clamp01(lt / 900)), H * 0.74);
        drawRadarSweep(lt + TL.tLock, fa * 0.85);
        drawGlobe(lt + TL.tLock, 0.35 + 0.65 * fa, 1);
        drawOrbits(lt + TL.tLock, fa, 0.86 + 0.14 * easeOut(fa));
        g.globalCompositeOperation = 'lighter';
        drawGather(TL.gather + lt, 1 - clamp01(lt / 600));
        g.globalCompositeOperation = 'source-over';
        drawLogo(fa * 0.96, 0.93 + 0.07 * easeOut(clamp01(lt / 1200)));
        drawHud(lt);
        drawPulse(lt);
      } else {
        return close(false);
      }
      if (!sndStarted) startSnd();                 // 第一帧已经上屏，再花时间建音频
      if (freezeAt == null) raf = requestAnimationFrame(frame);
      else root.dataset.frozen = phase;            // 定格调试：只画一帧
    }
    raf = requestAnimationFrame(frame);
  }

  let tinted = null;
  function tint(c, fromImg) {
    if (fromImg) return c;          // 原图保持原色
    if (tinted) return tinted;
    tinted = document.createElement('canvas');
    tinted.width = c.width; tinted.height = c.height;
    const t = tinted.getContext('2d');
    t.drawImage(c, 0, 0);
    t.globalCompositeOperation = 'source-in';
    const gr = t.createLinearGradient(0, 0, 0, c.height);
    gr.addColorStop(0, '#f2efe6'); gr.addColorStop(1, '#d9d5c9');
    t.fillStyle = gr; t.fillRect(0, 0, c.width, c.height);
    return tinted;
  }
  // 解码文字：每个字放进固定宽度的格子，乱码阶段不会挤动、也不会和别的字重叠
  const GL_LATIN = 'ABCDEFGHJKLMNPRSTUVXYZ0123456789';
  const GL_CJK = '罗德岛终端服务链路神经源石干员档案作战';
  function decodeFixed(el, text, ms, snd, delay) {
    if (delay > 0) { el.textContent = ''; setTimeout(() => decodeFixed(el, text, ms, snd, 0), delay); return; }
    const chars = [...text];
    el.textContent = '';
    const cells = chars.map((ch) => {
      const s = document.createElement('span');
      s.className = 'dc';
      s.textContent = ch;
      el.appendChild(s);
      return s;
    });
    // 先按最终文字量好每格宽度，再锁定
    cells.forEach((s) => { s.style.width = s.getBoundingClientRect().width + 'px'; });
    const pool = (ch) => (/[㐀-鿿＀-￯]/.test(ch) ? GL_CJK : GL_LATIN);
    if (ms <= 0) return;
    if (snd) snd.decodeTicks(Math.min(14, chars.length * 2), ms);
    const t0 = performance.now();
    const step = (now) => {
      const u = Math.min(1, (now - t0) / ms), n = Math.floor(u * chars.length);
      cells.forEach((s, i) => {
        if (i < n || chars[i] === ' ') { s.textContent = chars[i]; s.classList.remove('scr'); }
        else { const p = pool(chars[i]); s.textContent = p[(Math.random() * p.length) | 0]; s.classList.add('scr'); }
      });
      if (u < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  window.PRTSBoot = { run, timeline: TL };
})();
