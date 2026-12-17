// 把 renderer/ 打成一个单文件 HTML（PRTS-界面预览.html），给没装 Electron 的浏览器直接看界面。
// 用法：node tools/build-preview.js
// 规则：
//   - 按 renderer/index.html 的真实顺序取出全部 <link rel="stylesheet"> 与 <script src>：
//     所有 CSS 内联成一个 <style>（源文件间空一行），所有 JS 内联成一个 <script>（同空一行）；
//     新增样式表（如 polish.css）或脚本会自动跟上，缺核心文件直接报错。
//   - 标志图转成 data: URI 塞在 <head> 最前面（单文件预览同目录没有 assets/）
//   - CSS 里的本地 url(...)：图片等核心资源转 data: URI（缺失报错）；字体缺失允许回退（不报错）
//   - CSP 放开 'unsafe-inline'，否则内联脚本会被拦掉
//   - 生成后检查输出里没有残留的本地样式表 / 脚本 / 核心资源依赖
// 统一按 LF 输出。
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const RENDERER = path.join(ROOT, 'renderer');
const R = (p) => fs.readFileSync(path.join(RENDERER, p), 'utf8').replace(/\r\n/g, '\n');
const rel = (p) => path.relative(ROOT, p).replace(/\\/g, '/');

let html = fs.readFileSync(path.join(RENDERER, 'index.html'), 'utf8').replace(/\r\n/g, '\n');

// 1. head：标志图
const headTag = '<head>\n';
if (!html.includes(headTag)) throw new Error('index.html 结构变了：找不到 <head>');
const logo = fs.readFileSync(path.join(RENDERER, 'assets/logo.png')).toString('base64');
// 注意：replace 的第二个参数如果是字符串，里面的 $' $& $` 会被当成替换模式解释。
// JS 源码里带这种字面量时，字符串替换会把整个文件尾部插进去。所以一律传函数。
html = html.replace(headTag, () => '<head><script>window.PRTS_LOGO_URL="data:image/png;base64,' + logo + '";</script>\n');

// 2. CSP
const csp = "script-src 'self';";
if (!html.includes(csp)) throw new Error('index.html 结构变了：CSP 里找不到 script-src');
html = html.replace(csp, () => "script-src 'self' 'unsafe-inline';");

const FONT_EXT = /\.(woff2?|ttf|otf|eot)(?:[?#].*)?$/i;
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.ico': 'image/x-icon' };

// 处理 CSS 里的本地 url(...)：存在的转 data URI；缺失的字体允许回退，其余核心资源报错
function processCssUrls(css, cssFile) {
  return css.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s"']+))\s*\)/gi, (m, a, b, c) => {
    const ref = (a !== undefined ? a : b !== undefined ? b : c) || '';
    if (!ref || /^(?:data:|https?:|blob:|about:|#|\/\/)/i.test(ref)) return m;
    const clean = ref.replace(/[?#].*$/, '');
    const abs = path.resolve(RENDERER, path.dirname(cssFile), clean);
    if (!fs.existsSync(abs)) {
      if (FONT_EXT.test(clean)) {
        // 可选字体：保留 url，浏览器按回退字体处理；不阻断预览生成
        return m;
      }
      throw new Error('核心资源缺失：' + rel(abs) + '（被 ' + cssFile + ' 引用）');
    }
    if (FONT_EXT.test(clean)) return m;                // 字体文件存在也可保留（离线回退或用系统字体）
    const ext = path.extname(abs).toLowerCase();
    const mime = MIME[ext] || 'application/octet-stream';
    return 'url("data:' + mime + ';base64,' + fs.readFileSync(abs).toString('base64') + '")';
  });
}

// 3. 按文档顺序收集并内联样式表
const linkRe = /<link\b[^>]*>/gi;
const linkTags = [];
let lm;
while ((lm = linkRe.exec(html))) {
  const tag = lm[0];
  if (!/\brel\s*=\s*["']stylesheet["']/i.test(tag)) continue;
  const hm = /\bhref\s*=\s*["']([^"']+)["']/i.exec(tag);
  if (!hm) throw new Error('样式表标签缺少 href：' + tag);
  linkTags.push({ tag, href: hm[1], start: lm.index, end: lm.index + tag.length });
}
if (!linkTags.length) throw new Error('index.html 里找不到样式表 <link>');
for (const l of linkTags) {
  if (/^(?:https?:|data:|\/\/)/i.test(l.href)) continue;
  const file = l.href.replace(/[?#].*$/, '');
  if (!fs.existsSync(path.join(RENDERER, file))) throw new Error('核心样式表缺失：renderer/' + file);
  l.css = processCssUrls(R(file), file);
}
const firstLink = linkTags[0], lastLink = linkTags[linkTags.length - 1];
const betweenLinks = html.slice(firstLink.start, lastLink.end).replace(/<link\b[^>]*>/gi, '').replace(/\s+/g, '');
if (betweenLinks) throw new Error('样式表标签之间夹了其它内容，无法安全内联：' + betweenLinks.slice(0, 60));
const cssBundle = '<style>\n' + linkTags.map((l) => l.css).join('\n') + '\n</style>';
html = html.slice(0, firstLink.start) + cssBundle + html.slice(lastLink.end);

// 4. 按文档顺序收集并内联脚本
const scriptRe = /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>\s*<\/script>/gi;
const scriptTags = [];
let sm;
while ((sm = scriptRe.exec(html))) {
  scriptTags.push({ tag: sm[0], src: sm[1], start: sm.index, end: sm.index + sm[0].length });
}
if (!scriptTags.length) throw new Error('index.html 里找不到 <script src>');
for (const s of scriptTags) {
  if (/^(?:https?:|data:|\/\/)/i.test(s.src)) throw new Error('预览版不能包含外部脚本依赖：' + s.src);
  if (!fs.existsSync(path.join(RENDERER, s.src))) throw new Error('核心脚本缺失：renderer/' + s.src);
  s.js = R(s.src);
}
const firstScript = scriptTags[0], lastScript = scriptTags[scriptTags.length - 1];
const betweenScripts = html.slice(firstScript.start, lastScript.end).replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/\s+/g, '');
if (betweenScripts) throw new Error('脚本标签之间夹了其它内容，无法安全内联：' + betweenScripts.slice(0, 60));
const jsBundle = '<script>\n' + scriptTags.map((s) => s.js).join('\n') + '\n</script>';
html = html.slice(0, firstScript.start) + jsBundle + html.slice(lastScript.end);

// 5. 生成后检查：不得残留本地样式表 / 脚本 / 核心本地资源依赖
const badLink = /<link\b[^>]*\brel\s*=\s*["']stylesheet["'][^>]*\bhref\s*=\s*["'](?!data:|https?:|\/\/)([^"']+)["']/i.exec(html);
if (badLink) throw new Error('预览产物仍残留本地样式表依赖：' + badLink[1]);
const badScript = /<script\b[^>]*\bsrc\s*=\s*["'](?!data:|https?:|\/\/)([^"']+)["']/i.exec(html);
if (badScript) throw new Error('预览产物仍残留本地脚本依赖：' + badScript[1]);
// 内联样式里还有本地 url(...) 时，只允许缺失的可选字体（其它应在 processCssUrls 已转 data URI 或报错）
const cssText = cssBundle;
const urlRe = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s"']+))\s*\)/gi;
let um;
while ((um = urlRe.exec(cssText))) {
  const ref = (um[1] !== undefined ? um[1] : um[2] !== undefined ? um[2] : um[3]) || '';
  if (!ref || /^(?:data:|https?:|blob:|about:|#|\/\/)/i.test(ref)) continue;
  if (!FONT_EXT.test(ref.replace(/[?#].*$/, ''))) throw new Error('预览产物仍残留本地资源依赖：' + ref);
}

fs.writeFileSync(path.join(ROOT, 'PRTS-界面预览.html'), html);
console.log('PRTS-界面预览.html', Buffer.byteLength(html, 'utf8'), 'bytes', '| CSS:', linkTags.length, '| JS:', scriptTags.length);
