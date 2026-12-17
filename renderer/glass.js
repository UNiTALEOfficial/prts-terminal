/* PRTS 液态玻璃：把 bilalgursen/liquid-glass 的 WebGL 引擎（MIT）接到现有 DOM 上。
   引擎与 dom-snapshot 原样打包在 glass-engine.js / glass-snapshot.js 里，这里只是适配层。 */
(function () {
  'use strict';

  let engine = null;
  const getEngine = () => (engine || (engine = window.LG && window.LG.getGlassEngine()));
  const getDrawDom = () => window.LGSN && window.LGSN.drawDom;

  // 挂哪些面。material: clear = 透明玻璃（按主题取黑白罩色）；tinted = 用宿主自己的底色。
  // 小按钮（38–47px 高）做透镜时整块都被 bevel 吃掉，会变成一块发灰的板子，所以只给大块面。
  // 面板类固定 unit=1：引擎的斜面按 unit 缩放，900px 高的侧栏若照 h/120 算，
  // 光斜面就 300 多像素，整块玻璃会被吃成一圈厚边。
  const TARGETS = [
    // 只给真正「浮在半空、背后是极光或画面」的面挂引擎：
    // 对话框、模型搜索、区域选择、右键菜单。输入框 / 侧栏 / 右栏交给
    // CSS 玻璃（backdrop-filter 直接模糊真实内容，比快照便宜一个数量级）。
    // overflow:false：这四个浮层在液态下都有 20px 圆角，宿主必须保持
    // overflow:hidden 才能把标题黑带 / 条纹 / 画布那圈斜面裁进圆角里。
    // 以前默认把它改成 visible，结果直角全露在外面，还多出一圈发白的边。
    ['.dialog', { material: 'tinted', tint: 0.55, overflow: false, unit: 1 }],
    ['.mdl-pop', { material: 'tinted', tint: 0.55, overflow: false, unit: 1 }],
    ['.zone-pop', { material: 'tinted', tint: 0.55, overflow: false, unit: 1 }],
    ['.op-menu', { material: 'tinted', tint: 0.55, overflow: false, unit: 1 }],
  ];

  const views = new Set();
  let wantActive = false;
  let mo = null;
  let timer = 0;
  let scanTimer = 0;
  let active = false;
  const timers = new Set();
  const targetMos = new Set();
  const targetEls = new Set();
  // 4.4：玻璃预算计数，供性能面板 / 基准读取
  const perf = { scan: 0, pokeNow: 0, dirtyViews: 0, drawMs: 0, attaches: 0, views: 0 };
  try { window.__PRTSGlassPerf = perf; } catch (e) {}
  function later(fn, ms) {
    const id = setTimeout(() => { timers.delete(id); fn(); }, ms);
    timers.add(id);
    return id;
  }
  function observeTarget(el) {
    if (!el || el._glassMo || typeof MutationObserver !== 'function') return;
    try {
      const tmo = new MutationObserver(() => {
        if (!active) return;
        clearTimeout(scanTimer);
        scanTimer = setTimeout(() => { if (!active) return; scan(); pokeNow(); }, 60);
      });
      tmo.observe(el, { attributes: true, attributeFilter: ['hidden', 'class', 'style'] });
      el._glassMo = tmo;
      targetMos.add(tmo);
      targetEls.add(el);
    } catch (e) {}
  }

  function ensureCss() {
    if (document.getElementById('prts-glass-css')) return;
    const st = document.createElement('style');
    st.id = 'prts-glass-css';
    // 引擎自己画玻璃：宿主必须让出底色、边框、阴影与模糊。liquid.css 的同名规则
    // 特异性最高到 (0,4,1) 并且带 !important，这里用重复属性选择器压过去，
    // 同时 style 在运行时插到文档末尾，同权重下也排在后面。
    const ON = 'body[data-glass] [data-glass-ready][data-glass-ready][data-glass-ready][data-glass-ready]';
    st.textContent =
      ON + '{background:transparent!important;border-color:transparent!important;' +
      'box-shadow:none!important;-webkit-backdrop-filter:none!important;backdrop-filter:none!important;}' +
      ON + '::before,' + ON + '::after{display:none!important;}';
    document.head.appendChild(st);
  }

  function radiusOf(el, w, h) {
    const st = getComputedStyle(el);
    const px = (v) => (v.endsWith('%') ? (Math.min(w, h) * parseFloat(v)) / 100 : parseFloat(v) || 0);
    const r = px(st.borderTopLeftRadius);
    return r >= Math.min(w, h) / 2 - 0.5 ? 999 : r;
  }

  function colorOf(css) {
    try {
      const c = getEngine().resolveColor(css);
      return [c[0], c[1], c[2]];
    } catch (e) {
      return [0.04, 0.04, 0.04];
    }
  }


  // =========================================================
  // 极光底：画在一张真实的 canvas 上（#lgAurora）
  // ---------------------------------------------------------
  // body::before / ::after 里的渐变是伪元素，玻璃引擎做背景快照时
  // 根本走不到它们，取到的只有一片黑底 —— 这就是以前「玻璃是块黑板」
  // 的原因。把极光改成真实 canvas 之后，页面看到的是它，快照采到的
  // 也是它，玻璃边缘不会再拼出一块对不齐的方块。
  // =========================================================
  const AUR = { cv: null, c: null, w: 0, h: 0, t0: performance.now(), last: 0, raf: 0, on: false };

  function aurEl() { return document.getElementById('lgAurora'); }

  function blob(c, x, y, rx, ry, rgb, a) {
    const r = Math.max(rx, ry);
    if (!(r > 1)) return;
    c.save();
    c.translate(x, y);
    c.scale(rx / r, ry / r);
    const g = c.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0, 'rgba(' + rgb + ',' + a + ')');
    g.addColorStop(.55, 'rgba(' + rgb + ',' + (a * .42).toFixed(3) + ')');
    g.addColorStop(1, 'rgba(' + rgb + ',0)');
    c.fillStyle = g;
    c.beginPath();
    c.arc(0, 0, r, 0, Math.PI * 2);
    c.fill();
    c.restore();
  }

  function drawAurora(now) {
    const cv = aurEl();
    if (!cv) return;
    if (!AUR.c) AUR.c = cv.getContext('2d');
    const c = AUR.c;
    if (!c) return;
    const W = Math.max(1, innerWidth), H = Math.max(1, innerHeight);
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const t = (now - AUR.t0) / 1000;
    const light = document.body.dataset.theme === 'light';
    let amber = '255,181,84';
    try {
      const v = getComputedStyle(document.body).getPropertyValue('--amber-rgb');
      if (v && v.trim()) amber = v.trim();
    } catch (e) {}
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = light ? '#e9e4d9' : '#05060a';
    c.fillRect(0, 0, W, H);
    const blobs = light
      ? [[.18, .20, .38, .44, amber, .34], [.84, .16, .30, .34, '96,162,214', .26], [.70, .92, .48, .48, '176,130,224', .20]]
      : [[.20, .22, .34, .40, amber, .30], [.86, .12, .30, .36, '88,168,235', .30], [.72, .94, .44, .46, '150,96,226', .26], [.02, .88, .26, .30, '224,96,140', .16]];
    for (let i = 0; i < blobs.length; i++) {
      const [bx, by, rx, ry, rgb, a] = blobs[i];
      // 极慢的漂移：几十秒一轮，几乎察觉不到，但玻璃后面的光是活的
      const dx = Math.sin(t * .13 + i * 1.7) * .02 * W;
      const dy = Math.cos(t * .11 + i * 2.1) * .02 * H;
      const k = 1 + Math.sin(t * .07 + i) * .06;
      blob(c, bx * W + dx, by * H + dy, rx * W * k, ry * H * k, rgb, a);
    }
    const lin = c.createLinearGradient(0, 0, W * .88, H * .47);
    lin.addColorStop(0, 'rgba(' + amber + ',' + (light ? '.05' : '.10') + ')');
    lin.addColorStop(.34, light ? 'rgba(96,150,210,.05)' : 'rgba(96,150,210,.09)');
    lin.addColorStop(.68, light ? 'rgba(150,110,220,.07)' : 'rgba(150,110,220,.13)');
    lin.addColorStop(1, 'rgba(' + amber + ',' + (light ? '.04' : '.07') + ')');
    c.fillStyle = lin;
    c.fillRect(0, 0, W, H);
  }

  function aurStopped() {
    const b = document.body;
    if (!b || b.dataset.fx === 'off' || b.classList.contains('fx-lite') || document.hidden) return true;
    try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
  }

  function aurLoop(ts) {
    // 动效关掉 / 轻量 / 页面隐藏 / 系统要求减少动态效果时只保留一张静态极光，不再逐帧重画
    if (aurStopped()) { AUR.raf = 0; return; }
    AUR.raf = requestAnimationFrame(aurLoop);
    if (ts - AUR.last < 70) return;
    AUR.last = ts;
    drawAurora(ts);
  }

  function stopAurora() {
    AUR.on = false;
    if (AUR.raf) cancelAnimationFrame(AUR.raf);
    AUR.raf = 0;
  }

  function auroraWanted() {
    return document.body.dataset.glass === 'liquid' && !document.body.classList.contains('booting');
  }

  function syncAurora() {
    if (!auroraWanted()) { stopAurora(); return; }
    // 动效从关到开、或主题切换后画布尺寸变了：重画一帧；没有循环就重新起
    if (!AUR.on) { drawAurora(performance.now()); AUR.on = true; }
    if (!AUR.raf && !aurStopped()) AUR.raf = requestAnimationFrame(aurLoop);
    else if (aurStopped()) { drawAurora(performance.now()); }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (AUR.raf) { cancelAnimationFrame(AUR.raf); AUR.raf = 0; } }
    else if (auroraWanted()) syncAurora();
    if (!document.hidden && window.PRTSGlass && typeof window.PRTSGlass.refresh === 'function') {
      try { window.PRTSGlass.refresh(); } catch (e) {}
    }
  });
  window.addEventListener('resize', () => {
    if (AUR.on && !document.hidden && auroraWanted() && !aurStopped()) drawAurora(performance.now());
  });

  // 玻璃背后就是极光：直接从 #lgAurora 截一块贴到背景画布上。
  // 坐标都是 CSS 像素，极光画布本身就是 1:1 的窗口尺寸。
  function paintScene(back, ox, oy, w, h) {
    const light = document.body.dataset.theme === 'light';
    back.fillStyle = light ? '#e9e4d9' : '#05060a';
    back.fillRect(0, 0, w, h);
    const au = aurEl();
    if (au && au.width > 1) {
      try { back.drawImage(au, ox, oy, w, h, 0, 0, w, h); } catch (e) {}
    }
    return true;
  }

  // 往上取「实际看得见的底色」：半透明祖先要一层层压到不透明为止，否则深色主题里
  // 一层 rgba(255,255,255,.06) 的玻璃会被当成白色。
  function surfaceOf(el) {
    const chain = [];
    for (let a = el; a; a = a.parentElement) {
      try {
        const c = getEngine().resolveColor(getComputedStyle(a).backgroundColor);
        if (c && c[3] > 0.002) {
          chain.push(c);
          if (c[3] >= 0.99) break;
        }
      } catch (e) {}
    }
    let col = chain.length && chain[chain.length - 1][3] < 0.99 ? [1, 1, 1] : [0, 0, 0];
    for (let i = chain.length - 1; i >= 0; i--) {
      const c = chain[i];
      col = [col[0] + (c[0] - col[0]) * c[3], col[1] + (c[1] - col[1]) * c[3], col[2] + (c[2] - col[2]) * c[3]];
    }
    return col;
  }

  function attach(host, opts) {
    const e = getEngine();
    if (!e || !getDrawDom()) return null;
    const o = Object.assign(
      { tint: 0.35, refract: 44, dispersion: 0.12, material: 'tinted', overflow: true, pad: 7, unit: 0, color: null },
      opts || {}
    );
    if (host.dataset.glassReady !== undefined) return null;
    ensureCss();
    // 玻璃画布是 absolute，宿主得是「定位元素」才压得住它。但 .mdl-pop / .zone-pop /
    // .op-menu 本来就是 position: fixed —— 写死 relative 会覆盖掉它们，整块掉进
    // 文档流、跑到页面最下面。只在宿主还是 static 时才补 relative。
    let posSet = false;
    if (getComputedStyle(host).position === 'static') {
      host.style.position = 'relative';
      posSet = true;
    }
    host.style.isolation = 'isolate';

    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText =
      'position:absolute;left:0;top:0;z-index:-1;pointer-events:none;width:0;height:0;max-width:none';
    host.insertBefore(canvas, host.firstChild);
    const ctx = canvas.getContext('2d');
    if (o.overflow) host.style.overflow = 'visible';

    let w = 0, h = 0, radius = 0;
    let surface = [0.04, 0.04, 0.04];
    let tintColor = [0, 0, 0];
    let ownColor = [0, 0, 0];
    let ownBorder = null, ownBorderWidth = 0;
    let padX = 16, padTop = 16, padBottom = 22;

    // 宿主自己的底色与边线：读的时候先把玻璃摘掉，读完再戴回去。
    function readOwn() {
      const had = host.hasAttribute('data-glass-ready');
      if (had) host.removeAttribute('data-glass-ready');
      const st = getComputedStyle(host);
      const fill = e.resolveColor(st.backgroundColor);
      const bw = st.borderTopStyle === 'solid' ? parseFloat(st.borderTopWidth) || 0 : 0;
      const bc = e.resolveColor(st.borderTopColor);
      if (had) host.setAttribute('data-glass-ready', '');
      const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
      ownColor = mix(surface, [fill[0], fill[1], fill[2]], fill[3]);
      ownBorderWidth = bw;
      ownBorder = bw > 0 && bc[3] > 0.02 ? [bc[0], bc[1], bc[2]] : null;
    }

    const view = {
      canvas,
      ctx,
      dirty: true,
      visible: true,
      _t0: 0,
      step() { return false; },
      lens(refresh) {
        view._t0 = performance.now();
        if (refresh) {
          w = host.offsetWidth;
          h = host.offsetHeight;
          radius = radiusOf(host, w, h);
          surface = surfaceOf(host.parentElement);
          // 色调跟主题走：切主题时 .stage 有 0.28s 的 background-color 过渡，若按当下
          // 算出的灰值取色，会在过渡中间取到「还没变暗的纸色」，玻璃就一直停在浅色。
          const dark = document.body.dataset.theme === 'dark';
          tintColor = dark ? [0.02, 0.02, 0.03] : [1, 1, 1];
          readOwn();
        }
        if (w < 2 || h < 2) return null;
        // 画布比宿主大一圈是为了给透镜的斜面留位置。滚动容器（侧栏 / 卡片）
        // 不能改成 visible，否则内容越界、滚动条乱跳；它们用自己的 pad=0，
        // 画布正好贴合宿主，斜面在内部收边。
        padX = o.pad;
        padTop = o.pad;
        padBottom = o.pad;
        const unit = o.unit || Math.max(1, h) / 120;
        const r = host.getBoundingClientRect();
        return {
          left: -padX - host.clientLeft,
          top: -padTop - host.clientTop,
          width: w + 2 * padX,
          height: h + padTop + padBottom,
          unit,
          cx: padX + w / 2,
          cy: padTop + h / 2,
          hx: w / 2,
          hy: h / 2,
          radius,
          bodyX: 0,
          bevel: 120 * 0.42 * unit,
          shadow: 0.066,
          shadowSoftness: 20.4,
          shadowOffset: 11,
          strength: 1,
          // 侧栏 / 右栏在浅色主题里本来就是深色仪表轨：玻璃要保住深底，
          // 否则白字落在浅色极光上直接看不见。显式给一个深色，不靠读宿主。
          color: o.material === 'tinted' ? (o.color || ownColor) : tintColor,
          border: o.material === 'tinted' && ownBorder ? [ownBorder, ownBorder] : undefined,
          borderAlpha: ownBorder ? 1 : undefined,
          borderWidth: ownBorderWidth || undefined,
          surface,
          edgeClear: 0.2,
          cursorLight: true,
          pointerLight: true,
          refraction: {
            paint(back) {
              const rr = host.getBoundingClientRect();
              const ox = rr.left - padX, oy = rr.top - padTop;
              const bw = w + 2 * padX, bh = h + padTop + padBottom;
              // 从共用场景里截一块：极光 + 玻璃后面真实的文字与控件，
              // 引擎再对它做折射与磨砂。宿主自己的 DOM 会盖在 canvas 上，
              // 快照时按 data-glass-ready 跳过了，所以不会重影。
              paintScene(back, ox, oy, bw, bh);
              return true;
            },
            refract: o.refract,
            magnify: 0,
            dispersion: o.dispersion,
            blurCenter: 0.35,
            blurEdge: 2.2,
            frost: o.tint,
            blur: 0,
            bezel: undefined,
          },
          screenX: r.left + r.width / 2,
          screenY: r.top + r.height / 2,
          scale: 1,
        };
      },
      drawn: () => {
        if (view._t0) { perf.drawMs = +(perf.drawMs + Math.max(0, performance.now() - view._t0)).toFixed(1); view._t0 = 0; }
        host.dataset.glassReady = '';
      },
      lost: () => { delete host.dataset.glassReady; },
    };
    e.add(view);
    e.wake();
    // 宿主自己变高变窄（输入框长高、对话框换内容）时引擎收不到通知，自己盯尺寸
    const ro = new ResizeObserver(() => {
      view.dirty = true;
      e.wake();
    });
    ro.observe(host);
    const rec = { host, view, canvas, ro, posSet };
    views.add(rec);
    perf.attaches++;
    perf.views = views.size;
    return rec;
  }

  function detachAll() {
    for (const rec of views) {
      try { getEngine().remove(rec.view); } catch (e) {}
      try { rec.ro.disconnect(); } catch (e) {}
      rec.canvas.remove();
      delete rec.host.dataset.glassReady;
      // 挂玻璃时为了透镜出边把 overflow 改成 visible，摘掉时要还原，
      // 否则切回流体/平面后输入框的直角会露在外面。
      rec.host.style.removeProperty('overflow');
      rec.host.style.removeProperty('isolation');
      // relative 是这里补的才摘掉；弹层自己的 fixed 不能动
      if (rec.posSet) rec.host.style.removeProperty('position');
    }
    views.clear();
    perf.views = 0;
  }

  // 尺寸或可见性变了（隐藏层弹出、窗口缩放）：都重画一次。
  function pokeNow() {
    if (!active) return;
    perf.pokeNow++;
    perf.dirtyViews += views.size;
    const e = getEngine();
    if (!e) return;
    for (const rec of views) rec.view.dirty = true;
    e.wake();
  }
  function poke() {
    if (!active) return;
    clearTimeout(timer);
    timer = setTimeout(pokeNow, 120);
  }

  function scan() {
    if (!active) return;
    perf.scan++;
    for (const [sel, opts] of TARGETS) {
      document.querySelectorAll(sel).forEach((el) => {
        observeTarget(el);
        if (el.dataset.glassReady === undefined && ![...views].some((r) => r.host === el)) {
          attach(el, opts);
        }
      });
    }
  }

  const onScroll = () => poke();

  function activate() {
    if (!window.LG || !window.LGSN) return false;
    // 启动序列期间先不挂：满屏动画加整页快照会把开机画面拖死。
    // 等 body 去掉 booting（watchBody 里盯着 class）再真正开。
    if (document.body.classList.contains('booting')) { wantActive = true; return false; }
    wantActive = false;
    active = true;
    ensureCss();
    scan();
    // 首帧布局稳定、主题过渡（.28s）走完之后各补一次
    later(scan, 300);
    [300, 800, 1500].forEach((t) => later(pokeNow, t));
    if (!mo) {
      // 4.4：只盯 body 自身属性/直接子节点，四类浮层目标各自挂 attributes 观察；
      // 不再监听整棵子树与全局 scroll，流式 token 不会反复触发扫描。
      mo = new MutationObserver(() => {
        if (!active) return;
        clearTimeout(scanTimer);
        scanTimer = setTimeout(() => { if (!active) return; scan(); pokeNow(); }, 120);
      });
      mo.observe(document.body, {
        attributes: true,
        attributeFilter: ['data-glass', 'data-theme', 'data-fx', 'class'],
        childList: true,
      });
    }
    addEventListener('scroll', onScroll, true);
    addEventListener('resize', onScroll);
    return true;
  }

  function deactivate() {
    active = false;
    if (mo) { mo.disconnect(); mo = null; }
    for (const tmo of targetMos) { try { tmo.disconnect(); } catch (e) {} }
    targetMos.clear();
    for (const el of targetEls) { try { delete el._glassMo; } catch (e) {} }
    targetEls.clear();
    for (const id of timers) clearTimeout(id);
    timers.clear();
    removeEventListener('scroll', onScroll, true);
    removeEventListener('resize', onScroll);
    clearTimeout(timer);
    clearTimeout(scanTimer);
    timer = 0; scanTimer = 0;
    detachAll();
  }

  function sync(on) {
    if (on) activate();
    else { wantActive = false; deactivate(); }
  }

  // 质感 / 主题 / 动效一换，极光底要跟着重来。这一层与引擎无关：
  // 没有 WebGL2 时页面照样要有极光，只是玻璃退回 CSS 实现。
  function watchBody() {
    syncAurora();
    try {
      let lastSig = '';
      new MutationObserver(() => {
        const b = document.body;
        const sig = (b.dataset.glass || '') + '|' + (b.dataset.theme || '') + '|' + (b.dataset.fx || '') + '|' + b.classList.contains('fx-lite');
        const changed = sig !== lastSig;
        lastSig = sig;
        syncAurora();
        // 开机结束：正片的玻璃这时才挂；开机期间积压的场景也重拍一次
        if (!b.classList.contains('booting')) {
          if (wantActive && !active) activate();
          else if (changed && active) poke();
        }
      }).observe(document.body, {
        attributes: true,
        attributeFilter: ['data-glass', 'data-theme', 'data-fx', 'class'],
      });
    } catch (e) {}
    addEventListener('resize', () => { if (auroraWanted()) syncAurora(); });
  }
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', watchBody, { once: true });
  else watchBody();

  window.PRTSGlass = { attach, activate, deactivate, sync, refresh: poke, get active() { return active; } };
})();
