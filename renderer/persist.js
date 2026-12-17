// 作战记录的序列化。
//
// 一条长作战的 JSON 有 10 MB 上下，整份 JSON.stringify 一次要 40–80ms；而渲染层
// 每 8 秒就会存一次，正好卡在流式输出中间 —— 表现出来就是「打字 / 滚动一顿一顿」。
// 真正变的只有末尾正在输出的那一两条消息：把上一次写出来的文本记住，前缀没动过
// 就直接原样拼回去，只重新序列化变了的那截尾巴。开销从「跟记录长度成正比」变成
// 「跟这次改动的多少成正比」，记录越长收益越大。
//
// 光序列化快还不够：这份 10–20 MB 的文本要整个跨进程送进主进程，一次结构化拷贝
// 就是 100ms 以上的同步卡顿（实测 22 MB 要 126ms，全压在渲染主线程上），一场作战
// 越跑越长，每存一次抖一下。所以这里顺手算出「这次从第几个字符开始和上次不一样」，
// 调用方只把变了的后半截（通常几 KB）发过去，中间没动的部分由主进程拿它手里那份
// 按偏移剪下来拼回去。
(function () {
  // 只给最近两条记事本：每条都要攥着一份几 MB 的文本，留多了白吃内存。
  // 存的那份必须和主进程手里的一致，否则拼出来的 JSON 会错位。
  const KEEP = 2;
  const cache = new Map();      // sid -> { text, headEnd, offs, itemsEnd, n, refs, vers }

  // 只用于显示、不该落盘的字段。__v 是下面用来判断「这一条改没改过」的版本号。
  function strip(k, v) {
    return k === 'partial' || k === 'live' || k === '__v' ? undefined : v;
  }

  // 内容变了就给这条消息盖个戳。任何改动 item 的路径都必须走到这里，
  // 否则下一次保存会拿旧的序列化结果把它盖回去。
  function bump(it) {
    if (it && typeof it === 'object') it.__v = (it.__v || 0) + 1;
  }

  function sessionText(s) {
    if (!s || !s.id) return null;
    const items = Array.isArray(s.items) ? s.items : [];

    // 头部按「items 之前 / 之后」拆开序列化：列表页只读文件开头 32 KB 来找
    // id / 标题 / cwd，items 必须还是夹在中间，不能挪到结尾。
    const bo = {}, ao = {};
    let seen = false;
    for (const k of Object.keys(s)) {
      if (k === 'items') { seen = true; continue; }
      if (seen) ao[k] = s[k]; else bo[k] = s[k];
    }
    let before, after;
    try {
      before = JSON.stringify(bo, strip);
      after = JSON.stringify(ao, strip);
    } catch {
      return null;                     // 循环引用之类，交给调用方放弃这次保存
    }
    const prefix = '{' + (before.length > 2 ? before.slice(1, -1) + ',' : '') + '"items":[';

    const c = cache.get(s.id);
    // 找出「上一条保存之后一条都没动过」的最长前缀。比对象本身和版本号：
    // 对象换了（重新加载 / 导入）或者被 bump 过，就从这个位置往后重来。
    let k = 0;
    if (c && c.n <= items.length) {
      const m = c.n;
      while (k < m) {
        const it = items[k];
        if (it !== c.refs[k]) break;
        if (((it && it.__v) || 0) !== c.vers[k]) break;
        k++;
      }
    }

    let reused = '', reusedComma = false;
    if (k > 0) {
      if (k < c.n) {
        reused = c.text.slice(c.headEnd, c.offs[k]);   // 自带结尾逗号
        reusedComma = true;
      } else {
        reused = c.text.slice(c.headEnd, c.itemsEnd);
      }
    }

    const jsonOf = new Array(items.length);
    const fresh = [];
    for (let i = k; i < items.length; i++) {
      let j;
      try { j = JSON.stringify(items[i], strip); } catch { return null; }
      jsonOf[i] = j === undefined ? null : j;
      if (jsonOf[i] !== null) fresh.push(i);
    }

    let body;
    if (!reused) body = fresh.map((i) => jsonOf[i]).join(',');
    else if (!fresh.length) body = reused;
    else body = reused + (reusedComma ? '' : ',') + fresh.map((i) => jsonOf[i]).join(',');

    const text = prefix + body + ']' + (after.length > 2 ? ',' + after.slice(1, -1) : '') + '}';

    // 记下每一条在这个文本里的起点，下一次拼接才知道从哪切。
    const headEnd = prefix.length;
    const offs = new Array(items.length);
    if (k > 0) {
      const delta = headEnd - c.headEnd;
      for (let i = 0; i < k; i++) offs[i] = c.offs[i] + delta;
    }
    let pos = headEnd + (reused ? reused.length + (reusedComma || !fresh.length ? 0 : 1) : 0);
    for (const i of fresh) { offs[i] = pos; pos += jsonOf[i].length + 1; }

    const vers = new Array(items.length);
    for (let i = 0; i < items.length; i++) vers[i] = (items[i] && items[i].__v) || 0;

    // 增量送保存用：from 是这次文本里「第一个和上次不一样」的位置，前面那截
    // （新的头部 + 没动过的前 k 条）都是可复用的。头部字段（标题 / 更新时间 /
    // 用量统计）排在对话前面，改了就得整段重送新的，所以单独给一份 prefix；
    // 中间那截没动过的记录由主进程按长度从它手里那份里剪。
    let from = 0, base = 0, anchor = '', headLen = 0;
    if (c && k > 0) {
      // 纯追加（k === c.n）：复用区截止旧末项末尾，新增的分隔逗号必须留在 tail 里。
      // 旧代码把新逗号算进复用区长度，主进程拿旧文本按这个偏移剪到的是 `]`，锚点必不匹配。
      // 注意判断依据是旧条目数 c.n，不是新条目数 items.length（追加时 k = c.n < items.length）。
      const appendOnly = k >= c.n;
      const cut = appendOnly ? headEnd + reused.length : offs[k];
      if (cut >= headEnd && cut <= c.text.length + (headEnd - c.headEnd)) {
        // 锚点必须从「上一份已提交文本」上取：纯追加时新文本在复用区末尾多了一个逗号，
        // 从新文本切会和主进程手里的旧文本对不上。
        const oldEnd = appendOnly ? c.itemsEnd : c.offs[k];
        from = cut;
        base = c.text.length;
        headLen = headEnd;
        anchor = c.text.slice(Math.max(c.headEnd, oldEnd - 64), oldEnd);
      }
    }

    cache.delete(s.id);
    cache.set(s.id, { text, headEnd, offs, itemsEnd: headEnd + body.length, n: items.length, refs: items.slice(), vers });
    while (cache.size > KEEP) cache.delete(cache.keys().next().value);
    return { text, from, base, anchor, headLen };
  }

  function forget(id) { cache.delete(id); }

  window.PRTSText = { sessionText, bump, forget };
})();
