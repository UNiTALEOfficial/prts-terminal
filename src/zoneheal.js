// 部署区域自愈：博士把文件夹改名或者搬家之后，会话里存的绝对路径就全废了。
// 以前只在发指令时抛一句「部署区域（工作目录）不存在」，除了手动重选没有别的办法。
// 这里在旧路径的邻居里找它的新家，靠三样信号打分：
//   1. 名字像不像（最长公共子序列，对「X转QQ → XToQQ」这种中英混排的改名宽容）
//   2. 目录内容对不对得上（会话附件里出现过的文件名，候选目录里有没有）
//   3. 是不是刚被搬过来（创建时间晚于最后一次使用）
// 只做候选枚举和打分，不碰文件系统以外的东西，方便单测。
const fs = require('fs');
const path = require('path');

// 最长公共子序列。编辑距离会把「X转QQ → XToQQ」算成四字全替换（相似度接近 0），
// 而 LCS 能看到两边都保住了 X 和 QQ。
function lcsLen(a, b) {
  const m = a.length, n = b.length;
  if (!m || !n) return 0;
  const dp = new Array(m + 1);
  for (let i = 0; i <= m; i++) dp[i] = new Uint16Array(n + 1);
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
    }
  }
  return dp[m][n];
}

// 0~1。大小写不同直接算同一个名字（Windows 不区分大小写）。
// 别用「LCS / 较短名字」：那样 `X转QQ` 对 `QQ` 会拿满分（两个字全被包含），
// 而真正的新名字 `XToQQ` 反而只有 0.75 —— 现实中同一个目录下确实同时
// 躺着 QQ 和 XToQQ，第一次实跑就选错了。改成覆盖率 × 长度接近度。
function nameSim(a, b) {
  const A = String(a).toLowerCase(), B = String(b).toLowerCase();
  if (A === B) return 1;
  const L = lcsLen(A, B);
  if (!L) return 0;
  const maxLen = Math.max(A.length, B.length);
  const minLen = Math.min(A.length, B.length);
  const cover = L / maxLen;                  // 有多少字被对方覆盖
  const lenPen = minLen / maxLen;            // 长度差得越多越不像
  let s = cover * (0.5 + 0.5 * lenPen);
  if (A[0] === B[0]) s += 0.1;               // 改名多半保住开头
  return Math.min(1, s);
}

function listDirs(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  } catch { return []; }
}

function statSafe(p) {
  try { return fs.statSync(p); } catch { return null; }
}

// 枚举「旧路径可能是被改成了谁」。
// 典型情况：D:\A\B 不存在，但 D:\A 还在 —— 在 D:\A 下找名字像 B 的目录。
// 如果连 D:\A 也没了，就往再上一层找，候选要在下面接回原来的尾巴。
//
// 往上退的每一层都可能是个大目录（桌面上上千个文件夹、Temp 里几千个）。
// 以前是「每个兄弟目录都 stat 一次」——一个认不出的路径就要几千次系统调用，
// 实测一次自愈 80ms 以上，几条记录就是半秒。改成先按名字相似度排序、只留下
// 最像的一小撮再 stat，名字完全不沾边的根本不用碰盘。
const MAX_CAND = 60, MAX_CAND_HINTS = 240;
function candidates(oldPath, hints) {
  const out = [];
  const seen = new Set();
  let cur = oldPath;
  const tail = [];                        // 被替换层之下、保持不变的部分
  const hasFiles = !!(hints && hints.files && hints.files.length);
  for (let depth = 0; depth < 5; depth++) {
    const parent = path.dirname(cur);
    if (parent === cur) break;
    const oldName = path.basename(cur);
    if (fs.existsSync(parent)) {
      const ranked = listDirs(parent)
        .filter((d) => d.toLowerCase() !== oldName.toLowerCase())
        .map((d) => ({ d, s: nameSim(oldName, d) }))
        .sort((a, b) => b.s - a.s)
        .map((x, i) => (x.rank = i, x))
        // 有文件做证时放宽一些：目标可能连名字都换了（「proj」→「归档」）
        .slice(0, hasFiles ? MAX_CAND_HINTS : MAX_CAND);
      for (const { d, rank } of ranked) {
        const cand = path.join(parent, d, ...tail);
        if (seen.has(cand)) continue;
        // 最浅的一层（目录直接是兄弟）不用 stat：readdir 的 dirent 已经确认它是目录。
        // 一次自愈要枚举好几层、每层几十个候选，而 Windows 上 stat 一次就要 0.2ms。
        let st;
        if (tail.length) { st = statSafe(cand); if (!st) continue; }
        seen.add(cand);
        out.push({ path: cand, oldName, newName: d, depth, st, rank });
      }
    }
    tail.unshift(oldName);
    cur = parent;
  }
  return out;
}

// 另一种搬家：把整个文件夹拖进了旁边的某个子文件夹里（D:\A\proj → D:\Archive\proj）。
// 这种情况名字一个字都没变，只是多了一层，上面那套「换掉最后一段」的枚举看不到。
// 只在找不到别的答案时才试，免得把真正的改名结果抢走（它的名字相似度天然就是 1）。
function nestedCandidates(oldPath) {
  const out = [];
  const parent = path.dirname(oldPath);
  if (parent === oldPath || !fs.existsSync(parent)) return out;
  const oldName = path.basename(oldPath);
  let n = 0;
  for (const d of listDirs(parent)) {
    if (d.toLowerCase() === oldName.toLowerCase()) continue;
    // 同名前缀的都没差别，没法按名字排序；只是给个上限，别在几千个兄弟目录里 stat 到底
    if (++n > MAX_CAND_HINTS * 2) break;
    const cand = path.join(parent, d, oldName);
    const st = statSafe(cand);
    if (!st || !st.isDirectory()) continue;
    out.push({ path: cand, oldName, newName: oldName, depth: 0, nested: true, st });
  }
  return out;
}

// 从会话的附件列表里抽出「旧路径下的相对文件名」。有文件做证，比只看名字靠谱得多。
// 这里直接读 files 数组而不是扫正文：正文经过 JSON 转义，路径里的反斜杠会变成两个，
// 正则很难既匹配又抽出多级目录。
const SEP = String.fromCharCode(92);
function fileHints(items, oldPath) {
  const set = new Set();
  if (!Array.isArray(items) || !oldPath) return [];
  const pre = oldPath.toLowerCase() + SEP;
  for (const it of items) {
    if (!it || !Array.isArray(it.files)) continue;
    for (const p of it.files) {
      if (typeof p !== 'string' || p.length <= pre.length) continue;
      if (p.toLowerCase().startsWith(pre)) set.add(p.slice(pre.length));
    }
  }
  return [...set];
}

function scoreCandidate(c, oldPath, hints) {
  let s = typeof c.nameSim === 'number' ? c.nameSim : nameSim(c.oldName, c.newName);
  let hits = 0, total = 0;
  const h = (hints && hints.files) || [];
  if (h.length) {
    total = h.length;
    for (const f of h) if (fs.existsSync(path.join(c.path, f))) hits++;
    if (hits) s += 0.6 * (hits / total);       // 内容对得上最硬
  }
  if (hints && hints.lastUsedAt && (c.rank === undefined || c.rank < 8)) {
    const st = c.st || statSafe(c.path);
    // 搬迁复制出来的目录，创建时间会落在旧路径最后一次使用之后
    if (st && st.birthtimeMs > hints.lastUsedAt - 60000) s += 0.08;
  }
  // 往上多退了一层才找到的，可信度低一点（整棵上级目录被改名的概率小）
  s -= c.depth * 0.05;
  // 这里不封顶：两条候选都很像的时候，封顶会把差距抹平，反而判不出来。
  return { score: s, hits, total };
}

// 给一批候选打分、排序、定夺。opts.nested 不看名字（名字本来就一样）。
function pickBest(list, oldPath, hints, opts) {
  if (!list.length) return null;
  const scored = list
    .map((c) => {
      const base = opts && opts.nested ? 1 : nameSim(c.oldName, c.newName);
      return { ...c, ...scoreCandidate(Object.assign({}, c, { nameSim: base }), oldPath, hints) };
    })
    .sort((a, b) => b.score - a.score);
  const best = scored[0];
  const second = scored[1];
  const gap = best.score - (second ? second.score : 0);
  // 有文件做证的，允许领先得少一点；纯靠名字猜的，必须甩开第二名。
  const clear = best.score >= 0.55 && gap >= (best.hits > 0 ? 0.05 : 0.1);
  if (!clear) return null;
  return {
    path: best.path,
    score: Math.min(1, best.score),
    how: best.nested ? 'nested' : 'renamed',
    oldName: best.oldName,
    newName: best.newName
  };
}

// 主入口：给出旧路径，返回 { path, score, how }；找不到可信的答案就返回 null。
function healZone(oldPath, hints) {
  if (!oldPath) return null;
  const st = statSafe(oldPath);
  if (st) return { path: oldPath, score: 1, how: 'ok' };
  const hit = pickBest(candidates(oldPath, hints), oldPath, hints, null);
  if (hit) return hit;
  return pickBest(nestedCandidates(oldPath), oldPath, hints, { nested: true });
}

// 区分目录状态：ok / file / permission / offline / missing。
// 盘符根不存在（例如移动硬盘没插）算 offline，不能当成普通的不存在去猜相邻目录。
function classifyPath(p) {
  if (!p || typeof p !== 'string') return 'missing';
  let st;
  try {
    st = fs.statSync(p);
  } catch (e) {
    const code = e && e.code;
    if (code === 'EACCES' || code === 'EPERM') return 'permission';
    const m = /^([A-Za-z]):/.exec(p);
    if (process.platform === 'win32' && m) {
      try { fs.statSync(m[1] + ':\\'); } catch { return 'offline'; }
    }
    if (code === 'ENOTFOUND' || code === 'EHOSTUNREACH' || code === 'ENODEV' || code === 'EIO') return 'offline';
    return 'missing';
  }
  return st && st.isDirectory() ? 'ok' : 'file';
}

// 只给建议、绝不改盘：返回 { status, candidates:[{ path, score, how, basis }] }。
// 只有 missing 才枚举候选；permission / offline / file 都只报告状态。
function suggest(oldPath, hints) {
  hints = hints || {};
  const status = classifyPath(oldPath);
  if (status !== 'missing' || !oldPath) return { status, candidates: [] };
  const scored = [];
  const seen = new Set();
  const add = (c, nested) => {
    if (!c || !c.path || seen.has(c.path)) return;
    seen.add(c.path);
    const base = nested ? 1 : nameSim(c.oldName, c.newName);
    const r = scoreCandidate(Object.assign({}, c, { nameSim: base }), oldPath, hints);
    if (!nested && base < 0.45 && !r.hits) return;
    const basis = [];
    basis.push(nested ? '目录名相同（位于子文件夹内）' : '名称相似度 ' + Math.round(base * 100) + '%');
    if (r.total) basis.push('附件命中 ' + r.hits + '/' + r.total);
    if (r.score > base && hints && hints.lastUsedAt) {
      const st = c.st || statSafe(c.path);
      if (st && st.birthtimeMs > hints.lastUsedAt - 60000) basis.push('创建时间晚于最后一次使用');
    }
    scored.push({
      path: c.path,
      score: Math.min(1, Math.max(0, r.score)),
      how: nested ? 'nested' : 'renamed',
      basis
    });
  };
  for (const c of candidates(oldPath, hints)) add(c, false);
  for (const c of nestedCandidates(oldPath)) add(c, true);
  scored.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  return { status, candidates: scored.slice(0, 6) };
}

module.exports = { healZone, nameSim, lcsLen, candidates, nestedCandidates, fileHints, classifyPath, suggest };
