// 联网检查 GitHub 上的最新 Release。
// 只用公开接口，不需要令牌，也不会上传任何东西：拿到 tag_name 和版本号比一下就完了。
const { app, net, shell } = require('electron');

const OWNER = 'UNiTALEOfficial';
const REPO = 'prts-terminal';
const API = `https://api.github.com/repos/${OWNER}/${REPO}/releases/latest`;
const CACHE_MS = 5 * 60 * 1000;

function parseVer(v) {
  const m = String(v || '').trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
function cmpVer(a, b) {
  const x = parseVer(a);
  const y = parseVer(b);
  if (!x || !y) return 0;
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
    const j = await res.json();
    const data = {
      latest: String(j.tag_name || '').replace(/^v/i, ''),
      name: j.name || '',
      notes: j.body || '',
      url: j.html_url || `https://github.com/${OWNER}/${REPO}/releases/latest`,
      page: `https://github.com/${OWNER}/${REPO}/releases`,
      assets: (j.assets || []).map((a) => ({ name: a.name, url: a.browser_download_url }))
    };
    cache = { at: Date.now(), data };
    return data;
  } finally {
    clearTimeout(timer);
  }
}

/** 返回 { ok, current, latest, hasUpdate, url, notes, ... }；断网时 ok:false，不抛错。 */
async function check() {
  const current = app.getVersion();
  try {
    const d = await fetchLatest();
    const zip = d.assets.find((a) => /^prts-update-.*\.zip$/i.test(a.name));
    return {
      ok: true,
      current,
      latest: d.latest,
      hasUpdate: cmpVer(d.latest, current) > 0,
      title: d.name,
      url: d.url,
      notes: d.notes,
      zipUrl: zip ? zip.url : ''
    };
  } catch (e) {
    return { ok: false, current, error: friendly(e) };
  }
}

/** 只放行本仓库的 GitHub 链接，避免把任意 URL 交给系统浏览器。 */
function openPage(url) {
  const u = String(url || '');
  if (!new RegExp(`^https://github\\.com/${OWNER}/${REPO}(/|$)`).test(u)) return { ok: false, error: '链接不在 PRTS 仓库范围内' };
  shell.openExternal(u);
  return { ok: true };
}

module.exports = { check, openPage, cmpVer };
