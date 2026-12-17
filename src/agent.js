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
let sdkLoader = () => import('@anthropic-ai/claude-agent-sdk');
function loadSdk() {
  if (!sdkPromise) sdkPromise = sdkLoader();
  return sdkPromise;
}

// 只读 / 无副作用工具：自动批准
const AUTO_ALLOW = new Set([
  'Read', 'Glob', 'Grep', 'LS', 'TodoWrite', 'WebSearch', 'WebFetch',
  'NotebookRead', 'BashOutput', 'ListMcpResourcesTool', 'ReadMcpResourceTool'
]);

// ---- 推理强度（与界面共用同一张能力表，见 renderer/models.js） ----
const { supportsAdaptive, thinkingOptions, THINKING_CAPS } = require('../renderer/models.js');

const runs = new Map();          // runId -> { id, ac, pending: Map<reqId, resolve>, listeners:Set, ... }
const sessionAllow = new Map();  // uiSessionId -> Set<toolName>（“本次作战始终批准”）
const sessionCwd = new Map();    // uiSessionId -> 上次运行时的工作目录（校验授权归属）
const sessionPolicy = new Map(); // uiSessionId -> 上次的权限模式|信任范围（变化时撤销旧放行）
let reqSeq = 0;

const { normalizeBaseUrl } = require('./detect');
const zoneheal = require('./zoneheal');
const PERMISSION_MODES = new Set(['default', 'acceptEdits', 'plan', 'bypassPermissions']);

// 子进程环境清洗：大小写不敏感（Windows 环境变量键名不区分大小写），
// 不把宿主上的 GitHub 令牌 / 其它厂商密钥 / 路由变量带进内核；保留 PATH、代理、证书与 Git Bash。
const STRIP_ENV_EXACT = new Set([
  'electron_run_as_node',
  'prts_github_token', 'github_token', 'gh_token', 'github_pat', 'github_enterprise_token',
  'openai_api_key', 'openai_base_url', 'gemini_api_key', 'google_api_key', 'google_application_credentials',
  'deepseek_api_key', 'moonshot_api_key', 'kimi_api_key', 'dashscope_api_key', 'aliyun_api_key',
  'openrouter_api_key', 'xai_api_key', 'mistral_api_key', 'cohere_api_key', 'groq_api_key',
  'siliconflow_api_key', 'zhipu_api_key', 'bigmodel_api_key', 'minimax_api_key', 'volc_api_key',
  'ark_api_key', 'azure_openai_api_key', 'azure_openai_endpoint', 'ollama_host',
  'claude_code_oauth_token', 'claude_code_use_bedrock', 'claude_code_use_vertex', 'claude_code_use_foundry',
  'anthropic_api_key', 'anthropic_auth_token', 'anthropic_base_url', 'anthropic_model',
  'anthropic_custom_headers', 'anthropic_bedrock_base_url', 'anthropic_vertex_base_url',
  'anthropic_foundry_base_url', 'anthropic_foundry_api_key', 'anthropic_foundry_resource',
  'anthropic_small_fast_model', 'anthropic_default_haiku_model',
  'aws_secret_access_key', 'aws_session_token', 'aws_access_key_id', 'aws_profile',
  'google_cloud_project', 'claude_code_subagent_model', 'claude_code_model'
]);
const KEEP_CLAUDE_ENV = new Set(['claude_code_git_bash_path', 'claude_code_disable_nonessential_traffic']);
function shouldStripEnvKey(key) {
  const k = String(key || '').toLowerCase();
  if (KEEP_CLAUDE_ENV.has(k)) return false;
  if (STRIP_ENV_EXACT.has(k)) return true;
  if (k.startsWith('anthropic_')) return true;
  if (k.startsWith('claude_code_')) return true;
  if (k.startsWith('prts_')) return true;
  if (k.startsWith('github_')) return true;
  if (k.endsWith('_api_key') || k.endsWith('_apikey')) return true;
  if (/^(openai|gemini|google|deepseek|moonshot|kimi|dashscope|openrouter|xai|azure_openai|mistral|cohere|groq|together|fireworks|perplexity|siliconflow|zhipu|bigmodel|minimax|volc|ark)_/.test(k)) return true;
  return false;
}
function buildEnv(cfg, prov) {
  const env = {};
  for (const k of Object.keys(process.env)) {
    if (!shouldStripEnvKey(k)) env[k] = process.env[k];
  }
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

function closeRun(run, reason, notify) {
  if (!run || run.closed) return false;
  run.closed = true;
  run.closeReason = reason || 'stopped';
  const send = run.send;
  for (const [reqId, resolve] of run.pending) {
    if (notify !== false && send) {
      try { send({ runId: run.id, type: 'request-cancel', reqId }); } catch { /* ignore */ }
    }
    try { resolve({ decision: 'deny', message: '作战已被中止。' }); } catch { /* ignore */ }
  }
  run.pending.clear();
  for (const off of run.listeners) { try { off(); } catch { /* ignore */ } }
  run.listeners.clear();
  try { run.ac.abort(); } catch { /* ignore */ }
  if (runs.get(run.id) === run) runs.delete(run.id);
  return true;
}

function ask(run, send, payload, signal) {
  if (run.closed || (signal && signal.aborted)) return Promise.resolve({ decision: 'deny', message: '作战已中止。' });
  const reqId = ++reqSeq;
  return new Promise((resolve) => {
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      run.pending.delete(reqId);
      if (onAbort && signal) { try { signal.removeEventListener('abort', onAbort); } catch { /* ignore */ } }
      if (onAbort) run.listeners.delete(onAbort);
      resolve(val);
    };
    const onAbort = () => {
      if (run.pending.has(reqId)) {
        try { send({ runId: run.id, type: 'request-cancel', reqId }); } catch { /* ignore */ }
      }
      done({ decision: 'deny', message: '作战已中止。' });
    };
    run.pending.set(reqId, done);
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
      run.listeners.add(onAbort);
    }
    if (run.closed) { done({ decision: 'deny', message: '作战已中止。' }); return; }
    try { send({ runId: run.id, type: 'request', reqId, ...payload }); }
    catch (e) { done({ decision: 'deny', message: '无法发送审批请求：' + ((e && e.message) || e) }); }
  });
}

function memoryDir() { return require('./store').memDir(); }
function buildAppend(cfg) {
  const store = require('./store');
  const scope = ['all', 'preferences', 'off'].includes(cfg.memoryScope) ? cfg.memoryScope : 'all';
  const head = [cfg.systemAppend || ''];
  if (scope === 'off') return head.join('\n');
  const dir = store.memDirPath();
  const payload = store.memoryPayload({ scope });
  const mem = payload.text;
  const scopeLabel = scope === 'preferences' ? '仅偏好与项目约定（feedback / project / user）' : '全部记忆';
  return head.concat([
    '',
    '## 长期记忆',
    '博士的长期记忆保存在文件夹：' + dir,
    '当前注入范围：' + scopeLabel + '（' + payload.meta.included + '/' + payload.meta.total + ' 条' +
      (payload.meta.truncated ? '，已按上限截断' : '') + (payload.meta.failed.length ? '，读取失败 ' + payload.meta.failed.length + ' 个' : '') + '）。',
    '每条记忆是一个 .md 文件（开头有 name / description / type 的 frontmatter），MEMORY.md 是索引（每行一条：- [标题](文件名.md) — 一句话说明）。',
    '当博士明确要求你记住某事，或你从对话中得知值得长期保留的偏好、项目约定时：新建或更新对应的记忆文件，并同步更新 MEMORY.md。博士要求忘记时删除对应内容。不要记录密码、Key 等敏感信息。',
    '回答前若记忆与当前任务相关，按记忆里的约定执行；记忆可能过时，涉及文件或代码时先核实。',
    mem ? '\n以下是当前' + (scope === 'preferences' ? '计入范围的' : '全部') + '记忆：\n\n' + mem : '（目前没有可注入的记忆。）'
  ]).join('\n');
}

function rejectStart(send, runId, msg) {
  try { send({ runId, type: 'error', message: msg }); } catch { /* ignore */ }
  try { send({ runId, type: 'done', failed: true }); } catch { /* ignore */ }
}

async function start(send, p, sel) {
  p = p || {};
  const cfg = (sel && sel.cfg) || {};
  const prov = sel && sel.provider;
  const runId = p.runId;
  const uiSid = typeof p.uiSessionId === 'string' ? p.uiSessionId : '';
  if (typeof runId !== 'string' || !runId) return;
  const ac = new AbortController();
  const run = {
    id: runId, ac, pending: new Map(), listeners: new Set(),
    closed: false, send, uiSid, sdkSessionId: '', resumeRequested: p.resume || '', closeReason: ''
  };

  // 同一 uiSessionId / 同一绑定 SDK 会话不允许并行两条运行；同一 runId 重发则先收掉旧的
  for (const other of Array.from(runs.values())) {
    if (other.id === runId) { closeRun(other, 'replaced', true); continue; }
    if (uiSid && other.uiSid === uiSid && !other.closed) {
      rejectStart(send, runId, '该会话已有一条正在运行的作战，请先停止或等待它结束。');
      return;
    }
    if (!other.closed && ((p.resume && other.sdkSessionId && other.sdkSessionId === p.resume) ||
        (other.resumeRequested && p.resume && other.resumeRequested === p.resume))) {
      rejectStart(send, runId, '该内核会话已被另一条运行占用，请先停止它再重试。');
      return;
    }
  }
  runs.set(runId, run);

  let doneSent = false;
  const finish = () => { if (!doneSent) { doneSent = true; send({ runId, type: 'done' }); } };
  const finishAborted = () => { if (!doneSent) { doneSent = true; send({ runId, type: 'done', aborted: true }); } };

  if (uiSid && !sessionAllow.has(uiSid)) sessionAllow.set(uiSid, new Set());
  let allowSet = uiSid ? sessionAllow.get(uiSid) : new Set();
  let permissionMode = p.permissionMode || cfg.permissionMode || 'default';
  if (!PERMISSION_MODES.has(permissionMode)) permissionMode = 'default';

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
    // 切换工作目录 / 权限模式 / 信任范围（记忆注入范围）时撤销该会话之前保存的「始终批准」
    let resume = p.resume;
    const memScope = ['all', 'preferences', 'off'].includes(cfg.memoryScope) ? cfg.memoryScope : 'all';
    const policyKey = permissionMode + '|' + memScope;
    if (uiSid) {
      const prevCwd = sessionCwd.get(uiSid);
      const prevPolicy = sessionPolicy.get(uiSid);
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
      if (prevPolicy && prevPolicy !== policyKey) {
        sessionAllow.delete(uiSid);
        allowSet = new Set();
        sessionAllow.set(uiSid, allowSet);
        send({ runId, type: 'stderr', text: '[PRTS] 权限模式或记忆范围已变化，本次作战的「始终批准」已撤销\n' });
      }
      sessionCwd.set(uiSid, cwd);
      sessionPolicy.set(uiSid, policyKey);
    }

    if (ac.signal.aborted || run.closed) { finishAborted(); return; }
    const { query } = await loadSdk();
    if (ac.signal.aborted || run.closed) { finishAborted(); return; }
    const rt = resolveRuntime();
    send({ runId, type: 'stderr', text: '[PRTS] 内核运行时：' + rt.label + '\n' });

    // 以流式输入模式提交指令：保持输入通道打开直到收到 result，
    // 这样权限确认 / 提问等控制请求才能正常往返。
    let finishInput;
    const finished = new Promise((r) => { finishInput = r; });
    const abortInput = () => finishInput();
    ac.signal.addEventListener('abort', abortInput, { once: true });
    run.listeners.add(abortInput);
    async function* promptStream() {
      yield {
        type: 'user',
        message: { role: 'user', content: p.prompt },
        parent_tool_use_id: null,
        session_id: resume || ''
      };
      await finished;
    }

    const memoryOn = memScope !== 'off';
    const options = {
      cwd,
      abortController: ac,
      includePartialMessages: true,
      env: { ...buildEnv(cfg, prov), ...rt.env },
      ...rt.opts,
      permissionMode,
      systemPrompt: { type: 'preset', preset: 'claude_code', append: buildAppend(cfg) },
      settingSources: ['project'],
      stderr: (d) => { if (!run.closed) send({ runId, type: 'stderr', text: String(d) }); },
      canUseTool: async (toolName, input, opts = {}) => {
        if (run.closed || ac.signal.aborted) return { behavior: 'deny', message: '作战已中止。' };
        if (toolName === 'AskUserQuestion') {
          const r = await ask(run, send, { kind: 'question', toolName, input }, opts.signal);
          if (r.decision !== 'allow') return { behavior: 'deny', message: '博士取消了回答。' };
          return { behavior: 'allow', updatedInput: { ...input, answers: r.answers || {} } };
        }
        if (permissionMode === 'bypassPermissions' || AUTO_ALLOW.has(toolName) || allowSet.has(toolName)) {
          return { behavior: 'allow', updatedInput: input };
        }
        const r = await ask(run, send, { kind: 'permission', toolName, input }, opts.signal);
        if (run.closed) return { behavior: 'deny', message: '作战已中止。' };
        if (r.decision === 'always') allowSet.add(toolName);
        if (r.decision === 'allow' || r.decision === 'always') return { behavior: 'allow', updatedInput: input };
        return { behavior: 'deny', message: r.message || '博士驳回了该操作申请。' };
      }
    };
    if (memoryOn) options.additionalDirectories = [memoryDir()];
    if (sel.model) options.model = sel.model;
    send({ runId, type: 'stderr', text: '[PRTS] 链路：' + (prov.name || '') + '  模型：' + (sel.model || '默认') + '\n' });
    if (resume) options.resume = resume;
    const th = thinkingOptions(sel.model, p.effort || cfg.effort, cfg.maxThinkingTokens);
    Object.assign(options, th);
    send({ runId, type: 'stderr', text: '[PRTS] 推理：' + (th.effort ? '自适应 / ' + th.effort : th.thinking ? (th.thinking.type === 'enabled' ? '预算 ' + th.thinking.budgetTokens + ' tokens' : th.thinking.type) : '默认') + '\n' });
    if (permissionMode === 'bypassPermissions') options.allowDangerouslySkipPermissions = true;

    for await (const msg of query({ prompt: promptStream(), options })) {
      if (run.closed) break;
      if (msg && msg.type === 'system' && msg.subtype === 'init' && msg.session_id) {
        run.sdkSessionId = String(msg.session_id);
      }
      send({ runId, type: 'sdk', msg: plain(msg) });
      if (msg && msg.type === 'result') finishInput();
    }
    finishInput();
    if (run.closed && run.closeReason) finishAborted();
    else finish();
  } catch (e) {
    if (run.closed || ac.signal.aborted) finishAborted();
    else {
      send({ runId, type: 'error', message: (e && (e.stack || e.message)) || String(e) });
      if (!doneSent) { doneSent = true; send({ runId, type: 'done', failed: true }); }
    }
  } finally {
    for (const resolve of run.pending.values()) { try { resolve({ decision: 'deny', message: '作战已结束。' }); } catch { /* ignore */ } }
    run.pending.clear();
    for (const off of run.listeners) { try { off(); } catch { /* ignore */ } }
    run.listeners.clear();
    if (!run.closed) run.closed = true;
    if (runs.get(runId) === run) runs.delete(runId);   // 同一个 runId 已经换了新 run 时别误删
  }
}

function stop(runId) {
  const run = runs.get(runId);
  if (!run) return false;
  return closeRun(run, 'stopped', true);
}

function reply(runId, reqId, result) {
  const run = runs.get(runId);
  if (!run || run.closed) return false;
  const resolve = run.pending.get(reqId);
  if (!resolve) return false;
  resolve(result || { decision: 'deny' });
  return true;
}

function forgetSession(uiSessionId) {
  sessionAllow.delete(uiSessionId);
  sessionCwd.delete(uiSessionId);
  sessionPolicy.delete(uiSessionId);
}

// 界面被重载（Ctrl+Shift+R）时渲染层会忘掉所有 runId，
// 主进程里的旧 run 却还连着内核和同一个会话文件。这里在重载前统一收掉。
function stopAll() {
  let n = 0;
  for (const run of Array.from(runs.values())) {
    if (closeRun(run, 'stopAll', true)) n++;
  }
  return n;
}

function activeCount() { return runs.size; }

// 仅测试用：注入假 SDK，避免测试加载真实 SDK / 发起网络请求
function _setSdkLoader(fn) {
  sdkLoader = typeof fn === 'function' ? fn : () => import('@anthropic-ai/claude-agent-sdk');
  sdkPromise = null;
}

module.exports = {
  start, stop, stopAll, reply, forgetSession, stopSession: forgetSession,
  supportsAdaptive, thinkingOptions, THINKING_CAPS,
  buildEnv, buildAppend, activeCount, closeRun,
  _setSdkLoader
};
