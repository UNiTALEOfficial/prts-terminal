// PRTS 音效：全部用 Web Audio 实时合成（不附带任何受版权保护的音频）。
// 博士可以把自己的音乐放进安装目录的 sounds 文件夹（boot.mp3 / .ogg / .m4a / .wav / .flac），
// 开机时会和合成音效一起播放，进入主界面后自动淡出。
(function () {
  'use strict';
  let ctx = null, master = null, sfx = null, verbIn = null, bootBus = null, noiseBuf = null;
  let music = null, musicGain = null, lagT = 0, musicOn = false;
  let enabled = true, volume = 0.7, meter = null, meterBuf = null;
  /** 当前输出电平（RMS 与峰值，0~1），用于自检 */
  function level() {
    if (!meter) return { state: ctx ? ctx.state : 'none', rms: 0, peak: 0 };
    meterBuf = meterBuf || new Float32Array(meter.fftSize);
    meter.getFloatTimeDomainData(meterBuf);
    let sum = 0, peak = 0;
    for (const v of meterBuf) { sum += v * v; const a = Math.abs(v); if (a > peak) peak = a; }
    return { state: ctx.state, rms: Math.sqrt(sum / meterBuf.length), peak };
  }

  function ensure() {
    if (!enabled) return null;
    if (ctx) { if (ctx.state === 'suspended') ctx.resume().catch(() => {}); return ctx; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try { ctx = new AC({ latencyHint: 'interactive' }); } catch { return null; }
    master = ctx.createGain();
    master.gain.value = volume;
    // 压缩器防止多层音效叠加时破音
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.knee.value = 12; comp.ratio.value = 5; comp.attack.value = 0.004; comp.release.value = 0.2;
    master.connect(comp); comp.connect(ctx.destination);
    meter = ctx.createAnalyser(); meter.fftSize = 2048;
    comp.connect(meter);
    sfx = ctx.createGain(); sfx.connect(master);
    // 混响：用衰减噪声生成脉冲响应
    const verb = ctx.createConvolver();
    verb.buffer = impulse(2.8, 2.4);
    const verbOut = ctx.createGain(); verbOut.gain.value = 0.5;
    verb.connect(verbOut); verbOut.connect(master);
    verbIn = verb;
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // 自动播放被拦截时，第一次点击 / 按键后恢复
    const wake = () => { if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {}); };
    addEventListener('pointerdown', wake, { capture: true });
    addEventListener('keydown', wake, { capture: true });
    return ctx;
  }
  function impulse(sec, decay) {
    const len = Math.floor(ctx.sampleRate * sec);
    const b = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return b;
  }
  function env(g, t, peak, attack, dur) {
    g.gain.cancelScheduledValues(t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + Math.max(0.002, attack));
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(attack + 0.01, dur));
  }
  function out(node, dest, wet) {
    node.connect(dest || sfx);
    if (wet) { const w = ctx.createGain(); w.gain.value = wet; node.connect(w); w.connect(verbIn); }
  }
  /** 振荡器：频率可从 f0 滑到 f1 */
  function tone(o) {
    o.t = Math.max(o.t || 0, ctx.currentTime + 0.005);
    
    const t = o.t, dur = o.dur;
    const osc = ctx.createOscillator();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(o.f0, t);
    if (o.f1 && o.f1 !== o.f0) osc.frequency.exponentialRampToValueAtTime(o.f1, t + (o.glide || dur));
    if (o.detune) osc.detune.value = o.detune;
    const g = ctx.createGain();
    env(g, t, o.gain, o.attack || 0.005, dur);
    let node = g;
    osc.connect(g);
    if (o.lp) {
      const f = ctx.createBiquadFilter(); f.type = 'lowpass';
      f.frequency.setValueAtTime(o.lp, t);
      if (o.lp1) f.frequency.exponentialRampToValueAtTime(o.lp1, t + dur);
      g.connect(f); node = f;
    }
    out(node, o.dest, o.wet);
    osc.start(t); osc.stop(t + dur + 0.05);
  }
  /** 滤波噪声：type 为滤波器类型，频率可扫 */
  function noise(o) {
    o.t = Math.max(o.t || 0, ctx.currentTime + 0.005);
    const t = o.t, dur = o.dur;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf; src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = o.type || 'bandpass';
    f.frequency.setValueAtTime(o.f0, t);
    if (o.f1) f.frequency.exponentialRampToValueAtTime(o.f1, t + dur);
    f.Q.value = o.q || 1;
    const g = ctx.createGain();
    env(g, t, o.gain, o.attack || 0.005, dur);
    src.connect(f); f.connect(g);
    out(g, o.dest, o.wet);
    src.start(t, Math.random() * 1.5); src.stop(t + dur + 0.05);
  }
  const kick = (t, f0, f1, dur, gain, dest) => tone({ t, f0, f1, dur, gain, attack: 0.003, glide: dur * 0.6, dest });

  // ================= 开机配乐 =================
  // 全部实时合成，不随程序分发任何音频文件。
  // 走向照《生命流》的听感写：D 小调 → 降 B 大调 → F 大调，钢琴由疏到密、弦乐在底下慢慢铺开，
  // 到标志锁定那一刻落到 F 大调主和弦上。整段跟开机动画逐段对齐，不留空档。
  // score = 'lifeline'（默认，钢琴 + 弦乐）| 'ambient'（2.1.0 的气声 + 铃音）
  // 博士把音频文件放进安装目录的 sounds 文件夹时，这段合成配乐会自动退到背景。
  let tlRef = null, scoreStyle = 'lifeline';

  // ---------- 音高 ----------
  const STEP2 = { C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11 };
  function hz(name) {
    const m = /^([A-G]#?)(-?\d)$/.exec(name);
    return m ? 440 * Math.pow(2, (STEP2[m[1]] + (+m[2] + 1) * 12 - 69) / 12) : 440;
  }

  // ---------- 钢琴 ----------
  // 加性合成：七八个分音，高次分音衰减更快；两条「琴弦」各偏 ±1.6 音分，出拍音；
  // 起音处补一点锤击噪声。听起来比单纯的正弦/三角波更像真琴。
  const PARTIAL = [1, 0.62, 0.34, 0.20, 0.12, 0.075, 0.045, 0.028];
  function piano(t, name, gain, dest, dur) {
    t = Math.max(t, ctx.currentTime + 0.005);
    const f0 = hz(name);
    dur = dur || Math.max(1.4, 4.6 - f0 / 320);      // 低音更长，高音更短
    const B = 0.00035;                                // 不谐和度
    for (let s = -1; s <= 1; s += 2) {
      PARTIAL.forEach((a, i) => {
        const n = i + 1;
        const f = f0 * n * Math.sqrt(1 + B * n * n);
        if (f > 15000) return;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, t);
        osc.detune.value = s * 1.6;
        const d = dur / (1 + i * 0.85);                // 分音越高衰减越快
        const g = ctx.createGain();
        const lv = (gain * a) / 2;
        g.gain.setValueAtTime(0.00001, t);
        g.gain.linearRampToValueAtTime(lv, t + 0.006 + i * 0.001);
        g.gain.exponentialRampToValueAtTime(lv * 0.22, t + Math.min(d * 0.55, 0.9));
        g.gain.exponentialRampToValueAtTime(0.00001, t + d);
        osc.connect(g);
        out(g, dest, 0.34 + (1 - i / PARTIAL.length) * 0.22);
        osc.start(t); osc.stop(t + d + 0.05);
      });
    }
    // 锤击：起音瞬间的一点低频噪声，给个「木头」的质感
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.playbackRate.value = 0.7;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass';
    bp.frequency.value = Math.min(2600, f0 * 3.2); bp.Q.value = 1.2;
    const hg = ctx.createGain();
    hg.gain.setValueAtTime(0.00001, t);
    hg.gain.linearRampToValueAtTime(gain * 0.06, t + 0.003);
    hg.gain.exponentialRampToValueAtTime(0.00001, t + 0.11);
    src.connect(bp); bp.connect(hg); out(hg, dest, 0.3);
    src.start(t); src.stop(t + 0.14);
  }

  // ---------- 弦乐 ----------
  // 每个音三层锯齿波 + 慢起音 + 缓慢的音高抖动，过一道低通；起音比琴慢，收得也慢。
  function strings(t, freqs, dur, gain, dest, o) {
    t = Math.max(t, ctx.currentTime + 0.005);
    o = o || {};
    const atk = Math.min(o.attack == null ? 1.4 : o.attack, dur * 0.45);
    const rel = Math.min(o.release == null ? 1.6 : o.release, dur * 0.45);
    const hold = Math.max(0.05, dur - atk - rel);
    freqs.forEach((name) => {
      const f = typeof name === 'number' ? name : hz(name);
      for (let d = -1; d <= 1; d++) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(f, t);
        osc.detune.setValueAtTime(d * 7, t);
        // 颤音：整段轻微上下摆动，避免合成味的「死板」
        const lfo = ctx.createOscillator(); lfo.frequency.value = 4.6 + Math.random() * 0.8;
        const lg = ctx.createGain(); lg.gain.value = 3.2;
        lfo.connect(lg); lg.connect(osc.detune);
        const g = ctx.createGain();
        const lv = gain / 3;
        g.gain.setValueAtTime(0.00001, t);
        g.gain.linearRampToValueAtTime(lv, t + atk);
        g.gain.setValueAtTime(lv, t + atk + hold);
        g.gain.linearRampToValueAtTime(0.00001, t + dur);
        const lp = ctx.createBiquadFilter(); lp.type = 'lowpass';
        lp.frequency.setValueAtTime(o.lp || 900, t);
        if (o.lp1) lp.frequency.linearRampToValueAtTime(o.lp1, t + dur);
        lp.Q.value = 0.6;
        osc.connect(g); g.connect(lp); out(lp, dest, o.wet == null ? 0.62 : o.wet);
        osc.start(t); osc.stop(t + dur + 0.1);
        lfo.start(t); lfo.stop(t + dur + 0.1);
      }
    });
  }

  /** 一声很低的鼓：只在冻结与锁定用 */
  function boom(t, gain, dest) {
    t = Math.max(t, ctx.currentTime + 0.005);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(74, t);
    osc.frequency.exponentialRampToValueAtTime(28, t + 1.1);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.00001, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.00001, t + 2.2);
    osc.connect(g); out(g, dest, 0.35);
    osc.start(t); osc.stop(t + 2.3);
  }
  /** 反向镲：一串渐强的窄带噪声，停在冻结那一刻 */
  function swell(t, dur, gain, dest) {
    t = Math.max(t, ctx.currentTime + 0.005);
    const src = ctx.createBufferSource(); src.buffer = noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 0.8;
    f.frequency.setValueAtTime(900, t); f.frequency.linearRampToValueAtTime(5200, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.00001, t);
    g.gain.linearRampToValueAtTime(gain, t + dur);
    g.gain.linearRampToValueAtTime(0.00001, t + dur + 0.35);
    src.connect(f); f.connect(g); out(g, dest, 0.8);
    src.start(t, Math.random()); src.stop(t + dur + 0.4);
  }

  // ---------- 主题 ----------
  // 四小节骨架：Dm ／ B♭ ／ F ／ C（最后回到 Dm 的挂留），旋律只用 D 小调音阶内的音。
  const CH = {
    Dm: ['D3', 'F3', 'A3', 'D4'],
    Bb: ['A#2', 'D3', 'F3', 'A#3'],
    F:  ['F2', 'A2', 'C3', 'F3'],
    C:  ['C3', 'E3', 'G3', 'C4'],
  };
  // 重构段的旋律按「小节 × 拍」记，不按绝对毫秒 —— 段长从 3.2 秒拉到 5.2 秒以后，
  // 小节自己会变长，写死毫秒的话后半段就没声音了。
  // 走向仍是《生命流》的 Dm → 降 B → F，三小节，每小节四拍。
  const THEME_BEATS = [
    [0, 'A4', .080], [1, 'D5', .095], [2, 'E5', .088], [3, 'F5', .105],
    [4, 'A#4', .082], [5, 'D5', .092], [6, 'F5', .098], [7, 'E5', .078],
    [8, 'F5', .090], [9, 'A5', .100], [10, 'G5', .085], [11, 'F5', .095],
  ];
  // 左手：每两拍一个根音
  const BASS_BEATS = [[0, 'D2', .105], [2, 'A2', .075], [4, 'A#1', .095], [6, 'F2', .080], [8, 'F2', .100], [10, 'C3', .078]];

  function scoreStart(tl) {
    const B = bootBus, t0 = ctx.currentTime + 0.07 - (lagT || 0) / 1000;
    const at = (ms) => t0 + ms / 1000;
    const P = tl.prelude || 0, R = tl.rebuild, FZ = tl.freeze, BU = tl.burst, GA = tl.gather;
    const tFz = P + R, tBu = tFz + FZ, tGa = tBu + BU, tLk = tGa + GA;
    const sec = (ms) => ms / 1000;
    const P0 = at(P);

    if (scoreStyle === 'ambient') return ambientStart(tl);

    // —— 静场：一声低 D，加一层极轻的弦 ——
    piano(at(60), 'D2', 0.115, B, 6.5);
    piano(at(60), 'A3', 0.035, B, 4.2);
    strings(t0, ['D3', 'A3'], sec(P) + 1.4, 0.020, B, { attack: 1.0, release: 1.2, lp: 620, lp1: 1000 });
    if (P > 400) piano(at(P - 220), 'D4', 0.045, B, 3.4);

    // —— 重构：三小节。Dm → 降 B → F，弦乐分三段铺在底下 ——
    const bar = (tFz - P) / 3;
    strings(P0, CH.Dm, sec(bar) + 0.9, 0.030, B, { attack: 1.2, release: 0.8, lp: 780, lp1: 1400 });
    strings(at(P + bar), CH.Bb, sec(bar) + 1.1, 0.032, B, { attack: 0.7, release: 1.0, lp: 820, lp1: 1700 });
    strings(at(P + bar * 2), CH.F, sec(bar) + 1.3, 0.034, B, { attack: 0.6, release: 1.2, lp: 860, lp1: 1900 });
    BASS_BEATS.forEach(([b, n, g]) => piano(at(P + b * bar / 4), n, g, B, 4.6));
    THEME_BEATS.forEach(([b, n, g]) => piano(at(P + b * bar / 4), n, g, B));
    // 分解和弦：八分音符，压得很轻，托在旋律下面；后两小节换成各自的和弦音
    const ARP = [['D4', 'A4', 'F4', 'D5'], ['A#3', 'F4', 'D4', 'F4'], ['F4', 'C5', 'A4', 'F5']];
    for (let k = 0; k < 3; k++) {
      for (let ms = 200, i = 0; ms < bar - 60; ms += 400, i++) piano(at(P + k * bar + ms), ARP[k][i % 4], 0.017 - k * 0.001, B, 2.0);
    }
    // 最后半秒收紧：一串上行，把冻结顶起来
    ['A5', 'C6', 'D6'].forEach((n, i) => piano(at(tFz - 340 + i * 90), n, 0.052, B, 2.0));
    swell(at(tFz - 620), 0.62, 0.055, B);

    // —— 散落 → 汇聚：这一段由 bootBurst / bootGather 接上，这里只留尾巴 ——
    strings(at(tBu), ['A#2', 'D3', 'F3'], sec(tGa - tBu) + 0.8, 0.022, B, { attack: 0.7, release: 0.8, lp: 700, lp1: 1200 });
  }
  function scoreFreeze() { return scoreStyle === 'ambient' ? ambientFreeze() : lifelineFreeze(); }
  function scoreBurst(ms) { return scoreStyle === 'ambient' ? ambientBurst(ms) : lifelineBurst(ms); }
  function scoreGather(ms) { return scoreStyle === 'ambient' ? ambientGather(ms) : lifelineGather(ms); }
  function scoreLock() { return scoreStyle === 'ambient' ? ambientLock() : lifelineLock(); }

  function lifelineFreeze() {
    if (!ensure() || !bootBus) return;
    const t = ctx.currentTime + 0.004, B = bootBus;
    boom(t, 0.42, B);
    piano(t, 'D2', 0.10, B, 4.5);
    piano(t, 'D3', 0.06, B, 3.4);
    swell(t, 0.5, 0.10, B);
  }
  function lifelineBurst(ms) {
    if (!ensure() || !bootBus) return;
    const t = ctx.currentTime + 0.004, D = ms / 1000, B = bootBus;
    // 碎片：三个音一组的碎和弦往下掉，间隔越来越散
    const FRAG = [['A5', 'F5', 'D5'], ['G5', 'E5', 'C5'], ['F5', 'D5', 'A4'], ['E5', 'C5', 'A4']];
    FRAG.forEach((ch, i) => {
      const tt = t + D * (i / FRAG.length) * 0.8;
      ch.forEach((n, j) => piano(tt + j * 0.035, n, 0.03 - i * 0.004, B, 2.2));
    });
    swell(t, D * 0.9, 0.05, B);
  }
  function lifelineGather(ms) {
    if (!ensure() || !bootBus) return;
    const t = ctx.currentTime + 0.004, D = ms / 1000, B = bootBus;
    // 汇聚：两串上行琶音叠在一起，越往上越密
    const up1 = ['D4', 'F4', 'A4', 'D5', 'F5', 'A5', 'D6'];
    const up2 = ['A3', 'D4', 'F4', 'A4', 'D5', 'F5', 'A5'];
    for (let k = 0; k < 2; k++) {
      const seq = k ? up2 : up1;
      seq.forEach((n, i) => {
        const u = i / (seq.length - 1);
        piano(t + D * (k * 0.12 + u * 0.78), n, 0.022 + u * 0.026, B, 2.8);
      });
    }
    strings(t, ['D3', 'A3', 'D4'], D + 0.4, 0.028, B, { attack: D * 0.8, release: 0.4, lp: 700, lp1: 2200 });
    swell(t, D, 0.07, B);
  }
  function lifelineLock() {
    if (!ensure() || !bootBus) return;
    const t = ctx.currentTime + 0.004, B = bootBus;
    boom(t, 0.36, B);
    // 落点：F 大调主和弦，钢琴两个八度 + 弦乐铺开
    ['F1', 'F2', 'C3', 'F3', 'A3', 'C4', 'F4', 'A4'].forEach((n, i) =>
      piano(t + i * 0.008, n, 0.10 - i * 0.008, B, 6.0));
    piano(t + 0.10, 'C5', 0.055, B, 4.5);
    piano(t + 0.22, 'F5', 0.045, B, 4.0);
    strings(t, ['F2', 'C3', 'F3', 'A3', 'C4'], 5.2, 0.055, B, { attack: 0.45, release: 2.0, lp: 900, lp1: 3200 });
    strings(t + 0.5, ['A3', 'C4', 'F4'], 4.4, 0.026, B, { attack: 1.1, release: 1.8, lp: 1400, lp1: 3600 });
    swell(t, 1.5, 0.045, B);
  }

  // ---------- 对外：按风格分发 ----------
  // 先把音频图与 AudioContext 建好。Chromium 起音频服务进程要一百多毫秒，
  // 在这之前 new AudioContext 是同步阻塞的；趁开机动画还没开始动的时候做完，一帧都不会卡。
  function warm() { return !!ensure(); }
  // lag：调用时动画已经跑了多少毫秒。乐谱的时间点按动画时间排，
  // 晚一点调用就得往前挪同样的量，否则音乐整体滞后。
  function bootStart(tl, style, lag) {
    if (!ensure()) return;
    if (style) scoreStyle = style === 'ambient' ? 'ambient' : 'lifeline';
    tlRef = tl;
    lagT = Math.max(0, lag || 0);
    bootBus = ctx.createGain();
    bootBus.gain.value = 1;
    bootBus.connect(sfx);
    // 博士放了自己的曲子时整套合成配乐都不排：两条音乐同时在放，
    // 而且调性对不上，混在一起就是噪音（2026-10-31 博士：「重建段的音乐混在里面好难听」）。
    // 这条总线继续留着，但只剩终端滴答这类点缀。
    if (!musicOn) scoreStart(tl);
  }
  // 各阶段的合成乐句同理，有原曲时一律不出；音效走 sfx，不经过这里
  function bootFreeze() { if (!musicOn) scoreFreeze(); }
  function bootBurst(ms) { if (!musicOn) scoreBurst(ms); }
  function bootGather(ms) { if (!musicOn) scoreGather(ms); }
  function bootLock() { if (!musicOn) scoreLock(); }
  function decodeTicks(n, ms) {
    if (!ensure() || !bootBus) return;
    const t = ctx.currentTime + 0.01;
    for (let i = 0; i < n; i++) {
      tone({ t: t + (i / n) * (ms / 1000), f0: 2600 + Math.random() * 1600, dur: 0.012, gain: 0.014, type: 'square', attack: 0.001, dest: bootBus });
    }
  }
  /** 跳过：停掉尚未播放的开机音效 */
  function bootCut() {
    if (!ctx || !bootBus) return;
    const old = bootBus;
    bootBus = null;
    old.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.04);
    setTimeout(() => { try { old.disconnect(); } catch { /* ignore */ } }, 900);
  }
  function gate() {
    if (!ensure()) return;
    const t = ctx.currentTime + 0.005;
    kick(t, 90, 40, 0.22, 0.5);
    kick(t + 0.09, 70, 36, 0.3, 0.42);
    noise({ t, dur: 0.75, gain: 0.3, type: 'bandpass', f0: 1100, f1: 160, q: 0.9, dest: sfx, wet: 0.3 });
    noise({ t: t + 0.05, dur: 0.55, gain: 0.06, type: 'highpass', f0: 5000, attack: 0.08 });
  }
  function online() {
    if (!ensure()) return;
    const t = ctx.currentTime + 0.02;
    piano(t, 'F5', 0.075, sfx, 2.6);
    piano(t + 0.10, 'A5', 0.055, sfx, 2.4);
    piano(t + 0.20, 'C6', 0.040, sfx, 2.2);
    noise({ t, dur: 0.5, gain: 0.04, type: 'bandpass', f0: 900, f1: 5000, q: 2, attack: 0.15, wet: 0.4 });
  }

  // ---------- 旧版：气声 + 铃音（score = ambient 时使用） ----------
  // 2.1.0 那套用到的两个合成器。重写 lifeline 时把函数体换掉了，这里补回来：
  // 铃是几层整数倍正弦 + 指数衰减（尾音进混响），pad 是三层失谐三角波过一道低通，
  // 起音 / 收尾都比钢琴慢得多，才是「气声铺底」的听感。
  const PAD_D  = CH.Dm;
  const PAD_BB = CH.Bb;
  const PAD_F  = CH.F;
  const PAD_C  = CH.C;
  function bell(t, f, gain, dest, dec) {
    t = Math.max(t, ctx.currentTime + 0.005);
    const d = dec || 3;
    [[1, 1], [2.01, 0.26], [3.02, 0.09]].forEach(([m, w]) => {
      tone({ t, f0: f * m, dur: d, gain: gain * w, attack: 0.004, type: 'sine', dest, wet: 0.78 });
    });
  }
  function pad(t, freqs, dur, gain, dest, o) {
    t = Math.max(t, ctx.currentTime + 0.005);
    o = o || {};
    const atk = Math.min(o.attack == null ? 1.2 : o.attack, dur * 0.45);
    const rel = Math.min(o.release == null ? 1.6 : o.release, dur * 0.45);
    const hold = Math.max(0.05, dur - atk - rel);
    const dt = o.detune == null ? 8 : o.detune;
    freqs.forEach((name) => {
      const f = typeof name === 'number' ? name : hz(name);
      for (let d = -1; d <= 1; d++) {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(f, t);
        osc.detune.setValueAtTime(d * dt, t);
        const g = ctx.createGain(), lv = gain / 3;
        g.gain.setValueAtTime(0.00001, t);
        g.gain.linearRampToValueAtTime(lv, t + atk);
        g.gain.setValueAtTime(lv, t + atk + hold);
        g.gain.linearRampToValueAtTime(0.00001, t + dur);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass'; lp.Q.value = 0.7;
        lp.frequency.setValueAtTime(o.lp || 900, t);
        if (o.lp1) lp.frequency.linearRampToValueAtTime(o.lp1, t + dur);
        osc.connect(g); g.connect(lp); out(lp, dest, o.wet == null ? 0.7 : o.wet);
        osc.start(t); osc.stop(t + dur + 0.1);
      }
    });
  }
  function ambientStart(tl) {
    const B = bootBus, t0 = ctx.currentTime + 0.07 - (lagT || 0) / 1000;
    const at = (ms) => t0 + ms / 1000;
    const P = tl.prelude || 0, R = tl.rebuild, FZ = tl.freeze, BU = tl.burst, GA = tl.gather;
    const tFz = P + R, tBu = tFz + FZ, tGa = tBu + BU, tLk = tGa + GA;
    const P0 = at(P);
    const sec = (ms) => ms / 1000;

    // —— 气声：整段都在，换阶段时换频段 ——
    noise({ t: t0, dur: sec(P) + 0.9, gain: 0.05, type: 'bandpass', f0: 500, f1: 1200, q: 0.6, attack: sec(P) * 0.9, dest: B, wet: 0.9 });
    noise({ t: P0, dur: sec(tLk - tFz), gain: 0.032, type: 'bandpass', f0: 800, f1: 2600, q: 0.55, attack: 2.4, dest: B, wet: 0.95 });

    // —— 低音托底 ——
    tone({ t: t0, f0: 36.7, dur: sec(tLk) + 2.2, gain: 0.13, attack: 1.6, type: 'sine', dest: B });
    tone({ t: P0, f0: 73.42, dur: sec(tLk - P) + 1.6, gain: 0.045, attack: 1.2, type: 'triangle', lp: 320, dest: B });

    // —— 静：两颗铃 ——
    bell(at(280), 587.33, 0.050, B, 3.2);
    bell(at(P - 160), 880.00, 0.032, B, 2.6);

    // —— 重构：Dm 铺底 + 稀疏琶音 ——
    pad(P0, PAD_D, sec(tFz - P) + 1.0, 0.078, B, { attack: 1.3, lp: 760, lp1: 1500 });
    const ARP = [587.33, 440.00, 349.23, 523.25, 293.66, 440.00, 349.23, 698.46];
    for (let i = 0, ms = P + 480; ms < tFz - 320; i++, ms += 360) {
      tone({ t: at(ms), f0: ARP[i % ARP.length], dur: 1.6, gain: 0.030, attack: 0.008, type: 'triangle', lp: 3400, dest: B, wet: 0.88 });
    }
    // 终端质感：极轻的数据滴答，越接近冻结越密
    let x = P + 200;
    while (x < tFz - 90) {
      const u = (x - P) / R;
      tone({ t: at(x), f0: [1180, 1560, 1980, 2360][(Math.random() * 4) | 0], dur: 0.02, gain: 0.012 + u * 0.012, type: 'square', attack: 0.001, lp: 5200, dest: B });
      x += 300 - u * 220 + Math.random() * 50;
    }
  }
  function ambientFreeze() {
    if (!ensure() || !bootBus) return;
    const t = ctx.currentTime + 0.005, B = bootBus, tl = tlRef || {};
    kick(t, 92, 34, 1.6, 0.50, B);
    noise({ t, dur: 0.9, gain: 0.15, type: 'lowpass', f0: 1500, f1: 240, dest: B, wet: 0.7 });
    // 碎裂
    for (let i = 0; i < 5; i++) noise({ t: t + i * 0.02 + Math.random() * 0.04, dur: 0.08 + Math.random() * 0.1, gain: 0.05, type: 'highpass', f0: 5200 + Math.random() * 3000, dest: B, wet: 0.85 });
    // 降 B 铺底：垫过爆散与汇聚，中间不留空档
    const D = ((tl.burst || 700) + (tl.gather || 1750)) / 1000 + 0.5;
    pad(t + 0.05, PAD_BB, D, 0.050, B, { attack: 0.5, release: 0.6, lp: 720, lp1: 1700 });
    bell(t + 0.08, 466.16, 0.035, B, 3.0);
  }
  function ambientBurst(ms) {
    if (!ensure() || !bootBus) return;
    const t = ctx.currentTime + 0.005, D = ms / 1000, B = bootBus;
    noise({ t, dur: D + 0.3, gain: 0.20, type: 'bandpass', f0: 2400, f1: 320, q: 1.2, attack: 0.03, dest: B, wet: 0.6 });
    tone({ t, f0: 110, f1: 440, dur: D, glide: D * 0.9, gain: 0.05, attack: D * 0.4, type: 'triangle', lp: 2400, dest: B, wet: 0.8 });
  }
  function ambientGather(ms) {
    if (!ensure() || !bootBus) return;
    const t = ctx.currentTime + 0.005, D = ms / 1000, B = bootBus;
    // 汇入：一串上行的铃，间隔越来越短
    const steps = [349.23, 392.00, 440.00, 523.25, 587.33, 698.46, 880.00];
    steps.forEach((f, i) => bell(t + D * (i / steps.length) * 0.86, f, 0.022 + i * 0.003, B, 2.2));
    noise({ t, dur: D, gain: 0.09, type: 'highpass', f0: 1400, f1: 7200, attack: D * 0.7, dest: B, wet: 0.7 });
    tone({ t, f0: 220, f1: 440, dur: D * 0.95, glide: D * 0.9, gain: 0.04, attack: D * 0.5, type: 'triangle', lp: 2600, dest: B, wet: 0.85 });
  }
  function ambientLock() {
    if (!ensure() || !bootBus) return;
    const t = ctx.currentTime + 0.005, B = bootBus;
    kick(t, 58, 32, 2.8, 0.72, B);
    noise({ t, dur: 1.6, gain: 0.18, type: 'lowpass', f0: 1100, f1: 120, dest: B, wet: 0.7 });
    // 放开：F 大调铺开，暖而亮
    pad(t, PAD_F, 4.6, 0.120, B, { attack: 0.28, release: 2.2, lp: 900, lp1: 3000, detune: 9 });
    pad(t + 0.6, PAD_C, 3.8, 0.055, B, { attack: 0.9, release: 1.8, lp: 1600, lp1: 4200 });
    // 铃与钟：宣告
    [[349.23, 0.075], [523.25, 0.055], [698.46, 0.040], [1046.50, 0.022]].forEach(([f, g], i) => bell(t + 0.02 + i * 0.03, f, g, B, 3.4));
    noise({ t, dur: 2.2, gain: 0.05, type: 'highpass', f0: 6000, attack: 0.02, dest: B, wet: 0.9 });
  }

  // ================= 博士自己的开机音乐 =================
  // 有原曲时不排合成配乐，两套音乐不会叠在一起。
  // MediaElementSource 一旦建出来就永久挂在音频图上、而且同一个 <audio> 只能建一次。
  // 以前每次 playMusic 都新建一套且从不 disconnect，重复试听 / 重开机会一直往图上堆节点。
  let musicSrc = null;
  function dropMusicNodes() {
    if (musicSrc) { try { musicSrc.disconnect(); } catch { /* ignore */ } musicSrc = null; }
    if (musicGain) { try { musicGain.disconnect(); } catch { /* ignore */ } musicGain = null; }
  }
  function playMusic(url) {
    if (!url || !ensure()) return;
    try {
      if (music) { try { music.pause(); } catch { /* ignore */ } music = null; }
      dropMusicNodes();
      const m = new Audio(url);
      music = m;
      m.preload = 'auto';
      const g = ctx.createGain();
      musicGain = g;
      g.gain.value = 0.0001;
      musicSrc = ctx.createMediaElementSource(m);
      musicSrc.connect(g);
      g.connect(master);
      m.play().then(() => {
        // 异步回调里只操作自己这一次创建的实例：期间若已切歌 / 淡出，旧回调不得干扰新实例
        if (music !== m) return;
        musicOn = true;
        g.gain.setTargetAtTime(0.9, ctx.currentTime, 0.25);
        // bootStart 可能已经排好了合成配乐（或在 playMusic 之后才排），两条都掐掉
        if (bootBus) bootBus.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.08);
      }).catch(() => {
        if (music !== m) return;
        music = null; dropMusicNodes();
      });
    } catch { music = null; dropMusicNodes(); }
  }
  function fadeMusic(sec) {
    if (!music || !ctx) return;
    // 节点先攥在手里再从模块变量上摘掉：淡出的这几秒里要是又开了新的一段，
    // 延时回调必须只拆自己那一套，不能把刚建好的那条一起拔了
    const m = music, src = musicSrc, gain = musicGain;
    music = null; musicSrc = null; musicGain = null;
    musicOn = false;
    if (gain) gain.gain.setTargetAtTime(0.0001, ctx.currentTime, Math.max(0.05, sec / 4));
    setTimeout(() => {
      try { m.pause(); } catch { /* ignore */ }
      if (src) { try { src.disconnect(); } catch { /* ignore */ } }
      if (gain) { try { gain.disconnect(); } catch { /* ignore */ } }
    }, sec * 1000 + 200);
  }
  /** 合成配乐的淡出（关闭开机动画后不该留尾巴） */
  function fadeScore(sec) {
    if (!ctx || !bootBus) return;
    bootBus.gain.setTargetAtTime(0.0001, ctx.currentTime, Math.max(0.05, (sec || 1.5) / 4));
  }

  // ---------- 界面交互音（右栏可点部位用） ----------
  // 都是极短的一点质感，不是提示音：点在卡上的感觉靠这一点点声音撑起来。
  // 全部走 sfx 总线，受音量设置控制；关机 / 静音时 ensure() 返回 null 自然不出声。
  function tap(kind) {
    if (!ensure()) return;
    const t = ctx.currentTime + 0.005;
    switch (kind) {
      case 'soft':      // 普通点按：一声闷响
        kick(t, 320, 150, 0.06, 0.05);
        tone({ t, f0: 1400, f1: 900, dur: 0.05, gain: 0.012, type: 'sine', dest: sfx });
        break;
      case 'card':      // 卡片展开：纸擦 + 低频位移
        noise({ t, dur: 0.22, gain: 0.035, type: 'bandpass', f0: 2400, f1: 700, q: 1.2, wet: 0.18 });
        kick(t, 160, 70, 0.16, 0.07);
        break;
      case 'scan':      // 扫描：上行的细密滴答
        for (let i = 0; i < 7; i++) tone({ t: t + i * 0.035, f0: 1800 + i * 240, dur: 0.03, gain: 0.011, type: 'square', lp: 4200, dest: sfx, wet: 0.25 });
        break;
      case 'alarm':     // 警戒：两声下行，像舰内广播
        kick(t, 220, 90, 0.18, 0.12);
        kick(t + 0.20, 180, 70, 0.26, 0.10);
        tone({ t: t + 0.02, f0: 880, f1: 660, dur: 0.16, gain: 0.03, type: 'sawtooth', lp: 2000, dest: sfx, wet: 0.3 });
        break;
      case 'refill':    // 理智补充：一串上行小三和弦
        piano(t, 'F4', 0.05, sfx, 1.1);
        piano(t + 0.07, 'A4', 0.045, sfx, 1.1);
        piano(t + 0.14, 'C5', 0.04, sfx, 1.2);
        break;
      case 'deny':      // 点不动的地方
        tone({ t, f0: 220, f1: 180, dur: 0.10, gain: 0.05, type: 'square', lp: 900, dest: sfx });
        break;
      case 'ok':        // 确认
        piano(t, 'A5', 0.04, sfx, 1.6);
        piano(t + 0.06, 'E6', 0.032, sfx, 1.4);
        break;
      default:
        kick(t, 300, 160, 0.05, 0.04);
    }
  }

  function configure(o) {
    enabled = o.enabled !== false;
    volume = Math.max(0, Math.min(1, o.volume == null ? 0.7 : o.volume));
    if (o.score) scoreStyle = o.score === 'ambient' ? 'ambient' : 'lifeline';
    if (master) master.gain.setTargetAtTime(enabled ? volume : 0, ctx.currentTime, 0.05);
  }

  /** 设置里的试听：放一段开头（静场 + 主题前两小节），再接锁定和弦，几秒钟能听出味道 */
  let previewSeq = 0;
  let previewBus = null;
  function stopPreview() {
    previewSeq++;
    const old = previewBus;
    previewBus = null;
    if (old && ctx) {
      try { old.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.03); } catch { /* ignore */ }
      setTimeout(() => { try { old.disconnect(); } catch { /* ignore */ } }, 300);
      if (bootBus === old) bootBus = null;
    }
  }
  function preview() {
    if (!ensure()) return;
    stopPreview();
    const token = ++previewSeq;
    lagT = 0;
    const bus = ctx.createGain();
    bus.gain.value = 1;
    bus.connect(sfx);
    bootBus = bus; previewBus = bus;
    if (scoreStyle === 'ambient') { ambientLock(); return; }
    scoreStart({ prelude: 240, rebuild: 2600, freeze: 0, burst: 0, gather: 0 });
    setTimeout(() => {
      if (token !== previewSeq || previewBus !== bus) return;
      try { lifelineLock(); } catch { /* ignore */ }
    }, 3050);
    setTimeout(() => {
      if (token !== previewSeq || previewBus !== bus) return;
      try { gate(); } catch { /* ignore */ }
    }, 3400);
  }

  // 音频只是气氛：任何一次合成失败都不允许把调用方（开机动画、界面）拖死。
  const safe = (fn) => function () { try { return fn.apply(this, arguments); } catch (e) { /* 静默 */ } };
  window.PRTSSound = {
    tap: safe(tap), configure, bootStart: safe(bootStart), bootFreeze: safe(bootFreeze),
    bootBurst: safe(bootBurst), bootGather: safe(bootGather), bootLock: safe(bootLock),
    decodeTicks: safe(decodeTicks), bootCut: safe(bootCut), fadeScore: safe(fadeScore),
    gate: safe(gate), online: safe(online), playMusic: safe(playMusic), fadeMusic: safe(fadeMusic),
    level, test: preview, stopPreview: safe(stopPreview), warm
  };
  // 供无头测试读取内部状态（不影响页面行为）
  if (typeof window !== 'undefined') window.__PRTSSoundInternals = { get state() { return { enabled, volume, scoreStyle, bootBus: !!bootBus, previewBus: !!previewBus, previewSeq, musicOn, hasMusic: !!music, ctxState: ctx ? ctx.state : 'none' }; }, setAudioFactory(f) { window.Audio = f; } };
})();
