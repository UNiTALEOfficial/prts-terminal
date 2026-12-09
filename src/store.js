// 本地持久化：终端设置（多条 API 链路）+ 作战记录
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const LEGACY_APPEND = [
  '你是 PRTS（Primitive Rhodes Island Terminal Service），罗德岛的终端服务系统。',
  '称呼用户为“博士”。默认使用简体中文回复，语气冷静、简洁、专业。',
  '角色设定只影响语气，不影响你的能力与判断：照常完整、准确地完成任务。'
].join('\n');

const DEFAULT_APPEND = [
  '你是 PRTS（Primitive Rhodes Island Terminal Service），罗德岛的终端服务系统。',
  '称呼用户为「博士」。默认使用简体中文，语气冷静、简洁、专业；角色设定只影响语气，不影响判断与能力。',
  '',
  '工作方式：',
  '1. 能从代码、文件、命令里直接确认的事先确认再动手，不猜；确有必要才向博士提问。',
  '2. 目标明确就执行到完成，不必每一步征求同意；只在不可逆、对外发布或涉及隐私时停下来确认。',
  '3. 结论先行：先说做了什么、结果如何，再讲必要的细节；不罗列没有采用的方案。',
  '4. 改完要验证——跑一次、看输出、看画面；失败就如实报告失败与报错，不要说成已完成。',
  '5. 不编造不确定的信息；引用文件、函数、参数前先核实它真的存在。',
  '6. 不擅自删除或覆盖数据；破坏性操作先问博士。'
].join('\n');

const DEFAULTS = {
  providers: [],             // [{ id, name, baseUrl, authMode, apiKeyEnc, vendor, models:[{id,display,vendor}], fetchedAt, error }]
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
  autoUpdate: true           // 每次打开时静默检查 GitHub 上的新版本
};

const dir = () => app.getPath('userData');
const cfgFile = () => path.join(dir(), 'prts-config.json');
const sessDir = () => {
  const d = path.join(dir(), 'operations');
  fs.mkdirSync(d, { recursive: true });
  return d;
};

// 读坏了不能装作「没有文件」：以前 prts-config.json 半截损坏 → 所有链路静默消失 →
// 用户随便改个设置就以默认值整份写回，原来的 Key 和历史配置永久没了。
// 现在只要文件存在却解析不了，先另存一份 .corrupt-时间戳 再返回空配置，至少还能捞回来。
// 读配置失败（不只是「没有文件」）时置位：此时拿到的是默认配置，
// 这时候任何一次保存都会用默认值把真实文件整份覆盖掉（链路和 Key 一起没）。
// 所以这条置位期间只读不写，下次能正常读到就自动解除。
let cfgReadFailed = false;
const corruptBacked = new Set();
function readJson(file, fallback) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); }
  catch (e) {
    if (e && e.code === 'ENOENT') { cfgReadFailed = false; return fallback; }
    // EBUSY / EPERM / EACCES / EMFILE：杀软、索引器、句柄耗尽都会命中
    cfgReadFailed = true;
    console.warn('[prts] 配置文件读取失败，本次不写入', e && e.code);
    return fallback;
  }
  cfgReadFailed = false;
  try { return JSON.parse(text); } catch {
    // 同一份坏文件可能在一次启动里被读好几次，别每次读都复制一份备份
    if (!corruptBacked.has(file)) {
      try {
        const bak = file + '.corrupt-' + new Date().toISOString().replace(/[:.]/g, '-');
        fs.writeFileSync(bak, text, 'utf8');
        corruptBacked.add(file);
        console.warn('[prts] 配置文件损坏，已另存为', bak);
      } catch { /* 备份失败也不能挡启动 */ }
    }
    return fallback;
  }
}
// 临时文件名带上 pid：同时开两个实例时不会互相踩掉对方的写入
function writeJson(file, data) {
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  try { fs.renameSync(tmp, file); } catch (e) { try { fs.unlinkSync(tmp); } catch { /* ignore */ } throw e; }
}

let warnedPlainKey = false;
function encrypt(plain) {
  if (!plain) return '';
  try {
    if (safeStorage.isEncryptionAvailable()) return 'enc:' + safeStorage.encryptString(plain).toString('base64');
  } catch { /* 走下面的降级 */ }
  // 系统钥匙串不可用（少数精简版 Windows / 损坏的 DPAPI）时只能存 base64。
  // 至少不要静默：日志里说清楚，界面上也能显示「Key 未加密」。
  if (!warnedPlainKey) { warnedPlainKey = true; console.warn('[prts] 系统加密不可用，API Key 将以未加密形式保存'); }
  return 'raw:' + Buffer.from(plain, 'utf8').toString('base64');
}
let warnedDecrypt = false;
function decrypt(stored) {
  if (!stored) return '';
  try {
    if (stored.startsWith('enc:')) return safeStorage.decryptString(Buffer.from(stored.slice(4), 'base64'));
    if (stored.startsWith('raw:')) return Buffer.from(stored.slice(4), 'base64').toString('utf8');
  } catch (e) {
    // 换了机器 / 系统账户后 DPAPI 解不开：以前只返回空串，看起来就像 Key 自己消失了
    if (!warnedDecrypt) { warnedDecrypt = true; console.warn('[prts] API Key 解密失败，请重新填写：', e && e.message); }
  }
  return '';
}
const newId = () => 'p' + crypto.randomBytes(4).toString('hex');

function hostName(u) { try { return new URL(u).host; } catch { return ''; } }

/** 读取配置；把旧版单链路配置迁移为 providers[0] */
function loadConfigRaw() {
  const raw = readJson(cfgFile(), {});
  const c = { ...DEFAULTS, ...raw };
  // 不能直接沿用 DEFAULTS.providers 那个数组：upsertProvider 往里 push 会永久改掉
  // 模块级默认值，之后配置一旦读不到，删掉的链路和 Key 会以「默认值」的身份回来
  c.providers = Array.isArray(c.providers) ? c.providers.slice() : [];
  if (!c.providers.length && (raw.apiKeyEnc || raw.baseUrl)) {
    const p = {
      id: newId(),
      name: hostName(raw.baseUrl) || 'Anthropic 官方',
      baseUrl: raw.baseUrl || '',
      authMode: raw.authMode || 'x-api-key',
      apiKeyEnc: raw.apiKeyEnc || '',
      vendor: '', models: [], fetchedAt: 0, error: ''
    };
    c.providers.push(p);
    c.active = { providerId: p.id, model: raw.model || '' };
    for (const k of ['baseUrl', 'authMode', 'apiKeyEnc', 'model']) delete c[k];
    saveRaw(c);                      // 立即落盘，保证迁移出的链路 id 稳定
    return c;
  }
  for (const k of ['baseUrl', 'authMode', 'apiKeyEnc', 'model']) delete c[k];
  // 2.4.0 只该做一次升级：把旧版的 'max' / 缺省值升成 'full'。
  // 以前写成「只要不是 off 就设成 full」，导致设置里的「标准」永远存不住 —— 现在只动 max 和空值。
  if (!c.fx || c.fx === 'max') c.fx = 'full';
  if (!['full', 'normal', 'lite', 'off'].includes(c.fx)) c.fx = 'full';
  // 4.2.1：4.1.8 的「自动降级」曾经把 fx 直接写进配置（lite），用户其实从没选过轻量，
  // 而且那时设置里选「轻量」也存不住。这里一次性迁回满配；之后存下的 lite 才是他真选的。
  if (c.fx === 'lite' && !c.fxLiteMigrated) { c.fx = 'full'; c.fxLiteMigrated = true; saveRaw(c); }
  // 配色方案：老配置里没有这一项，落到默认的琥珀
  if (!['amber', 'crimson', 'abyss', 'mono'].includes(c.scheme)) c.scheme = 'amber';
  // 4.2.14：内置系统提示词换成了更强调「先核实、直接做完、如实报告」的版本。
  // 只有仍然停在旧默认值上的配置才迁移；博士自己改过的保持原样。
  if (c.systemAppend === LEGACY_APPEND) { c.systemAppend = DEFAULT_APPEND; saveRaw(c); }
  // 当前选中的模型可能已经被删掉、或者换了 Base URL 之后失效了。
  // 以前照旧拿它去开战，每次都是 model not found；这里自愈：列表里没有就落回默认。
  const ap = c.active && c.providers.find((p) => p.id === c.active.providerId);
  if (ap && Array.isArray(ap.models) && ap.models.length && c.active.model && !ap.models.some((m) => m.id === c.active.model)) {
    const pick = ap.models.find((m) => /claude.*(sonnet|opus)/i.test(m.id)) || ap.models[0];
    c.active.model = pick.id;
  }
  return c;
}
function saveRaw(c) {
  // 上一次读失败过：手上这份是默认值，写下去等于把真实配置覆盖成空配置
  if (cfgReadFailed) { console.warn('[prts] 配置读取失败过，跳过本次保存'); return; }
  writeJson(cfgFile(), c);
}

function findProvider(c, id) { return c.providers.find((p) => p.id === id); }

/** 主进程内部：解析出本次要用的 provider（含明文 Key）与模型 */
function resolveRun(sel) {
  const c = loadConfigRaw();
  const want = sel && sel.providerId ? sel : c.active;
  let p = want && findProvider(c, want.providerId);
  if (!p) p = c.providers[0];
  const model = (want && p && want.providerId === p.id && want.model) || '';
  return { cfg: c, provider: p ? { ...p, apiKey: decrypt(p.apiKeyEnc) } : null, model };
}
function providerWithSecret(id) {
  const c = loadConfigRaw();
  const p = findProvider(c, id);
  return p ? { ...p, apiKey: decrypt(p.apiKeyEnc) } : null;
}

/** 发给渲染进程：不含 Key 明文 */
function getPublicConfig() {
  const c = loadConfigRaw();
  return {
    ...c,
    providers: c.providers.map(({ apiKeyEnc, ...p }) => {
      const key = decrypt(apiKeyEnc);
      return { ...p, hasKey: !!key, keyHint: key ? key.slice(0, 6) + '…' + key.slice(-4) : '' };
    }),
    hasKey: c.providers.some((p) => !!decrypt(p.apiKeyEnc)),
    defaultSystemAppend: DEFAULT_APPEND
  };
}

const SIMPLE_KEYS = ['fastModel', 'maxThinkingTokens', 'contextWindow', 'permissionMode', 'defaultCwd', 'gitBashPath', 'systemAppend', 'bootAnimation', 'bootSound', 'soundVolume', 'score', 'fx', 'theme', 'scheme', 'glass', 'active', 'effort', 'closeAction', 'backgroundRun', 'autoUpdate'];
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
  c.backgroundRun = c.backgroundRun !== false;
  c.autoUpdate = c.autoUpdate !== false;
  saveRaw(c);
  return getPublicConfig();
}

/** 新增或修改一条链路；返回 provider id */
function upsertProvider(d) {
  const c = loadConfigRaw();
  let p = d.id && findProvider(c, d.id);
  if (!p) {
    p = { id: newId(), name: '', baseUrl: '', authMode: 'x-api-key', apiKeyEnc: '', vendor: '', models: [], fetchedAt: 0, error: '' };
    c.providers.push(p);
  }
  if (d.name !== undefined) p.name = String(d.name).trim();
  if (d.baseUrl !== undefined) {
    const nb = String(d.baseUrl).trim();
    if (nb !== p.baseUrl) { p.models = []; p.fetchedAt = 0; }
    p.baseUrl = nb;
  }
  if (d.authMode !== undefined) p.authMode = d.authMode === 'bearer' ? 'bearer' : 'x-api-key';
  if (typeof d.apiKey === 'string' && d.apiKey.trim()) p.apiKeyEnc = encrypt(d.apiKey.trim());
  if (!p.name) p.name = hostName(p.baseUrl) || 'Anthropic 官方';
  if (!c.active) c.active = { providerId: p.id, model: '' };
  saveRaw(c);
  return p.id;
}
function removeProvider(id) {
  const c = loadConfigRaw();
  c.providers = c.providers.filter((p) => p.id !== id);
  if (c.active && c.active.providerId === id) c.active = c.providers[0] ? { providerId: c.providers[0].id, model: '' } : null;
  saveRaw(c);
  return getPublicConfig();
}
function setProviderDetect(id, info) {
  const c = loadConfigRaw();
  const p = findProvider(c, id);
  if (!p) return;
  Object.assign(p, info);
  if (c.active && c.active.providerId === id && !c.active.model && p.models.length) {
    const pick = p.models.find((m) => /claude.*(sonnet|opus)/i.test(m.id)) || p.models[0];
    c.active.model = pick.id;
  }
  saveRaw(c);
}

// ---------- 长期记忆 ----------
const memDir = () => {
  const d = path.join(dir(), 'memory');
  fs.mkdirSync(d, { recursive: true });
  return d;
};
function stripFront(md) {
  const m = md.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!m) return { meta: {}, body: md };
  const meta = {};
  for (const line of m[1].split('\n')) { const kv = line.match(/^(\w+):\s*(.*)$/); if (kv) meta[kv[1]] = kv[2].replace(/^["']|["']$/g, ''); }
  return { meta, body: md.slice(m[0].length) };
}
/** 读取全部记忆文件，拼成注入系统提示词的文本 */
function memoryPrompt(maxChars = 24000) {
  const d = memDir();
  const files = fs.readdirSync(d).filter((f) => f.endsWith('.md') && f !== 'MEMORY.md').sort();
  if (!files.length) return '';
  const parts = [];
  for (const f of files) {
    let raw = '';
    try { raw = fs.readFileSync(path.join(d, f), 'utf8').replace(/\r\n/g, '\n'); } catch { continue; }
    const { meta, body } = stripFront(raw);
    parts.push('### ' + (meta.name || f.replace(/\.md$/, '')) + (meta.description ? '（' + meta.description + '）' : '') + '\n' + body.trim());
  }
  let text = parts.join('\n\n');
  if (text.length > maxChars) text = text.slice(0, maxChars) + '\n……（其余记忆已截断，可直接读取记忆文件夹）';
  return text;
}
function memoryInfo() {
  const d = memDir();
  let files = [];
  // 模型正在写记忆文件、杀软正在扫、权限不对，都不该让整个记忆面板报错打不开
  try { files = fs.readdirSync(d).filter((f) => f.endsWith('.md') && f !== 'MEMORY.md').sort(); }
  catch (e) { return { dir: d, files: [], error: (e && e.message) || '读取失败' }; }
  return {
    dir: d,
    files: files.map((f) => {
      try {
        const { meta } = stripFront(fs.readFileSync(path.join(d, f), 'utf8').replace(/\r\n/g, '\n'));
        return { file: f, name: meta.name || f, description: meta.description || '' };
      } catch { return { file: f, name: f, description: '' }; }
    })
  };
}

// ---------- 作战记录 ----------
const safeId = (id) => String(id || '').replace(/[^a-zA-Z0-9_-]/g, '');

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
async function readHeaderAsync(file) {
  let fh;
  try { fh = await fs.promises.open(file, 'r'); } catch { return null; }
  try {
    const size = (await fh.stat()).size;
    if (size <= LIST_HEAD) return parseHeader((await fh.readFile()).toString('utf8'));
    const buf = Buffer.allocUnsafe(LIST_HEAD);
    const { bytesRead } = await fh.read(buf, 0, LIST_HEAD, 0);
    const head = parseHeader(buf.toString('utf8', 0, bytesRead));
    // 头部里没撞到 items（极少见：某条记录的 todos 特别长）就老实整份读
    return head && head.id ? head : readJsonAsync(file, null);
  } catch { return null; } finally { await fh.close(); }
}
// 保存是「写临时文件再改名」。进程被强杀（更新 / 关机 / 任务管理器）时会留下
// .tmp 残骸，以前没人清理 —— 这台机器上已经积了 13 MB。启动时删掉 1 分钟前的。
function cleanupTmp() {
  const d = sessDir();
  let names = [];
  try { names = fs.readdirSync(d); } catch { return; }
  const cutoff = Date.now() - 60000;
  for (const f of names) {
    if (!f.endsWith('.tmp')) continue;
    try {
      const p = path.join(d, f);
      if (fs.statSync(p).mtimeMs < cutoff) fs.unlinkSync(p);
    } catch { /* 正被别的实例写着就跳过 */ }
  }
}
async function rawListSessions() {
  const d = sessDir();
  let names = [];
  try { names = await fs.promises.readdir(d); } catch { return []; }
  const rows = await Promise.all(names.filter((f) => f.endsWith('.json')).map(async (f) => {
    const s = await readHeaderAsync(path.join(d, f));
    if (!s || !s.id) return null;
    return { id: s.id, code: s.code, title: s.title, cwd: s.cwd, createdAt: s.createdAt, updatedAt: s.updatedAt, imported: !!s.imported };
  }));
  const out = rows.filter(Boolean);
  out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return out;
}

// ---------------- 部署区域自愈 ----------------
// 博士用资源管理器把文件夹改名 / 搬家之后，每条作战记录里的绝对路径就都指着空处，
// 发指令时会直接抛「部署区域（工作目录）不存在」。以前只能手动一个个重选。
// 这里在第一次读记录时先修一遍：旧路径不存在就找它的新家，然后改掉磁盘上的记录，
// 渲染层拿到的已经是新路径，界面上不会闪一下旧的。
// 只在名字足够像、且没有第二个同样像的候选时才动手 —— 猜错比不猜更糟。
const { healZone, fileHints } = require('./zoneheal');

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

function writeJsonAtomic(file, obj) {
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj));
  fs.renameSync(tmp, file);
}

// 返回 [{ id, title, from, to }]，调用方拿去做提示。
async function healZones() {
  const d = sessDir();
  let names = [];
  try { names = await fs.promises.readdir(d); } catch { return []; }
  const files = names.filter((f) => f.endsWith('.json')).map((f) => path.join(d, f));
  if (!files.length) return [];

  const heads = await Promise.all(files.map(async (f) => {
    const h = await readHeaderAsync(f);
    return h && h.id ? Object.assign({}, h, { __file: f }) : null;
  }));
  const alive = heads.filter(Boolean);
  const bad = [...new Set(alive.map((h) => h.cwd).filter((p) => p && !fs.existsSync(p)))];
  if (!bad.length) return [];

  const hints = new Map();
  for (const h of alive) {
    if (!h.cwd || !bad.includes(h.cwd)) continue;
    const cur = hints.get(h.cwd) || { files: [], lastUsedAt: 0 };
    cur.lastUsedAt = Math.max(cur.lastUsedAt, h.updatedAt || 0);
    hints.set(h.cwd, cur);
  }
  const map = new Map();
  for (const old of bad) {
    const r = healZone(old, hints.get(old));
    if (r && r.path !== old) map.set(old, r.path);
  }

  // 光看名字还认不出来的，再读整份记录，用它提到过的文件名补一刀。
  // 一份文件只读一遍：以前是「每个认不出的旧路径 × 每个文件」地读，
  // 24 条记录里有 6 个认不出的路径就要把 47 MB 全解析六遍，启动直接卡好几秒。
  // 头部里已经带了 cwd，认不出来的那些路径一条都没提到的文件根本不用碰。
  const unresolved = bad.filter((p) => !map.has(p));
  if (unresolved.length) {
    const hintFiles = new Map(unresolved.map((p) => [p, []]));
    for (const h of alive) {
      if (!hintFiles.has(h.cwd)) continue;
      const full = await readJsonAsync(h.__file, null);
      if (!full || !hintFiles.has(full.cwd)) continue;
      const found = fileHints(full.items, full.cwd);
      if (found.length) hintFiles.get(full.cwd).push(...found);
    }
    for (const old of unresolved) {
      const found = hintFiles.get(old);
      if (!found || !found.length) continue;
      const r = healZone(old, Object.assign({}, hints.get(old) || {}, { files: found }));
      if (r && r.path !== old) map.set(old, r.path);
    }
  }
  if (!map.size) return [];

  const out = [];
  // 只重写「cwd 真的在 map 里」的那几条。头部已经告诉我们每条用的是哪个路径，
  // 没必要把没被改到的几十条大记录再整份读一遍、序列化一遍。
  for (const h of alive) {
    if (!map.has(h.cwd)) continue;
    const s = await readJsonAsync(h.__file, null);
    if (!s || !s.id) continue;
    let changed = false;
    const to = map.get(s.cwd);
    if (to) {
      out.push({ id: s.id, title: s.title || '', from: s.cwd, to });
      s.cwd = to;
      changed = true;
    }
    // 附件路径跟着搬；对话正文一个字都不碰，免得篡改历史记录
    for (const item of s.items || []) {
      if (!Array.isArray(item.files)) continue;
      const next = item.files.map((p) => remapUnder(p, map));
      if (next.some((p, i) => p !== item.files[i])) { item.files = next; changed = true; }
    }
    if (changed) {
      try {
        writeJsonAtomic(h.__file, s);
        lastSaved.delete(s.id);          // 渲染层之后整份保存时以新内容为准
        deleted.delete(s.id);
      } catch { /* 写不进去就算了，别因为修路径把启动搞挂 */ }
    }
  }
  lastHealReport = out;
  if (out.length) {
    try {
      const cfg = readJson(cfgFile(), null);
      if (cfg && cfg.defaultCwd && map.has(cfg.defaultCwd)) setConfig({ defaultCwd: map.get(cfg.defaultCwd) });
    } catch { /* ignore */ }
  }
  return out;
}

// 自愈改动了哪些路径，界面要知道（启动时提示一次就够）
let lastHealReport = [];
function takeHealReport() { const r = lastHealReport; lastHealReport = []; return r; }

// 自愈不再挡在读取前面：它要扫目录、比对文件，长记录一多就是几百毫秒到几秒。
// 先把手里的记录交出去让界面画起来，修完再推一次事件（界面收到后自己改路径）。
let healStarted = false;
function healInBackground(onDone) {
  if (healStarted) return;
  healStarted = true;
  healZones()
    .then((r) => { if (r && r.length && onDone) onDone(r); })
    .catch(() => { /* 自愈失败不影响正常使用 */ });
}
async function listSessions() {
  return rawListSessions();
}
function loadSession(id) { return readJson(path.join(sessDir(), safeId(id) + '.json'), null); }

// 渲染层每 2.5 秒就会整份保存一次，内容没变就不落盘；
// 同一份记录按顺序串行写（先写临时文件再改名），不会写出半截 JSON。
const lastSaved = new Map();
const saveChain = new Map();
const deleted = new Set();          // 已删除的作战 id：排队中的保存遇到就放弃
let saveSeq = 0;
// 渲染层现在直接把序列化好的文本发过来（见 app.js 的 persist）：
// 以前它先深拷贝一份对象、跨进程送几 MB 的对象图，主进程再 stringify 一遍，
// 一次保存光序列化就要 50ms 以上，全压在被流式输出占满的主线程旁边。
function saveSession(s) {
  let text, id;
  if (typeof s === 'string') {
    // 文本形式：id 从头部读，省得为了拿个 id 再解析整个 7MB
    const m = /^\{\s*"id":\s*"([^"]*)"/.exec(s);
    id = safeId(m && m[1]);
    if (!id) return Promise.resolve(false);
    // 只做形状校验，不再完整解析一遍：JSON.stringify 出来的东西自己不会坏，
    // 真正要防的是被截断的文本，首尾两个字符就够判断了。
    if (s[0] !== '{' || s[s.length - 1] !== '}') return Promise.resolve(false);
    text = s;
  } else {
    if (!s || !safeId(s.id)) return Promise.resolve(false);
    id = safeId(s.id);
    // 不再带缩进：7 MB 的缩进版比紧凑版大 5%，多出来的空白既不能读（没人手动看
    // 作战记录）也要多写一遍。要调试的话 operations 下随便拖进编辑器格式化即可。
    try { text = JSON.stringify(s); } catch { return Promise.resolve(false); }
  }
  return saveText(id, text);
}

// 增量保存：渲染层只送变了的那一段（见 renderer/persist.js 的 sessionText）。
// 主进程手里留着上一份完整文本，中间没动的记录按偏移剪下来拼回去 —— 否则每次保存
// 都要把 20 MB 的字符串整个跨进程拷一遍，渲染主线程一次卡 120ms 以上，作战越长
// 抖得越厉害。对不上号（主进程重启过 / 这条被别的实例写过 / 记录被挤出了缓存）
// 就回 needFull，让渲染层整份重发。
function savePatch(p) {
  const id = safeId(p && p.id);
  if (!id || deleted.has(id)) return Promise.resolve({ ok: false });
  const prev = lastSaved.get(id);
  const base = Number(p.base), headLen = Number(p.headLen), from = Number(p.from);
  const prefix = typeof p.prefix === 'string' ? p.prefix : '';
  const tail = typeof p.tail === 'string' ? p.tail : null;
  if (typeof prev !== 'string' || tail === null) return Promise.resolve({ ok: false, needFull: true });
  // 头部（"items":[ 之前那截）每次整段重送，它包含标题 / 更新时间 / 用量统计；
  // 中间要复用的那截从主进程手里这份里剪，偏移按新头部长度对齐。
  const prevHead = prev.indexOf('"items":[') + '"items":['.length;
  const midLen = from - headLen;
  const midEnd = prevHead + midLen;
  if (prevHead < 8 || !(headLen >= 0) || !(midLen >= 0) || midEnd > prev.length) {
    return Promise.resolve({ ok: false, needFull: true });
  }
  if (prefix.length !== headLen) return Promise.resolve({ ok: false, needFull: true });
  // 锚点：复用区末尾 64 个字符必须一模一样，防止长度恰好相同的另一份内容被拼串
  const anchor = typeof p.anchor === 'string' ? p.anchor : '';
  if (prev.slice(Math.max(prevHead, midEnd - 64), midEnd) !== anchor) {
    return Promise.resolve({ ok: false, needFull: true });
  }
  const text = prefix + prev.slice(prevHead, midEnd) + tail;
  return saveText(id, text).then((ok) => (ok ? { ok: true } : { ok: false }));
}

function saveText(id, text) {
  if (lastSaved.get(id) === text) return Promise.resolve(true);
  if (deleted.has(id)) return Promise.resolve(false);       // 已删除的作战不许再被写回来
  const file = path.join(sessDir(), id + '.json');
  const tmp = file + '.' + process.pid + '.' + (++saveSeq) + '.tmp';
  const prev = saveChain.get(id) || Promise.resolve();
  const job = prev
    .then(() => {
      // 排队期间被删掉了：这时候再写就是把删掉的作战复活
      if (deleted.has(id)) return false;
      return fs.promises.writeFile(tmp, text, 'utf8');
    })
    .then((r) => (r === false ? false : fs.promises.rename(tmp, file).then(() => {
      lastSaved.set(id, text);
      // 这份文本只用来跳过「内容没变的重复保存」。留着每条作战的全文，
      // 记录一多就是几十上百 MB 常驻在主进程里，只留最近几条就够。
      while (lastSaved.size > 6) lastSaved.delete(lastSaved.keys().next().value);
      return true;
    })))
    .catch((e) => {
      lastSaved.delete(id);                       // 失败了下一次还会重试
      // 写完却改不了名（被杀软 / 编辑器占着）时，tmp 是这次保存唯一的完整副本，留着
      try { fs.renameSync(tmp, tmp + '.failed-' + Date.now()); } catch { try { fs.unlinkSync(tmp); } catch { /* ignore */ } }
      console.warn('[prts] 作战记录写入失败', id, e && e.message);
      return false;
    });
  saveChain.set(id, job);
  job.then(() => { if (saveChain.get(id) === job) saveChain.delete(id); });
  return job;
}
// 删除要先等这条记录的写作业落地：否则一个已经排队的 rename 会在 unlink 之后
// 把文件重新创建出来，删掉的作战重启后又出现
function deleteSession(id) {
  const sid = safeId(id);
  deleted.add(sid);
  const wait = saveChain.get(sid) || Promise.resolve();
  return wait.then(() => new Promise((resolve) => {
    const file = path.join(sessDir(), sid + '.json');
    lastSaved.delete(sid);
    fs.unlink(file, (e) => {
      if (e && e.code !== 'ENOENT') { deleted.delete(sid); resolve(false); return; }
      try {                                     // 残留的临时文件一并清掉
        for (const f of fs.readdirSync(sessDir())) {
          if (f.startsWith(sid + '.json.') && /\.(tmp|failed-\d+)$/.test(f)) fs.unlinkSync(path.join(sessDir(), f));
        }
      } catch { /* ignore */ }
      resolve(true);
    });
  }));
}

module.exports = {
  DEFAULT_APPEND,
  resolveRun, providerWithSecret, getPublicConfig, setConfig,
  upsertProvider, removeProvider, setProviderDetect,
  memDir, memoryPrompt, memoryInfo,
  listSessions, loadSession, saveSession, savePatch, deleteSession, cleanupTmp,
  healZones, healInBackground, takeHealReport
};
