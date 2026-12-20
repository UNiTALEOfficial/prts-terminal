// PRTS 特效引擎：背景源石粒子、聚光、冲击波、扫描束、数据流、数字滚动、文字解码、示波器
(function () {
  'use strict';
  const AMBER = [244, 195, 27], CYAN = [39, 180, 230], BONE = [233, 231, 225], RED = [226, 72, 63];
  const rgba = (c, a) => 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')';
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  let level = 'max';
  let busy = false;
  let held = false;            // 开机动画期间暂停背景特效（它被闸门完全挡住，画了也看不见）
  let W = 0, H = 0, DPR = 1;
  let cv, ctx, raf = 0, last = 0;
  const mouse = { x: -999, y: -999, tx: -999, ty: -999, on: false };
  // 有没有样式在消费 --mx / --my。默认没有（网格层已移除），需要时设 window.PRTSFX.mouseCss(true)
  let mouseCss = false;
  const shards = [], waves = [], sparks = [], streams = [];
  let beamT = 0, glitchT = 0;

  function setup() {
    cv = document.createElement('canvas');
    cv.id = 'fxBg';
    cv.setAttribute('aria-hidden', 'true');
    document.body.prepend(cv);
    ctx = cv.getContext('2d');
    resize();
    addEventListener('resize', resize);
    addEventListener('mousemove', (e) => {
      mouse.tx = e.clientX; mouse.ty = e.clientY; mouse.on = true;
      // 以前这里每次移动都往 :root 写 --mx / --my，那是给「光标附近点亮网格」用的。
      // 2.2.0 起那个网格层已经 display:none，写它只会让整份文档重新算样式 ——
      // 实测移动鼠标时帧时间 p95 从 16.8 涨到 33.4。没人用就不写。
      if (mouseCss) {
        document.documentElement.style.setProperty('--mx', e.clientX + 'px');
        document.documentElement.style.setProperty('--my', e.clientY + 'px');
      }
    }, { passive: true });
    addEventListener('mouseleave', () => (mouse.on = false));
    addEventListener('mousedown', onDown, true);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) loop(performance.now()); });
  }

  function resize() {
    DPR = Math.min(devicePixelRatio || 1, 1.25);
    W = innerWidth; H = innerHeight;
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
    cv.style.width = W + 'px'; cv.style.height = H + 'px';
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    seed();
  }

  function seed() {
    shards.length = 0;
    const n = level === 'max' ? Math.round(Math.min(90, (W * H) / 22000)) : Math.round(Math.min(40, (W * H) / 50000));
    for (let i = 0; i < n; i++) {
      const r = Math.random();
      shards.push({
        x: Math.random() * W, y: Math.random() * H,
        z: 0.3 + Math.random() * 0.9,                         // 景深：影响大小、速度、视差
        s: 3 + Math.random() * 9,
        a: Math.random() * Math.PI * 2, va: (Math.random() - 0.5) * 0.004,
        vx: (Math.random() - 0.5) * 0.08, vy: -0.03 - Math.random() * 0.12,
        kind: r < 0.55 ? 'tri' : r < 0.85 ? 'dia' : 'hex',
        col: Math.random() < 0.16 ? AMBER : Math.random() < 0.25 ? CYAN : BONE,
        tw: Math.random() * Math.PI * 2
      });
    }
    streams.length = 0;
    const streamCount = document.body && document.body.dataset.glass === 'holo' ? 38 : 26;
    for (let i = 0; i < streamCount; i++) streams.push({ x: Math.random() * W, y: Math.random() * H, v: 1.5 + Math.random() * 4, len: 30 + Math.random() * 120 });
  }

  function onDown(e) {
    if (level === 'off') return;
    waves.push({ x: e.clientX, y: e.clientY, t: 0, max: level === 'max' ? 90 : 50, col: e.target.closest('.btn-exec,.btn-new,.mp-item') ? AMBER : CYAN });
    if (level === 'max') for (let i = 0; i < 10; i++) spark(e.clientX, e.clientY, AMBER);
    const b = e.target.closest('button, .op-item, .chip, .mp-item');
    if (b && !b.closest('.tb-win')) ripple(b, e);
  }
  function spark(x, y, col) {
    const a = Math.random() * Math.PI * 2, v = 1 + Math.random() * 3.5;
    sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, col });
  }
  function ripple(el, e) {
    const r = el.getBoundingClientRect();
    const d = document.createElement('i');
    d.className = 'fx-ripple';
    const size = Math.max(r.width, r.height) * 2.2;
    d.style.cssText = 'width:' + size + 'px;height:' + size + 'px;left:' + (e.clientX - r.left - size / 2) + 'px;top:' + (e.clientY - r.top - size / 2) + 'px';
    if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
    el.appendChild(d);
    setTimeout(() => d.remove(), 650);
  }

  function shape(k, s) {
    ctx.beginPath();
    if (k === 'tri') { ctx.moveTo(0, -s); ctx.lineTo(s * 0.87, s * 0.5); ctx.lineTo(-s * 0.87, s * 0.5); }
    else if (k === 'dia') { ctx.moveTo(0, -s * 1.3); ctx.lineTo(s * 0.7, 0); ctx.lineTo(0, s * 1.3); ctx.lineTo(-s * 0.7, 0); }
    else for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; ctx[i ? 'lineTo' : 'moveTo'](Math.cos(a) * s, Math.sin(a) * s); }
    ctx.closePath();
  }

  // ---- 预渲染精灵（避免每帧新建渐变） ----
  let spot = null, gridSpr = null, gridTmp = null, beamG = null;
  const SPOT_R = 300, GRID_R = 220, CELL = 48;
  function sprites() {
    spot = {};
    for (const [name, col] of [['cyan', CYAN], ['amber', AMBER]]) {
      const c = document.createElement('canvas'); c.width = c.height = SPOT_R * 2;
      const g = c.getContext('2d');
      const gr = g.createRadialGradient(SPOT_R, SPOT_R, 0, SPOT_R, SPOT_R, SPOT_R);
      gr.addColorStop(0, rgba(col, 0.085)); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.fillRect(0, 0, SPOT_R * 2, SPOT_R * 2);
      spot[name] = c;
    }
    // 光标附近点亮的网格：网格图 + 径向遮罩，在小画布里合成
    const D = GRID_R * 2 + CELL * 2;
    gridSpr = document.createElement('canvas'); gridSpr.width = gridSpr.height = D;
    const gg = gridSpr.getContext('2d');
    gg.strokeStyle = rgba(AMBER, 0.18); gg.lineWidth = 1;
    gg.beginPath();
    for (let v = 0.5; v <= D; v += CELL) { gg.moveTo(v, 0); gg.lineTo(v, D); gg.moveTo(0, v); gg.lineTo(D, v); }
    gg.stroke();
    gridTmp = document.createElement('canvas'); gridTmp.width = gridTmp.height = GRID_R * 2;
    beamG = ctx.createLinearGradient(0, 0, 0, 81);
    beamG.addColorStop(0, 'rgba(0,0,0,0)'); beamG.addColorStop(0.92, rgba(CYAN, 0.05)); beamG.addColorStop(1, rgba(CYAN, 0.28));
  }
  let gridMask = null;
  function drawGridSpot(mx, my) {
    const t = gridTmp.getContext('2d');
    const S = GRID_R * 2;
    t.globalCompositeOperation = 'source-over';
    t.clearRect(0, 0, S, S);
    // 网格线对齐页面上的 48px 网格
    const ox = ((mx - GRID_R) % CELL + CELL) % CELL, oy = ((my - GRID_R) % CELL + CELL) % CELL;
    t.drawImage(gridSpr, -ox, -oy);
    if (!gridMask) {
      gridMask = t.createRadialGradient(GRID_R, GRID_R, 0, GRID_R, GRID_R, GRID_R);
      gridMask.addColorStop(0, 'rgba(0,0,0,1)'); gridMask.addColorStop(0.7, 'rgba(0,0,0,.35)'); gridMask.addColorStop(1, 'rgba(0,0,0,0)');
    }
    t.globalCompositeOperation = 'destination-in';
    t.fillStyle = gridMask; t.fillRect(0, 0, S, S);
    ctx.drawImage(gridTmp, mx - GRID_R, my - GRID_R);
  }

  // 透明度分桶：同一颜色、同一透明度档位的图形合并成一次 stroke
  const BUCKETS = 6;
  function bucketStyles(col, maxA) { return Array.from({ length: BUCKETS }, (_, i) => rgba(col, ((i + 1) / BUCKETS) * maxA)); }
  let shardStyles = null, lineStyles = null;

  // 碎片的单位顶点（三种形状各一份，避免每帧再算三角函数、再建数组）
  const shapeVerts = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
  const VS = {
    tri: shapeVerts(3, (i) => { const a = -Math.PI / 2 + i * 2 * Math.PI / 3; return [Math.cos(a), Math.sin(a)]; }),
    dia: [[0, -1.3], [0.7, 0], [0, 1.3], [-0.7, 0]],
    hex: shapeVerts(6, (i) => { const a = i * Math.PI / 3; return [Math.cos(a), Math.sin(a)]; })
  };
  const VX = new Float64Array(6), VY = new Float64Array(6);
  // 填充也按透明度分档合并，避免一颗碎片一次 fill()
  const FILL_B = 4;

  function loop(t) {
    cancelAnimationFrame(raf);
    if (level === 'off' || document.hidden || held) { ctx && ctx.clearRect(0, 0, W, H); return; }
    // 全息标准档只绘制首帧作为静态底图，避免保留整条 Canvas RAF 链。
    if (level === 'normal' && document.body.dataset.glass === 'holo' && last) return;
    raf = requestAnimationFrame(loop);
    const dt = Math.min(50, t - last || 16.7);
    last = t;
    const k = dt / 16.7;
    if (!spot) sprites();
    if (!shardStyles) {
      shardStyles = new Map([[AMBER, bucketStyles(AMBER, 0.9)], [CYAN, bucketStyles(CYAN, 0.9)], [BONE, bucketStyles(BONE, 0.9)]]);
      lineStyles = bucketStyles(CYAN, 0.4);
    }
    ctx.clearRect(0, 0, W, H);

    mouse.x = mouse.tx; mouse.y = mouse.ty;
    const px = mouse.on ? (mouse.x / W - 0.5) : 0, py = mouse.on ? (mouse.y / H - 0.5) : 0;
    const speed = busy ? 3.2 : 1;

    if (mouse.on) {
      const sp = busy ? spot.amber : spot.cyan;
      ctx.drawImage(sp, mouse.x - SPOT_R, mouse.y - SPOT_R);
      drawGridSpot(mouse.x, mouse.y);
    }

    // 源石碎片：按颜色 × 透明度分桶批量描边。
    // 顶点直接写进分桶的 Path2D（以前每颗碎片都先建一个临时 Path2D 再 addPath，
    // 一帧就是一百多个对象，GC 压力大到 p90 从 16.7ms 掉到 33ms）。
    const paths = new Map();
    const fillPaths = new Map();
    const pts = [];
    for (const p of shards) {
      p.x += p.vx * p.z * speed * k; p.y += p.vy * p.z * speed * k; p.a += p.va * speed * k; p.tw += 0.02 * k;
      if (p.y < -20) { p.y = H + 20; p.x = Math.random() * W; }
      if (p.x < -20) p.x = W + 20; else if (p.x > W + 20) p.x = -20;
      const x = p.x - px * 40 * p.z, y = p.y - py * 30 * p.z;
      let near = 0;
      if (mouse.on) { const dx = x - mouse.x, dy = y - mouse.y; const d2 = dx * dx + dy * dy; if (d2 < 48400) near = 1 - Math.sqrt(d2) / 220; }
      const alpha = Math.min(0.9, 0.10 + 0.18 * p.z + 0.06 * Math.sin(p.tw) + near * 0.5);
      const bi = Math.max(0, Math.min(BUCKETS - 1, Math.round((alpha / 0.9) * BUCKETS) - 1));
      const key = p.col === AMBER ? 'a' : p.col === CYAN ? 'c' : 'b';
      const pk = key + bi;
      let path = paths.get(pk);
      if (!path) { path = { col: p.col, bi, p: new Path2D() }; paths.set(pk, path); }

      const s = p.s * p.z * (1 + near * 0.35), ang = p.a + near * 0.6;
      const vs = VS[p.kind], n = vs.length;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      for (let i = 0; i < n; i++) {
        const vx = vs[i][0] * s, vy = vs[i][1] * s;
        VX[i] = x + vx * ca - vy * sa;
        VY[i] = y + vx * sa + vy * ca;
      }
      path.p.moveTo(VX[0], VY[0]);
      for (let i = 1; i < n; i++) path.p.lineTo(VX[i], VY[i]);
      path.p.closePath();

      if (p.col !== BONE && (near > 0.2 || Math.sin(p.tw * 1.7) > 0.96)) {
        const fa = 0.12 + near * 0.25;
        const fb = Math.max(0, Math.min(FILL_B - 1, Math.round((fa / 0.37) * FILL_B) - 1));
        const fk = key + fb;
        let fp = fillPaths.get(fk);
        if (!fp) { fp = { col: p.col, a: ((fb + 1) / FILL_B) * 0.37, p: new Path2D() }; fillPaths.set(fk, fp); }
        fp.p.moveTo(VX[0], VY[0]);
        for (let i = 1; i < n; i++) fp.p.lineTo(VX[i], VY[i]);
        fp.p.closePath();
      }
      pts.push(x, y, near);
    }
    ctx.lineWidth = 1;
    for (const v of paths.values()) { ctx.strokeStyle = shardStyles.get(v.col)[v.bi]; ctx.stroke(v.p); }
    for (const v of fillPaths.values()) { ctx.fillStyle = rgba(v.col, v.a); ctx.fill(v.p); }

    // 连线（plexus）：同样按透明度分桶
    if (level === 'max') {
      const maxD = 120, maxD2 = maxD * maxD;
      const lp = Array.from({ length: BUCKETS }, () => new Path2D());
      const n = pts.length / 3;
      for (let i = 0; i < n; i++) {
        const xi = pts[i * 3], yi = pts[i * 3 + 1], ni = pts[i * 3 + 2];
        for (let j = i + 1; j < n; j++) {
          const dx = xi - pts[j * 3], dy = yi - pts[j * 3 + 1];
          const d2 = dx * dx + dy * dy;
          if (d2 > maxD2) continue;
          const a = (1 - Math.sqrt(d2) / maxD) * (0.05 + Math.max(ni, pts[j * 3 + 2]) * 0.35);
          const bi = Math.max(0, Math.min(BUCKETS - 1, Math.round((a / 0.4) * BUCKETS) - 1));
          lp[bi].moveTo(xi, yi); lp[bi].lineTo(pts[j * 3], pts[j * 3 + 1]);
        }
      }
      for (let b = 0; b < BUCKETS; b++) { ctx.strokeStyle = lineStyles[b]; ctx.stroke(lp[b]); }
      if (mouse.on) {
        const mp = new Path2D();
        for (let i = 0; i < n; i++) if (pts[i * 3 + 2] > 0.35) { mp.moveTo(pts[i * 3], pts[i * 3 + 1]); mp.lineTo(mouse.x, mouse.y); }
        ctx.strokeStyle = rgba(AMBER, 0.22); ctx.stroke(mp);
      }
    }

    // 执行中：两侧数据流（一次描边）
    if (busy || document.body.dataset.glass === 'holo') {
      const sp = new Path2D();
      for (const s of streams) {
        s.y += s.v * k * 2;
        if (s.y - s.len > H) { s.y = -10; s.x = Math.random() < 0.5 ? Math.random() * W * 0.18 : W - Math.random() * W * 0.18; }
        sp.moveTo(s.x, s.y - s.len); sp.lineTo(s.x, s.y);
      }
      ctx.strokeStyle = rgba(document.body.dataset.glass === 'holo' ? CYAN : AMBER, document.body.dataset.glass === 'holo' ? 0.40 : 0.22); ctx.stroke(sp);
    }

    // 扫描束：每 9 秒一次（执行中每 3 秒），渐变复用
    beamT += dt;
    const period = busy ? 3000 : 9000;
    if (beamT > period) beamT = 0;
    if (beamT < 1400) {
      const y = (beamT / 1400) * (H + 160) - 80;
      ctx.save(); ctx.translate(0, y - 80); ctx.fillStyle = beamG; ctx.fillRect(0, 0, W, 81); ctx.restore();
    }

    // 冲击波
    for (let i = waves.length - 1; i >= 0; i--) {
      const w = waves[i]; w.t += dt / 520;
      if (w.t >= 1) { waves.splice(i, 1); continue; }
      const e = 1 - Math.pow(1 - w.t, 3);
      ctx.strokeStyle = rgba(w.col, (1 - w.t) * 0.7);
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(w.x, w.y, 6 + e * w.max, 0, Math.PI * 2); ctx.stroke();
      ctx.save(); ctx.translate(w.x, w.y); ctx.rotate(e * 1.2);
      ctx.strokeStyle = rgba(w.col, (1 - w.t) * 0.5);
      const s = 4 + e * w.max * 0.55; ctx.strokeRect(-s, -s, s * 2, s * 2);
      ctx.restore();
      ctx.lineWidth = 1;
    }
    // 火花
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i]; s.x += s.vx * k; s.y += s.vy * k; s.vx *= 0.94; s.vy *= 0.94; s.life -= 0.03 * k;
      if (s.life <= 0) { sparks.splice(i, 1); continue; }
      ctx.fillStyle = rgba(s.col, s.life);
      ctx.fillRect(s.x - 1, s.y - 1, 2.2, 2.2);
    }

    // 准星
    if (mouse.on && level === 'max') {
      const r = 11 + Math.sin(t / 300) * 1.5;
      ctx.strokeStyle = rgba(busy ? AMBER : BONE, 0.35);
      ctx.beginPath();
      for (let i = 0; i < 4; i++) {
        const a = t / 1400 + i * Math.PI / 2;
        ctx.moveTo(mouse.x + Math.cos(a) * r, mouse.y + Math.sin(a) * r);
        ctx.lineTo(mouse.x + Math.cos(a) * (r + 6), mouse.y + Math.sin(a) * (r + 6));
      }
      ctx.stroke();
    }
    wave(t);
  }

  // ---- 示波器（干员卡） ----
  let wcv = null, wctx = null;
  function wave(t) {
    if (!wcv) {
      wcv = document.getElementById('fxWave');
      if (!wcv) return;
      wctx = wcv.getContext('2d');
    }
    const w = wcv.clientWidth, h = wcv.clientHeight;
    if (!w) return;
    if (wcv.width !== w * DPR) { wcv.width = w * DPR; wcv.height = h * DPR; wctx.setTransform(DPR, 0, 0, DPR, 0, 0); }
    wctx.clearRect(0, 0, w, h);
    wctx.strokeStyle = rgba(BONE, 0.08);
    wctx.beginPath(); for (let x = 0; x < w; x += 12) { wctx.moveTo(x, 0); wctx.lineTo(x, h); } wctx.stroke();
    const amp = busy ? h * 0.38 : h * 0.1;
    const lines = [[AMBER, 0, 1], [CYAN, 1.7, 0.55]];
    for (const [c, ph, m] of lines) {
      wctx.strokeStyle = rgba(c, busy ? 0.95 : 0.6);
      wctx.lineWidth = 1.2;
      wctx.beginPath();
      for (let x = 0; x <= w; x += 2) {
        const u = x / w;
        const env = Math.sin(u * Math.PI);
        const y = h / 2 + env * amp * m * (Math.sin(u * 18 + t / (busy ? 90 : 420) + ph) * 0.6 + Math.sin(u * 47 - t / 160 + ph) * (busy ? 0.4 : 0.12));
        x ? wctx.lineTo(x, y) : wctx.moveTo(x, y);
      }
      wctx.stroke();
    }
  }

  // ---- 对外工具 ----
  function burst(el) {
    if (level === 'off' || !el) return;
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    waves.push({ x, y, t: 0, max: 120, col: AMBER });
    for (let i = 0; i < 24; i++) spark(x, y, i % 3 ? AMBER : CYAN);
  }
  // 数字滚动。每个元素只保留一条动画：流式输出时 renderHud 一秒会被调十几次，
  // 以前每次都起一条新的 rAF 链，700ms 内叠十几条互相覆盖 textContent，
  // 这就是「用久了越来越卡」的来源之一。现在新的直接接管旧的。
  const counters = new WeakMap();   // el -> 目标值
  const counterRaf = new WeakMap(); // el -> 正在跑的 rAF handle
  function countTo(el, value, fmt) {
    if (!el) return;
    fmt = fmt || ((v) => String(Math.round(v)));
    const prev = counters.has(el) ? counters.get(el) : 0;
    counters.set(el, value);
    const running = counterRaf.get(el);
    if (running) { cancelAnimationFrame(running); counterRaf.delete(el); }
    if (level === 'off' || reduce || prev === value) { el.textContent = fmt(value); el.classList.remove('fx-tick'); return; }
    const t0 = performance.now(), dur = 700;
    el.classList.add('fx-tick');
    // 上一条被打断时元素上当前显示的值才是真正的起点，否则数字会往回跳
    let from = prev;
    const shown = parseFloat(String(el.textContent).replace(/[^0-9.-]/g, ''));
    if (!Number.isNaN(shown)) from = shown;
    const step = (now) => {
      const u = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - u, 3);
      el.textContent = fmt(from + (value - from) * e);
      if (u < 1) counterRaf.set(el, requestAnimationFrame(step));
      else { counterRaf.delete(el); el.classList.remove('fx-tick'); }
    };
    counterRaf.set(el, requestAnimationFrame(step));
  }
  const GL = '▮▯/\\<>[]=+*#%01ΣΔΛΞΨ';
  function scramble(el, text) {
    if (!el) return;
    if (level === 'off' || reduce) { el.textContent = text; return; }
    const chars = [...text], t0 = performance.now(), dur = Math.min(700, 120 + chars.length * 30);
    el.dataset.fxs = String(t0);
    const step = (now) => {
      if (el.dataset.fxs !== String(t0)) return;
      const u = Math.min(1, (now - t0) / dur), n = Math.floor(u * chars.length);
      let s = chars.slice(0, n).join('');
      for (let i = n; i < chars.length; i++) s += chars[i] === ' ' ? ' ' : GL[(Math.random() * GL.length) | 0];
      el.textContent = s;
      if (u < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  function glitch() { glitchT = performance.now(); document.body.classList.add('fx-glitch'); setTimeout(() => document.body.classList.remove('fx-glitch'), 380); }

  function setLevel(l) {
    level = reduce ? 'off' : (l || 'max');
    document.body.dataset.fx = level;
    if (cv) { seed(); last = 0; cv.style.display = level === 'off' ? 'none' : ''; loop(performance.now()); }
  }
  function setBusy(b) {
    if (busy === !!b) return;
    busy = !!b;
    document.body.classList.toggle('fx-busy', busy);
    if (busy) beamT = 0;
  }

  function hold(b) {
    held = !!b;
    if (!held && cv) { last = 0; loop(performance.now()); }
  }

  window.PRTSFX = {
    init(l) { setup(); setLevel(l); },
    hold,
    setLevel, setBusy, burst, countTo, scramble, glitch,
    mouseCss: (v) => { mouseCss = !!v; }
  };
})();
