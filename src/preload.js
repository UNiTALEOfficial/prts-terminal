// 预加载脚本：向页面暴露受限 API（window.prts）
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const inv = (ch, ...a) => ipcRenderer.invoke(ch, ...a);

contextBridge.exposeInMainWorld('prts', {
  isDemo: false,
  win: {
    minimize: () => inv('win:minimize'),
    toggleMax: () => inv('win:toggleMax'),
    close: () => inv('win:close'),
    flash: () => inv('win:flash'),
    onState: (cb) => ipcRenderer.on('win:state', (_e, s) => cb(s))
  },
  app: {
    info: () => inv('app:info'),
    openSounds: () => inv('sounds:open'),
    quit: () => inv('app:quit'),
    hideToTray: () => inv('app:hideToTray'),
    reportRuns: (n) => inv('win:runs', n),
    policy: () => inv('win:policy'),
    onPolicy: (cb) => ipcRenderer.on('win:policy', (_e, s) => cb(s)),
    onToast: (cb) => ipcRenderer.on('toast', (_e, t) => cb(t))
  },
  zones: {
    onHealed: (cb) => ipcRenderer.on('zones:healed', (_e, payload) => cb(payload)),
    onSuggested: (cb) => ipcRenderer.on('zones:suggested', (_e, list) => cb(list)),
    suggest: (cwd) => inv('zones:suggest', cwd),
    confirm: (opts) => inv('zones:confirm', opts)
  },
  config: {
    get: () => inv('config:get'),
    set: (patch) => inv('config:set', patch)
  },
  update: {
    check: () => inv('update:check'),
    open: (url) => inv('update:open', url),
    onAvailable: (cb) => ipcRenderer.on('update:available', (_e, info) => cb(info))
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
    onEvent: (cb) => ipcRenderer.on('agent:event', (_e, ev) => cb(ev))
  }
});
