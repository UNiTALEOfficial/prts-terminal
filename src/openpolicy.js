// 文件打开策略：渲染进程传来的本地路径统一在这里决定「打开 / 定位 / 缺失」。
// 主进程的单击打开（shell:openPath）和右键菜单（shell:fileMenu）共用同一套判断。
const path = require('path');

// 这些扩展名双击就是「执行」而不是「打开」。
const RUNNABLE_EXT = new Set(['.exe', '.bat', '.cmd', '.com', '.scr', '.pif', '.ps1', '.psm1', '.vbs', '.vbe',
  '.js', '.jse', '.wsf', '.wsh', '.msi', '.msp', '.msix', '.appx', '.lnk', '.url', '.reg', '.hta', '.cpl',
  '.dll', '.ocx', '.sys', '.inf', '.jar', '.application', '.gadget', '.settingcontent-ms', '.search-ms', '.website']);

// 渲染进程传来的路径一律先过这一关：只接受本机盘符开头的绝对路径。
// UNC（\\server\share）会让系统主动去连远端、可能把 NTLM 凭据送出去；
// basename 里带冒号的是 NTFS 备用数据流（a.png:evil.exe）。
function safeLocalPath(p) {
  const raw = String(p || '');
  if (!raw || raw.length > 4096) return '';
  if (/^[\\/]{2}/.test(raw)) return '';
  if (!/^[a-z]:[\\/]/i.test(raw)) return '';
  if (path.win32.basename(raw).includes(':')) return '';
  return raw;
}

function isRunnable(raw) {
  // Windows 会剥掉结尾的点和空格，`evil.exe.` 照样能启动，所以判断前先规范化
  const base = path.win32.basename(String(raw || '')).replace(/[. ]+$/, '').toLowerCase();
  return RUNNABLE_EXT.has(path.win32.extname(base));
}

// st: null / undefined 表示文件不存在；{ isDirectory: boolean }
function decideOpen(raw, st) {
  const file = safeLocalPath(raw);
  if (!file) return { action: 'invalid', path: '' };
  if (!st) return { action: 'missing', path: file };
  if (st.isDirectory) return { action: 'open', path: file, kind: 'dir' };
  if (isRunnable(file)) return { action: 'reveal', path: file, kind: 'runnable' };
  return { action: 'open', path: file, kind: 'file' };
}

// 右键菜单条目（纯数据），主进程按 action 调 shell / clipboard。
function fileMenuPlan(raw, st) {
  const d = decideOpen(raw, st);
  if (d.action === 'invalid') return null;
  const exists = d.action !== 'missing';
  const openLabel = d.kind === 'dir' ? '打开文件夹'
    : d.action === 'reveal' ? '在文件夹中显示（可执行文件不直接运行）'
    : '打开文件';
  return {
    decision: d,
    items: [
      { id: 'open', label: openLabel, enabled: exists, action: d.action === 'reveal' ? 'reveal' : 'open' },
      { id: 'reveal', label: '在文件夹中显示', enabled: exists, action: 'reveal' },
      { id: 'sep', type: 'separator' },
      { id: 'copy', label: '复制路径', enabled: true, action: 'copy' }
    ]
  };
}

module.exports = { RUNNABLE_EXT, safeLocalPath, isRunnable, decideOpen, fileMenuPlan };
