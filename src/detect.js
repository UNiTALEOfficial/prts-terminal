// API 链路侦测：识别服务方、拉取模型列表、测试 Claude 协议连通性
const M = require('../renderer/models.js');

// 统一规范化服务地址：小写协议与主机、省略默认端口、去掉末尾斜杠与末尾 /v1。
// 空串代表内置官方服务（返回 ''）；非法输入原样返回 trim 结果，交给调用方校验（不会悄悄变成官方地址）。
function normalizeBaseUrl(u) {
  const raw = String(u || '').trim();
  if (!raw) return '';
  let url;
  try { url = new URL(raw); } catch { return raw.replace(/\/+$/, '').replace(/\/v1$/i, ''); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return raw.replace(/\/+$/, '').replace(/\/v1$/i, '');
  const proto = url.protocol.toLowerCase();
  const host = url.hostname.toLowerCase();
  // WHATWG URL 的 host 已对默认端口省略（https:443 / http:80）
  const hostPort = url.port ? host + ':' + url.port : host;
  let pathname = url.pathname.replace(/\/+$/, '');
  pathname = pathname.replace(/\/v1$/i, '').replace(/\/+$/, '');
  return proto + '//' + hostPort + pathname;
}

// 校验并返回保存用的地址：空串允许（内置官方服务），否则必须是 http/https 的合法 URL。
function checkBaseUrl(u) {
  const raw = String(u === undefined || u === null ? '' : u).trim();
  if (!raw) return '';
  let url;
  try { url = new URL(raw); } catch { throw new Error('服务地址格式不正确，需要 http:// 或 https:// 开头'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('服务地址仅支持 http:// 或 https://');
  if (!url.hostname) throw new Error('服务地址缺少主机名');
  return raw.replace(/\/+$/, '');
}

const HOSTS = [
  [/(^|\.)anthropic\.com$/, 'Anthropic 官方'],
  [/(^|\.)openai\.com$/, 'OpenAI 官方'],
  [/openrouter\.ai$/, 'OpenRouter'],
  [/deepseek\.com$/, 'DeepSeek 官方'],
  [/moonshot\.(cn|ai)$/, 'Moonshot / Kimi'],
  [/bigmodel\.cn$/, '智谱开放平台'],
  [/dashscope|aliyuncs\.com$/, '阿里云百炼'],
  [/siliconflow\.(cn|com)$/, '硅基流动'],
  [/volces\.com|volcengine/, '火山方舟'],
  [/googleapis\.com$/, 'Google AI'],
  [/x\.ai$/, 'xAI'],
  [/minimax(i)?\.(chat|com|io)$/, 'MiniMax'],
  [/aihubmix\.com$/, 'AiHubMix'],
  [/api2d|closeai|ohmygpt|gptapi|api\.v3\.cm|chatanywhere/, '第三方中转'],
  [/^(localhost|127\.0\.0\.1)(:\d+)?$/, '本地服务']
];

const MAX_BODY_BYTES = 5 * 1024 * 1024;   // 单次响应体上限 5MB
const MAX_MODELS = 20000;                 // 模型条目上限
const MAX_PAGES = 10;
const DETECT_BUDGET_MS = 25000;           // 一次侦测（含换鉴权重试与分页）的总预算

function authHeaders(mode, key) {
  const h = { 'anthropic-version': '2023-06-01', accept: 'application/json' };
  if (mode === 'bearer') h.authorization = 'Bearer ' + key;
  else h['x-api-key'] = key;
  return h;
}

// 把错误文本里的密钥形态脱敏后再截断，避免上游把 Key 原样回显进界面/日志
function redact(s, key) {
  let t = String(s == null ? '' : s);
  if (key) {
    const k = String(key);
    if (k.length >= 4) t = t.split(k).join('***');
  }
  t = t.replace(/\b(sk-[A-Za-z0-9_-]{4})[A-Za-z0-9_-]{4,}/g, '$1***');
  t = t.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{6,}/gi, '$1***');
  t = t.replace(/("?(?:api[_-]?key|authorization|x-api-key|token)"?\s*[:=]\s*"?)[^\s",}]{6,}/gi, '$1***');
  return t;
}

// 读取响应体并限制字节数：先看 content-length，再流式累计，超限立即取消
async function readLimited(res, limit) {
  const cl = Number(res.headers && res.headers.get && res.headers.get('content-length'));
  if (Number.isFinite(cl) && cl > limit) {
    try { if (res.body && res.body.cancel) await res.body.cancel(); } catch { /* ignore */ }
    return { tooLarge: true, text: '' };
  }
  if (!res.body || typeof res.body.getReader !== 'function') {
    const text = await res.text();
    const buf = Buffer.byteLength(text, 'utf8');
    if (buf > limit) return { tooLarge: true, text: '' };
    return { tooLarge: false, text };
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      try { await reader.cancel(); } catch { /* ignore */ }
      return { tooLarge: true, text: '' };
    }
    chunks.push(Buffer.from(value));
  }
  return { tooLarge: false, text: Buffer.concat(chunks, total).toString('utf8') };
}

// 网络层错误（打错地址、断网、代理不通、超时）统一接住，当成 status 0。
async function getJson(url, headers, ms = 15000, deadline = 0) {
  const left = deadline ? Math.max(1, deadline - Date.now()) : ms;
  const wait = Math.max(1, Math.min(ms, left));
  let res;
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(wait) });
  } catch (e) {
    return { status: 0, ok: false, json: null, text: '', netError: netMsg(e) };
  }
  let text = '';
  let tooLarge = false;
  try {
    const r = await readLimited(res, MAX_BODY_BYTES);
    tooLarge = r.tooLarge;
    text = r.text;
  } catch (e) {
    return { status: res.status, ok: res.ok, json: null, text: '', netError: netMsg(e) };
  }
  if (tooLarge) return { status: res.status, ok: false, json: null, text: '', netError: '响应体超过 5MB 上限', tooLarge: true };
  let json = null;
  try { json = JSON.parse(text); } catch { /* 非 JSON */ }
  return { status: res.status, ok: res.ok, json, text };
}
function netMsg(e) {
  const s = String((e && (e.cause && e.cause.code)) || (e && e.name) || (e && e.message) || e);
  if (/Timeout|Abort/i.test(s)) return '连接超时';
  if (/ENOTFOUND|EAI_AGAIN/i.test(s)) return '域名解析失败';
  if (/ECONNREFUSED/i.test(s)) return '连接被拒绝';
  if (/ECONNRESET|EPIPE/i.test(s)) return '连接被中断';
  if (/CERT/i.test(s)) return '证书校验失败';
  return s;
}

function looksHtml(r) {
  const text = typeof r === 'string' ? r : String((r && r.text) || '');
  if (/^\s*<(!doctype|html|head|body)/i.test(text)) return true;
  return /^\s*<!doctype\s+html/i.test(text);
}

async function listModels(base, mode, key, deadline) {
  const all = [];
  const seenIds = new Set();
  const seenCursors = new Set();
  const skipped = [];
  let url = base + '/v1/models?limit=1000';
  let r = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    if (Date.now() > deadline) return { r: r || { status: 0, ok: false, netError: '侦测总时间超限' }, all, skipped, error: '侦测总时间超限', partial: page > 0 };
    r = await getJson(url, authHeaders(mode, key), 15000, deadline);
    if (r.status === 0) return { r, all, skipped, error: r.netError || '无法连接', partial: page > 0 };
    if (!r.ok) return { r, all, skipped, error: r.netError || '', partial: page > 0 };
    if (r.json === null) {
      return {
        r: { ...r, ok: false },
        all, skipped,
        error: looksHtml(r) ? '服务返回了 HTML 页面而不是 JSON（地址可能不是 API 接口）' : '服务返回了无法解析的非 JSON 内容',
        partial: page > 0
      };
    }
    if (r.json && typeof r.json === 'object' && !Array.isArray(r.json) && r.json.error && !r.json.data && !r.json.models) {
      return { r: { ...r, ok: false }, all, skipped, error: '接口返回错误：' + redact(String(r.json.error.message || r.json.error || ''), key).slice(0, 200), partial: page > 0 };
    }
    const data = (r.json && (Array.isArray(r.json.data) ? r.json.data : (Array.isArray(r.json.models) ? r.json.models : null))) || (Array.isArray(r.json) ? r.json : null);
    if (!data) {
      return { r: { ...r, ok: false }, all, skipped, error: '模型列表格式不符合预期（缺少 data 数组）', partial: page > 0 };
    }
    for (const m of data) {
      if (m == null) { skipped.push('空条目'); continue; }
      const id = typeof m === 'string' ? m : (typeof m === 'object' ? (m.id || m.name || m.model) : '');
      if (!id || typeof id !== 'string') { skipped.push('缺少 id 的条目'); continue; }
      const clean = id.replace(/^models\//, '');
      if (!clean || seenIds.has(clean)) continue;
      seenIds.add(clean);
      all.push({ id: clean, raw: m });
      if (all.length >= MAX_MODELS) break;
    }
    if (all.length >= MAX_MODELS) break;
    const more = !!(r.json && r.json.has_more);
    const cursor = r.json && r.json.last_id;
    if (more && cursor) {
      const cur = String(cursor);
      if (seenCursors.has(cur)) break;                  // 游标重复 → 停止，避免死循环
      seenCursors.add(cur);
      url = base + '/v1/models?limit=1000&after_id=' + encodeURIComponent(cur);
    } else break;
  }
  return { r, all, skipped };
}

async function relayName(base, key, deadline) {
  try {
    const r = await getJson(base + '/api/status', {}, 4000, deadline);
    if (r.status !== 200 || !r.json || typeof r.json !== 'object') return '';
    const d = r.json.data || r.json;
    if (d && (d.system_name || d.version)) return String(d.system_name || 'New API') + ' 中转';
  } catch { /* ignore */ }
  return '';
}

/** 侦测一条链路：返回 { ok, vendor, authMode, models, error, skipped? } */
async function detect(p) {
  const base = normalizeBaseUrl(p.baseUrl) || 'https://api.anthropic.com';
  let host = '';
  try { host = new URL(base).host; } catch { return { ok: false, error: 'Base URL 格式不正确：' + base }; }
  if (!p.apiKey) return { ok: false, error: '未填写 API Key' };
  const deadline = Date.now() + DETECT_BUDGET_MS;

  let mode = p.authMode || 'x-api-key';
  let { r, all, skipped, error, partial } = await listModels(base, mode, p.apiKey, deadline);
  if (r.status === 0) return { ok: false, vendor: host, authMode: mode, error: r.netError || '无法连接' };
  if (r.status === 401 || r.status === 403) {
    const alt = mode === 'bearer' ? 'x-api-key' : 'bearer';
    const second = await listModels(base, alt, p.apiKey, deadline);
    if (second.r.ok && !second.error) { mode = alt; r = second.r; all = second.all; skipped = second.skipped; error = ''; partial = false; }
    else if (second.error) { error = second.error; partial = second.partial; r = second.r; all = second.all; skipped = second.skipped; }
  }

  let vendor = '';
  for (const [re, name] of HOSTS) if (re.test(host)) { vendor = name; break; }
  if (!vendor) vendor = (await relayName(base, p.apiKey, deadline)) || '';
  if (!vendor && all.length) {
    const sample = all[0].raw || {};
    if (sample.type === 'model' && sample.display_name) vendor = 'Anthropic 兼容服务';
    else if (sample.owned_by !== undefined) vendor = 'OpenAI 兼容中转';
    else vendor = '兼容服务';
  }
  if (!vendor) vendor = host;

  if (!r.ok || error) {
    let msg;
    if (error) msg = error;
    else {
      msg = 'HTTP ' + r.status;
      const e = r.json && (r.json.error || r.json);
      if (e && (e.message || e.msg)) msg += '：' + redact(String(e.message || e.msg), p.apiKey).slice(0, 200);
      else if (r.text) msg += '：' + redact(String(r.text), p.apiKey).replace(/\s+/g, ' ').slice(0, 200);
    }
    if (partial) msg += '（分页中途失败，未更新模型列表）';
    return { ok: false, vendor, authMode: mode, error: redact(msg, p.apiKey), partial: !!partial };
  }

  const seen = new Set();
  const models = [];
  for (const m of all) {
    if (seen.has(m.id) || !M.isChat(m.id)) continue;
    seen.add(m.id);
    const raw = m.raw || {};
    models.push({ id: m.id, display: (raw.display_name && raw.display_name !== m.id) ? raw.display_name : M.pretty(m.id), family: M.family(m.id).key });
  }
  // 排序：Claude 优先，其余按家族、名称
  const famOrder = M.FAMILIES.map((f) => f[0]);
  models.sort((a, b) => {
    const fa = famOrder.indexOf(a.family), fb = famOrder.indexOf(b.family);
    if (fa !== fb) return (fa < 0 ? 99 : fa) - (fb < 0 ? 99 : fb);
    return b.id.localeCompare(a.id, 'en', { numeric: true });
  });
  const out = { ok: true, vendor, authMode: mode, models, total: all.length };
  if (skipped && skipped.length) out.skipped = { count: skipped.length, sample: skipped.slice(0, 3) };
  return out;
}

/** 用 Claude Messages 协议发一个极小请求，确认该模型能被 PRTS 内核使用（会校验响应协议结构） */
async function testModel(p, model) {
  const base = normalizeBaseUrl(p.baseUrl) || 'https://api.anthropic.com';
  const t0 = Date.now();
  let res;
  try {
    res = await fetch(base + '/v1/messages', {
      method: 'POST',
      headers: { ...authHeaders(p.authMode, p.apiKey), 'content-type': 'application/json' },
      body: JSON.stringify({ model, max_tokens: 16, messages: [{ role: 'user', content: 'ping' }] }),
      signal: AbortSignal.timeout(30000)
    });
  } catch (e) {
    return { ok: false, status: 0, ms: Date.now() - t0, protocol: false, error: netMsg(e), body: redact(String((e && e.message) || e), p.apiKey).slice(0, 600) };
  }
  let text = '';
  let tooLarge = false;
  try {
    const r = await readLimited(res, MAX_BODY_BYTES);
    text = r.text; tooLarge = r.tooLarge;
  } catch (e) {
    return { ok: false, status: res.status, ms: Date.now() - t0, protocol: false, error: '读取响应失败：' + netMsg(e), body: '' };
  }
  if (tooLarge) return { ok: false, status: res.status, ms: Date.now() - t0, protocol: false, error: '响应体超过上限', body: '' };
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }
  const safeBody = redact(text, p.apiKey).slice(0, 600);
  if (!res.ok) {
    let err = 'HTTP ' + res.status;
    if (json && json.error && typeof json.error === 'object' && json.error.message) err += '：' + redact(String(json.error.message), p.apiKey).slice(0, 200);
    return { ok: false, status: res.status, ms: Date.now() - t0, protocol: false, error: err, body: safeBody };
  }
  if (!json || typeof json !== 'object') {
    return { ok: false, status: res.status, ms: Date.now() - t0, protocol: false, error: looksHtml({ text }) ? '返回了 HTML 页面而不是 Claude Messages JSON' : '返回内容不是 JSON', body: safeBody };
  }
  if (json.type === 'message' && Array.isArray(json.content) && json.id) {
    return { ok: true, status: res.status, ms: Date.now() - t0, protocol: true, model: json.model || model, body: safeBody };
  }
  if (json.type === 'error') {
    const msg = json.error && json.error.message ? String(json.error.message) : '服务返回 error 对象';
    return { ok: false, status: res.status, ms: Date.now() - t0, protocol: false, error: '协议错误：' + redact(msg, p.apiKey).slice(0, 200), body: safeBody };
  }
  return { ok: false, status: res.status, ms: Date.now() - t0, protocol: false, error: '响应不符合 Claude Messages 协议（缺少 type=message / content 数组 / id）', body: safeBody };
}

module.exports = { detect, testModel, normalizeBaseUrl, checkBaseUrl, redact, listModels, readLimited, MAX_BODY_BYTES };
