// 演示模式：直接用浏览器打开 index.html 时（没有 Electron 后端）启用，模拟一次完整作战
(function () {
  if (window.prts) return;
  const listeners = [];
  const emit = (ev) => listeners.forEach((cb) => { try { cb(ev); } catch (e) { console.error(e); } });
  const cancelled = new Set();
  const timers = new Set();
  function sleep(ms, runId) {
    return new Promise((resolve) => {
      if (runId && cancelled.has(runId)) { resolve(); return; }
      const entry = { t: 0, runId, resolve };
      entry.t = setTimeout(() => { timers.delete(entry); resolve(); }, ms);
      timers.add(entry);
    });
  }
  const sessions = new Map();
  const P = window.PRTSModels;
  const mk = (ids) => ids.map((id) => ({ id, display: P.pretty(id), family: P.family(id).key }));
  function normBase(u) {
    const raw = String(u || '').trim();
    if (!raw) return 'https://api.anthropic.com';
    try {
      const x = new URL(raw);
      if (x.protocol !== 'http:' && x.protocol !== 'https:') return raw;
      const host = x.port ? x.hostname.toLowerCase() + ':' + x.port : x.hostname.toLowerCase();
      let p = x.pathname.replace(/\/+$/, '').replace(/\/v1$/i, '').replace(/\/+$/, '');
      return x.protocol.toLowerCase() + '//' + host + p;
    } catch { return raw; }
  }
  let config = {
    providers: [
      { id: 'p1', name: '中转服务', baseUrl: 'https://relay.example.com', endpoint: 'https://relay.example.com', rev: 1, authMode: 'x-api-key', vendor: 'New API 中转', hasKey: true, keyHint: 'sk-ex…9f2c', fetchedAt: Date.now() - 3600e3, error: '',
        models: mk(['claude-opus-4-1-20250805', 'claude-sonnet-4-5-20250929', 'claude-haiku-4-5-20251001', 'claude-3-7-sonnet-20250219', 'gpt-5-codex', 'gpt-4.1-mini', 'o4-mini', 'gemini-2.5-pro', 'deepseek-r1-0528', 'qwen3-coder-plus', 'glm-4.6', 'kimi-k2-0905-preview']) },
      { id: 'p2', name: 'Anthropic 官方', baseUrl: '', endpoint: 'https://api.anthropic.com', rev: 1, authMode: 'x-api-key', vendor: 'Anthropic 官方', hasKey: true, keyHint: 'sk-an…a01b', fetchedAt: Date.now() - 86400e3, error: '',
        models: mk(['claude-opus-4-1-20250805', 'claude-sonnet-4-5-20250929', 'claude-haiku-4-5-20251001']) },
      { id: 'p3', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/anthropic', endpoint: 'https://api.deepseek.com/anthropic', rev: 1, authMode: 'x-api-key', vendor: 'DeepSeek 官方', hasKey: true, keyHint: 'sk-ds…77e0', fetchedAt: 0, error: 'HTTP 404：not found', models: [] }
    ],
    active: { providerId: 'p1', model: 'claude-sonnet-4-5-20250929' },
    fastModel: '', maxThinkingTokens: 0, contextWindow: 200000, permissionMode: 'default', defaultCwd: 'D:\\Workspace',
    gitBashPath: '', systemAppend: '你是 PRTS……', bootAnimation: !/noboot/.test(location.search), fx: 'full', score: 'lifeline', theme: /dark/.test(location.search) ? 'dark' : 'light', glass: (location.search.match(/glass=(solid|fluid|liquid)/) || [])[1] || 'fluid', hasKey: true,
    defaultSystemAppend: '你是 PRTS……'
  };
  // reqId -> { runId, resolve }；reply / stop 都要按 runId + reqId 精确处理
  const pending = new Map();
  const activeRuns = new Set();
  let reqSeq = 0;
  let demoRev = 0;

  async function stream(runId, text, idx) {
    if (cancelled.has(runId)) return;
    emit({ runId, type: 'sdk', msg: { type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_start', index: idx, content_block: { type: 'text', text: '' } } } });
    for (let i = 0; i < text.length; i += 3) {
      if (cancelled.has(runId)) return;
      emit({ runId, type: 'sdk', msg: { type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', index: idx, delta: { type: 'text_delta', text: text.slice(i, i + 3) } } } });
      await sleep(14, runId);
    }
  }
  function toolStart(runId, idx, id, name) {
    if (cancelled.has(runId)) return;
    emit({ runId, type: 'sdk', msg: { type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_start', index: idx, content_block: { type: 'tool_use', id, name, input: {} } } } });
  }
  function assistant(runId, content, ctx) {
    if (cancelled.has(runId)) return;
    emit({ runId, type: 'sdk', msg: { type: 'assistant', parent_tool_use_id: null, message: { content, usage: { input_tokens: 1200, cache_read_input_tokens: ctx, output_tokens: 300 } } } });
  }
  function toolResult(runId, id, text, isError) {
    if (cancelled.has(runId)) return;
    emit({ runId, type: 'sdk', msg: { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: text, is_error: !!isError }] } } });
  }
  function ask(runId, kind, toolName, input) {
    const reqId = ++reqSeq;
    return new Promise((resolve) => {
      if (cancelled.has(runId)) { resolve({ decision: 'deny' }); return; }
      pending.set(reqId, { runId, resolve });
      emit({ runId, type: 'request', reqId, kind, toolName, input });
    });
  }
  function cancelRun(runId) {
    cancelled.add(runId);
    activeRuns.delete(runId);
    for (const e of [...timers]) {
      if (e.runId === runId) { clearTimeout(e.t); timers.delete(e); e.resolve(); }
    }
    for (const [reqId, p] of [...pending]) {
      if (p.runId === runId) {
        pending.delete(reqId);
        emit({ runId, type: 'request-cancel', reqId });
        try { p.resolve({ decision: 'deny' }); } catch { /* ignore */ }
      }
    }
    return true;
  }

  async function run(p) {
    const { runId } = p;
    cancelled.delete(runId);
    activeRuns.add(runId);
    try {
      await sleep(300, runId);
      if (cancelled.has(runId)) return;
      emit({ runId, type: 'stderr', text: '[PRTS] 内核运行时：演示模式\n' });
      emit({ runId, type: 'sdk', msg: { type: 'system', subtype: 'init', session_id: 'demo-' + runId, model: 'claude-opus-4-1', tools: ['Bash', 'Read'], cwd: p.cwd } });
      await sleep(400, runId);
      if (cancelled.has(runId)) return;
      emit({ runId, type: 'sdk', msg: { type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start' } } });
      await stream(runId, '收到，博士。我先确认部署区域内的情况，再制定行动方案。', 0);
      if (cancelled.has(runId)) return;
      const todos = [
        { content: '盘点部署区域内的文件', activeForm: '正在盘点部署区域内的文件', status: 'in_progress' },
        { content: '按类型制定归档方案', activeForm: '正在制定归档方案', status: 'pending' },
        { content: '执行归档并汇报结果', activeForm: '正在执行归档', status: 'pending' }
      ];
      toolStart(runId, 1, 't1', 'TodoWrite');
      toolStart(runId, 2, 't2', 'Bash');
      assistant(runId, [
        { type: 'text', text: '' },
        { type: 'tool_use', id: 't1', name: 'TodoWrite', input: { todos } },
        { type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'ls -la --group-directories-first', description: '列出部署区域内容' } }
      ], 18400);
      toolResult(runId, 't1', 'Todos have been modified successfully.');
      await sleep(600, runId);
      if (cancelled.has(runId)) return;
      toolResult(runId, 't2', 'total 48\ndrwxr-xr-x  report_q3.docx\n-rw-r--r--  IMG_0412.jpg\n-rw-r--r--  IMG_0413.jpg\n-rw-r--r--  notes.md\n-rw-r--r--  budget.xlsx');
      await sleep(300, runId);
      if (cancelled.has(runId)) return;

      emit({ runId, type: 'sdk', msg: { type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start' } } });
      await stream(runId, '共发现 5 个文件。接下来建立分类目录并移动文件，此操作需要你的批准。', 0);
      if (cancelled.has(runId)) return;
      toolStart(runId, 1, 't3', 'Bash');
      const cmd = 'mkdir -p 文档 图片 && mv *.docx *.md *.xlsx 文档/ && mv *.jpg 图片/';
      assistant(runId, [{ type: 'text', text: '' }, { type: 'tool_use', id: 't3', name: 'Bash', input: { command: cmd, description: '创建分类目录并归档' } }], 21900);
      const r = await ask(runId, 'permission', 'Bash', { command: cmd, description: '创建分类目录并归档' });
      if (cancelled.has(runId)) return;
      if (r.decision === 'deny') {
        toolResult(runId, 't3', '博士驳回了该操作申请。', true);
        emit({ runId, type: 'sdk', msg: { type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start' } } });
        await stream(runId, '明白，归档操作已取消，部署区域保持原状。', 0);
        if (cancelled.has(runId)) return;
        assistant(runId, [], 22600);
      } else {
        await sleep(500, runId);
        if (cancelled.has(runId)) return;
        toolResult(runId, 't3', '');
        todos.forEach((t) => (t.status = 'completed'));
        toolStart(runId, 9, 't4', 'TodoWrite');
        assistant(runId, [{ type: 'tool_use', id: 't4', name: 'TodoWrite', input: { todos } }], 23800);
        toolResult(runId, 't4', 'ok');
        emit({ runId, type: 'sdk', msg: { type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start' } } });
        await stream(runId, [
          '归档完成，博士。结果如下：',
          '',
          '| 目录 | 文件 | 数量 |',
          '|---|---|---|',
          '| `文档/` | report_q3.docx, notes.md, budget.xlsx | 3 |',
          '| `图片/` | IMG_0412.jpg, IMG_0413.jpg | 2 |',
          '',
          '如需按日期进一步细分，可以用下面的命令：',
          '',
          '```bash',
          '# 按修改月份归档图片',
          'for f in 图片/*.jpg; do d=$(date -r "$f" +%Y-%m); mkdir -p "图片/$d"; mv "$f" "图片/$d/"; done',
          '```'
        ].join('\n'), 0);
        if (cancelled.has(runId)) return;
        assistant(runId, [], 25100);
      }
      if (cancelled.has(runId)) return;
      emit({ runId, type: 'sdk', msg: { type: 'result', subtype: 'success', is_error: false, duration_ms: 8421, num_turns: 1, usage: { input_tokens: 4100, cache_read_input_tokens: 61000, cache_creation_input_tokens: 2400, output_tokens: 1180 }, modelUsage: { 'claude-sonnet-4-5-20250929': { input_tokens: 4100, cache_read_input_tokens: 61000, cache_creation_input_tokens: 2400, output_tokens: 1180 } } } });
      emit({ runId, type: 'done' });
    } catch (e) {
      if (!cancelled.has(runId)) {
        emit({ runId, type: 'error', message: String((e && e.message) || e) });
        emit({ runId, type: 'done', failed: true });
      }
    } finally {
      activeRuns.delete(runId);
    }
  }

  window.prts = {
    isDemo: true,
    win: { minimize() {}, toggleMax() {}, close() {}, flash() {}, onState() {} },
    // 演示模式没有主进程：收进托盘 / 退出都只提示一句，别让按钮看着像坏了
    app: {
      openSounds: async () => '',
      info: async () => ({ version: 'demo', documents: 'D:\\Documents', home: 'C:\\Users\\Doctor' }),
      quit: () => alert('演示模式：这里会完全退出 PRTS'),
      hideToTray: () => alert('演示模式：这里会把窗口收进托盘，作战继续在后台跑'),
      reportRuns: async () => 0,
      policy: async () => ({ closeAction: 'ask' }),
      onPolicy() {},
      onToast() {}
    },
    zones: {
      onHealed() {},
      onSuggested() {},
      background: async () => ({ done: true, count: 0 }),
      suggest: async () => [],
      confirm: async () => ({ ok: false, error: '演示模式不支持目录迁移', applied: [], skipped: [] })
    },
    config: {
      get: async () => config,
      set: async (p) => { config = { ...config, ...p }; return config; }
    },
    update: {
      // 演示模式保持离线：不检查更新、不打开浏览器
      check: async () => ({ ok: false, error: '演示模式离线，不检查更新' }),
      open: async () => ({ ok: false, error: '演示模式不打开浏览器' }),
      onAvailable() {}
    },
    providers: {
      save: async (d) => {
        d = d || {};
        if (d.baseUrl !== undefined) {
          const raw = String(d.baseUrl || '').trim();
          if (raw) {
            try {
              const u = new URL(raw);
              if (u.protocol !== 'http:' && u.protocol !== 'https:') return { error: '服务地址仅支持 http:// 或 https://', config };
            } catch { return { error: '服务地址格式不正确，需要 http:// 或 https:// 开头', config }; }
          }
        }
        if (d.id) {
          const old = config.providers.find((x) => x.id === d.id);
          if (old && d.baseUrl !== undefined && normBase(old.baseUrl) !== normBase(d.baseUrl) && !(d.apiKey && d.apiKey.trim()) && d.confirmRebind !== true) {
            return { id: old.id, config, needsConfirm: true, addressChanged: true };
          }
        }
        let p = d.id && config.providers.find((x) => x.id === d.id);
        const oldBase = p ? p.baseUrl : '';
        if (!p) { p = { id: 'p' + Date.now(), models: [], vendor: '', error: '', fetchedAt: 0, rev: 0 }; config.providers.push(p); }
        const base = d.baseUrl === undefined ? p.baseUrl : String(d.baseUrl || '').trim();
        const changed = normBase(oldBase) !== normBase(base);
        if (changed) { p.models = []; p.fetchedAt = 0; }
        if (d.name !== undefined) p.name = String(d.name).trim() || (base ? (() => { try { return new URL(base).host; } catch { return 'Anthropic 官方'; } })() : 'Anthropic 官方');
        p.baseUrl = base;
        p.endpoint = normBase(base);
        if (d.authMode) p.authMode = d.authMode;
        p.hasKey = d.apiKey && d.apiKey.trim() ? true : (changed && d.confirmRebind !== true ? false : !!p.hasKey);
        if (d.apiKey && d.apiKey.trim()) p.keyHint = d.apiKey.trim().slice(0, 6) + '…' + d.apiKey.trim().slice(-4);
        p.rev = (Number(p.rev) || 0) + 1;
        if (!config.active && config.providers.length) config.active = { providerId: p.id, model: '' };
        return { id: p.id, config };
      },
      remove: async (id) => {
        config.providers = config.providers.filter((p) => p.id !== id);
        if (config.active && config.active.providerId === id) config.active = null;
        return config;
      },
      detect: async (id) => {
        const p = config.providers.find((x) => x.id === id);
        if (!p) return { ok: false, error: '链路已被删除', config };
        const rev = p.rev;
        await sleep(900);
        if (!config.providers.includes(p) || p.rev !== rev) return { ok: false, stale: true, error: '链路配置已修改，本次侦测结果已丢弃', config };
        p.vendor = p.vendor || '兼容服务';
        p.models = p.models.length ? p.models : mk(['claude-sonnet-4-5', 'deepseek-chat']);
        p.error = ''; p.fetchedAt = Date.now(); p.rev = (Number(p.rev) || 0) + 1;
        return { ok: true, vendor: p.vendor, models: p.models, config };
      },
      addModel: async (id, model) => {
        const p = config.providers.find((x) => x.id === id);
        if (p && !p.models.some((m) => m.id === model)) { p.models.push({ id: model, display: P.pretty(model), family: P.family(model).key, manual: true }); p.rev = (Number(p.rev) || 0) + 1; }
        return config;
      },
      removeModel: async (id, model) => {
        const p = config.providers.find((x) => x.id === id);
        if (p) { p.models = p.models.filter((m) => m.id !== model); p.rev = (Number(p.rev) || 0) + 1; }
        return config;
      },
      test: async () => ({ ok: true, status: 200, ms: 500, body: '' })
    },
    fs: {
      pickFolder: async () => 'D:\\Workspace',
      pickFiles: async () => ['D:\\Workspace\\notes.md'],
      openPath: async () => '',
      fileMenu: async () => false,
      dirsExist: async (list) => list.map((p) => !/old/i.test(p)),
      saveAttachment: async (name) => 'D:\\Workspace\\' + name,
      thumb: async () => '',
      pathForFile: (f) => f.name
    },
    memory: {
      info: async () => ({ dir: 'C:\\Users\\Doctor\\AppData\\Roaming\\PRTS Terminal\\memory', files: [
        { file: 'feedback_language.md', name: 'feedback_language', description: '所有回复用简体中文' },
        { file: 'project_math_analysis_hw.md', name: 'project_math_analysis_hw', description: '数分I 作业：精简解答、按日期分节' }
      ] }),
      open: async () => ''
    },
    sessions: {
      list: async () => [...sessions.values()].map((s) => ({ id: s.id, code: s.code, title: s.title, cwd: s.cwd, updatedAt: s.updatedAt, createdAt: s.createdAt })),
      load: async (id) => sessions.get(id) || null,
      // 按桌面端契约接收序列化文本：解析出 ID 与对象；空 ID / 非法文本直接拒绝
      save: async (s, opts) => {
        let obj = s;
        if (typeof s === 'string') {
          try { obj = JSON.parse(s); } catch { return { ok: false, error: 'invalid json' }; }
        }
        if (!obj || typeof obj.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(obj.id)) return { ok: false, error: 'invalid id' };
        if (opts && opts.baseRev) {
          const cur = sessions.get(obj.id);
          const curRev = cur && (cur.__rev || '');
          if (curRev && curRev !== opts.baseRev) return { ok: false, conflict: true, rev: curRev };
        }
        const rev = 'demo-' + (++demoRev);
        sessions.set(obj.id, obj);
        const internal = sessions.get(obj.id);
        if (internal && typeof internal === 'object') Object.defineProperty(internal, '__rev', { value: rev, enumerable: false, configurable: true, writable: true });
        return { ok: true, rev };
      },
      // 演示模式统一让渲染层走全量保存（不维护主进程侧缓存）
      savePatch: async () => ({ ok: false, needFull: true }),
      remove: async (id) => { sessions.delete(id); return true; }
    },
    agent: {
      start: async (p) => {
        const sel = p && p.model;
        if (sel && sel.providerId) {
          const prov = config.providers.find((x) => x.id === sel.providerId);
          if (!prov) return { ok: false, code: 'PROVIDER_MISSING', error: '所选 API 链路已不存在（可能已被删除），请重新选择模型后再发送' };
          if (sel.endpoint && prov.endpoint && sel.endpoint !== prov.endpoint) return { ok: false, code: 'ENDPOINT_CHANGED', error: '该作战绑定的服务地址已变更，请重新选择模型后再发送' };
          if (!prov.hasKey) return { ok: false, code: 'NO_KEY', error: '该链路未配置可用的 API Key，请在终端设置中重新填写' };
          run(p);
          return { ok: true, route: { providerId: prov.id, endpoint: prov.endpoint || normBase(prov.baseUrl), model: sel.model || '' } };
        }
        const prov = config.providers.find((x) => x.id === (config.active && config.active.providerId)) || config.providers.find((x) => x.hasKey);
        if (!prov) return { ok: false, code: 'NO_PROVIDER', error: '尚未配置 API 链路' };
        run(p);
        return { ok: true, route: { providerId: prov.id, endpoint: prov.endpoint || normBase(prov.baseUrl), model: (config.active && config.active.model) || '' } };
      },
      stop: async (runId) => {
        cancelRun(runId);
        emit({ runId, type: 'done', aborted: true });
        return true;
      },
      reply: async (runId, reqId, result) => {
        const entry = pending.get(reqId);
        if (!entry || entry.runId !== runId) return false;
        pending.delete(reqId);
        entry.resolve(result || { decision: 'deny' });
        return true;
      },
      onEvent: (cb) => listeners.push(cb)
    }
  };

  // 预置两条历史作战，便于预览侧栏
  const t = Date.now();
  [['1024-K3', '把项目的测试用例跑一遍', t - 86400000 * 2], ['1025-R7', '搜索本周的 AI 新闻，整理成中文简报', t - 86400000]].forEach(([code, title, ts], i) => {
    sessions.set('h' + i, { id: 'h' + i, code, title, cwd: 'D:\\Workspace', sdkSessionId: 'x', createdAt: ts, updatedAt: ts,
      usage: i === 0
        ? { in: 52000, out: 3100, turns: 6, context: 41000, ctxIn: 41000, ctxCacheRead: 33000, ctxCacheCreate: 4000, cacheRead: 33000, cacheCreate: 9000, cacheTracked: 1 }
        : { in: 9200, out: 640, turns: 1, context: 9200, ctxIn: 9200, ctxCacheRead: 0, ctxCacheCreate: 7000, cacheRead: 0, cacheCreate: 7000, cacheTracked: 1 },
      todos: i === 0 ? [{ content: '跑通 autograder', status: 'completed' }, { content: '整理失败用例', status: 'in_progress', activeForm: '正在整理失败用例' }, { content: '把结论写进 README', status: 'pending' }] : [],
      permMode: 'default',
      items: [{ kind: 'user', text: title, files: [], ts }, { kind: 'ai', ts, blocks: [{ type: 'text', text: '作战记录已归档。' }], result: { ms: 12000, turns: 6 } }] });
  });

  // 第三条模拟 3.2.0 之前的老存档：没有 ctxIn / 缓存字段
  sessions.set('h2', { id: 'h2', code: '1023-L1', title: '旧作战（没有上下文记录）', cwd: 'D:\\Workspace',
    sdkSessionId: 'x', createdAt: t - 86400000 * 5, updatedAt: t - 86400000 * 5,
    usage: { in: 86000, out: 4200, turns: 9, context: 0 }, todos: [], permMode: 'default',
    items: [{ kind: 'user', text: '旧作战', files: [], ts: t - 86400000 * 5 }, { kind: 'ai', ts: t - 86400000 * 5, blocks: [{ type: 'text', text: '旧记录。' }], result: { ms: 9000, turns: 9 } }] });
})();
