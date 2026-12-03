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
  function inline(src) {
    const codes = [];
    let s = src.replace(/`([^`\n]+)`/g, (_, c) => { codes.push(c); return '\u0000' + (codes.length - 1) + '\u0000'; });
    s = esc(s);
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g, (_, alt, url) => '[图像：' + alt + '](' + url + ')');
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (_, t, url) => {
      const fm = url.match(/^(?:computer|file):\/{2,3}(.+)$/i);
      if (fm) {
        let p = fm[1].replace(/&amp;/g, '&');
        try { p = decodeURIComponent(p); } catch (e) { /* 保持原样 */ }
        return '<a href="#" class="file-link" data-path="' + esc(p) + '" title="' + esc(p) + '">' + t + '</a>';
      }
      const u = /^(https?:|mailto:)/i.test(url) ? url : '#';
      return '<a href="' + u + '" target="_blank" rel="noreferrer">' + t + '</a>';
    });
    s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+[^\s<).,;:!?'"，。])/g, '$1<a href="$2" target="_blank" rel="noreferrer">$2</a>');
    s = s.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>').replace(/__([^_\n]+?)__/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*\w])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>');
    s = s.replace(/(^|[^_\w])_([^_\n]+?)_(?![_\w])/g, '$1<em>$2</em>');
    s = s.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
    return s.replace(/\u0000(\d+)\u0000/g, (_, i) => '<code>' + esc(codes[+i]) + '</code>');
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
        html += '<pre>' + (lang ? '<span class="lang">' + esc(lang) + '</span>' : '') +
          '<button class="copy" data-copy>复制</button><code>' + highlight(code, lang) + '</code></pre>';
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
        html += t + '</tbody></table>';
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
      html += '<p>' + buf.map(inline).join('<br>') + '</p>';
    }
    return html;
  }

  window.PRTSMarkdown = { render, escape: esc };
})();
