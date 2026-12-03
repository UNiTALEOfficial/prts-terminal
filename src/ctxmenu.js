// 右键菜单模板（纯函数，方便单测）：只决定「弹哪些项、能不能点」，
// 真正的动作都交给传进来的 webContents / shell，选区、撤销栈、剪贴板格式
// 全部由 Chromium 自己处理，不手动中转剪贴板内容。
//
// 单独成文件而不是写在 main.js 里，是因为 main.js 一 require 就会拉起
// 整个应用生命周期，没法在测试里单独调用这段。
function buildCtxMenu(win, p, deps) {
  const { shell, clipboard } = deps;
  const wc = win.webContents;
  const f = p.editFlags || {};
  const tpl = [];
  const sep = () => { if (tpl.length && tpl[tpl.length - 1].type !== 'separator') tpl.push({ type: 'separator' }); };

  // 输入框 / 可编辑区域：一整套编辑操作，按 editFlags 决定是否可点
  if (p.isEditable) {
    tpl.push(
      { label: '撤销', accelerator: 'Ctrl+Z', enabled: !!f.canUndo, click: () => wc.undo() },
      { label: '重做', accelerator: 'Ctrl+Y', enabled: !!f.canRedo, click: () => wc.redo() },
      { type: 'separator' },
      { label: '剪切', accelerator: 'Ctrl+X', enabled: !!f.canCut, click: () => wc.cut() },
      { label: '复制', accelerator: 'Ctrl+C', enabled: !!f.canCopy, click: () => wc.copy() },
      { label: '粘贴', accelerator: 'Ctrl+V', enabled: !!f.canPaste, click: () => wc.paste() },
      { label: '删除', enabled: !!f.canDelete, click: () => wc.delete() },
      { type: 'separator' },
      { label: '全选', accelerator: 'Ctrl+A', enabled: !!f.canSelectAll, click: () => wc.selectAll() }
    );
    return tpl;
  }

  // 选中了文字：只给复制和全选
  if (p.selectionText && p.selectionText.trim()) {
    tpl.push(
      { label: '复制', accelerator: 'Ctrl+C', click: () => wc.copy() },
      { label: '全选', accelerator: 'Ctrl+A', click: () => wc.selectAll() }
    );
  }

  // 网页链接（正文里的外链）
  if (p.linkURL && /^https?:\/\//i.test(p.linkURL)) {
    sep();
    tpl.push(
      { label: '在浏览器中打开', click: () => shell.openExternal(p.linkURL) },
      { label: '复制链接地址', click: () => clipboard.writeText(p.linkURL) }
    );
  }

  // 空白处也弹点什么，不然右键没反应会以为坏了
  sep();
  tpl.push(
    { label: '重新载入界面', click: () => win.reload() },
    { label: '开发者工具', click: () => wc.toggleDevTools() }
  );
  return tpl;
}
module.exports = { buildCtxMenu };
