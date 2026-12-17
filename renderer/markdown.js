// 轻量 Markdown 渲染器（无依赖，先转义再解析，安全输出）
(function () {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  // ---- 简易代码高亮 ----
  const KW = 'abstract|async|await|break|case|catch|class|const|continue|def|default|del|do|elif|else|enum|except|export|extends|false|False|finally|fn|for|from|func|function|go|if|impl|import|in|interface|is|lambda|let|match|mut|new|nil|None|not|null|or|and|package|pass|private|protected|pub|public|raise|return|self|static|struct|super|switch|this|throw|true|True|try|type|typeof|use|var|void|while|with|yield|echo|then|fi|esac|done|local';
  const KW_RE = new RegExp('\\b(' + KW + ')\\b', 'g');
  function highlight(code, lang) {
    if (code.length > 60000) return esc(code);
    const hashC = /^(py|python|sh|bash|shell|zsh|rb|ruby|yaml|yml|toml|r|ps1|powershell|dockerfile|makefile|conf|ini)$/i.test(lang || '');
    const re = hashC
      ? /(#[^\n]*)|("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(\b\d+(?:\.\d+)?\b)/g
      : /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|(\b\d+(?:\.\d+)?\b)/g;
    let out = '', last = 0, m;
    const kw = (s) => esc(s).replace(KW_RE, '<span class="tk-k">$1</span>');
    while ((m = re.exec(code))) {
      out += kw(code.slice(last, m.index));
      if (m[1]) out += '<span class="tk-c">' + esc(m[1]) + '</span>';
      else if (m[2]) out += '<span class="tk-s">' + esc(m[2]) + '</span>';
      else out += '<span class="tk-n">' + esc(m[3]) + '</span>';
      last = re.lastIndex;
    }
    return out + kw(code.slice(last));
  }

  // ---- 行内 ----
  // 先把代码、图片、链接、裸 URL 与普通文本分开，只对普通文本做强调。
  // 以前是对整串（链接标签、data-path、href 都混在里面）跑 __ / * 正则，
  // 会把 file:///D:/project/__tests__/build.log 里的 __tests__ 改成 <strong>。
  function emph(s) {
    return s.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^_\w])__([^_\n]+?)__(?![_\w])/g, '$1<strong>$2</strong>')
      .replace(/(^|[^*\w])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>')
      .replace(/(^|[^_\w])_([^_\n]+?)_(?![_\w])/g, '$1<em>$2</em>')
      .replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
  }
  function renderLink(label, url, image) {
    const text = image ? '图像：' + label : label;
    const lab = emph(esc(text));
    const fm = /^(?:computer|file):\/{2,3}(.+)$/i.exec(url);
    if (fm) {
      let p = fm[1];
      try { p = decodeURIComponent(p); } catch (e) { /* 保持原样 */ }
      return '<a href="#" class="file-link" data-path="' + esc(p) + '" title="' + esc(p) + '">' + lab + '</a>';
    }
    const u = /^(https?:|mailto:)/i.test(url) ? url : '#';
    return '<a href="' + esc(u) + '" target="_blank" rel="noreferrer">' + lab + '</a>';
  }
  // s[i] === '['：解析 [label](url "title")；允许 URL 里成对括号
  function parseLink(s, i) {
    let j = i + 1;
    let label = '';
    while (j < s.length && s[j] !== ']' && s[j] !== '\n') label += s[j++];
    if (s[j] !== ']' || s[j + 1] !== '(') return null;
    j += 2;
    let depth = 1, k = j;
    while (k < s.length && s[k] !== '\n') {
      if (s[k] === '(') depth++;
      else if (s[k] === ')') { depth--; if (depth === 0) break; }
      k++;
    }
    if (depth !== 0) return null;
    const inner = s.slice(j, k).trim();
    if (!inner) return null;
    let url, rest;
    if (inner[0] === '<') {
      const e = inner.indexOf('>');
      if (e < 0) return null;
      url = inner.slice(1, e);
      rest = inner.slice(e + 1).trim();
    } else {
      const sp = inner.search(/\s/);
      url = sp < 0 ? inner : inner.slice(0, sp);
      rest = sp < 0 ? '' : inner.slice(sp).trim();
    }
    if (!url) return null;
    if (rest && !/^(?:"[^"]*"|'[^']*'|\([^)]*\))$/.test(rest)) return null;
    return { label, url, end: k + 1 };
  }
  function renderPlain(s) {
    const links = [];
    let out = '', last = 0, m;
    const re = /(^|[\s(])(https?:\/\/[^\s<)]+[^\s<).,;:!?'"，。])/g;
    while ((m = re.exec(s))) {
      out += emph(esc(s.slice(last, m.index) + m[1]));
      links.push(esc(m[2]));
      out += '\u0001' + (links.length - 1) + '\u0001';
      last = re.lastIndex;
    }
    out += emph(esc(s.slice(last)));
    return out.replace(/\u0001(\d+)\u0001/g, (_, k) => '<a href="' + links[+k] + '" target="_blank" rel="noreferrer">' + links[+k] + '</a>');
  }
  function inline(src) {
    src = String(src);
    let out = '';
    let i = 0, plain = '';
    const flush = () => { if (plain) { out += renderPlain(plain); plain = ''; } };
    while (i < src.length) {
      const ch = src[i];
      if (ch === '`') {
        const m = /^`([^`\n]+)`/.exec(src.slice(i));
        if (m) { flush(); out += '<code>' + esc(m[1]) + '</code>'; i += m[0].length; continue; }
      }
      if (ch === '!' && src[i + 1] === '[') {
        const l = parseLink(src, i + 1);
        if (l) { flush(); out += renderLink(l.label, l.url, true); i = l.end; continue; }
      }
      if (ch === '[') {
        const l = parseLink(src, i);
        if (l) { flush(); out += renderLink(l.label, l.url, false); i = l.end; continue; }
      }
      plain += ch;
      i++;
    }
    flush();
    return out;
  }

  // ---- 块级 ----
  function render(md) {
    const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
    let html = '', i = 0;
    const isTableSep = (l) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
    const cells = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());

    while (i < lines.length) {
      const line = lines[i];

      // 代码块
      const fence = line.match(/^\s*(```+|~~~+)\s*([\w+#.-]*)/);
      if (fence) {
        const mark = fence[1], lang = fence[2] || '';
        const buf = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith(mark)) buf.push(lines[i++]);
        i++;
        const code = buf.join('\n');
        const long = buf.length > 24 || code.length > 2400;
        html += '<div class="code-box' + (long ? ' code-long' : '') + '">' +
          '<div class="code-head"><span class="lang">' + esc(lang || 'code') + '</span>' +
          '<button type="button" class="copy" data-copy>复制</button></div>' +
          '<pre><code>' + highlight(code, lang) + '</code></pre>' +
          (long ? '<button type="button" class="code-more" data-more aria-expanded="false" data-total="' + buf.length + '">展开全部 ' + buf.length + ' 行</button>' : '') +
          '</div>';
        continue;
      }
      if (!line.trim()) { i++; continue; }

      const h = line.match(/^(#{1,6})\s+(.*)$/);
      if (h) { const n = Math.min(h[1].length, 4); html += '<h' + n + '>' + inline(h[2].replace(/\s#+\s*$/, '')) + '</h' + n + '>'; i++; continue; }

      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { html += '<hr>'; i++; continue; }

      if (/^\s*>/.test(line)) {
        const buf = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ''));
        html += '<blockquote>' + render(buf.join('\n')) + '</blockquote>';
        continue;
      }

      if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        const head = cells(line);
        const aligns = cells(lines[i + 1]).map((c) => (/^:-+:$/.test(c) ? 'center' : /-+:$/.test(c) ? 'right' : ''));
        i += 2;
        let t = '<table><thead><tr>' + head.map((c, k) => '<th' + (aligns[k] ? ' style="text-align:' + aligns[k] + '"' : '') + '>' + inline(c) + '</th>').join('') + '</tr></thead><tbody>';
        while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
          const r = cells(lines[i++]);
          t += '<tr>' + head.map((_, k) => '<td' + (aligns[k] ? ' style="text-align:' + aligns[k] + '"' : '') + '>' + inline(r[k] || '') + '</td>').join('') + '</tr>';
        }
        html += '<div class="table-wrap">' + t + '</tbody></table></div>';
        continue;
      }

      const li = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
      if (li) {
        const ordered = /\d/.test(li[2]);
        const baseIndent = li[1].length;
        const items = [];
        while (i < lines.length) {
          const m = lines[i].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
          if (m && m[1].length <= baseIndent + 1) {
            if (/\d/.test(m[2]) !== ordered) break;
            items.push([m[3]]); i++; continue;
          }
          if (lines[i].trim() && /^\s+/.test(lines[i]) && items.length) { items[items.length - 1].push(lines[i].replace(new RegExp('^\\s{0,' + (baseIndent + 4) + '}'), '')); i++; continue; }
          const nx = i + 1 < lines.length && lines[i + 1].match(/^(\s*)([-*+]|\d+[.)])\s+/);
          if (!lines[i].trim() && nx && (nx[1].length > baseIndent + 1 || /\d/.test(nx[2]) === ordered) && items.length) { i++; continue; }
          break;
        }
        const start = ordered ? parseInt(li[2], 10) : 1;
        html += (ordered ? '<ol' + (start !== 1 ? ' start="' + start + '"' : '') + '>' : '<ul>') +
          items.map((it) => {
            let first = it[0];
            let box = '';
            const tm = first.match(/^\[( |x|X)\]\s+(.*)$/);
            if (tm) { box = tm[1].trim() ? '☑ ' : '☐ '; first = tm[2]; }
            const rest = it.slice(1).join('\n');
            return '<li>' + box + inline(first) + (rest.trim() ? render(rest) : '') + '</li>';
          }).join('') + (ordered ? '</ol>' : '</ul>');
        continue;
      }

      // 段落
      const buf = [];
      while (i < lines.length && lines[i].trim() &&
        !/^\s*(```|~~~|#{1,6}\s|>|([-*+]|\d+[.)])\s+)/.test(lines[i]) &&
        !(lines[i].includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1]))) buf.push(lines[i++]);
      if (!buf.length) { buf.push(lines[i++]); }
      // 长段落（如上百 KB 的日志正文）若每行都插 <br>，一条消息就是几千个节点，
      // 滚动、恢复位置、展开历史时浏览器都要排一遍这些行。行数多时改用 pre-wrap
      // 保留换行，整段只生成一个文本节点，视觉效果不变。
      if (buf.length > 24) html += '<p class="ml">' + buf.map(inline).join('\n') + '</p>';
      else html += '<p>' + buf.map(inline).join('<br>') + '</p>';
    }
    return html;
  }

  window.PRTSMarkdown = { render, escape: esc };
})();
