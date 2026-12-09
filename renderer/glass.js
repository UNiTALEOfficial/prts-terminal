/* PRTS 液态玻璃：把 bilalgursen/liquid-glass 的 WebGL 引擎（MIT）接到现有 DOM 上。
   引擎与 dom-snapshot 原样打包在 glass-engine.js / glass-snapshot.js 里，这里只是适配层。 */
(function () {
  'use strict';

  let engine = null;
  const getEngine = () => (engine || (engine = window.LG && window.LG.getGlassEngine()));
  const getDrawDom = () => window.LGSN && window.LGSN.drawDom;

  // 挂哪些面。material: clear = 透明玻璃（按主题取黑白罩色）；tinted = 用宿主自己的底色。
  // 只给大块面挂：38–47px 高的小按钮做透镜时整块都被 bevel 吃掉，会变成一块发灰的板子。
  const TARGETS = [
    ['#newOp', { material: 'tinted', tint: 0.6 }],
    ['#sendBtn', { material: 'tinted', tint: 0.6 }],
    ['#composer', { material: 'clear', tint: 0.42 }],
    ['.dialog', { material: 'tinted', tint: 0.55 }],
    ['.mdl-pop', { material: 'tinted', tint: 0.55 }],
    ['.op-menu', { material: 'tinted', tint: 0.55 }],
  ];

  const views = new Set();
  let mo = null;
  let timer = 0;
  let scanTimer = 0;
  let active = false;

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


  // 玻璃要折射的「背后」不是 DOM 快照能画出来的东西：极光是 body::before/::after
  // 上的 CSS 渐变，快照引擎不认识，画出来是一片纯黑。这里按 CSS 里同样的位置、
  // 颜色、半径，用 canvas 径向渐变重画一遍，再把 DOM 的文字盖上去。
  function paintBackdrop(back, ox, oy, w, h) {
    const light = document.body.dataset.theme === 'light';
    const vw = innerWidth, vh = innerHeight;
    back.save();
    back.fillStyle = light ? '#e9e4d9' : '#05060a';
    back.fillRect(0, 0, w, h);
    let amber = '255,181,84';
    try {
      const v = getComputedStyle(document.body).getPropertyValue('--amber-rgb');
      if (v && v.trim()) amber = v.trim();
    } catch (err) {}
    const blobs = light
      ? [[.18, .20, .42, .48, amber, .40], [.84, .18, .38, .44, '96,162,214', .26], [.70, .92, .54, .56, '176,130,224', .18]]
      : [[.20, .22, .40, .46, amber, .50], [.82, .14, .36, .42, '88,168,235', .50], [.68, .92, .52, .54, '150,96,226', .40], [.08, .84, .30, .36, '224,96,140', .28]];
    for (const [bx, by, rx, ry, rgb, a] of blobs) {
      const cx = bx * vw - ox, cy = by * vh - oy;
      const r = Math.max(rx * vw, ry * vh);
      if (!r) continue;
      back.save();
      back.translate(cx, cy);
      back.scale((rx * vw) / r, (ry * vh) / r);
      const g = back.createRadialGradient(0, 0, 0, 0, 0, r);
      g.addColorStop(0, 'rgba(' + rgb + ',' + a + ')');
      g.addColorStop(.55, 'rgba(' + rgb + ',' + (a * .42).toFixed(3) + ')');
      g.addColorStop(1, 'rgba(' + rgb + ',0)');
      back.fillStyle = g;
      back.fillRect(-r, -r, r * 2, r * 2);
      back.restore();
    }
    const lin = back.createLinearGradient(ox, oy, ox + vw * .88, oy + vh * .47);
    lin.addColorStop(0, 'rgba(' + amber + ',' + (light ? '.05' : '.10') + ')');
    lin.addColorStop(.34, light ? 'rgba(96,150,210,.05)' : 'rgba(96,150,210,.09)');
    lin.addColorStop(.68, light ? 'rgba(150,110,220,.07)' : 'rgba(150,110,220,.13)');
    lin.addColorStop(1, 'rgba(' + amber + ',' + (light ? '.04' : '.07') + ')');
    back.fillStyle = lin;
    back.fillRect(0, 0, w, h);
    back.restore();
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
      { tint: 0.35, refract: 44, dispersion: 0.12, material: 'tinted', overflow: true },
      opts || {}
    );
    if (host.dataset.glassReady !== undefined) return null;
    ensureCss();
    host.style.position = host.style.position || 'relative';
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
      step() { return false; },
      lens(refresh) {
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
        // 画布比宿主大一圈是为了给透镜的斜面留位置，但多出来的这一圈是我们自己
        // 画的背景，和真实背景（极光 + 网格）有细微色差，边缘会露出一个方框。
        // 留 6~8px 够斜面用，肉眼看不出接缝。
        padX = 7;
        padTop = 7;
        padBottom = 10;
        const unit = Math.max(1, h) / 120;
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
          color: o.material === 'tinted' ? ownColor : tintColor,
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
              // 只画背景：DOM 快照画不出 CSS 渐变（极光），会把整块玻璃涂成黑色。
              // 玻璃后面真正该看到的就是极光/底色，文字与控件都是宿主自己的 DOM，
              // 会盖在 canvas 上面，所以这里不需要快照。
              paintBackdrop(back, ox, oy, bw, bh);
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
      drawn: () => { host.dataset.glassReady = ''; },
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
    const rec = { host, view, canvas, ro };
    views.add(rec);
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
    }
    views.clear();
  }

  // 尺寸或可见性变了（隐藏层弹出、窗口缩放）：都重画一次。
  function pokeNow() {
    if (!active) return;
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
    for (const [sel, opts] of TARGETS) {
      document.querySelectorAll(sel).forEach((el) => {
        if (el.dataset.glassReady === undefined && ![...views].some((r) => r.host === el)) {
          attach(el, opts);
        }
      });
    }
  }

  const onScroll = () => poke();

  function activate() {
    if (!window.LG || !window.LGSN) return false;
    active = true;
    ensureCss();
    scan();
    // 首帧布局稳定、主题过渡（.28s）走完之后各补一次
    setTimeout(scan, 300);
    [300, 800, 1500].forEach((t) => setTimeout(pokeNow, t));
    if (!mo) {
      // 打卡/切页/新建作战都会往 DOM 里塞新元素，弹层也会从 hidden 变可见；
      // 两类变化都要重新扫一遍，否则输入框、对话框永远挂不上玻璃。
      mo = new MutationObserver(() => {
        // 流式输出时每个 token 都会触发一次 mutation，扫得不能太勤。
        clearTimeout(scanTimer);
        scanTimer = setTimeout(() => { if (!active) return; scan(); pokeNow(); }, 220);
      });
      mo.observe(document.body, {
        attributes: true,
        attributeFilter: ['hidden', 'class'],
        childList: true,
        subtree: true,
      });
    }
    addEventListener('scroll', onScroll, true);
    addEventListener('resize', onScroll);
    return true;
  }

  function deactivate() {
    active = false;
    if (mo) { mo.disconnect(); mo = null; }
    removeEventListener('scroll', onScroll, true);
    removeEventListener('resize', onScroll);
    clearTimeout(timer);
    detachAll();
  }

  function sync(on) {
    if (on) activate();
    else deactivate();
  }

  window.PRTSGlass = { attach, activate, deactivate, sync, refresh: poke, get active() { return active; } };
})();
