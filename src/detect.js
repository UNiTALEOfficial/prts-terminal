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

function authHeaders(mode, key) {
  const h = { 'anthropic-version': '2023-06-01', accept: 'application/json' };
  if (mode === 'bearer') h.authorization = 'Bearer ' + key;
  else h['x-api-key'] = key;
  return h;
}

// 网络层错误（打错地址、断网、代理不通、超时）以前会一路抛到 IPC，
// 渲染层的「侦测」按钮就永远停在「正在侦测……」转圈。这里统一接住，当成 status 0。
async function getJson(url, headers, ms = 15000) {
  let res;
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(ms) });
  } catch (e) {
    return { status: 0, ok: false, json: null, text: '', netError: netMsg(e) };
  }
  let text = '';
  try { text = await res.text(); } catch (e) {
    return { status: res.status, ok: res.ok, json: null, text: '', netError: netMsg(e) };
  }
  let json = null;
  try { json = JSON.parse(text); } catch { /* 非 JSON */ }
  return { status: res.status, ok: res.ok, json, text };
}
function netMsg(e) {
  const s = String((e && (e.cause && e.cause.code)) || (e && e.name) || (e && e.message) || e);
  if (/Timeout/i.test(s)) return '连接超时';
  if (/ENOTFOUND|EAI_AGAIN/i.test(s)) return '域名解析失败';
  if (/ECONNREFUSED/i.test(s)) return '连接被拒绝';
  if (/ECONNRESET|EPIPE/i.test(s)) return '连接被中断';
  if (/CERT/i.test(s)) return '证书校验失败';
  return s;
}

async function listModels(base, mode, key) {
  const all = [];
  let url = base + '/v1/models?limit=1000';
  let r;
  for (let page = 0; page < 10; page++) {
    r = await getJson(url, authHeaders(mode, key));
    if (!r.ok) return { r, all };
    const data = (r.json && (r.json.data || r.json.models)) || (Array.isArray(r.json) ? r.json : []);
    for (const m of data) {
      const id = typeof m === 'string' ? m : m.id || m.name || m.model;
      if (id) all.push({ id: String(id).replace(/^models\//, ''), raw: m });
    }
    if (r.json && r.json.has_more && r.json.last_id) url = base + '/v1/models?limit=1000&after_id=' + encodeURIComponent(r.json.last_id);
    else break;
  }
  return { r, all };
}

async function relayName(base) {
  try {
    const r = await getJson(base + '/api/status', {}, 4000);
    const d = r.json && (r.json.data || r.json);
    if (d && (d.system_name || d.version)) return (d.system_name || 'New API') + ' 中转';
  } catch { /* ignore */ }
  return '';
}

/** 侦测一条链路：返回 { ok, vendor, authMode, models, error } */
async function detect(p) {
  const base = normalizeBaseUrl(p.baseUrl) || 'https://api.anthropic.com';
  let host = '';
  try { host = new URL(base).host; } catch { return { ok: false, error: 'Base URL 格式不正确：' + base }; }
  if (!p.apiKey) return { ok: false, error: '未填写 API Key' };

  let mode = p.authMode || 'x-api-key';
  let { r, all } = await listModels(base, mode, p.apiKey);
  if (r.status === 0) return { ok: false, vendor: host, authMode: mode, error: r.netError || '无法连接' };
  if (r.status === 401 || r.status === 403) {
    const alt = mode === 'bearer' ? 'x-api-key' : 'bearer';
    const second = await listModels(base, alt, p.apiKey);
    if (second.r.ok) { mode = alt; r = second.r; all = second.all; }
  }

  let vendor = '';
  for (const [re, name] of HOSTS) if (re.test(host)) { vendor = name; break; }
  if (!vendor) vendor = (await relayName(base)) || '';
  if (!vendor && all.length) {
    const sample = all[0].raw || {};
    if (sample.type === 'model' && sample.display_name) vendor = 'Anthropic 兼容服务';
    else if (sample.owned_by !== undefined) vendor = 'OpenAI 兼容中转';
    else vendor = '兼容服务';
  }
  if (!vendor) vendor = host;

  if (!r.ok) {
    let msg = 'HTTP ' + r.status;
    const e = r.json && (r.json.error || r.json);
    if (e && (e.message || e.msg)) msg += '：' + (e.message || e.msg);
    else if (r.text) msg += '：' + r.text.slice(0, 200);
    return { ok: false, vendor, authMode: mode, error: msg };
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
  return { ok: true, vendor, authMode: mode, models, total: all.length };
}

/** 用 Claude Messages 协议发一个极小请求，确认该模型能被 PRTS 内核使用 */
async function testModel(p, model) {
  const base = normalizeBaseUrl(p.baseUrl) || 'https://api.anthropic.com';
  const t0 = Date.now();
  try {
    const res = await fetch(base + '/v1/messages', {
      method: 'POST',
      headers: { ...authHeaders(p.authMode, p.apiKey), 'content-type': 'application/json' },
      body: JSON.stringify({ model, max_tokens: 16, messages: [{ role: 'user', content: 'ping' }] }),
      signal: AbortSignal.timeout(30000)
    });
    const body = await res.text();
    return { ok: res.ok, status: res.status, ms: Date.now() - t0, body: body.slice(0, 600) };
  } catch (e) {
    return { ok: false, status: 0, ms: Date.now() - t0, body: String((e && e.message) || e) };
  }
}

module.exports = { detect, testModel, normalizeBaseUrl, checkBaseUrl };
