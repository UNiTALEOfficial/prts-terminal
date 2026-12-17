// PRTS Terminal — Electron 主进程
const { app, BrowserWindow, ipcMain, dialog, shell, nativeImage, Tray, Menu, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const store = require('./store');
const agent = require('./agent');
const detect = require('./detect');
const updatecheck = require('./updatecheck');
const { buildCtxMenu } = require('./ctxmenu');

// 启用 GPU 加速（部分显卡被 Chromium 列入黑名单时会退回软件渲染，导致动画卡顿）
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
// 双显卡笔记本上 Chromium 默认挑省电核显。PRTS 的界面是整屏磨砂玻璃 +
// 极光底，核显上常驻只有 ~41fps、入场时还会掉到十几帧；切到独显后
// 常驻 ~125fps。没有独显的机器上这条是空操作。
app.commandLine.appendSwitch('force_high_performance_gpu');
// 开机音效不需要先点击就能播放
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// 只允许开一个实例：两个实例同时写 prts-config.json / operations 会互相覆盖。
// 第二个实例把已有窗口叫到前面，然后自己退出。
// 任务栏分组和图标都认这个 ID；不设的话 Windows 会把它当成 electron.exe。
app.setAppUserModelId('local.prts.terminal');

const IS_PRIMARY = app.requestSingleInstanceLock();
if (!IS_PRIMARY) {
  app.quit();
} else {
  // 第二个实例：把已经在托盘里的窗口叫回来（不能只是 show，最小化 / 隐藏都要还原）
  app.on('second-instance', () => showWin());
}

// ---------- 博士自己的音频：安装目录下的 sounds 文件夹（更新程序不会动它） ----------
const { pathToFileURL } = require('url');
function soundsDir() {
  const base = app.isPackaged ? path.dirname(process.execPath) : app.getAppPath();
  const d = path.join(base, 'sounds');
  try {
    if (!fs.existsSync(d)) {
      fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, '放音乐到这里.txt'),
        ['把开机音乐命名为 boot.mp3（也支持 .ogg / .m4a / .wav / .flac）放在这个文件夹里。',
          '懒得改名也行：只要文件夹里放着一个音频文件，PRTS 会直接用它。',
          'PRTS 启动时会和合成音效一起播放，进入主界面后自动淡出。',
          '这个文件夹不在更新范围内，update.bat 不会删除或覆盖它。', ''].join(String.fromCharCode(13, 10)), 'utf8');
    }
  } catch { /* 只读位置时忽略 */ }
  return d;
}
const AUDIO_EXT = ['mp3', 'ogg', 'm4a', 'wav', 'flac', 'opus'];
function bootMusic() {
  const d = soundsDir();
  // 1) 优先 boot.*
  for (const ext of AUDIO_EXT) {
    const f = path.join(d, 'boot.' + ext);
    if (fs.existsSync(f)) return { file: f, url: pathToFileURL(f).href };
  }
  // 2) 其次找名字里带「生命流 / life」的
  let files = [];
  try { files = fs.readdirSync(d).filter((n) => AUDIO_EXT.includes(path.extname(n).slice(1).toLowerCase())); } catch { /* ignore */ }
  const nick = files.find((n) => /生命流|life/i.test(n));
  // 3) 最后：文件夹里只有一个音频时直接拿它用
  const pick = nick || (files.length === 1 ? files[0] : '');
  if (pick) { const f = path.join(d, pick); return { file: f, url: pathToFileURL(f).href }; }
  return null;
}

let win = null;
let updatePrompted = false;      // 本次运行只自动提醒一次，重载页面不再弹第二次

// ---------- 关窗策略：直接退出 / 收进托盘继续跑 ----------
// 原创：点 × 就把整棵进程树连同内核一起杀掉。作战跑到一半手滑关掉窗口，那条记录
// 就停在半截（渲染层来不及写盘），所以现在 × 上挂了三种行为：
//   ask  每次弹一个三选一的框（默认，第一次用到时教会博士）
//   tray 收进托盘，窗口留在内存里、作战继续跑，托盘里看得见在跑几条
//   quit 照旧直接退出
// 无论哪种，真的退出前都要先把正在跑的 run 收干净，否则子进程会挂在那儿。
let tray = null;
let reallyQuitting = false;      // 由「退出 PRTS」菜单 / 空壳退出流程置位，绕过关窗拦截
let closeAsking = false;         // 三选一对话框开着的时候别叠第二个
let runningRuns = 0;             // 渲染层每次上报，托盘标题用它

function closePolicy() {
  try { return store.getPublicConfig().closeAction || 'ask'; } catch { return 'ask'; }
}

function showWin() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

// 托盘图标：用界面同一枚罗德岛标志，缩到 16/32px 各备一份
function trayImage() {
  const p = (n) => path.join(__dirname, '..', 'renderer', 'assets', n);
  let img = nativeImage.createEmpty();
  for (const f of ['tray.png', 'tray16.png']) {
    if (fs.existsSync(p(f))) { img = nativeImage.createFromPath(p(f)); break; }
  }
  if (img.isEmpty()) {
    // 图标缺失时退化成空白图，托盘照样能点
    const logo = p('logo.png');
    if (fs.existsSync(logo)) img = nativeImage.createFromPath(logo).resize({ width: 16, height: 16 });
  }
  return img;
}

function trayTip() {
  if (runningRuns > 0) return 'PRTS Terminal — ' + runningRuns + ' 场作战进行中';
  return 'PRTS Terminal — 待命';
}

function buildTrayMenu() {
  return Menu.buildFromTemplate([
    { label: '打开 PRTS 终端', click: showWin },
    { label: runningRuns > 0 ? '作战进行中（' + runningRuns + '）' : '当前待命', enabled: false },
    { type: 'separator' },
    {
      label: '关闭窗口时收进托盘',
      type: 'checkbox',
      checked: closePolicy() === 'tray',
      click: (item) => {
        const act = item.checked ? 'tray' : 'ask';
        try { store.setConfig({ closeAction: act }); } catch { /* ignore */ }
        send('win:policy', { closeAction: act });
      }
    },
    {
      label: '完全退出 PRTS',
      click: () => quitForReal()
    }
  ]);
}

function refreshTray() {
  if (!tray) return;
  tray.setToolTip(trayTip());
  tray.setContextMenu(buildTrayMenu());
}

function ensureTray() {
  if (tray) return tray;
  try {
    tray = new Tray(trayImage());
    tray.setToolTip(trayTip());
    tray.setContextMenu(buildTrayMenu());
    // 左键点图标：开窗；右键由 contextMenu 接管
    tray.on('click', showWin);
    tray.on('balloon-click', showWin);
  } catch (e) {
    console.warn('[prts] 托盘创建失败', e && e.message);
    tray = null;
  }
  return tray;
}

function hideToTray(firstTime) {
  if (!win || win.isDestroyed()) return;
  // 窗口藏起来之后 Chromium 会把定时器降到 1 次/秒。作战的流式渲染和存盘都在
  // 渲染进程里，压这么狠会让窗口叫回来的瞬间跟不上；有作战在跑就先关掉节流。
  try { if (runningRuns > 0) win.webContents.setBackgroundThrottling(false); } catch { /* ignore */ }
  win.hide();
  ensureTray();
  refreshTray();
  // Windows 上托盘新图标在「折叠区」里，第一次收进去必须提示一句，否则会以为程序没响应
  if (firstTime && tray && process.platform === 'win32') {
    try {
      tray.displayBalloon({
        title: 'PRTS 正在后台运行',
        content: runningRuns > 0
          ? '作战还在继续，右键托盘图标可以随时打开终端或彻底退出。'
          : '点托盘图标回到终端；要彻底退出请右键 → 完全退出 PRTS。'
      });
    } catch { /* 不支持气球提示的桌面环境忽略 */ }
  }
}

// 真的退出：先把内核里的 run 全部中止（子进程会跟着退出），再退
function quitForReal() {
  reallyQuitting = true;
  try { agent.stopAll(); } catch { /* ignore */ }
  if (tray) { try { tray.destroy(); } catch { /* ignore */ } tray = null; }
  app.quit();
}

// 点 × 时按策略走；返回 true 表示「不关，留在后台」
function interceptClose() {
  if (reallyQuitting) return false;
  const pol = closePolicy();
  if (pol === 'tray') {
    const bg = (() => { try { return store.getPublicConfig().backgroundRun !== false; } catch { return true; } })();
    // 作战中又不允许后台运行：退回直接退出，别把跑着的活留成孤儿
    if (runningRuns > 0 && !bg) return false;
    hideToTray(!(win && win.__trayTaught));
    if (win) win.__trayTaught = true;
    return true;
  }
  if (pol === 'quit') return false;
  // ask：每次都问，选完可以记住
  if (closeAsking) return true;
  closeAsking = true;
  const running = runningRuns > 0;
  dialog.showMessageBox(win, {
    type: 'question',
    title: 'PRTS Terminal',
    message: running ? '还有 ' + runningRuns + ' 场作战在进行。' : '要退出 PRTS 吗？',
    detail: running
      ? '收进托盘会在后台继续跑，结束后用系统通知提醒你；直接退出会中止正在进行的作战。'
      : '收进托盘的话窗口会隐藏，点托盘图标可以随时回来。',
    buttons: ['收进托盘', '完全退出', '取消'],
    defaultId: 0,
    cancelId: 2,
    checkboxLabel: '记住我的选择',
    checkboxChecked: false,
    noLink: true
  }).then((r) => {
    closeAsking = false;
    if (r.response === 2) { showWin(); return; }
    const act = r.response === 0 ? 'tray' : 'quit';
    if (r.checkboxChecked) {
      try {
        store.setConfig({ closeAction: act });
        send('win:policy', { closeAction: act });
        send('toast', act === 'tray' ? '以后点 × 会收进托盘，可在设置里改回' : '以后点 × 会直接退出，可在设置里改回');
      } catch { /* ignore */ }
    }
    if (act === 'tray') { hideToTray(true); if (win) win.__trayTaught = true; }
    else quitForReal();
  }).catch(() => { closeAsking = false; });
  return true;
}

// 音频服务进程冷启要 150~200ms，而这笔时间正压在开机画面第一帧之前。
// 先开一个看不见的小窗口把它拉起来，主窗口再建 AudioContext 就只剩几十毫秒。
// 小窗口自己不发声（静音），主窗口拿到音频之后 30 秒内自动销毁。
let warmWin = null;
function warmAudio() {
  if (warmWin) return;
  try {
    // 不要加 offscreen：离屏渲染的 shared texture 必须有人接 paint 事件并 release()，
    // 这个窗口只是用来拉起音频服务，没人收帧，Electron 就会刷
    // 「OSRSharedTextureNotReleased ... drain the underlying frame pool」。
    // 一个 show:false 的普通窗口本来就不画东西，开销一样可以忽略。
    warmWin = new BrowserWindow({
      width: 64, height: 64, show: false, frame: false, skipTaskbar: true, focusable: false,
      webPreferences: { backgroundThrottling: false, sandbox: false }
    });
    warmWin.webContents.setAudioMuted(true);
    warmWin.loadFile(path.join(__dirname, '..', 'renderer', 'audio-warm.html')).catch(() => {});
    warmWin.on('closed', () => { warmWin = null; });
    setTimeout(() => { try { if (warmWin) warmWin.destroy(); } catch { /* ignore */ } warmWin = null; }, 30000);
  } catch { warmWin = null; }
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

// 窗口 / 任务栏图标：优先用根目录的 ico（多尺寸，16px 也不糊），没有就退回 PNG
const APP_ICON = (() => {
  for (const f of ['prts.ico', 'renderer/assets/logo.png']) {
    const p = path.join(__dirname, '..', f);
    if (fs.existsSync(p)) return p;
  }
  return '';
})();

function createWindow() {
  warmAudio();
  win = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1080,
    minHeight: 660,
    frame: false,
    show: false,
    backgroundColor: '#0b0c0e',
    title: 'PRTS Terminal',
    icon: APP_ICON || undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      autoplayPolicy: 'no-user-gesture-required',
      backgroundThrottling: true
    }
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  // 每次打开都静默问一下 GitHub 有没有新版本（设置里可以关掉）。
  // 延后几秒，别跟启动动画、会话加载抢带宽；断网或接口报错一律静默处理。
  win.webContents.once('did-finish-load', () => {
    setTimeout(async () => {
      if (updatePrompted || !win || win.isDestroyed()) return;
      try { if (store.getPublicConfig().autoUpdate === false) return; } catch { return; }
      const info = await updatecheck.check();
      if (!info.ok || !info.hasUpdate || !win || win.isDestroyed()) return;
      updatePrompted = true;
      win.webContents.send('update:available', info);
    }, 5000);
  });
  // 关窗交给拦截器：收进托盘要拦下默认的 close，真退出放行
  win.on('close', (e) => { if (interceptClose()) e.preventDefault(); });
  win.on('show', () => {
    // 回到前台就恢复正常节流，省点电
    try { win.webContents.setBackgroundThrottling(true); } catch { /* ignore */ }
    if (tray) refreshTray();
  });
  // 主窗口关掉时立刻收掉预热音频的小窗口，否则 window-all-closed 要等它 30 秒后才触发，
  // PRTS 会「关了但还留在后台」
  win.on('closed', () => { try { if (warmWin) warmWin.destroy(); } catch { /* ignore */ } warmWin = null; });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win.webContents.getURL()) {
      e.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    }
  });
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') win.webContents.toggleDevTools();
    if (input.type === 'keyDown' && input.control && input.key.toLowerCase() === 'r' && input.shift) win.reload();
  });
  // 右键菜单：以前整个窗口没有 context-menu 处理，Electron 默认也不弹，
  // 于是正文里选中的文字、输入框里的复制粘贴、文件芯片的「打开所在文件夹」全都够不着。
  // 用原生菜单而不是 HTML 菜单：剪切 / 粘贴走系统语义，输入框的撤销栈、选区、
  // 剪贴板格式都由 Chromium 自己处理，不用手动中转。
  win.webContents.on('context-menu', (_e, params) => {
    const tpl = buildCtxMenu(win, params, { shell, clipboard });
    if (tpl.length) Menu.buildFromTemplate(tpl).popup({ window: win });
  });
  // 界面重载后渲染层会忘记所有 runId，主进程里的旧 run 就成了没人管的后台进程，
  // 还占着同一个会话文件。重载一开始就把它们全部中止。
  win.webContents.on('did-start-navigation', (e, url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace) agent.stopAll();
  });
  // 渲染进程直接崩掉时不会有开始导航这一下，run 一样会变成没人应答的孤儿
  let crashCount = 0, crashAt = 0;
  win.webContents.on('render-process-gone', (_e, d) => {
    try { agent.stopAll(); } catch { /* ignore */ }
    store.cleanupTmp();
    if (win.isDestroyed()) return;
    if (d && d.reason === 'clean-exit') return;       // 正常关窗 / 重载，不是崩溃
    // 崩了会自动重载一次；一分钟内连崩三次就别再拉起来空转了
    const now = Date.now();
    if (now - crashAt > 60000) { crashAt = now; crashCount = 0; }
    if (++crashCount > 2) { console.warn('[prts] 渲染进程反复崩溃，停止重载'); return; }
    try { win.webContents.reload(); } catch { /* ignore */ }
  });
  win.on('maximize', () => send('win:state', { maximized: true }));
  win.on('unmaximize', () => send('win:state', { maximized: false }));
  win.on('focus', () => win.flashFrame(false));
}

// ---------- 窗口 ----------
ipcMain.handle('win:minimize', () => win && win.minimize());
ipcMain.handle('win:toggleMax', () => {
  if (!win) return false;
  if (win.isMaximized()) win.unmaximize(); else win.maximize();
  return win.isMaximized();
});
// 界面上的 × 走同一条拦截路径：收进托盘时 close() 会被 close 事件拦下来
ipcMain.handle('win:close', () => { if (win) win.close(); return true; });
// 完全退出（界面上明确点了「退出」按钮 / 菜单时用），跳过拦截
ipcMain.handle('app:quit', () => { quitForReal(); return true; });
ipcMain.handle('app:hideToTray', () => { hideToTray(true); if (win) win.__trayTaught = true; return true; });
// 渲染层上报「正在跑几条作战」，托盘标题和关闭时的提示都靠它
ipcMain.handle('win:runs', (_e, n) => {
  const before = runningRuns;
  runningRuns = Math.max(0, parseInt(n, 10) || 0);
  // 最后一场跑完就把节流恢复：窗口还藏在托盘里的话没必要继续全速转
  if (before > 0 && runningRuns === 0 && win && !win.isDestroyed() && !win.isVisible()) {
    try { win.webContents.setBackgroundThrottling(true); } catch { /* ignore */ }
  }
  refreshTray();
  return runningRuns;
});
ipcMain.handle('win:policy', () => ({ closeAction: closePolicy() }));
// 作战在后台结束时闪烁任务栏图标，窗口获得焦点后自动停止
ipcMain.handle('win:flash', () => { if (win && !win.isDestroyed() && !win.isFocused()) win.flashFrame(true); });

// ---------- 设置 ----------
ipcMain.handle('config:get', () => store.getPublicConfig());
ipcMain.handle('config:set', (_e, patch) => store.setConfig(patch || {}));
// ---------- API 链路 ----------
ipcMain.handle('providers:save', (_e, d) => {
  d = d || {};
  try {
    // 地址非法直接报错，不进入「确认重新授权」流程
    if (d.baseUrl !== undefined) store.checkBaseUrl(d.baseUrl);
    // 换地址且没填新 Key：先不保存，让界面明确确认是否重新授权（取消则整条旧配置原样不动）
    if (d.id) {
      const old = store.getPublicConfig().providers.find((p) => p.id === d.id);
      if (old) {
        const nextBase = d.baseUrl === undefined ? old.baseUrl : d.baseUrl;
        const changed = store.baseUrlChanged(old.baseUrl, nextBase);
        const hasNewKey = typeof d.apiKey === 'string' && !!d.apiKey.trim();
        if (changed && !hasNewKey && d.confirmRebind !== true) {
          return { id: d.id, config: store.getPublicConfig(), needsConfirm: true, addressChanged: true };
        }
      }
    }
    const id = store.upsertProvider(d);
    return { id, config: store.getPublicConfig() };
  } catch (e) {
    return { error: String((e && e.message) || e), config: store.getPublicConfig() };
  }
});
ipcMain.handle('providers:remove', (_e, id) => store.removeProvider(id));
// 每条链路维护侦测请求序号：两次侦测逆序完成时，只接受最新一次请求的结果，
// 并带上配置修订号，提交时若配置已变（密钥 / 地址 / 认证方式 / 手动模型）就丢弃。
const detectSeq = new Map();
ipcMain.handle('providers:detect', async (_e, id) => {
  const seq = (detectSeq.get(id) || 0) + 1;
  detectSeq.set(id, seq);
  const p = store.providerWithSecret(id);
  if (!p) return { ok: false, error: '链路不存在', config: store.getPublicConfig() };
  let r;
  try {
    r = await detect.detect(p);
  } catch (e) {
    // 兜底：无论如何都要回一个结果，否则渲染层的「侦测」按钮会一直转圈
    r = { ok: false, vendor: p.vendor || '', error: '侦测失败：' + String((e && e.message) || e) };
  }
  if ((detectSeq.get(id) || 0) !== seq) {
    return { ok: false, stale: true, error: '已有更新的侦测请求，本次结果已丢弃', config: store.getPublicConfig() };
  }
  const info = { vendor: r.vendor || p.vendor || '', fetchedAt: Date.now(), error: r.ok ? '' : r.error };
  if (r.ok) {
    info.models = Array.isArray(r.models) ? r.models : [];
    info.autoMergeManual = true;       // 让 store 用提交时最新的手动模型列表合并
    info.authMode = r.authMode;
  }
  const commit = store.setProviderDetect(id, info, { rev: p.rev });
  if (!commit || commit.ok === false) {
    return { ok: false, stale: true, error: (commit && commit.error) || '链路配置已修改，本次侦测结果已丢弃', config: store.getPublicConfig() };
  }
  return { ...r, config: store.getPublicConfig() };
});
ipcMain.handle('providers:addModel', (_e, { id, model }) => {
  const p = store.providerWithSecret(id);
  if (!p || !model) return store.getPublicConfig();
  const M = require('../renderer/models.js');
  if (!p.models.some((m) => m.id === model)) {
    const models = p.models.concat([{ id: model, display: M.pretty(model), family: M.family(model).key, manual: true }]);
    store.setProviderDetect(id, { models });
  }
  return store.getPublicConfig();
});
ipcMain.handle('providers:removeModel', (_e, { id, model }) => {
  const p = store.providerWithSecret(id);
  if (p) store.setProviderDetect(id, { models: p.models.filter((m) => m.id !== model) });
  return store.getPublicConfig();
});
ipcMain.handle('providers:test', async (_e, { id, model }) => {
  const p = store.providerWithSecret(id);
  if (!p || !p.apiKey) return { ok: false, status: 0, ms: 0, body: '未填写 API Key' };
  return detect.testModel(p, model || 'claude-sonnet-4-5');
});

// ---------- 文件 / 目录 ----------
ipcMain.handle('dialog:pickFolder', async (_e, defaultPath) => {
  const r = await dialog.showOpenDialog(win, {
    title: '选择部署区域（工作目录）',
    defaultPath: defaultPath || app.getPath('home'),
    properties: ['openDirectory', 'createDirectory']
  });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('dialog:pickFiles', async (_e, defaultPath) => {
  const r = await dialog.showOpenDialog(win, {
    title: '选择要提交给 PRTS 的文件',
    defaultPath: defaultPath || app.getPath('home'),
    properties: ['openFile', 'multiSelections']
  });
  return r.canceled ? [] : r.filePaths;
});
// 这些扩展名双击就是「执行」而不是「打开」。
// 文件路径经常来自模型输出（工具结果里的文件卡片），不能让它变成点一下就运行任意程序。
const RUNNABLE_EXT = new Set(['.exe', '.bat', '.cmd', '.com', '.scr', '.pif', '.ps1', '.psm1', '.vbs', '.vbe',
  '.js', '.jse', '.wsf', '.wsh', '.msi', '.msp', '.msix', '.appx', '.lnk', '.url', '.reg', '.hta', '.cpl',
  '.dll', '.ocx', '.sys', '.inf', '.jar', '.application', '.gadget', '.settingcontent-ms', '.search-ms', '.website']);
// 渲染进程传来的路径一律先过这一关：只接受本机盘符开头的绝对路径。
// UNC（\\server\share）会让系统主动去连远端、可能把 NTLM 凭据送出去；
// basename 里带冒号的是 NTFS 备用数据流（a.png:evil.exe）。
// 缩略图是消息里的图片自动加载的，不需要用户点，所以更要挡在这里。
function safeLocalPath(p) {
  const raw = String(p || '');
  if (!raw || raw.length > 4096) return '';
  if (/^[\\/]{2}/.test(raw)) return '';
  if (!/^[a-z]:[\\/]/i.test(raw)) return '';
  if (path.win32.basename(raw).includes(':')) return '';
  return raw;
}
// 消息里的附件芯片右键：三个动作都走 safeLocalPath，路径来自渲染进程也不能直接信
ipcMain.handle('shell:fileMenu', (e, p) => {
  const raw = safeLocalPath(p);
  if (!raw) return false;
  let isDir = false;
  try { isDir = fs.statSync(raw).isDirectory(); } catch { /* 文件没了也照样给复制路径 */ }
  const w = BrowserWindow.fromWebContents(e.sender);
  Menu.buildFromTemplate([
    { label: isDir ? '打开文件夹' : '打开文件', enabled: fs.existsSync(raw), click: () => shell.openPath(raw) },
    { label: '在文件夹中显示', enabled: fs.existsSync(raw), click: () => shell.showItemInFolder(raw) },
    { type: 'separator' },
    { label: '复制路径', click: () => clipboard.writeText(raw) }
  ]).popup({ window: w || undefined });
  return true;
});
ipcMain.handle('shell:openPath', async (_e, p) => {
  const raw = safeLocalPath(p);
  if (!raw) return '不支持的路径';
  let st;
  try { st = fs.statSync(raw); } catch { return 'not found'; }
  if (st.isDirectory()) return shell.openPath(raw);
  // Windows 会剥掉结尾的点和空格，`evil.exe.` 照样能启动，所以判断前先规范化
  const base = path.win32.basename(raw).replace(/[. ]+$/, '').toLowerCase();
  if (RUNNABLE_EXT.has(path.win32.extname(base))) { shell.showItemInFolder(raw); return ''; }
  return shell.openPath(raw);
});
// 粘贴的截图、从浏览器拖来的图片没有磁盘路径：先存到数据目录的 attachments 里，再当普通文件附加
ipcMain.handle('fs:saveAttachment', async (_e, { name, bytes } = {}) => {
  // 体积上限：这些字节已经在 IPC 里复制过一次，Buffer.from 再复制一次，
  // 几百 MB 的粘贴会把主进程内存直接打满
  const len = typeof bytes === 'string' ? bytes.length : (bytes && bytes.byteLength) || 0;
  if (!len) throw new Error('附件内容为空');
  if (len > 64 * 1024 * 1024) throw new Error('附件超过 64MB');
  const dir = path.join(app.getPath('userData'), 'attachments');
  await fs.promises.mkdir(dir, { recursive: true });
  const safe = String(name || 'file').replace(/[\\/:*?"<>|]+/g, '_').slice(-80) || 'file';
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const file = path.join(dir, stamp + '-' + Math.random().toString(36).slice(2, 6) + '-' + safe);
  await fs.promises.writeFile(file, Buffer.from(bytes));   // 几十 MB 的粘贴以后不会再卡住主进程
  return file;
});
// 图片缩略图（data URL），附件栏和消息里显示用。
// nativeImage 的解码 / 缩放是同步的：大图会把主进程卡住几百毫秒，所以限体积 + 按「路径+时间+大小」缓存。
const thumbCache = new Map();
ipcMain.handle('fs:thumb', (_e, p) => {
  try {
    const file = safeLocalPath(p);
    if (!file) return '';
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > 24 * 1024 * 1024) return '';
    const key = file + '|' + st.mtimeMs + '|' + st.size;
    if (thumbCache.has(key)) return thumbCache.get(key);
    const img = nativeImage.createFromPath(file);
    let out = '';
    if (!img.isEmpty()) {
      const { width, height } = img.getSize();
      const k = Math.min(1, 160 / Math.max(width, height));
      out = img.resize({ width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)), quality: 'good' }).toDataURL();
    }
    if (thumbCache.size > 500) thumbCache.clear();
    thumbCache.set(key, out);
    return out;
  } catch { return ''; }
});
ipcMain.handle('fs:dirsExist', (_e, list) => (Array.isArray(list) ? list.slice(0, 50) : []).map((p) => {
  try { return !!p && fs.statSync(p).isDirectory(); } catch { return false; }
}));
// 是不是以管理员身份在跑。只用来在界面上解释「为什么拖不进文件」：
// Windows 的 UIPI 不允许普通权限的资源管理器把文件拖进管理员窗口（拖放是跨进程
// 的 OLE 拖拽，低完整性进程投递不到高完整性窗口），所以开着管理员权限的 PRTS
// 永远收不到 drop 事件 —— 不是代码坏了，是系统不让。whoami /groups 里的
// S-1-16-12288 就是 High Mandatory Level（本地化系统里这串 SID 也不会变）。
// 必须写全路径：PATH 里要是排着 Git 的 usr\bin（从 Git Bash 里启动时就会这样），
// 「whoami」会命中 unix 版的 whoami.exe，它不认识 /groups，只会报错退出。
let ELEVATED = null;
function isElevated() {
  if (ELEVATED !== null) return ELEVATED;
  ELEVATED = false;
  if (process.platform === 'win32') {
    const sysRoot = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
    for (const exe of [path.join(sysRoot, 'System32', 'whoami.exe'), 'whoami.exe']) {
      try {
        const out = execFileSync(exe, ['/groups'], { encoding: 'utf8', timeout: 4000, windowsHide: true });
        ELEVATED = /S-1-16-12288/.test(out);
        break;
      } catch { /* 换下一个候选 */ }
    }
  }
  return ELEVATED;
}

ipcMain.handle('app:info', () => ({
  version: app.getVersion(),
  home: app.getPath('home'),
  documents: app.getPath('documents'),
  platform: process.platform,
  electron: process.versions.electron,
  elevated: isElevated(),
  soundsDir: soundsDir(),
  bootMusic: bootMusic()
}));
ipcMain.handle('sounds:open', () => shell.openPath(soundsDir()));

// ---------- 联网检查更新 ----------
// 只读 GitHub 的公开 Release 接口，不上传、不改动任何东西。
ipcMain.handle('update:check', () => updatecheck.check());
ipcMain.handle('update:open', (_e, url) => updatecheck.openPage(url));


// ---------- 长期记忆 ----------
ipcMain.handle('memory:info', () => store.memoryInfo());
ipcMain.handle('memory:open', () => shell.openPath(store.memDir()));

// ---------- 作战记录 ----------
ipcMain.handle('sessions:list', async () => {
  store.cleanupTmp();
  const list = await store.listSessions();
  // 部署区域找不到时只扫描并给出候选建议（绝不改盘）。扫完推给界面，由用户确认后再迁移。
  store.healInBackground((suggestions) => send('zones:suggested', suggestions));
  return list;
});
ipcMain.handle('sessions:load', (_e, id) => store.loadSession(id));
ipcMain.handle('sessions:save', (_e, s, opts) => store.saveSession(s, opts || {}));
ipcMain.handle('sessions:savePatch', (_e, p) => store.savePatch(p));
ipcMain.handle('sessions:delete', (_e, id) => { agent.forgetSession(id); return store.deleteSession(id); });
// ---------- 部署区域建议 / 确认迁移 ----------
ipcMain.handle('zones:suggest', async (_e, cwd) => {
  try {
    const list = await store.scanZones();
    return cwd ? list.filter((x) => !x.from || x.from.toLowerCase() === String(cwd).toLowerCase()) : list;
  } catch { return []; }
});
ipcMain.handle('zones:confirm', async (_e, opts) => {
  try {
    const res = await store.confirmZone(opts || {});
    if (res && res.ok && res.applied && res.applied.length) {
      send('zones:healed', { applied: res.applied, defaultCwd: res.defaultCwd });
    }
    return res;
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e), applied: [], skipped: [] };
  }
});

// ---------- Agent ----------
ipcMain.handle('agent:start', (_e, payload) => {
  let sel;
  try {
    sel = store.resolveRun(payload && payload.model);
  } catch (e) {
    return { ok: false, error: '读取终端设置失败：' + String((e && e.message) || e) };
  }
  if (!sel || sel.error || !sel.provider) {
    // 失效选择（链路已删 / 端点已变 / 无 Key）：不调 SDK、不发任何网络请求
    return { ok: false, code: (sel && sel.code) || 'ROUTE', error: (sel && sel.error) || '所选 API 链路不可用，请重新选择模型' };
  }
  const runId = payload && payload.runId;
  // 不 await：流式事件经 agent:event 推送。但必须兜住异常，
  // 否则 start() 在最外层就抛错时渲染层的 run 永远等不到 done，发送按钮再也回不来。
  agent.start((ev) => send('agent:event', ev), payload || {}, sel).catch((e) => {
    send('agent:event', { runId, type: 'error', message: String((e && (e.stack || e.message)) || e) });
    send('agent:event', { runId, type: 'done', failed: true });
  });
  return { ok: true, route: { providerId: sel.providerId, endpoint: sel.endpoint, model: sel.model || '' } };
});
ipcMain.handle('agent:stop', (_e, runId) => agent.stop(runId));
ipcMain.handle('agent:reply', (_e, { runId, reqId, result }) => agent.reply(runId, reqId, result));

app.whenReady().then(() => {
  if (!IS_PRIMARY) return;
  createWindow();
  // 托盘图标开机就建好。以前只在第一次「收进托盘」时才 ensureTray()，于是窗口一直开着的时候
  // 通知区域里根本没有 PRTS —— 博士要找那个小标志，得先关一次窗口它才出现，看起来就像丢了。
  ensureTray();
});
// 退出流程本身也会触发窗口 close：不置位的话「收进托盘」策略会把 app.quit() 拦死
app.on('before-quit', () => { reallyQuitting = true; });
// 窗口全关掉时这条路以前直接 quit，绕过了 stopAll：作战进行中留下 claude 子进程
app.on('window-all-closed', () => { try { agent.stopAll(); } catch { /* ignore */ } app.quit(); });
app.on('will-quit', () => { if (tray) { try { tray.destroy(); } catch { /* ignore */ } tray = null; } });
