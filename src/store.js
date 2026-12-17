// 本地持久化：终端设置（多条 API 链路）+ 作战记录
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const detect = require('./detect');

const LEGACY_APPEND = [
  '你是 PRTS（Primitive Rhodes Island Terminal Service），罗德岛的终端服务系统。',
  '称呼用户为“博士”。默认使用简体中文回复，语气冷静、简洁、专业。',
  '角色设定只影响语气，不影响你的能力与判断：照常完整、准确地完成任务。'
].join('\n');

const DEFAULT_APPEND = [
  '你是 PRTS（Primitive Rhodes Island Terminal Service），罗德岛的终端服务系统。',
  '称呼用户为「博士」。默认使用简体中文回复，语气冷静、简洁、专业；角色设定只影响语气，不影响判断与能力。',
  '',
  '工作方式：',
  '1. 能从代码、文件、命令里直接确认的事先确认再动手，不猜；确有必要才向博士提问。',
  '2. 目标明确就执行到完成，不必每一步征求同意；只在不可逆、对外发布或涉及隐私时停下来确认。',
  '3. 结论先行：先说做了什么、结果如何，再讲必要的细节；不罗列没有采用的方案。',
  '4. 改完要验证——跑一次、看输出、看画面；失败就如实报告失败与报错，不要说成已完成。',
  '5. 不编造不确定的信息；引用文件、函数、参数前先核实它真的存在。',
  '6. 不擅自删除或覆盖数据；破坏性操作先问博士。'
].join('\n');

const CFG_SCHEMA = 2;

const DEFAULTS = {
  providers: [],             // [{ id, name, baseUrl, authMode, apiKeyEnc, vendor, models:[{id,display,vendor}], fetchedAt, error, rev }]
  active: null,              // { providerId, model }
  fastModel: '',
  maxThinkingTokens: 0,
  contextWindow: 200000,
  permissionMode: 'default',
  defaultCwd: '',
  gitBashPath: '',
  systemAppend: DEFAULT_APPEND,
  bootAnimation: true,
  bootSound: true,
  soundVolume: 70,
  score: 'lifeline',          // 'lifeline' 钢琴 + 弦乐 | 'ambient' 旧版气声
  fx: 'full',                // 'full' 满配（显像管 / 旋转准星 / 扫描线）| 'normal' 标准 | 'off' 关闭
  glass: 'fluid',            // 界面质感：'liquid' 液态玻璃（可选） | 'fluid' 流体玻璃 | 'solid' 平面制式
  theme: 'light',           // 'light' 浅色 | 'dark' 深色
  scheme: 'amber',          // 信号色：amber 琥珀 | crimson 赤红 | abyss 青蓝 | mono 素白
  effort: 'auto',            // 推理强度：auto | off | low | medium | high | xhigh | max
  closeAction: 'ask',        // 点 × 时：ask 每次询问 | tray 收进托盘后台运行 | quit 直接退出
  backgroundRun: true,       // 收进托盘时作战继续跑，结束时用系统通知提醒
  autoUpdate: true,          // 每次打开时静默检查 GitHub 上的新版本
  memoryScope: 'all',        // 长期记忆注入范围：all 全部 | preferences 仅偏好/项目约定 | off 关闭
  reading: 'standard',       // 阅读字号：standard 标准 | comfortable 舒适
  gpuCompat: false           // 经实测启用的显卡兼容选项（忽略 GPU 黑名单 / 强制独显）
};

const dir = () => app.getPath('userData');
const cfgFile = () => path.join(dir(), 'prts-config.json');
const sessDir = () => {
  const d = path.join(dir(), 'operations');
  fs.mkdirSync(d, { recursive: true });
  return d;
};

// 配置读取状态：
//   ok / missing      正常（missing = 从未保存过，可以写默认配置）
//   read-error        文件存在但读不了（EBUSY/EPERM/EACCES…），禁止覆盖原文件
//   parse-error       存在但不是合法 JSON；已备份 .corrupt-*，禁止覆盖原文件
//   structure-error   是 JSON 但结构不对（null / 数组 / providers 非法），禁止覆盖
// 防止任何一次保存拿默认值把真实配置和 Key 整份盖掉；恢复只能由用户显式触发。
let cfgState = { state: 'ok', error: '', backup: '', backupError: '' };
const corruptBacked = new Set();
const sessionKeys = new Map();   // providerId -> 仅本次运行使用的明文 Key（不落盘）

function configProtected() {
  return cfgState.state === 'read-error' || cfgState.state === 'parse-error' || cfgState.state === 'structure-error';
}
function protectMessage() {
  const tail = cfgState.backup ? '（已备份：' + cfgState.backup + '）' : '';
  return '配置文件' + (cfgState.state === 'read-error' ? '读取失败' : '损坏或结构异常') + '，已停止写入以保护原文件' + tail + '；请在设置中点击“恢复配置”';
}
function readConfigFile() {
  const file = cfgFile();
  let text;
  try { text = fs.readFileSync(file, 'utf8'); }
  catch (e) {
    if (e && e.code === 'ENOENT') {
      cfgState = { state: 'missing', error: '', backup: '', backupError: '' };
      return { raw: {} };
    }
    cfgState = { state: 'read-error', error: '读取失败（' + ((e && e.code) || 'unknown') + '）', backup: '', backupError: '' };
    console.warn('[prts] 配置文件读取失败，本次不写入', e && e.code);
    return { raw: {} };
  }
  let parsed;
  try { parsed = JSON.parse(text); }
  catch (e) {
    let backup = cfgState.state === 'parse-error' ? cfgState.backup : '';
    let backupError = cfgState.state === 'parse-error' ? cfgState.backupError : '';
    if (!corruptBacked.has(file)) {
      try {
        const bak = file + '.corrupt-' + new Date().toISOString().replace(/[:.]/g, '-');
        fs.writeFileSync(bak, text, 'utf8');
        corruptBacked.add(file);
        backup = bak;
        console.warn('[prts] 配置文件损坏，已另存为', bak);
      } catch (be) {
        backupError = (be && be.message) || '备份失败';
      }
    }
    cfgState = { state: 'parse-error', error: 'JSON 解析失败：' + ((e && e.message) || '格式错误'), backup, backupError };
    return { raw: {} };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    cfgState = { state: 'structure-error', error: '配置根节点必须是对象', backup: '', backupError: '' };
    return { raw: {} };
  }
  if (parsed.providers !== undefined) {
    if (!Array.isArray(parsed.providers)) {
      cfgState = { state: 'structure-error', error: 'providers 必须是数组', backup: '', backupError: '' };
      return { raw: {} };
    }
    const ids = new Set();
    for (const p of parsed.providers) {
      if (!p || typeof p !== 'object' || Array.isArray(p) || typeof p.id !== 'string' || !p.id) {
        cfgState = { state: 'structure-error', error: 'providers 中存在无效条目', backup: '', backupError: '' };
        return { raw: {} };
      }
      if (ids.has(p.id)) {
        cfgState = { state: 'structure-error', error: 'providers 中存在重复 id', backup: '', backupError: '' };
        return { raw: {} };
      }
      ids.add(p.id);
    }
  }
  cfgState = { state: 'ok', error: '', backup: '', backupError: '' };
  return { raw: parsed };
}
function readJson(file, fallback) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e && e.code === 'ENOENT') return fallback;
    return fallback;
  }
  try { return JSON.parse(text); } catch { return fallback; }
}
// 临时文件名带上 pid：同时开两个实例时不会互相踩掉对方的写入
function writeJson(file, data) {
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  try { fs.renameSync(tmp, file); } catch (e) { try { fs.unlinkSync(tmp); } catch { /* ignore */ } throw e; }
}

let warnedPlainKey = false;
// 更新器/主进程启动早期只读取不含密钥的简单开关，避免 app.ready 前触碰 safeStorage。
function getGpuCompat() {
  try { return readConfigFile().raw.gpuCompat === true; } catch { return false; }
}
function encryptionAvailable() {
  try { return !!(safeStorage && typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable()); }
  catch { return false; }
}
// 返回 { value, mode }；mode: 'enc' 成功加密 | 'raw' 只能 base64 降级
function encryptInfo(plain) {
  if (!plain) return { value: '', mode: 'none' };
  if (encryptionAvailable()) {
    try { return { value: 'enc:' + safeStorage.encryptString(plain).toString('base64'), mode: 'enc' }; }
    catch { /* 走降级 */ }
  }
  if (!warnedPlainKey) { warnedPlainKey = true; console.warn('[prts] 系统加密不可用，API Key 将以未加密形式保存'); }
  return { value: 'raw:' + Buffer.from(plain, 'utf8').toString('base64'), mode: 'raw' };
}
function encrypt(plain) { return encryptInfo(plain).value; }
let warnedDecrypt = false;
function decrypt(stored) {
  if (!stored) return '';
  try {
    if (stored.startsWith('enc:')) return safeStorage.decryptString(Buffer.from(stored.slice(4), 'base64'));
    if (stored.startsWith('raw:')) return Buffer.from(stored.slice(4), 'base64').toString('utf8');
  } catch (e) {
    if (!warnedDecrypt) { warnedDecrypt = true; console.warn('[prts] API Key 解密失败，请重新填写：', e && e.message); }
  }
  return '';
}
function providerKey(c, p) {
  if (!p) return '';
  if (sessionKeys.has(p.id)) return sessionKeys.get(p.id);
  return decrypt(p.apiKeyEnc);
}
function keyStorageOf(p) {
  if (sessionKeys.has(p.id)) return 'session';
  if (!p || !p.apiKeyEnc) return 'missing';
  if (p.apiKeyEnc.startsWith('raw:')) return 'plain';
  if (p.apiKeyEnc.startsWith('enc:')) return decrypt(p.apiKeyEnc) ? 'encrypted' : 'unreadable';
  return 'unreadable';
}
function maskKey(key) {
  if (!key) return '';
  if (key.length >= 16) return key.slice(0, 4) + '…' + key.slice(-4);
  if (key.length >= 8) return key.slice(0, 2) + '…' + key.slice(-2);
  return '••••';
}
const newId = () => 'p' + crypto.randomBytes(4).toString('hex');

function hostName(u) { try { return new URL(u).host; } catch { return ''; } }

const normalizeBaseUrl = detect.normalizeBaseUrl;
const checkBaseUrl = detect.checkBaseUrl;
function baseUrlChanged(a, b) {
  return normalizeBaseUrl(a) !== normalizeBaseUrl(b);
}

/** 读取配置；把旧版单链路配置迁移为 providers[0] */
function loadConfigRaw() {
  const { raw } = readConfigFile();
  const c = { ...DEFAULTS, ...raw };
  let migrated = false;
  // 不能直接沿用 DEFAULTS.providers 那个数组：upsertProvider 往里 push 会永久改掉
  // 模块级默认值，之后配置一旦读不到，删掉的链路和 Key 会以「默认值」的身份回来
  c.providers = Array.isArray(raw.providers) ? raw.providers.map((p) => ({ ...p })) : [];
  if (raw.providers === undefined && !configProtected()) {
    // 旧版单链路配置（根上有 apiKeyEnc/baseUrl）
    if (raw.apiKeyEnc || raw.baseUrl) {
      const p = {
        id: newId(),
        name: hostName(raw.baseUrl) || 'Anthropic 官方',
        baseUrl: raw.baseUrl || '',
        authMode: raw.authMode || 'x-api-key',
        apiKeyEnc: raw.apiKeyEnc || '',
        vendor: '', models: [], fetchedAt: 0, error: '', rev: 1
      };
      c.providers.push(p);
      c.active = { providerId: p.id, model: raw.model || '' };
      migrated = true;
    }
  }
  for (const p of c.providers) {
    if (p && !Number.isFinite(p.rev)) p.rev = 0;
    // 旧版未加密（raw:）值：系统加密可用时迁移为 enc:；失败则原样保留
    if (p && typeof p.apiKeyEnc === 'string' && p.apiKeyEnc.startsWith('raw:') && !configProtected() && encryptionAvailable()) {
      const plain = decrypt(p.apiKeyEnc);
      if (plain) {
        const enc = encryptInfo(plain);
        if (enc.mode === 'enc') { p.apiKeyEnc = enc.value; migrated = true; }
      }
    }
  }
  if (configProtected()) return c;
  for (const k of ['baseUrl', 'authMode', 'apiKeyEnc', 'model']) delete c[k];
  // 2.4.0 只该做一次升级：把旧版的 'max' / 缺省值升成 'full'。
  // 以前写成「只要不是 off 就设成 full」，导致设置里的「标准」永远存不住 —— 现在只动 max 和空值。
  if (!c.fx || c.fx === 'max') c.fx = 'full';
  if (!['full', 'normal', 'lite', 'off'].includes(c.fx)) c.fx = 'full';
  // 4.2.1：4.1.8 的「自动降级」曾经把 fx 直接写进配置（lite），用户其实从没选过轻量，
  // 而且那时设置里选「轻量」也存不住。这里一次性迁回满配；之后存下的 lite 才是他真选的。
  // 用配置 schema 版本区分旧配置：只有旧 schema（没有版本号）才做这次迁移，
  // 新装 / 当前 schema 下博士手动选的 lite 必须保留。
  const legacySchema = raw.schema !== CFG_SCHEMA;
  if (legacySchema) {
    if (c.fx === 'lite' && !c.fxLiteMigrated) { c.fx = 'full'; c.fxLiteMigrated = true; }
    c.schema = CFG_SCHEMA;
    migrated = true;
  } else {
    c.schema = CFG_SCHEMA;
    if (c.fxLiteMigrated) delete c.fxLiteMigrated;
  }
  // 配色方案：老配置里没有这一项，落到默认的琥珀
  if (!['amber', 'crimson', 'abyss', 'mono'].includes(c.scheme)) c.scheme = 'amber';
  // 4.2.14：内置系统提示词换成了更强调「先核实、直接做完、如实报告」的版本。
  // 只有仍然停在旧默认值上的配置才迁移；博士自己改过的保持原样。
  if (c.systemAppend === LEGACY_APPEND) { c.systemAppend = DEFAULT_APPEND; migrated = true; }
  if (!['all', 'preferences', 'off'].includes(c.memoryScope)) c.memoryScope = 'all';
  if (!['standard', 'comfortable'].includes(c.reading)) c.reading = 'standard';
  c.gpuCompat = c.gpuCompat === true;
  // 当前选中的模型可能已经被删掉、或者换了 Base URL 之后失效了。
  // 以前照旧拿它去开战，每次都是 model not found；这里自愈：列表里没有就落回默认。
  const ap = c.active && c.providers.find((p) => p.id === c.active.providerId);
  if (ap && Array.isArray(ap.models) && ap.models.length && c.active.model && !ap.models.some((m) => m.id === c.active.model)) {
    const pick = ap.models.find((m) => /claude.*(sonnet|opus)/i.test(m.id)) || ap.models[0];
    c.active.model = pick.id;
  }
  if (migrated) { try { saveRaw(c); } catch (e) { cfgState.lastSaveError = String((e && e.message) || e); } }
  return c;
}
function saveRaw(c) {
  // 读取失败 / 损坏 / 结构错误：手上这份是默认值，写下去等于把真实配置覆盖掉
  if (configProtected()) throw new Error(protectMessage());
  c.schema = CFG_SCHEMA;
  writeJson(cfgFile(), c);
  if (cfgState.state === 'missing') cfgState.state = 'ok';
}
/** 显式恢复配置：只有用户点击恢复入口才调用。先确保原文件已备份，再重置为默认值。 */
function recoverConfig() {
  if (!configProtected()) return getPublicConfig();
  const file = cfgFile();
  let buf = null;
  try { buf = fs.readFileSync(file); }
  catch (e) {
    // 读不了（EBUSY/EPERM）：无法保证已备份，拒绝覆盖
    throw new Error('原配置读取失败，未执行恢复：' + ((e && e.code) || (e && e.message) || e));
  }
  let backup = cfgState.backup;
  if (!backup) {
    try {
      backup = file + '.corrupt-' + new Date().toISOString().replace(/[:.]/g, '-');
      fs.writeFileSync(backup, buf);
    } catch (e) {
      throw new Error('原配置备份失败，已取消恢复：' + ((e && e.message) || e));
    }
  } else {
    try { if (!fs.existsSync(backup)) fs.writeFileSync(backup, buf); }
    catch (e) { throw new Error('原配置备份失败，已取消恢复：' + ((e && e.message) || e)); }
  }
  const next = { ...DEFAULTS, providers: [], schema: CFG_SCHEMA };
  cfgState = { state: 'ok', error: '', backup, backupError: '' };
  try { writeJson(file, next); }
  catch (e) { cfgState = { state: 'read-error', error: '恢复写入失败：' + ((e && e.message) || e), backup, backupError: '' }; throw e; }
  return getPublicConfig();
}

function findProvider(c, id) { return c.providers.find((p) => p.id === id); }

function routeError(c, code, error, extra) {
  return Object.assign({ cfg: c, provider: null, model: '', providerId: null, endpoint: '', error, code }, extra || {});
}

/**
 * 主进程内部：解析出本次要用的 provider（含明文 Key）、模型与规范化端点。
 * 区分「从未指定链路」和「指定的链路已失效」：
 * 只有前者才能采用默认值；后者返回明确错误（provider 为 null），调用方不得发出任何请求。
 */
function resolveRun(sel) {
  const c = loadConfigRaw();
  const hasSel = !!(sel && typeof sel === 'object' && sel.providerId);
  const want = hasSel ? sel : (c.active && c.active.providerId ? c.active : null);
  if (want) {
    const p = findProvider(c, want.providerId);
    if (!p) {
      return routeError(c, 'PROVIDER_MISSING', '所选 API 链路已不存在（可能已被删除），请重新选择模型后再发送', { providerId: want.providerId, model: want.model || '' });
    }
    const endpoint = normalizeBaseUrl(p.baseUrl) || 'https://api.anthropic.com';
    const model = want.model || '';
    const wantEndpoint = normalizeBaseUrl(want.endpoint) || 'https://api.anthropic.com';
    if (want.endpoint !== undefined && want.endpoint !== null && wantEndpoint !== endpoint) {
      return routeError(c, 'ENDPOINT_CHANGED', '该作战绑定的服务地址已变更，请重新选择模型后再发送', { providerId: p.id, model, endpoint });
    }
    const secret = providerKey(c, p);
    if (!secret) {
      return routeError(c, 'NO_KEY', '该链路未配置可用的 API Key，请在终端设置中重新填写', { providerId: p.id, model, endpoint });
    }
    return { cfg: c, provider: { ...p, apiKey: secret }, model, providerId: p.id, endpoint };
  }
  // 从未指定过链路：可以采用有效默认值（优先第一条有可用 Key 的链路）
  if (!c.providers.length) {
    return routeError(c, 'NO_PROVIDER', '尚未配置 API 链路。请在「终端设置 / CONFIG」中添加。');
  }
  const p = c.providers.find((x) => !!providerKey(c, x)) || c.providers[0];
  const endpoint = normalizeBaseUrl(p.baseUrl) || 'https://api.anthropic.com';
  const secret = providerKey(c, p);
  if (!secret) {
    return routeError(c, 'NO_KEY', '该链路未配置可用的 API Key，请在终端设置中重新填写', { providerId: p.id, endpoint });
  }
  return { cfg: c, provider: { ...p, apiKey: secret }, model: '', providerId: p.id, endpoint };
}
function providerWithSecret(id) {
  const c = loadConfigRaw();
  const p = findProvider(c, id);
  return p ? { ...p, apiKey: providerKey(c, p), rev: Number(p.rev) || 0 } : null;
}

/** 发给渲染进程：不含 Key 明文、不含密文；只给掩码与加密状态 */
function getPublicConfig() {
  const c = loadConfigRaw();
  const { apiKeyEnc, baseUrl, authMode, model, ...rest } = c;
  const providers = c.providers.map((p) => {
    const { apiKeyEnc: enc, ...pub } = p || {};
    const key = providerKey(c, p);
    const storage = keyStorageOf(p);
    return {
      ...pub,
      rev: Number(p.rev) || 0,
      endpoint: normalizeBaseUrl(p.baseUrl) || 'https://api.anthropic.com',
      hasKey: !!key,
      keyStorage: storage,                    // encrypted | plain | session | missing | unreadable
      keyHint: storage === 'unreadable' ? '' : maskKey(key)
    };
  });
  return {
    ...rest,
    providers,
    hasKey: c.providers.some((p) => !!providerKey(c, p)),
    encryptionAvailable: encryptionAvailable(),
    configStatus: {
      state: cfgState.state,
      error: cfgState.error,
      backup: cfgState.backup,
      backupError: cfgState.backupError,
      lastSaveError: cfgState.lastSaveError || '',
      protected: configProtected()
    },
    defaultSystemAppend: DEFAULT_APPEND
  };
}

const SIMPLE_KEYS = ['fastModel', 'maxThinkingTokens', 'contextWindow', 'permissionMode', 'defaultCwd', 'gitBashPath', 'systemAppend', 'bootAnimation', 'bootSound', 'soundVolume', 'score', 'fx', 'theme', 'scheme', 'glass', 'active', 'effort', 'closeAction', 'backgroundRun', 'autoUpdate', 'memoryScope', 'reading', 'gpuCompat'];
function setConfig(patch) {
  const c = loadConfigRaw();
  for (const k of SIMPLE_KEYS) if (patch[k] !== undefined) c[k] = patch[k];
  c.maxThinkingTokens = Math.max(0, parseInt(c.maxThinkingTokens, 10) || 0);
  c.contextWindow = Math.max(8000, parseInt(c.contextWindow, 10) || 200000);
  c.bootSound = c.bootSound !== false;
  c.soundVolume = Math.max(0, Math.min(100, parseInt(c.soundVolume, 10)));
  if (Number.isNaN(c.soundVolume)) c.soundVolume = 70;
  if (!['amber', 'crimson', 'abyss', 'mono'].includes(c.scheme)) c.scheme = 'amber';
  if (!['ask', 'tray', 'quit'].includes(c.closeAction)) c.closeAction = 'ask';
  if (!['all', 'preferences', 'off'].includes(c.memoryScope)) c.memoryScope = 'all';
  c.gpuCompat = c.gpuCompat === true;
  c.backgroundRun = c.backgroundRun !== false;
  c.autoUpdate = c.autoUpdate !== false;
  c.schema = CFG_SCHEMA;
  try { saveRaw(c); } catch (e) { cfgState.lastSaveError = String((e && e.message) || e); throw e; }
  cfgState.lastSaveError = '';
  return getPublicConfig();
}

/** 新增或修改一条链路；返回 provider id。地址非法时抛错且不改配置 */
function upsertProvider(d) {
  const c = loadConfigRaw();
  let p = d.id && findProvider(c, d.id);
  const isNew = !p;
  if (!p) {
    p = { id: newId(), name: '', baseUrl: '', authMode: 'x-api-key', apiKeyEnc: '', vendor: '', models: [], fetchedAt: 0, error: '', rev: 0 };
    c.providers.push(p);
  }
  const oldBase = p.baseUrl || '';
  const oldNorm = normalizeBaseUrl(oldBase);
  // 先校验新地址：非法输入直接抛错，整个配置原样不动
  let nextBase = oldBase;
  if (d.baseUrl !== undefined) nextBase = checkBaseUrl(d.baseUrl);
  const baseChanged = !isNew && normalizeBaseUrl(nextBase) !== oldNorm;
  if (d.name !== undefined) p.name = String(d.name).trim();
  if (d.baseUrl !== undefined) {
    if (baseChanged) { p.models = []; p.fetchedAt = 0; p.error = ''; }
    p.baseUrl = nextBase;
  }
  if (d.authMode !== undefined) p.authMode = d.authMode === 'bearer' ? 'bearer' : 'x-api-key';
  const newKey = typeof d.apiKey === 'string' && d.apiKey.trim();
  if (newKey) {
    if (d.sessionOnly === true) {
      // 仅本次运行使用：明文只留在内存，不写入磁盘
      sessionKeys.set(p.id, d.apiKey.trim());
      p.apiKeyEnc = '';
    } else {
      sessionKeys.delete(p.id);
      p.apiKeyEnc = encryptInfo(d.apiKey.trim()).value;
    }
  } else if (baseChanged && d.confirmRebind !== true) {
    // 地址变了、没有填新 Key、也没有明确确认重新授权：绝不能把旧密钥带到新地址
    p.apiKeyEnc = '';
    sessionKeys.delete(p.id);
    p.vendor = '';
  }
  if (!p.name) p.name = hostName(p.baseUrl) || 'Anthropic 官方';
  if (!c.active) c.active = { providerId: p.id, model: '' };
  p.rev = (Number(p.rev) || 0) + 1;
  try { saveRaw(c); } catch (e) { cfgState.lastSaveError = String((e && e.message) || e); throw e; }
  cfgState.lastSaveError = '';
  return p.id;
}
function removeProvider(id) {
  const c = loadConfigRaw();
  c.providers = c.providers.filter((p) => p.id !== id);
  sessionKeys.delete(id);
  // 选中的链路已失效：置空，绝不悄悄切到另一条链路
  if (c.active && c.active.providerId === id) c.active = null;
  saveRaw(c);
  return getPublicConfig();
}
/**
 * 提交侦测结果。expect.rev 与当前不一致（等待期间用户改了配置）则丢弃。
 * info.autoMergeManual=true 时用提交时最新的手动模型列表合并，避免等待期间新增的手动模型被覆盖。
 */
function setProviderDetect(id, info, expect) {
  const c = loadConfigRaw();
  const p = findProvider(c, id);
  if (!p) return { ok: false, error: '链路已被删除' };
  if (expect && expect.rev !== undefined && (Number(p.rev) || 0) !== Number(expect.rev)) {
    return { ok: false, stale: true, error: '链路配置已修改，本次侦测结果已丢弃' };
  }
  const patch = Object.assign({}, info || {});
  if (patch.autoMergeManual) {
    const manual = (p.models || []).filter((m) => m && m.manual);
    const fresh = Array.isArray(patch.models) ? patch.models : [];
    const freshIds = new Set(fresh.map((m) => m && m.id));
    patch.models = fresh.concat(manual.filter((m) => !freshIds.has(m.id)));
    delete patch.autoMergeManual;
  }
  Object.assign(p, patch);
  p.rev = (Number(p.rev) || 0) + 1;
  if (c.active && c.active.providerId === id && !c.active.model && Array.isArray(p.models) && p.models.length) {
    const pick = p.models.find((m) => /claude.*(sonnet|opus)/i.test(m.id)) || p.models[0];
    c.active.model = pick.id;
  }
  saveRaw(c);
  return { ok: true, rev: p.rev };
}

// ---------- 长期记忆 ----------
const MEM_BYTE_LIMIT = 65536;
const MEM_CHAR_LIMIT = 24000;
const PREF_TYPES = new Set(['feedback', 'project', 'user']);
const memDir = () => {
  const d = path.join(dir(), 'memory');
  fs.mkdirSync(d, { recursive: true });
  return d;
};
function memDirPath() { return path.join(dir(), 'memory'); }
function stripFront(md) {
  const m = md.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { meta: {}, body: md };
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) { const kv = line.match(/^(\w+):\s*(.*)$/); if (kv) meta[kv[1]] = kv[2].replace(/^["']|["']$/g, ''); }
  return { meta, body: md.slice(m[0].length) };
}
function memoryScope() {
  try {
    const c = loadConfigRaw();
    return ['all', 'preferences', 'off'].includes(c.memoryScope) ? c.memoryScope : 'all';
  } catch { return 'all'; }
}
let memCache = null;   // { sig, key, payload }
function readCapped(file, maxBytes) {
  // 按字节上限读取：只读到上限 + 1 字节来检测截断，不会把超大文件整个读进内存
  const limit = Math.max(0, maxBytes);
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const want = Math.min(size, limit + 1);
    const buf = Buffer.allocUnsafe(want);
    let off = 0;
    while (off < want) {
      const n = fs.readSync(fd, buf, off, want - off, off);
      if (!n) break;
      off += n;
    }
    const truncated = size > limit || off > limit;
    const slice = buf.subarray(0, Math.min(off, limit));
    return { text: slice.toString('utf8').replace(/\r\n/g, '\n'), bytes: Math.min(off, limit), truncated };
  } finally { try { fs.closeSync(fd); } catch { /* ignore */ } }
}
function memoryPayload(opts = {}) {
  const scope = opts.scope || memoryScope();
  const maxBytes = Number.isFinite(opts.maxBytes) && opts.maxBytes >= 0 ? opts.maxBytes : MEM_BYTE_LIMIT;
  const maxChars = Number.isFinite(opts.maxChars) && opts.maxChars >= 0 ? opts.maxChars : MEM_CHAR_LIMIT;
  const d = memDirPath();
  if (scope === 'off') {
    return { text: '', meta: { scope: 'off', enabled: false, dir: d, total: 0, included: 0, skipped: 0, truncated: false, failed: [], bytes: 0, limitBytes: maxBytes, limitChars: maxChars } };
  }
  let files;
  try { files = fs.readdirSync(d).filter((f) => f.endsWith('.md') && f !== 'MEMORY.md').sort(); }
  catch (e) {
    if (e && e.code === 'ENOENT') files = [];
    else return { text: '', meta: { scope, enabled: true, dir: d, total: 0, included: 0, skipped: 0, truncated: false, failed: [String((e && e.code) || (e && e.message) || e)], bytes: 0, limitBytes: maxBytes, limitChars: maxChars } };
  }
  // 索引缓存：文件名 + 大小 + 修改时间不变且 scope/上限相同时直接复用解析结果
  const pieces = [];
  const failed = [];
  for (const f of files) {
    try { const st = fs.statSync(path.join(d, f)); pieces.push(f + '|' + st.size + '|' + st.mtimeMs); }
    catch { pieces.push(f + '|?'); }
  }
  const sig = pieces.join(';');
  const key = scope + '\u0001' + maxBytes + '\u0001' + maxChars;
  if (memCache && memCache.sig === sig && memCache.key === key) return memCache.payload;
  const parts = [];
  let bytesUsed = 0;
  let truncated = false;
  let included = 0, skipped = 0, total = 0;
  for (const f of files) {
    total++;
    try {
      const remaining = maxBytes - bytesUsed;
      const cap = remaining <= 0 ? 0 : remaining;
      const rd = readCapped(path.join(d, f), cap);
      const { meta, body } = stripFront(rd.text);
      if (scope === 'preferences') {
        const t = String(meta.type || '').toLowerCase();
        if (t && !PREF_TYPES.has(t)) { skipped++; continue; }
      }
      if (remaining <= 0 || (rd.truncated && !rd.text)) { truncated = true; }
      if (rd.truncated) truncated = true;
      const part = '### ' + (meta.name || f.replace(/\.md$/, '')) + (meta.description ? '（' + meta.description + '）' : '') + '\n' + body.trim();
      bytesUsed += rd.bytes;
      if (part) { parts.push(part); included++; }
    } catch (e) { failed.push(f + '：' + ((e && e.code) || '读取失败')); }
  }
  let text = parts.join('\n\n');
  if (text.length > maxChars) { text = text.slice(0, maxChars) + '\n……（其余记忆已截断，可直接读取记忆文件夹）'; truncated = true; }
  else if (truncated) text += '\n……（其余记忆在字节上限处已截断，可直接读取记忆文件夹）';
  const payload = { text, meta: { scope, enabled: true, dir: d, total, included, skipped, truncated, failed, bytes: bytesUsed, limitBytes: maxBytes, limitChars: maxChars } };
  memCache = { sig, key, payload };
  return payload;
}
/** 读取记忆文件拼成注入文本（默认遵循配置里的 memoryScope） */
function memoryPrompt(maxChars = MEM_CHAR_LIMIT, opts = {}) {
  return memoryPayload({ maxChars, ...opts }).text;
}
function memoryInfo() {
  const d = memDirPath();
  const scope = memoryScope();
  let files = [];
  // 模型正在写记忆文件、杀软正在扫、权限不对，都不该让整个记忆面板报错打不开
  try { files = fs.readdirSync(d).filter((f) => f.endsWith('.md') && f !== 'MEMORY.md').sort(); }
  catch (e) {
    if (!(e && e.code === 'ENOENT')) return { dir: d, files: [], error: (e && e.message) || '读取失败', scope, injected: memoryPayload({ scope }).meta };
  }
  const payload = memoryPayload({ scope });
  return {
    dir: d,
    scope,
    injected: payload.meta,
    files: files.map((f) => {
      try {
        const { meta } = stripFront(fs.readFileSync(path.join(d, f), 'utf8').replace(/\r\n/g, '\n'));
        return { file: f, name: meta.name || f, description: meta.description || '', type: meta.type || '' };
      } catch { return { file: f, name: f, description: '', type: '', error: true }; }
    })
  };
}

// ---------- 作战记录 ----------
// ID 只接受合法且原样一致的字符，不再「删掉非法字符」——否则 a<b 与 ab 会指向同一个文件。
const ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
function isValidId(id) { return typeof id === 'string' && ID_RE.test(id); }

// 作战记录可能是几百 KB 到几 MB：同步读写在主进程里会把整个界面卡住，
// 列表也改成并行异步读。
async function readJsonAsync(file, fallback) {
  let text;
  try { text = await fs.promises.readFile(file, 'utf8'); } catch { return fallback; }
  try { return JSON.parse(text); } catch { return fallback; }
}
// 侧栏列表只要六七个字段，可存档里 99% 的体积是对话正文和工具回报。
// 以前每次启动都把 operations 下全部文件整份读进来再解析（13 份共 10 MB，
// 实测读 42ms + 解析 54ms，而且记录只会越攒越多），启动时间跟着用量线性上涨。
// 现在只读文件头：写入顺序是 id/code/title/cwd/…/items，切到 items 前面就是完整头部。
const LIST_HEAD = 32768;
function parseHeader(text) {
  let s = null;
  try { s = JSON.parse(text); } catch { /* 大文件被截断了，走下面的拼接 */ }
  if (s && s.id) return s;
  // 在 "items" 那个键上截断，把前面的属性拼成一个完整的对象。
  // 注意要连同它前面的逗号一起切掉，否则拼出来是 `{…},` 这种非法 JSON。
  const m = /,\s*"items"\s*:/.exec(text);
  if (!m) return null;
  try { return JSON.parse(text.slice(0, m.index).replace(/\s*$/, '') + '\n}'); } catch { return null; }
}
// 4.2.31：列表摘要与部署区域扫描都会读同一文件的头部。用 file + mtimeMs + size
// 作为键缓存解析结果，两处复用一次扫描；文件被保存 / 删除 / 临时文件恢复时主动失效。
const headerCache = new Map();
const HEADER_CACHE_MAX = 256;
let headerHits = 0, headerMisses = 0;
function cacheHeader(file, mtimeMs, size, head) {
  if (!head) return;
  headerCache.delete(file);
  headerCache.set(file, { mtimeMs, size, head });
  while (headerCache.size > HEADER_CACHE_MAX) headerCache.delete(headerCache.keys().next().value);
}
function cacheInfo() {
  return { entries: headerCache.size, hits: headerHits, misses: headerMisses, limit: HEADER_CACHE_MAX };
}
async function readHeaderAsync(file) {
  let st;
  try { st = await fs.promises.stat(file); }
  catch { headerCache.delete(file); return null; }
  const hit = headerCache.get(file);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
    headerHits++;
    headerCache.delete(file); headerCache.set(file, hit);      // LRU：命中的挪到末尾
    return hit.head;
  }
  if (hit) headerCache.delete(file);
  headerMisses++;
  let fh;
  try { fh = await fs.promises.open(file, 'r'); } catch { return null; }
  try {
    st = await fh.stat();
    let head;
    if (st.size <= LIST_HEAD) head = parseHeader((await fh.readFile()).toString('utf8'));
    else {
      const buf = Buffer.allocUnsafe(LIST_HEAD);
      const { bytesRead } = await fh.read(buf, 0, LIST_HEAD, 0);
      head = parseHeader(buf.toString('utf8', 0, bytesRead));
      // 头部里没撞到 items（极少见：某条记录的 todos 特别长）就老实整份读
      if (!head || !head.id) head = await readJsonAsync(file, null);
    }
    cacheHeader(file, st.mtimeMs, st.size, head);
    return head;
  } catch { return null; } finally { await fh.close(); }
}
// 限制同时打开的文件数：几百份记录时不会一次打开几百个句柄（EMFILE）
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const n = Math.max(1, Math.min(limit, items.length));
  const workers = new Array(n).fill(0).map(async () => {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}
function markInterruptedSession(s) {
  let marked = 0;
  const walk = (b) => {
    if (!b || typeof b !== 'object') return;
    if (b.type === 'tool' && (b.status === 'run' || b.status === 'wait' || b.status === 'pending')) {
      b.status = 'err';
      b.interrupted = true;
      if (!b.result) b.result = '（进程中断：工具未完成，不会自动重试）';
      marked++;
    }
    if (Array.isArray(b.children)) for (const c of b.children) walk(c);
  };
  for (const it of Array.isArray(s.items) ? s.items : []) {
    if (!it || !Array.isArray(it.blocks)) continue;
    for (const b of it.blocks) walk(b);
    if (marked) { it.live = false; }
  }
  if (marked) { s.recoveredAt = Date.now(); s.interruptedTools = marked; }
  return marked;
}
// 保存是「写临时文件再改名」。进程被强杀（更新 / 关机 / 任务管理器）时会留下
// .tmp 或 .failed-* 残骸：先校验内容合法与会话 id，再按修改时间（修订）决定恢复
// 到主文件还是清理；恢复后把中断的工具标记为错误，绝不自动重试。
function cleanupTmp() {
  const d = sessDir();
  let names = [];
  try { names = fs.readdirSync(d); } catch { return { recovered: [], removed: 0, skipped: 0 }; }
  const cutoff = Date.now() - 60000;
  const recovered = [];
  let removed = 0, skipped = 0;
  const re = /^([a-zA-Z0-9_-]{1,128})\.json\..+\.(tmp|failed-\d+)$/;
  for (const f of names) {
    const m = re.exec(f);
    if (!m) continue;
    const id = m[1];
    const p = path.join(d, f);
    try {
      const st = fs.statSync(p);
      let text = '';
      try { text = fs.readFileSync(p, 'utf8'); } catch { text = ''; }
      const candOk = validSessionText(id, text);
      const mainFile = path.join(d, id + '.json');
      let mainText = '', mainOk = false, mainMtime = 0;
      try {
        const ms = fs.statSync(mainFile);
        mainMtime = ms.mtimeMs;
        mainText = fs.readFileSync(mainFile, 'utf8');
        mainOk = validSessionText(id, mainText);
      } catch { /* 主文件不存在或读不了 */ }
      // 候选有效且（主文件缺失 / 主文件损坏 / 候选更新）→ 恢复
      if (candOk && (!mainOk || st.mtimeMs > mainMtime)) {
        let outText = text;
        try {
          const obj = JSON.parse(text);
          if (obj && obj.id === id && markInterruptedSession(obj) >= 0) {
            const next = JSON.stringify(obj);
            if (validSessionText(id, next)) outText = next;
          }
        } catch { /* 超大文件不改写，原样恢复 */ }
        let done = false;
        const tmp2 = mainFile + '.' + process.pid + '.recover.tmp';
        try {
          fs.writeFileSync(tmp2, outText, 'utf8');
          fs.renameSync(tmp2, mainFile);
          done = true;
        } catch { try { fs.unlinkSync(tmp2); } catch { /* ignore */ } }
        if (!done) {
          try { fs.renameSync(p, mainFile); done = true; } catch { done = false; }
        }
        if (done) {
          recovered.push({ id, from: f, tools: (() => { try { return JSON.parse(outText).interruptedTools || 0; } catch { return 0; } })() });
          if (fs.existsSync(p)) { try { fs.unlinkSync(p); } catch { /* ignore */ } }
          continue;
        }
      }
      // 无效候选 / 已被更新的主文件覆盖：旧的清掉，新的留待下次写入方处理
      if (!candOk || st.mtimeMs < cutoff) {
        if (st.mtimeMs < cutoff) { fs.unlinkSync(p); removed++; } else skipped++;
      } else skipped++;
    } catch { skipped++; }
  }
  headerCache.clear();               // 恢复可能改名/改写了主文件，摘要缓存整体作废
  return { recovered, removed, skipped };
}
async function rawListSessions() {
  const d = sessDir();
  let names = [];
  try { names = await fs.promises.readdir(d); } catch { return []; }
  const files = names.filter((f) => f.endsWith('.json'));
  const rows = await mapLimit(files, 8, async (f) => {
    const s = await readHeaderAsync(path.join(d, f));
    if (!s || !s.id) return null;
    return { id: s.id, code: s.code, title: s.title, cwd: s.cwd, createdAt: s.createdAt, updatedAt: s.updatedAt, imported: !!s.imported };
  });
  const out = rows.filter(Boolean);
  out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return out;
}

// ---------------- 部署区域建议（只建议、不写盘） ----------------
// 博士用资源管理器把文件夹改名 / 搬家之后，每条作战记录里的绝对路径就都指着空处。
// 这里只扫描并给出候选（原路径、状态、受影响记录、候选绝对路径与匹配依据），
// 名字 / 创建时间 / 文件命中只用于排序。真正迁移必须由用户确认后走统一写入队列。
const zoneheal = require('./zoneheal');
const { fileHints, suggest: suggestZonePaths, classifyPath } = zoneheal;

// 把「在旧目录里」的路径整体挪到新目录下。只认整段前缀，不会误伤名字相近的兄弟目录。
const SEP = String.fromCharCode(92);
function remapUnder(p, map) {
  if (typeof p !== 'string' || !p) return p;
  for (const [from, to] of map) {
    const pre = from.toLowerCase() + SEP;
    if (p.length > pre.length && p.toLowerCase().startsWith(pre)) return to + p.slice(from.length);
  }
  return p;
}

// 建议 token -> { from, sessions:[{ id, updatedAt }] }。确认时凭 token 与修订时间核对。
const zoneSuggestions = new Map();
let zoneSeq = 0;
let lastHealReport = [];
function trimZoneSuggestions() {
  while (zoneSuggestions.size > 24) zoneSuggestions.delete(zoneSuggestions.keys().next().value);
}

async function scanZones() {
  const d = sessDir();
  let names = [];
  try { names = await fs.promises.readdir(d); } catch { return []; }
  const files = names.filter((f) => f.endsWith('.json')).map((f) => path.join(d, f));
  if (!files.length) return [];
  const heads = (await mapLimit(files, 8, async (f) => {
    const h = await readHeaderAsync(f);
    return h && h.id && isValidId(h.id) ? Object.assign({}, h, { __file: f }) : null;
  })).filter(Boolean);
  const groups = new Map();
  for (const h of heads) {
    if (!h.cwd || typeof h.cwd !== 'string') continue;
    let g = groups.get(h.cwd);
    if (!g) { g = { from: h.cwd, sessions: [], lastUsedAt: 0 }; groups.set(h.cwd, g); }
    g.sessions.push({ id: h.id, title: h.title || '', updatedAt: h.updatedAt || 0 });
    g.lastUsedAt = Math.max(g.lastUsedAt, h.updatedAt || 0);
  }
  const out = [];
  for (const g of groups.values()) {
    const status = classifyPath(g.from);
    if (status === 'ok') continue;
    const hints = { files: [], lastUsedAt: g.lastUsedAt };
    if (status === 'missing') {
      const byId = new Map(heads.filter((h) => h.cwd === g.from).map((h) => [h.id, h]));
      for (const s of g.sessions) {
        const h = byId.get(s.id);
        if (!h) continue;
        const full = await readJsonAsync(h.__file, null);
        if (!full || !Array.isArray(full.items)) continue;
        for (const f of fileHints(full.items, g.from)) {
          if (!hints.files.includes(f)) hints.files.push(f);
        }
      }
    }
    const sg = suggestZonePaths(g.from, hints);
    const token = 'zs' + Date.now().toString(36) + '-' + (++zoneSeq);
    zoneSuggestions.set(token, { from: g.from, sessions: g.sessions.map((s) => ({ id: s.id, updatedAt: s.updatedAt })) });
    trimZoneSuggestions();
    out.push({ token, from: g.from, status: sg.status, sessions: g.sessions, candidates: sg.candidates });
  }
  lastHealReport = out;
  return out;
}

// 保持旧接口名：现在只返回建议，绝不改写磁盘
async function healZones() { return scanZones(); }

function takeHealReport() { const r = lastHealReport; lastHealReport = []; return r; }

// 部署区域扫描不再挡在读取前面：先把手里的记录交出去让界面画起来，扫完把建议推给界面。
let healStarted = false;
let healPromise = null;
function healInBackground(onDone) {
  if (healStarted) return healPromise || Promise.resolve([]);
  healStarted = true;
  healPromise = scanZones()
    .then((r) => { const list = Array.isArray(r) ? r : []; if (onDone) onDone(list); return list; })
    .catch(() => { if (onDone) onDone([]); return []; });   // 扫描失败不影响正常使用
  return healPromise;
}
async function listSessions() {
  return rawListSessions();
}
// 读取整条记录改成异步：大存档不再卡住主进程；文件不存在返回 null，
// 读不了 / JSON 损坏则抛错，让渲染层显示可重试的错误而不是当空记录覆盖原文件。
async function loadSession(id) {
  if (!isValidId(id)) return null;
  const file = path.join(sessDir(), id + '.json');
  let text;
  try { text = await fs.promises.readFile(file, 'utf8'); }
  catch (e) { if (e && e.code === 'ENOENT') return null; throw e; }
  let obj;
  try { obj = JSON.parse(text); } catch { throw new Error('存档内容不是合法 JSON'); }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj) || obj.id !== id) {
    throw new Error('存档内容与记录不匹配');
  }
  return obj;
}

// 渲染层提交的是序列化好的文本（见 app.js 的 persist）：
// 以前它先深拷贝一份对象、跨进程送几 MB 的对象图，主进程再 stringify 一遍，
// 一次保存光序列化就要 50ms 以上，全压在被流式输出占满的主线程旁边。
//
// 写入顺序规则（P0-3）：
//  - 每个会话一条串行队列；去重、删除检查、基线修订号校验都在队列内按执行时的已提交状态判断；
//  - committed 记录主进程「已成功改名提交」的文本与修订号（进程启动随机 EPOCH + 自增序号，重启不复用）；
//  - 只有写临时文件、校验、rename 成功后才推进 committed 与修订号；失败保留 .failed 副本并清缓存；
//  - 删除与迁移共用同一条队列。
const committed = new Map();       // id -> { text, rev }
const saveChain = new Map();       // id -> Promise tail
const deleted = new Set();         // 已删除的作战 id：排队中的保存遇到就放弃
const EPOCH = crypto.randomBytes(4).toString('hex');
let revSeq = 0;
let writeSeq = 0;
const MAX_COMMITTED = 6;
const MAX_COMMITTED_BYTES = 24 * 1024 * 1024;
let committedBytes = 0;

function enqueue(id, fn) {
  const prev = saveChain.get(id) || Promise.resolve();
  const job = prev.then(() => fn());
  const tail = job.then(() => {}, () => {});
  saveChain.set(id, tail);
  tail.then(() => { if (saveChain.get(id) === tail) saveChain.delete(id); });
  return job;
}
function rememberCommitted(id, text, rev) {
  const old = committed.get(id);
  if (old) committedBytes -= old.text.length * 2;
  committed.delete(id);
  committed.set(id, { text, rev });
  committedBytes += text.length * 2;
  while (committed.size > 1 && (committed.size > MAX_COMMITTED || committedBytes > MAX_COMMITTED_BYTES)) {
    const k = committed.keys().next().value;
    const v = committed.get(k);
    committedBytes -= v.text.length * 2;
    committed.delete(k);
  }
  if (committedBytes < 0) committedBytes = 0;
}
function forgetCommitted(id) {
  const old = committed.get(id);
  if (old) { committedBytes -= old.text.length * 2; committed.delete(id); if (committedBytes < 0) committedBytes = 0; }
}
function extractSerializedId(text) {
  const m = /^\{\s*"id"\s*:\s*"([^"]*)"/.exec(text);
  if (m) return m[1];
  const m2 = /^\{[\s\S]{0,1024}?"id"\s*:\s*"([^"]*)"/.exec(text);
  return m2 ? m2[1] : '';
}
function validSessionText(id, text) {
  if (typeof text !== 'string' || text.length < 2) return false;
  if (text[0] !== '{' || text[text.length - 1] !== '}') return false;
  if (text.indexOf('"items":[') < 0) return false;
  if (extractSerializedId(text) !== id) return false;
  if (text.length <= 2 * 1024 * 1024) {
    try { const o = JSON.parse(text); if (!o || typeof o !== 'object' || o.id !== id) return false; } catch { return false; }
  }
  return true;
}
// 同目录写临时文件 -> 校验落盘内容 -> rename 原子替换。失败保留 .failed-<ts> 副本。
async function writeSessionText(id, text) {
  const d = sessDir();
  const file = path.join(d, id + '.json');
  const tmp = file + '.' + process.pid + '.' + (++writeSeq) + '.tmp';
  try {
    await fs.promises.writeFile(tmp, text, 'utf8');
    const st = await fs.promises.stat(tmp);
    if (st.size !== Buffer.byteLength(text, 'utf8')) throw new Error('临时文件长度不一致');
    if (text.length <= 2 * 1024 * 1024) JSON.parse(text);
    await fs.promises.rename(tmp, file);
    headerCache.delete(file);
    return true;
  } catch (e) {
    try { await fs.promises.rename(tmp, tmp.replace(/\.tmp$/, '') + '.failed-' + Date.now()); }
    catch { try { await fs.promises.unlink(tmp); } catch { /* ignore */ } }
    console.warn('[prts] 作战记录写入失败', id, e && e.message);
    return false;
  }
}

function saveSession(s, opts) {
  opts = opts || {};
  let text, id;
  if (typeof s === 'string') {
    text = s;
    id = extractSerializedId(s);
    if (!isValidId(id)) return Promise.resolve({ ok: false, error: 'invalid id' });
  } else {
    if (!s || !isValidId(s.id)) return Promise.resolve({ ok: false, error: 'invalid id' });
    id = s.id;
    try { text = JSON.stringify(s); } catch { return Promise.resolve({ ok: false, error: 'serialize' }); }
  }
  if (!validSessionText(id, text)) return Promise.resolve({ ok: false, error: 'invalid session text' });
  return enqueue(id, async () => {
    if (deleted.has(id)) return { ok: false, error: 'deleted' };
    const cur = committed.get(id);
    if (opts.baseRev && cur && cur.rev !== opts.baseRev) {
      return { ok: false, conflict: true, rev: cur.rev };
    }
    if (cur && cur.text === text) return { ok: true, rev: cur.rev };
    const ok = await writeSessionText(id, text);
    if (!ok) { forgetCommitted(id); return { ok: false, error: 'write' }; }
    const rev = EPOCH + '-' + (++revSeq);
    rememberCommitted(id, text, rev);
    return { ok: true, rev };
  }).catch(() => ({ ok: false, error: 'write' }));
}

// 增量保存：渲染层只送变了的那一段（见 renderer/persist.js 的 sessionText）。
// 必须带上主进程确认过的修订号；偏移全部是 JS 字符串（UTF-16）单位。
function savePatch(p) {
  const id = p && p.id;
  if (!isValidId(id)) return Promise.resolve({ ok: false, error: 'invalid id' });
  return enqueue(id, async () => {
    if (deleted.has(id)) return { ok: false, error: 'deleted' };
    const cur = committed.get(id);
    if (!cur) return { ok: false, needFull: true, cacheMiss: true };
    const prefix = typeof p.prefix === 'string' ? p.prefix : '';
    const tail = typeof p.tail === 'string' ? p.tail : null;
    if (tail === null) return { ok: false, needFull: true };
    // 没有修订号（旧契约）当作缓存缺失，走全量
    if (typeof p.rev !== 'string' || !p.rev) return { ok: false, needFull: true };
    if (p.rev !== cur.rev) return { ok: false, needFull: true, conflict: true, rev: cur.rev };
    const base = Number(p.base), headLen = Number(p.headLen), from = Number(p.from);
    if (!Number.isInteger(base) || !Number.isInteger(headLen) || !Number.isInteger(from)) return { ok: false, needFull: true };
    const prev = cur.text;
    if (base !== prev.length) return { ok: false, needFull: true, conflict: true, rev: cur.rev };
    const marker = '"items":[';
    const idx = prev.indexOf(marker);
    if (idx < 0) return { ok: false, needFull: true };
    const prevHead = idx + marker.length;
    const midLen = from - headLen;
    const midEnd = prevHead + midLen;
    if (!(headLen >= 0) || !(midLen >= 0) || midEnd > prev.length) return { ok: false, needFull: true };
    if (prefix.length !== headLen) return { ok: false, needFull: true };
    // 锚点：复用区末尾最多 64 个字符必须一模一样，防止长度恰好相同的另一份内容被拼串
    const anchor = typeof p.anchor === 'string' ? p.anchor : '';
    if (prev.slice(Math.max(prevHead, midEnd - 64), midEnd) !== anchor) {
      return { ok: false, needFull: true, conflict: true, rev: cur.rev };
    }
    const text = prefix + prev.slice(prevHead, midEnd) + tail;
    if (!validSessionText(id, text)) return { ok: false, needFull: true };
    if (text === prev) return { ok: true, rev: cur.rev };
    const ok = await writeSessionText(id, text);
    if (!ok) { forgetCommitted(id); return { ok: false, error: 'write' }; }
    const rev = EPOCH + '-' + (++revSeq);
    rememberCommitted(id, text, rev);
    return { ok: true, rev };
  }).catch(() => ({ ok: false, error: 'write' }));
}

// 删除和写入共用同一条会话队列：先置删除标记（排队中的写作业执行时看到就放弃），
// 已排队的写落地后再 unlink，避免 rename 在 unlink 之后把文件重新创建出来。
function deleteSession(id) {
  if (!isValidId(id)) return Promise.resolve(false);
  deleted.add(id);
  return enqueue(id, async () => {
    forgetCommitted(id);
    const file = path.join(sessDir(), id + '.json');
    try {
      await fs.promises.unlink(file);
      headerCache.delete(file);
    } catch (e) {
      if (!(e && e.code === 'ENOENT')) { deleted.delete(id); return false; }
    }
    try {                                     // 残留的临时文件一并清掉
      for (const f of await fs.promises.readdir(sessDir())) {
        if (f.startsWith(id + '.json.') && /\.(tmp|failed-\d+)$/.test(f)) {
          await fs.promises.unlink(path.join(sessDir(), f)).catch(() => {});
        }
      }
    } catch { /* ignore */ }
    return true;                              // 保留删除标记，防止复活
  }).catch(() => { deleted.delete(id); return false; });
}

// 经用户确认后，按会话 ID 在统一写入队列内迁移：重新读取最新 JSON，核对原路径、
// 更新时间（期间改标题等变动会跳过）和删除状态；只改这些会话的 cwd 与文件路径前缀。
function migrateOneSession(exp, from, to) {
  const id = exp && exp.id;
  if (!isValidId(id)) return Promise.resolve({ id, ok: false, reason: 'invalid' });
  return enqueue(id, async () => {
    if (deleted.has(id)) return { id, ok: false, reason: 'deleted' };
    const file = path.join(sessDir(), id + '.json');
    let raw;
    try { raw = await fs.promises.readFile(file, 'utf8'); }
    catch (e) { return { id, ok: false, reason: e && e.code === 'ENOENT' ? 'deleted' : 'read' }; }
    let s;
    try { s = JSON.parse(raw); } catch { return { id, ok: false, reason: 'corrupt' }; }
    if (!s || s.id !== id) return { id, ok: false, reason: 'corrupt' };
    if (s.cwd !== from) return { id, ok: false, reason: 'changed' };
    if (exp.updatedAt && s.updatedAt !== exp.updatedAt) return { id, ok: false, reason: 'changed' };
    s.cwd = to;
    const changes = [];
    const missingAll = [];
    const items = Array.isArray(s.items) ? s.items : [];
    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx];
      if (!item || !Array.isArray(item.files)) continue;
      const next = [];
      const missing = [];
      let changed = false;
      for (const p of item.files) {
        const mapped = remapUnder(p, [[from, to]]);
        if (mapped !== p) {
          changed = true;
          next.push(mapped);
          // 附件是文件不是目录：不能拿 classifyPath 的 'ok'（只表示目录存在）来判断
          let exists = false;
          try { exists = fs.existsSync(mapped); } catch { exists = false; }
          if (!exists) missing.push(mapped);
        } else next.push(p);
      }
      if (changed) {
        item.files = next;
        if (missing.length) {
          item.filesMissing = missing;
          for (const m of missing) if (!missingAll.includes(m)) missingAll.push(m);
        } else delete item.filesMissing;
        changes.push({ idx, files: next, filesMissing: missing });
      }
    }
    const text = JSON.stringify(s);
    if (!validSessionText(id, text)) return { id, ok: false, reason: 'corrupt' };
    const ok = await writeSessionText(id, text);
    if (!ok) return { id, ok: false, reason: 'write' };
    forgetCommitted(id);           // 渲染层之后整份保存时以新内容为准（且不会复活删除）
    return { id, ok: true, from, to, title: s.title || '', changes, missing: missingAll };
  }).catch(() => ({ id, ok: false, reason: 'write' }));
}

async function confirmZone(opts) {
  opts = opts || {};
  const entry = opts.token && zoneSuggestions.get(opts.token);
  if (!entry) return { ok: false, error: '建议已过期，请重新扫描部署区域', applied: [], skipped: [] };
  const to = typeof opts.to === 'string' ? opts.to.trim() : '';
  if (!to) return { ok: false, error: '未选择目标文件夹', applied: [], skipped: [] };
  const toStatus = classifyPath(to);
  if (toStatus !== 'ok') {
    const msg = toStatus === 'file' ? '目标路径是文件，不是文件夹'
      : toStatus === 'offline' ? '目标所在位置暂时不可用'
      : toStatus === 'permission' ? '没有权限访问目标文件夹'
      : '目标文件夹不存在';
    return { ok: false, error: msg, applied: [], skipped: [] };
  }
  const wanted = Array.isArray(opts.sessionIds) && opts.sessionIds.length ? new Set(opts.sessionIds) : null;
  const list = entry.sessions.filter((s) => !wanted || wanted.has(s.id));
  const applied = [];
  const skipped = [];
  for (const exp of list) {
    const r = await migrateOneSession(exp, entry.from, to);
    if (r && r.ok) applied.push(r);
    else skipped.push(r || { id: exp.id, ok: false, reason: 'unknown' });
  }
  let defaultCwd = null;
  if (applied.length) {
    try {
      const c = loadConfigRaw();
      if (c.defaultCwd && c.defaultCwd === entry.from) {
        setConfig({ defaultCwd: to });
        defaultCwd = to;
      }
    } catch { /* ignore */ }
    const appliedIds = new Set(applied.map((a) => a.id));
    const remain = entry.sessions.filter((s) => !appliedIds.has(s.id));
    if (!remain.length) zoneSuggestions.delete(opts.token);
    else entry.sessions = remain;
  }
  return { ok: applied.length > 0, from: entry.from, to, applied, skipped, defaultCwd };
}

module.exports = {
  DEFAULT_APPEND,
  getGpuCompat,
  resolveRun, providerWithSecret, getPublicConfig, setConfig, recoverConfig,
  upsertProvider, removeProvider, setProviderDetect,
  normalizeBaseUrl, checkBaseUrl, baseUrlChanged,
  memDir, memDirPath, memoryPrompt, memoryPayload, memoryInfo, memoryScope,
  listSessions, loadSession, saveSession, savePatch, deleteSession, cleanupTmp,
  markInterruptedSession, mapLimit,
  healZones, scanZones, healInBackground, takeHealReport, confirmZone, isValidId, cacheInfo
};
