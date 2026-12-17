// 联网检查 GitHub 上的最新 Release。
// 只用公开接口，不需要令牌，也不会上传任何东西：拿到 tag_name 和版本号比一下就完了。
const { app, net, shell } = require('electron');

const OWNER = 'UNiTALEOfficial';
const REPO = 'prts-terminal';
const API = `https://api.github.com/repos/${OWNER}/${REPO}/releases/latest`;
const CACHE_MS = 5 * 60 * 1000;

function parseVer(v) {
  const m = String(v || '').trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
// 无法解析时返回 null（而不是 0 假装相等）
function cmpVer(a, b) {
  const x = parseVer(a);
  const y = parseVer(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

function friendly(e) {
  if (!e) return '未知错误';
  if (e.name === 'AbortError' || /abort/i.test(String(e.message))) return '连接 GitHub 超时';
  const m = String(e.message || e);
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/.test(m)) return '连不上 GitHub（检查网络）';
  return m;
}

let cache = null;
function _clearCache() { cache = null; }

async function fetchLatest(timeoutMs = 9000) {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.data;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await net.fetch(API, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'PRTS-Terminal' },
      signal: ctl.signal,
      cache: 'no-store'
    });
    if (!res.ok) throw new Error('GitHub 返回 HTTP ' + res.status);
    let j;
    try { j = await res.json(); } catch { const e = new Error('发布信息不是有效的 JSON'); e.code = 'BAD_META'; throw e; }
    const tag = String((j && j.tag_name) || '').replace(/^v/i, '');
    if (!parseVer(tag)) { const e = new Error('发布信息缺少可识别的版本号'); e.code = 'BAD_META'; throw e; }
    const data = {
      latest: tag,
      name: String(j.name || ''),
      notes: String(j.body || ''),
      url: String(j.html_url || `https://github.com/${OWNER}/${REPO}/releases/latest`),
      page: `https://github.com/${OWNER}/${REPO}/releases`,
      assets: (Array.isArray(j.assets) ? j.assets : []).filter((a) => a && typeof a === 'object').map((a) => ({ name: String(a.name || ''), url: String(a.browser_download_url || '') }))
    };
    cache = { at: Date.now(), data };
    return data;
  } finally {
    clearTimeout(timer);
  }
}

/** 返回 { ok, status: 'update'|'latest'|'network'|'metadata'|'uncomparable', current, latest, hasUpdate, ... }；不抛错。 */
async function check() {
  const current = app.getVersion();
  let d;
  try {
    d = await fetchLatest();
  } catch (e) {
    const meta = e && e.code === 'BAD_META';
    return { ok: false, status: meta ? 'metadata' : 'network', current, hasUpdate: false, error: friendly(e) };
  }
  const cmp = cmpVer(d.latest, current);
  if (cmp === null) {
    return { ok: true, status: 'uncomparable', current, latest: d.latest, hasUpdate: false, title: d.name, url: d.url, notes: d.notes, error: '无法比较当前版本与最新版本' };
  }
  const zip = d.assets.find((a) => /^prts-update-.*\.zip$/i.test(a.name));
  return {
    ok: true,
    status: cmp > 0 ? 'update' : 'latest',
    current,
    latest: d.latest,
    hasUpdate: cmp > 0,
    title: d.name,
    url: d.url,
    notes: d.notes,
    zipUrl: zip ? zip.url : ''
  };
}

/** 只放行本仓库的 GitHub 链接，避免把任意 URL 交给系统浏览器。 */
async function openPage(url) {
  const u = String(url || '');
  if (!new RegExp(`^https://github\\.com/${OWNER}/${REPO}(/|$)`).test(u)) return { ok: false, error: '链接不在 PRTS 仓库范围内' };
  try {
    await shell.openExternal(u);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: '无法打开浏览器：' + String((e && e.message) || e) };
  }
}

module.exports = { check, openPage, cmpVer, parseVer, fetchLatest, _clearCache };
