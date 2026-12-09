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
  let active = false;

  function ensureCss() {
    if (document.getElementById('prts-glass-css')) return;
    const st = document.createElement('style');
    st.id = 'prts-glass-css';
    st.textContent =
      '[data-glass-ready]{background:transparent!important;border-color:transparent!important;' +
      'box-shadow:none!important;-webkit-backdrop-filter:none!important;backdrop-filter:none!important;}' +
      '[data-glass-ready]::before,[data-glass-ready]::after{display:none!important;}';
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
        padX = Math.max(14, Math.ceil(h * 0.12) + 8);
        padTop = Math.max(14, Math.ceil(h * 0.12) + 8);
        padBottom = Math.max(padTop, Math.ceil(h * 0.28));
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
              back.fillStyle = 'rgb(' + surface.map((v) => Math.round(v * 255)).join(',') + ')';
              back.fillRect(0, 0, w + 2 * padX, h + padTop + padBottom);
              try {
                getDrawDom()(back, document.body, {
                  origin: { left: rr.left - padX, top: rr.top - padTop },
                  region: {
                    left: rr.left - padX,
                    top: rr.top - padTop,
                    right: rr.left + w + padX,
                    bottom: rr.top + h + padBottom,
                  },
                  skip: (el) => el === host || el.hasAttribute('data-glass-skip'),
                  onStale: () => { view.dirty = true; e.wake(); },
                });
              } catch (err) {}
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
      mo = new MutationObserver(poke);
      mo.observe(document.body, { attributes: true, attributeFilter: ['hidden'], subtree: true });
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
