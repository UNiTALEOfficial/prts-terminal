// 预加载脚本：向页面暴露受限 API（window.prts）
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const inv = (ch, ...a) => ipcRenderer.invoke(ch, ...a);
// 所有订阅都返回取消订阅函数，避免页面重载/重新初始化时监听器越积越多
function sub(ch, cb) {
  const listener = (_e, payload) => cb(payload);
  ipcRenderer.on(ch, listener);
  return () => { try { ipcRenderer.removeListener(ch, listener); } catch { /* ignore */ } };
}

contextBridge.exposeInMainWorld('prts', {
  isDemo: false,
  win: {
    minimize: () => inv('win:minimize'),
    toggleMax: () => inv('win:toggleMax'),
    close: () => inv('win:close'),
    flash: () => inv('win:flash'),
    onState: (cb) => sub('win:state', cb)
  },
  app: {
    info: () => inv('app:info'),
    openSounds: () => inv('sounds:open'),
    quit: () => inv('app:quit'),
    hideToTray: () => inv('app:hideToTray'),
    reportRuns: (n) => inv('win:runs', n),
    reportAborting: (v) => inv('win:aborting', v),
    policy: () => inv('win:policy'),
    onPolicy: (cb) => sub('win:policy', cb),
    onToast: (cb) => sub('toast', cb),
    onQuitRequest: (cb) => sub('app:quit-request', cb),
    onQuitCancel: (cb) => sub('app:quit-cancel', cb),
    quitReady: (result) => inv('app:quit-ready', result || {})
  },
  zones: {
    onHealed: (cb) => sub('zones:healed', cb),
    onSuggested: (cb) => sub('zones:suggested', cb),
    background: () => inv('zones:background'),
    suggest: (cwd) => inv('zones:suggest', cwd),
    confirm: (opts) => inv('zones:confirm', opts)
  },
  config: {
    get: () => inv('config:get'),
    set: (patch) => inv('config:set', patch),
    recover: () => inv('config:recover')
  },
  update: {
    check: () => inv('update:check'),
    open: (url) => inv('update:open', url),
    onAvailable: (cb) => sub('update:available', cb)
  },
  providers: {
    save: (d) => inv('providers:save', d),
    remove: (id) => inv('providers:remove', id),
    detect: (id) => inv('providers:detect', id),
    addModel: (id, model) => inv('providers:addModel', { id, model }),
    removeModel: (id, model) => inv('providers:removeModel', { id, model }),
    test: (id, model) => inv('providers:test', { id, model })
  },
  fs: {
    pickFolder: (def) => inv('dialog:pickFolder', def),
    pickFiles: (def) => inv('dialog:pickFiles', def),
    openPath: (p) => inv('shell:openPath', p),
    fileMenu: (p) => inv('shell:fileMenu', p),
    dirsExist: (list) => inv('fs:dirsExist', list),
    saveAttachment: (name, bytes) => inv('fs:saveAttachment', { name, bytes }),
    thumb: (p) => inv('fs:thumb', p),
    thumbClear: () => inv('fs:thumbClear'),
    pathForFile: (file) => { try { return webUtils.getPathForFile(file); } catch { return ''; } }
  },
  memory: {
    info: () => inv('memory:info'),
    open: () => inv('memory:open')
  },
  sessions: {
    list: () => inv('sessions:list'),
    load: (id) => inv('sessions:load', id),
    save: (s, opts) => inv('sessions:save', s, opts || {}),
    savePatch: (id, rev, base, headLen, from, anchor, prefix, tail) => inv('sessions:savePatch', { id, rev, base, headLen, from, anchor, prefix, tail }),
    remove: (id) => inv('sessions:delete', id)
  },
  agent: {
    start: (payload) => inv('agent:start', payload),
    stop: (runId) => inv('agent:stop', runId),
    reply: (runId, reqId, result) => inv('agent:reply', { runId, reqId, result }),
    onEvent: (cb) => sub('agent:event', cb)
  }
});
