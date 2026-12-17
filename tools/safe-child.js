// 测试子进程安全回收工具（随源码更新分发，不加载到正式应用）。
//
// 规则（见 PRTS-断线与正文丢失排查-20261217.md 第 1 节）：
// - 每轮测试使用独立临时配置目录（runDir / userDataDir），记录启动时间与入口脚本；
// - 只回收自己通过 child_process.spawn 创建、且仍持有 ChildProcess 句柄的子进程；
// - 优先等待测试窗口自行退出；超时后重新核对身份（PID + 启动时间 + 命令行中的入口脚本/临时目录），
//   全部吻合才 child.kill() 自己的句柄；无法确认归属就保留并报告；
// - 绝不按进程名、内存、列表顺序或上一次运行的 PID 结束进程，也不调用 taskkill/Stop-Process。
'use strict';
const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

function mkRunDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix || 'prts-safe-'));
}
function normPath(s) {
  return String(s == null ? '' : s).toLowerCase().replace(/\//g, '\\');
}
function psQuote(s) {
  return String(s).replace(/'/g, "''");
}
function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
}
async function waitForExit(exit, ms) {
  let timer;
  try {
    return await Promise.race([exit, new Promise((resolve) => {
      timer = setTimeout(() => resolve({ kind: 'timeout' }), ms);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

// 只读查询单个 PID 的创建时间与命令行（PowerShell CIM，不修改/不结束任何进程）
function describeProcess(pid) {
  return new Promise((resolve) => {
    const n = Number(pid);
    if (!Number.isInteger(n) || n <= 0) { resolve(null); return; }
    const script = [
      "$ErrorActionPreference='SilentlyContinue'",
      "$p = Get-CimInstance Win32_Process -Filter 'ProcessId = " + n + "'",
      "if ($null -eq $p) { Write-Output 'null' } else {",
      "$o = [ordered]@{ pid = [int]$p.ProcessId; parent = [int]$p.ParentProcessId; name = [string]$p.Name; creationMs = [long]([DateTimeOffset]$p.CreationDate).ToUnixTimeMilliseconds(); commandLine = [string]$p.CommandLine }",
      "$o | ConvertTo-Json -Compress }"
    ].join('; ');
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 8000, maxBuffer: 1024 * 1024 },
      (err, stdout) => {
        if (err) { resolve(null); return; }
        const txt = String(stdout || '').trim();
        if (!txt || txt === 'null') { resolve(null); return; }
        try {
          const o = JSON.parse(txt);
          if (!o || typeof o !== 'object') { resolve(null); return; }
          resolve({
            pid: Number(o.pid),
            parent: Number(o.parent),
            name: String(o.name || ''),
            creationMs: Number(o.creationMs),
            commandLine: String(o.commandLine || '')
          });
        } catch (_) { resolve(null); }
      });
  });
}

// 只读列出命令行包含 marker 的进程（用于报告残留，绝不用于结束进程）
function listProcessesMatching(marker) {
  return new Promise((resolve) => {
    // 只读查询；用单引号字符串把 marker 当字面量传给 IndexOf，避免注入
    const safeScript = [
      "$ErrorActionPreference='SilentlyContinue'",
      "$m = '" + psQuote(marker) + "'",
      "$ms = @(Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine.IndexOf($m, [System.StringComparison]::OrdinalIgnoreCase) -ge 0 })",
      "$out = @(); foreach ($p in $ms) { $out += [ordered]@{ pid = [int]$p.ProcessId; parent = [int]$p.ParentProcessId; name = [string]$p.Name; creationMs = [long]([DateTimeOffset]$p.CreationDate).ToUnixTimeMilliseconds() } }",
      "$out | ConvertTo-Json -Compress"
    ].join('; ');
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', safeScript],
      { windowsHide: true, timeout: 8000, maxBuffer: 1024 * 1024 },
      (err, stdout) => {
        if (err) { resolve([]); return; }
        const txt = String(stdout || '').trim();
        if (!txt) { resolve([]); return; }
        try {
          const o = JSON.parse(txt);
          const arr = Array.isArray(o) ? o : (o ? [o] : []);
          resolve(arr.map((x) => ({ pid: Number(x.pid), parent: Number(x.parent), name: String(x.name || ''), creationMs: Number(x.creationMs) })));
        } catch (_) { resolve([]); }
      });
  });
}

// 超时后核对：必须是同一个 ChildProcess 句柄、同一 PID、启动时间吻合、命令行含入口脚本与独立临时目录
async function verifyOwnership(record, child, opts) {
  opts = opts || {};
  if (!record || !child || typeof child.kill !== 'function') return { ok: false, reason: 'no-handle' };
  if (child.exitCode !== null || child.signalCode !== null) return { ok: false, reason: 'already-exited' };
  if (!Number.isInteger(child.pid) || child.pid !== record.pid) return { ok: false, reason: 'handle-pid-mismatch' };
  if (!record.entryScript || !record.runDir) return { ok: false, reason: 'marker-missing' };
  const info = opts.info || (opts.describe ? await opts.describe(record.pid) : await describeProcess(record.pid));
  if (!info) return { ok: false, reason: 'process-not-found' };
  if (Number(info.pid) !== Number(record.pid)) return { ok: false, reason: 'pid-mismatch' };
  const created = Number(info.creationMs);
  const start = Number(record.startedAt);
  if (!Number.isFinite(created) || !Number.isFinite(start) || created < start - 2000 || created > start + 15000) {
    return { ok: false, reason: 'start-time-mismatch', createdMs: created, startedAt: start };
  }
  const cmdN = normPath(info.commandLine);
  const markers = [];
  if (record.entryScript) markers.push(record.entryScript);
  if (record.runDir) markers.push(record.runDir);
  if (opts.extraMarkers) for (const m of opts.extraMarkers) markers.push(m);
  for (const marker of markers) {
    const needle = normPath(marker);
    if (!needle) continue;
    if (!cmdN.includes(needle)) return { ok: false, reason: 'marker-missing', marker: String(marker) };
  }
  return {
    ok: true,
    reason: 'verified',
    info: {
      pid: Number(info.pid),
      name: String(info.name || ''),
      creationMs: created,
      commandLine: String(info.commandLine || '').slice(0, 600)
    }
  };
}

function writeRecord(record) {
  try {
    record.recordPath = record.recordPath || path.join(record.runDir, 'run-record.json');
    fs.writeFileSync(record.recordPath, JSON.stringify(record, null, 2));
  } catch (_) { /* 记录写失败不影响主流程，结果仍在返回值里 */ }
}

// 启动并托管一个测试子进程。
// opts: { cmd, args, cwd, env, entryScript, runDir, userDataDir, timeoutMs, killWaitMs, waitAfterKeepMs, verify, describe, extraMarkers, windowsHide }
async function runOwned(opts) {
  opts = opts || {};
  if (!opts.cmd) throw new Error('runOwned: cmd required');
  const args = Array.isArray(opts.args) ? opts.args.slice() : [];
  const runDir = opts.runDir || mkRunDir('prts-safe-');
  fs.mkdirSync(runDir, { recursive: true });
  const token = opts.runId || crypto.randomBytes(8).toString('hex');
  const startedAt = Date.now();
  const entryScript = opts.entryScript ? path.resolve(opts.entryScript) : '';
  const child = spawn(opts.cmd, args, {
    cwd: opts.cwd || process.cwd(),
    env: Object.assign({}, process.env, opts.env || {}, { PRTS_SAFE_RUN_ID: token, PRTS_SAFE_RUN_DIR: runDir }),
    windowsHide: opts.windowsHide === undefined ? false : !!opts.windowsHide,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const record = {
    runId: token,
    lane: opts.lane || 'default',
    pid: Number.isInteger(child.pid) ? child.pid : null,
    startedAt,
    startedAtIso: new Date(startedAt).toISOString(),
    entryScript,
    cmd: opts.cmd,
    args,
    cwd: opts.cwd || process.cwd(),
    runDir,
    userDataDir: opts.userDataDir || runDir,
    timeoutMs: Number(opts.timeoutMs || 15000),
    recordPath: path.join(runDir, 'run-record.json'),
    exitCode: null,
    signal: null,
    exited: false,
    timedOut: false,
    action: null,
    verified: null,
    keptReason: null,
    spawnError: null,
    killError: null,
    leftovers: [],
    stdoutBytes: 0,
    stderrBytes: 0
  };
  writeRecord(record);
  let outBuf = '', errBuf = '';
  const logCap = 64 * 1024;
  if (child.stdout) child.stdout.on('data', (d) => {
    record.stdoutBytes += d.length;
    const s = String(d);
    if (outBuf.length < logCap) outBuf += s.slice(0, logCap - outBuf.length);
  });
  if (child.stderr) child.stderr.on('data', (d) => {
    record.stderrBytes += d.length;
    const s = String(d);
    if (errBuf.length < logCap) errBuf += s.slice(0, logCap - errBuf.length);
  });

  let exitedFlag = false;
  const exitPromise = new Promise((resolve) => {
    child.once('exit', (code, signal) => {
      exitedFlag = true;
      record.exitCode = code;
      record.signal = signal;
      record.exited = true;
      resolve({ kind: 'exit', code, signal });
    });
    child.once('error', (err) => {
      if (exitedFlag) return;
      record.spawnError = String((err && err.message) || err);
      resolve({ kind: 'error', error: record.spawnError });
    });
  });

  async function finalize() {
    await delay(opts.leftoverDelayMs == null ? 250 : opts.leftoverDelayMs);
    if (record.exited) {
      // 仅报告带本轮独立临时目录的残留进程，不结束它们
      try { record.leftovers = await (opts.listLeftovers || listProcessesMatching)(runDir); } catch (_) { record.leftovers = []; }
    }
    if (outBuf || errBuf) {
      try {
        fs.writeFileSync(path.join(runDir, 'stdout.log'), outBuf);
        fs.writeFileSync(path.join(runDir, 'stderr.log'), errBuf);
      } catch (_) { /* ignore */ }
    }
    record.finishedAt = Date.now();
    record.finishedAtIso = new Date(record.finishedAt).toISOString();
    writeRecord(record);
    return record;
  }

  const waitRes = await waitForExit(exitPromise, record.timeoutMs);
  if (waitRes.kind === 'exit' || waitRes.kind === 'error') {
    record.action = waitRes.kind === 'error' ? 'spawn-error' : 'self-exit';
    await finalize();
    return { record, child };
  }

  record.timedOut = true;
  // 退出超时后再次核对身份；核对失败绝不结束进程，只保留并报告
  let ver;
  try {
    if (typeof opts.verify === 'function') ver = await opts.verify(record, child);
    else ver = await verifyOwnership(record, child, opts);
  } catch (e) {
    ver = { ok: false, reason: 'verify-error: ' + String((e && e.message) || e) };
  }
  record.verified = ver;
  if (!ver || !ver.ok) {
    record.action = 'kept-unverified';
    record.keptReason = (ver && ver.reason) || 'verify-failed';
    if (opts.waitAfterKeepMs > 0) {
      const again = await waitForExit(exitPromise, opts.waitAfterKeepMs);
      if (again.kind === 'exit') record.action = 'kept-unverified-then-exited';
    }
    await finalize();
    return { record, child };
  }

  // 身份确认：只结束自己持有句柄的这个子进程
  if (exitedFlag || child.exitCode !== null || child.signalCode !== null) {
    record.action = 'self-exit';
    await finalize();
    return { record, child };
  }
  try { child.kill('SIGTERM'); } catch (e) { record.killError = String((e && e.message) || e); }
  const killed = await waitForExit(exitPromise, Number(opts.killWaitMs || 5000));
  record.action = killed.kind === 'exit' ? 'killed-own' : 'kill-timeout';
  await finalize();
  return { record, child };
}

module.exports = {
  mkRunDir,
  describeProcess,
  listProcessesMatching,
  verifyOwnership,
  runOwned,
  writeRecord
};
