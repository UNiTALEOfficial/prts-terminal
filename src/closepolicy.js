// 关窗策略决策表（纯函数，便于测试）：
// 3 种策略（ask / tray / quit）× 后台运行开关 × 是否有作战运行，共 12 种组合；
// 另外在中止/收尾过程中（aborting）不允许静默收进托盘或直接退出，改为提示。
function decideClose(input) {
  const policy = input && ['ask', 'tray', 'quit'].includes(input.policy) ? input.policy : 'ask';
  const backgroundRun = !(input && input.backgroundRun === false);
  const running = Math.max(0, parseInt(input && input.running, 10) || 0);
  const aborting = !!(input && input.aborting);
  if (aborting) {
    return { action: 'ask', reason: 'aborting', running, backgroundRun };
  }
  if (policy === 'quit') return { action: 'quit', reason: running > 0 ? 'running' : 'idle', running, backgroundRun };
  if (policy === 'tray') {
    if (running > 0 && !backgroundRun) return { action: 'quit', reason: 'running-no-background', running, backgroundRun };
    return { action: 'tray', reason: running > 0 ? 'running' : 'idle', running, backgroundRun };
  }
  return { action: 'ask', reason: running > 0 ? 'running' : 'idle', running, backgroundRun };
}

module.exports = { decideClose };
