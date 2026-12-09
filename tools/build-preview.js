// 把 renderer/ 打成一个单文件 HTML（PRTS-界面预览.html），给没装 Electron 的浏览器直接看界面。
// 用法：node tools/build-preview.js
// 规则（3.6.0 定下的，改动前先跟旧成品对一遍字节）：
//   - 三份 CSS 内联成一个 <style>，源文件之间空一行
//   - 九个 JS 内联成一个 <script>，放在原第一个 <script> 的位置，同样空一行
//   - 标志图转成 data: URI 塞在 <head> 最前面（同目录没有 assets/）
//   - CSP 放开 'unsafe-inline'，否则内联脚本会被拦掉
// 统一按 LF 输出：源文件里有 CRLF 的（mock.js / fx.js）成品里也是 LF。
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const R = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

const JS = ['models.js', 'markdown.js', 'mock.js', 'fx.js', 'sound.js', 'hud.js', 'boot.js', 'persist.js', 'engine.js', 'snapshot.js', 'glass.js', 'app.js'];

let html = R('renderer/index.html');
const logo = fs.readFileSync(path.join(ROOT, 'renderer/assets/logo.png')).toString('base64');

// 1. head：标志图
const headTag = '<head>\n';
if (!html.startsWith(html.slice(0, html.indexOf(headTag)) + headTag)) throw new Error('index.html 结构变了：找不到 <head>');
// 注意：replace 的第二个参数如果是字符串，里面的 $' $& $` 会被当成替换模式解释。
// JS 源码里带这种字面量（早先的 '$' + r.cost 就是）时，字符串替换会把整个文件尾部插进去。
// 所以一律传函数。
html = html.replace(headTag, () => '<head><script>window.PRTS_LOGO_URL="data:image/png;base64,' + logo + '";</script>\n');

// 2. CSP
const csp = "script-src 'self';";
if (!html.includes(csp)) throw new Error('index.html 结构变了：CSP 里找不到 script-src');
html = html.replace(csp, () => "script-src 'self' 'unsafe-inline';");

// 3. CSS：index.html 里按顺序出现的所有 <link rel="stylesheet" href="*.css"> 全部内联。
// （4.0.0 起多了一份 deck.css，4.1.0 又加了 vessel.css；以后再加样式表也不用改这里。）
const CSS = ['styles.css', 'theme.css', 'fluid.css', 'deck.css', 'vessel.css', 'liquid.css'];
const links = CSS.map((f) => '<link rel="stylesheet" href="' + f + '">\n').join('');
if (!html.includes(links)) throw new Error('index.html 结构变了：CSS 的 link 顺序与 build-preview.js 的 CSS 列表对不上');
html = html.replace(links, () => '<style>\n' + CSS.map((f) => R('renderer/' + f)).join('\n') + '\n</style>\n\n');

// 4. JS
const tags = JS.map((f) => '<script src="' + f + '"></script>\n').join('');
if (!html.includes(tags)) throw new Error('index.html 结构变了：找不到脚本标签');
html = html.replace(tags, () => '<script>\n' + JS.map((f) => R('renderer/' + f)).join('\n') + '\n</script>\n');

fs.writeFileSync(path.join(ROOT, 'PRTS-界面预览.html'), html);
console.log('PRTS-界面预览.html', Buffer.byteLength(html, 'utf8'), 'bytes');
