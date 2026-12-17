// Agent 运行器：封装 Claude Agent SDK 的 query()，把消息流转发给渲染进程
const { app } = require('electron');
const fs = require('fs');
const path = require('path');

// 权限模式是「全部允许」时，SDK 每次工具调用都要警告一遍
// 「canUseTool 不会生效，请改用 PreToolUse hook」。这是我们自己选的模式，
// 只是重复说明；一次作战几十上百个工具调用会把真正的日志全淹掉。
// 只滤掉这一个 code，其余 Node 警告照常输出。
const emitWarning = process.emitWarning;
process.emitWarning = function (warning, ...rest) {
  const o = rest[0];
  const code = (warning && warning.code) ||
    (o && typeof o === 'object' && o.code) ||
    (typeof rest[1] === 'string' ? rest[1] : '');
  if (code === 'CLAUDE_SDK_CAN_USE_TOOL_SHADOWED') return;
  return emitWarning.call(this, warning, ...rest);
};

let sdkPromise = null;
function loadSdk() {
  if (!sdkPromise) sdkPromise = import('@anthropic-ai/claude-agent-sdk');
  return sdkPromise;
}

// 只读 / 无副作用工具：自动批准
const AUTO_ALLOW = new Set([
  'Read', 'Glob', 'Grep', 'LS', 'TodoWrite', 'WebSearch', 'WebFetch',
  'NotebookRead', 'BashOutput', 'ListMcpResourcesTool', 'ReadMcpResourceTool'
]);

// ---- 推理强度 ----
const BUDGET = { low: 2048, medium: 8192, high: 16384, xhigh: 32000, max: 63999 };
const { supportsAdaptive } = require('../renderer/models.js');
function thinkingOptions(model, effort, legacyBudget) {
  if (!effort || effort === 'auto') return legacyBudget > 0 ? { thinking: { type: 'enabled', budgetTokens: legacyBudget } } : {};
  if (effort === 'off') return { thinking: { type: 'disabled' } };
  if (supportsAdaptive(model)) return { thinking: { type: 'adaptive' }, effort };
  return { thinking: { type: 'enabled', budgetTokens: BUDGET[effort] || 8192 } };
}

const runs = new Map();          // runId -> { ac, pending: Map<reqId, resolve> }
const sessionAllow = new Map();  // uiSessionId -> Set<toolName>（“本次作战始终批准”）
const sessionCwd = new Map();    // uiSessionId -> 上次运行时的工作目录（校验授权归属）
let reqSeq = 0;

const { normalizeBaseUrl } = require('./detect');
const zoneheal = require('./zoneheal');

function buildEnv(cfg, prov) {
  const env = { ...process.env };
  // 不只是最常见的三个：内核对 CLAUDE_CODE_OAUTH_TOKEN / USE_BEDROCK / USE_VERTEX /
  // CUSTOM_HEADERS 这些也会读。机器上只要有其中任何一个，内核就会绕过界面上选的链路，
  // 拿订阅凭据或云厂商路由去发请求——对「多链路」客户端来说是致命的功能错误。
  for (const k of [
    'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_MODEL',
    'ANTHROPIC_CUSTOM_HEADERS', 'ANTHROPIC_BEDROCK_BASE_URL', 'ANTHROPIC_VERTEX_BASE_URL',
    'ANTHROPIC_FOUNDRY_BASE_URL', 'ANTHROPIC_FOUNDRY_API_KEY', 'ANTHROPIC_FOUNDRY_RESOURCE',
    'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY',
    'ELECTRON_RUN_AS_NODE'
  ]) delete env[k];
  const base = normalizeBaseUrl(prov.baseUrl);
  if (base) env.ANTHROPIC_BASE_URL = base;
  if (prov.authMode === 'bearer') env.ANTHROPIC_AUTH_TOKEN = prov.apiKey;
  else env.ANTHROPIC_API_KEY = prov.apiKey;
  if (cfg.fastModel) {
    env.ANTHROPIC_SMALL_FAST_MODEL = cfg.fastModel;
    env.ANTHROPIC_DEFAULT_HAIKU_MODEL = cfg.fastModel;
  }
  if (cfg.gitBashPath) env.CLAUDE_CODE_GIT_BASH_PATH = cfg.gitBashPath;
  env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1';
  env.DISABLE_TELEMETRY = '1';
  return env;
}

// 决定用什么运行 Claude Code 内核：
// 1) SDK 自带 cli.js 时：优先用系统 Node；没有系统 Node 就让 Electron 以 Node 模式运行它
// 2) 打包后 SDK 位于 app.asar 内，子进程读不到，需要改指向 app.asar.unpacked
let nodeChecked = null;
function hasSystemNode() {
  if (nodeChecked !== null) return nodeChecked;
  try {
    const r = require('child_process').spawnSync('node', ['-v'], { timeout: 5000, windowsHide: true, shell: process.platform === 'win32' });
    nodeChecked = r.status === 0;
  } catch { nodeChecked = false; }
  return nodeChecked;
}
function resolveRuntime() {
  let cli;
  try {
    cli = path.join(app.getAppPath(), 'node_modules', '@anthropic-ai', 'claude-agent-sdk', 'cli.js');
    if (cli.includes('app.asar')) cli = cli.replace('app.asar', 'app.asar.unpacked');
    if (!fs.existsSync(cli)) cli = undefined;
  } catch { cli = undefined; }
  if (!cli) {
    // 新版 SDK 不带 cli.js，改用平台原生内核（Windows 上是 claude.exe）。
    // 打包后它必须在 app.asar.unpacked 里：npm 可能把它放在顶层，也可能嵌在
    // claude-agent-sdk/node_modules 下，两种都试。asar 里的条目 fs 能看见却 spawn 不了，
    // 所以打包时只认 unpacked 根。
    try {
      const name = process.platform === 'win32' ? 'claude.exe' : 'claude';
      const pkg = 'claude-agent-sdk-' + process.platform + '-' + process.arch;
      const appPath = app.getAppPath();
      const rootPath = appPath.includes('app.asar') ? appPath.replace('app.asar', 'app.asar.unpacked') : appPath;
      const cands = [
        path.join(rootPath, 'node_modules', '@anthropic-ai', pkg, name),
        path.join(rootPath, 'node_modules', '@anthropic-ai', 'claude-agent-sdk', 'node_modules', '@anthropic-ai', pkg, name)
      ];
      for (const c of cands) {
        if (fs.existsSync(c)) return { opts: { pathToClaudeCodeExecutable: c }, env: {}, label: '原生内核' };
      }
    } catch { /* ignore */ }
    return { opts: {}, env: {}, label: 'SDK 原生内核' };
  }
  if (hasSystemNode()) return { opts: { pathToClaudeCodeExecutable: cli }, env: {}, label: '系统 Node.js' };
  return {
    opts: { pathToClaudeCodeExecutable: cli, executable: process.execPath },
    env: { ELECTRON_RUN_AS_NODE: '1' },
    label: 'Electron 内置 Node'
  };
}

function plain(obj) {
  try { return JSON.parse(JSON.stringify(obj)); } catch { return { type: 'unserializable' }; }
}

function ask(run, send, payload, signal) {
  const reqId = ++reqSeq;
  return new Promise((resolve) => {
    run.pending.set(reqId, resolve);
    send({ runId: run.id, type: 'request', reqId, ...payload });
    if (signal) {
      signal.addEventListener('abort', () => {
        if (run.pending.has(reqId)) {
          run.pending.delete(reqId);
          send({ runId: run.id, type: 'request-cancel', reqId });
          resolve({ decision: 'deny' });
        }
      }, { once: true });
    }
  });
}

function memoryDir() { return require('./store').memDir(); }
function buildAppend(cfg) {
  const store = require('./store');
  const dir = store.memDir();
  const mem = store.memoryPrompt();
  return [
    cfg.systemAppend || '',
    '',
    '## 长期记忆',
    '博士的长期记忆保存在文件夹：' + dir,
    '每条记忆是一个 .md 文件（开头有 name / description / type 的 frontmatter），MEMORY.md 是索引（每行一条：- [标题](文件名.md) — 一句话说明）。',
    '当博士明确要求你记住某事，或你从对话中得知值得长期保留的偏好、项目约定时：新建或更新对应的记忆文件，并同步更新 MEMORY.md。博士要求忘记时删除对应内容。不要记录密码、Key 等敏感信息。',
    '回答前若记忆与当前任务相关，按记忆里的约定执行；记忆可能过时，涉及文件或代码时先核实。',
    mem ? '\n以下是当前的全部记忆：\n\n' + mem : '（目前还没有任何记忆。）'
  ].join('\n');
}

async function start(send, p, sel) {
  p = p || {};
  const cfg = (sel && sel.cfg) || {};
  const prov = sel && sel.provider;
  const runId = p.runId;
  const ac = new AbortController();
  const run = { id: runId, ac, pending: new Map() };
  // 同一个 runId 又来一次（界面重载 / 重复点击）：先把旧的收掉，
  // 否则旧 run 还挂在同一个 sdkSessionId 上，两条 query 会互相踩存档。
  if (runs.has(runId)) { try { runs.get(runId).ac.abort(); } catch { /* ignore */ } }
  runs.set(runId, run);

  const uiSid = p.uiSessionId || '';
  if (uiSid && !sessionAllow.has(uiSid)) sessionAllow.set(uiSid, new Set());
  let allowSet = uiSid ? sessionAllow.get(uiSid) : new Set();
  const permissionMode = p.permissionMode || cfg.permissionMode || 'default';

  try {
    if (!prov || !prov.apiKey) throw new Error('未配置 API Key。请在「终端设置 / CONFIG」中添加 API 链路。');
    // 部署区域不存在时绝不自动改写记录：只报明确错误并提示候选（真正的迁移由界面确认后走 store 队列）。
    const cwd = p.cwd;
    if (!cwd) throw new Error('未选择部署区域（工作目录）。点输入框左下角的「部署区域」（Ctrl+O）选择文件夹。');
    const zoneStatus = zoneheal.classifyPath(cwd);
    if (zoneStatus !== 'ok') {
      const head = zoneStatus === 'file' ? '部署区域指向的是一个文件，不是文件夹：'
        : zoneStatus === 'permission' ? '没有权限访问部署区域：'
        : zoneStatus === 'offline' ? '部署区域所在的磁盘或网络位置暂时不可用：'
        : '部署区域（工作目录）不存在：';
      let extra = '';
      if (zoneStatus === 'missing') {
        try {
          const sg = zoneheal.suggest(cwd, {});
          if (sg.candidates && sg.candidates.length) {
            extra = ' 候选目录：' + sg.candidates.slice(0, 3).map((c) => c.path).join('；') + '。请在界面确认候选目录或重新选择。';
          }
        } catch { /* ignore */ }
      }
      throw new Error(head + cwd + '。' + extra + (zoneStatus === 'missing' || zoneStatus === 'file' ? '点输入框左下角的「部署区域」（Ctrl+O）重新指一下。' : ''));
    }
    // 切换到不同项目：撤销该会话之前按工具名保存的「始终批准」，避免旧授权带到新项目。
    let resume = p.resume;
    if (uiSid) {
      const prevCwd = sessionCwd.get(uiSid);
      if (prevCwd && prevCwd.toLowerCase() !== cwd.toLowerCase()) {
        sessionAllow.delete(uiSid);
        allowSet = new Set();
        sessionAllow.set(uiSid, allowSet);
        if (resume) {
          // 无法确认内核会话可跨目录安全续接：保留原历史，开启新的内核会话。
          resume = undefined;
          send({ runId, type: 'stderr', text: '[PRTS] 部署区域已更换，将开启新的内核会话（历史记录保留）\n' });
        }
      }
      sessionCwd.set(uiSid, cwd);
    }

    const { query } = await loadSdk();
    const rt = resolveRuntime();
    send({ runId, type: 'stderr', text: '[PRTS] 内核运行时：' + rt.label + '\n' });

    // 以流式输入模式提交指令：保持输入通道打开直到收到 result，
    // 这样权限确认 / 提问等控制请求才能正常往返。
    let finish;
    const finished = new Promise((r) => { finish = r; });
    ac.signal.addEventListener('abort', () => finish(), { once: true });
    async function* promptStream() {
      yield {
        type: 'user',
        message: { role: 'user', content: p.prompt },
        parent_tool_use_id: null,
        session_id: p.resume || ''
      };
      await finished;
    }

    const options = {
      cwd,
      abortController: ac,
      includePartialMessages: true,
      env: { ...buildEnv(cfg, prov), ...rt.env },
      ...rt.opts,
      permissionMode,
      systemPrompt: { type: 'preset', preset: 'claude_code', append: buildAppend(cfg) },
      additionalDirectories: [memoryDir()],
      settingSources: ['project'],
      stderr: (d) => send({ runId, type: 'stderr', text: String(d) }),
      canUseTool: async (toolName, input, opts = {}) => {
        if (toolName === 'AskUserQuestion') {
          const r = await ask(run, send, { kind: 'question', toolName, input }, opts.signal);
          if (r.decision !== 'allow') return { behavior: 'deny', message: '博士取消了回答。' };
          return { behavior: 'allow', updatedInput: { ...input, answers: r.answers || {} } };
        }
        if (permissionMode === 'bypassPermissions' || AUTO_ALLOW.has(toolName) || allowSet.has(toolName)) {
          return { behavior: 'allow', updatedInput: input };
        }
        const r = await ask(run, send, { kind: 'permission', toolName, input }, opts.signal);
        if (r.decision === 'always') allowSet.add(toolName);
        if (r.decision === 'allow' || r.decision === 'always') return { behavior: 'allow', updatedInput: input };
        return { behavior: 'deny', message: r.message || '博士驳回了该操作申请。' };
      }
    };
    if (sel.model) options.model = sel.model;
    send({ runId, type: 'stderr', text: '[PRTS] 链路：' + (prov.name || '') + '  模型：' + (sel.model || '默认') + '\n' });
    if (resume) options.resume = resume;
    const th = thinkingOptions(sel.model, p.effort || cfg.effort, cfg.maxThinkingTokens);
    Object.assign(options, th);
    send({ runId, type: 'stderr', text: '[PRTS] 推理：' + (th.effort ? '自适应 / ' + th.effort : th.thinking ? (th.thinking.type === 'enabled' ? '预算 ' + th.thinking.budgetTokens + ' tokens' : th.thinking.type) : '默认') + '\n' });
    if (permissionMode === 'bypassPermissions') options.allowDangerouslySkipPermissions = true;

    for await (const msg of query({ prompt: promptStream(), options })) {
      send({ runId, type: 'sdk', msg: plain(msg) });
      if (msg.type === 'result') finish();
    }
    finish();
    send({ runId, type: 'done' });
  } catch (e) {
    if (ac.signal.aborted) send({ runId, type: 'done', aborted: true });
    else {
      send({ runId, type: 'error', message: (e && (e.stack || e.message)) || String(e) });
      send({ runId, type: 'done', failed: true });
    }
  } finally {
    for (const resolve of run.pending.values()) resolve({ decision: 'deny' });
    run.pending.clear();
    if (runs.get(runId) === run) runs.delete(runId);   // 同一个 runId 已经换了新 run 时别误删
  }
}

function stop(runId) {
  const run = runs.get(runId);
  if (!run) return false;
  for (const resolve of run.pending.values()) resolve({ decision: 'deny', message: '作战已被博士中止。' });
  run.pending.clear();
  run.ac.abort();
  return true;
}

function reply(runId, reqId, result) {
  const run = runs.get(runId);
  if (!run) return false;
  const resolve = run.pending.get(reqId);
  if (!resolve) return false;
  run.pending.delete(reqId);
  resolve(result || { decision: 'deny' });
  return true;
}

function forgetSession(uiSessionId) { sessionAllow.delete(uiSessionId); sessionCwd.delete(uiSessionId); }

// 界面被重载（Ctrl+Shift+R）时渲染层会忘掉所有 runId，
// 主进程里的旧 run 却还连着内核和同一个会话文件。这里在重载前统一收掉。
function stopAll() {
  let n = 0;
  for (const [id, run] of runs) {
    try { run.ac.abort(); } catch { /* ignore */ }
    runs.delete(id);
    n++;
  }
  return n;
}

module.exports = { start, stop, stopAll, reply, forgetSession, supportsAdaptive, thinkingOptions };
