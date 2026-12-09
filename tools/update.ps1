# PRTS Terminal 更新器：由 update.bat / rollback.bat 调用
param([string]$Zip = '', [switch]$Rollback, [switch]$Force, [string]$RootDir = '')
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
$Root = if ($RootDir) { $RootDir.TrimEnd('\') } else { (Split-Path -Parent $PSScriptRoot).TrimEnd('\') }

# 更新过程会整段替换 tools 目录，包括正在运行的这份 update.ps1。PowerShell 是
# 边读边执行的，文件被换掉之后尾部的「重启 PRTS」就读不到了 ——
# 表现是更新成功、但后面的步骤一声不响地没了。所以一开始先把自身复制到临时
# 目录，再从那里跑完整流程（-RootDir 把安装位置带过去）。
if (-not $RootDir) {
  try {
    Get-ChildItem -LiteralPath $env:TEMP -Filter 'prts-upd-*.ps1' -File -ErrorAction SilentlyContinue |
      Where-Object { $_.LastWriteTime -lt (Get-Date).AddHours(-2) } |
      Remove-Item -Force -ErrorAction SilentlyContinue
    $self = Join-Path $env:TEMP ('prts-upd-' + [guid]::NewGuid().ToString('N') + '.ps1')
    Copy-Item -LiteralPath $PSCommandPath -Destination $self -Force
    $a = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $self, '-RootDir', $Root)
    if ($Zip) { $a += @('-Zip', $Zip) }
    if ($Rollback) { $a += '-Rollback' }
    if ($Force) { $a += '-Force' }
    & powershell.exe @a
    $code = $LASTEXITCODE
    Remove-Item -LiteralPath $self -Force -ErrorAction SilentlyContinue
    exit $code
  } catch {
    # 临时目录不可写就只能原地跑：更新照常，尾部步骤的可靠性另说
  }
}
$Backup = Join-Path $Root 'backup'
$NpmFlag = Join-Path $Root '.needs-npm'
# 只有这些会被更新 / 备份 / 回滚；node_modules、backup 和用户的其他文件一律不碰
$Keep = @('src', 'renderer', 'tools', 'docs', 'package.json', 'README.md', '启动PRTS.bat', 'rollback.bat', 'PRTS-界面预览.html', 'VERSION', 'prts.ico', '.gitignore', '.gitattributes')
$Dirs = @('src', 'renderer', 'tools', 'docs')
$Utf8NoBom = New-Object Text.UTF8Encoding $false

function Say($t, $c = 'Gray') { Write-Host $t -ForegroundColor $c }
function Line { Say ('-' * 56) 'DarkGray' }
function Ver {
  $f = Join-Path $Root 'VERSION'
  if (Test-Path -LiteralPath $f) { $v = ([string](Get-Content -LiteralPath $f -Raw)).Trim([char]0xFEFF, ' ', "`r", "`n", "`t"); if ($v) { return $v } }
  return '1.0.0'
}
function VerNum($v) { try { return [version](([string]$v -replace '[^\d.]', '') + '.0.0' -replace '^(\d+\.\d+\.\d+).*', '$1') } catch { return [version]'0.0.0' } }
function DepsHash($dir) {
  $p = Join-Path $dir 'package.json'
  if (-not (Test-Path -LiteralPath $p)) { return '' }
  $j = Get-Content -LiteralPath $p -Raw -Encoding UTF8 | ConvertFrom-Json
  return (($j.dependencies | ConvertTo-Json -Compress) + '|' + ($j.devDependencies | ConvertTo-Json -Compress))
}
function IsAdmin {
  try {
    $id = [Security.Principal.WindowsIdentity]::GetCurrent()
    return (New-Object Security.Principal.WindowsPrincipal $id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  } catch { return $false }
}
# 查别的 electron 进程用得到的两件事：
#   ImagePath  —— CIM 在「对面是管理员、自己是普通用户」时拿不到 ExecutablePath
#                 （返回空串），于是 PrtsProcs 会把主进程漏掉，旧 PRTS 就杀不掉。
#                 QueryFullProcessImageName 专门为跨完整性级别读取设计，能拿到。
#   Elevation  —— 那个进程是不是「以管理员身份运行」的。
# 有了 Elevation 就不必「只要 PRTS 在跑就提权」：普通权限的 PRTS 普通双击就能更新，不弹 UAC。
if (-not ('PrtsProbe.Win' -as [type])) {
  try {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
namespace PrtsProbe {
  public static class Win {
    const uint QUERY_LIMITED = 0x1000;
    const uint TOKEN_QUERY = 0x0008;
    const uint TokenElevation = 20;

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool QueryFullProcessImageNameW(IntPtr h, uint flags, StringBuilder buf, ref uint size);
    [DllImport("advapi32.dll", SetLastError = true)]
    static extern bool OpenProcessToken(IntPtr proc, uint access, out IntPtr tok);
    [DllImport("advapi32.dll", SetLastError = true)]
    static extern bool GetTokenInformation(IntPtr tok, uint cls, out uint info, uint len, out uint ret);

    public static string ImagePath(int pid) {
      IntPtr h = OpenProcess(QUERY_LIMITED, false, pid);
      if (h == IntPtr.Zero) return "";
      try {
        uint size = 1024;
        StringBuilder sb = new StringBuilder(1024);
        if (!QueryFullProcessImageNameW(h, 0, sb, ref size)) return "";
        return sb.ToString();
      } finally { CloseHandle(h); }
    }

    // 1 = 管理员，0 = 普通权限，-1 = 读不到（调用方按「需要提权」处理）
    public static int Elevation(int pid) {
      IntPtr h = OpenProcess(QUERY_LIMITED, false, pid);
      if (h == IntPtr.Zero) return -1;
      IntPtr t = IntPtr.Zero;
      try {
        if (!OpenProcessToken(h, TOKEN_QUERY, out t)) return -1;
        uint info, ret;
        if (!GetTokenInformation(t, TokenElevation, out info, 4, out ret)) return -1;
        return info != 0 ? 1 : 0;
      } finally {
        if (t != IntPtr.Zero) CloseHandle(t);
        CloseHandle(h);
      }
    }
  }
}
'@ -ErrorAction Stop
  } catch { }
}
function NeedElevation {
  if (IsAdmin) { return $false }
  foreach ($p in @(PrtsProcs)) {
    $e = -1
    try { $e = [PrtsProbe.Win]::Elevation([int]$p.ProcessId) } catch { $e = -1 }
    if ($e -ne 0) { return $true }   # 管理员进程 / 读不到 → 提权更稳
  }
  return $false
}
# 本目录下正在跑的 PRTS 进程。必须用 CIM 取路径：Get-Process 的 .Path 在
# 「PRTS 是以管理员身份启动的、update.bat 只是普通双击」时会直接抛 Access denied，
# 于是以前这里一个都匹配不到 —— 老进程悄悄活着，新 main.js 永远不生效，
# 表现就是「更新完什么都没变」。
# CIM 的 ExecutablePath / CommandLine 在跨完整性级别时同样可能是空的（管理员进程
# 对普通权限的查询只回 PID），所以空的时候再用 QueryFullProcessImageName 补一次。
function PrtsProcs {
  $prefix = $Root + ''
  Get-CimInstance Win32_Process -Filter "Name='electron.exe'" -ErrorAction SilentlyContinue | Where-Object {
    $exe = [string]$_.ExecutablePath
    if (-not $exe) { try { $exe = [string][PrtsProbe.Win]::ImagePath([int]$_.ProcessId) } catch { $exe = '' } }
    if ($exe) { return $exe.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) }
    $cl = [string]$_.CommandLine
    return ($cl -and $cl.IndexOf($prefix, [StringComparison]::OrdinalIgnoreCase) -ge 0)
  }
}
function StopPrts {
  $procs = @(PrtsProcs)
  if (-not $procs.Count) { return $true }
  Say '> 正在关闭运行中的 PRTS……' 'Yellow'
  foreach ($p in $procs) {
    try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop }
    catch { try { & taskkill.exe /F /T /PID $p.ProcessId 2>$null | Out-Null } catch {} }
  }
  Start-Sleep -Milliseconds 1500
  return (-not @(PrtsProcs).Count)
}
function ElevateSelf {
  $argList = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $PSCommandPath, '-RootDir', $Root)
  if ($Zip) { $argList += @('-Zip', $Zip) }
  if ($Rollback) { $argList += '-Rollback' }
  if ($Force) { $argList += '-Force' }
  try { Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList $argList | Out-Null; return $true } catch { return $false }
}
function Snapshot($tag) {
  $dst = Join-Path $Backup ((Get-Date -Format 'yyyyMMdd-HHmmss') + '_' + $tag)
  New-Item -ItemType Directory -Force -Path $dst | Out-Null
  foreach ($k in $Keep + @('update.bat')) {
    $s = Join-Path $Root $k
    if (Test-Path -LiteralPath $s) { Copy-Item -LiteralPath $s -Destination $dst -Recurse -Force }
  }
  Get-ChildItem -LiteralPath $Backup -Directory | Where-Object { $_.Name -ne 'applied' } | Sort-Object Name -Descending | Select-Object -Skip 5 | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
  return $dst
}
# 用快照内容整体替换受管文件：快照里没有的受管项会被删除（例如 VERSION）
function RestoreFrom($snap) {
  foreach ($k in $Keep) {
    $d = Join-Path $Root $k
    $s = Join-Path $snap $k
    if (Test-Path -LiteralPath $d) { Remove-Item -LiteralPath $d -Recurse -Force }
    if (Test-Path -LiteralPath $s) { Copy-Item -LiteralPath $s -Destination $Root -Recurse -Force }
  }
}
function NpmInstall {
  Say '> 正在执行 npm install（国内镜像，可能需要几分钟）……' 'Yellow'
  [IO.File]::WriteAllText($NpmFlag, 'pending', $Utf8NoBom)
  $env:ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/'
  Push-Location -LiteralPath $Root
  try {
    & npm.cmd install --registry=https://registry.npmmirror.com
    if ($LASTEXITCODE -ne 0) { throw "npm install 失败（退出码 $LASTEXITCODE）。检查网络后再双击 update.bat，会自动重试安装。" }
  } finally { Pop-Location }
  Remove-Item -LiteralPath $NpmFlag -Force -ErrorAction SilentlyContinue
}
# 博士双击的是这几个快捷方式（.bat 自己没法带图标，只能靠 .lnk）。
# 每次更新后重建一遍：路径、图标都跟着 $Root 走，换盘符也不会失效。
function MakeShortcuts {
  $ico = Join-Path $Root 'prts.ico'
  $el  = Join-Path $Root 'node_modules\electron\dist\electron.exe'
  $shell = New-Object -ComObject WScript.Shell
  $defs = @()
  if (Test-Path -LiteralPath $el) {
    $defs += ,@{ Name = '启动 PRTS'; Target = $el; Args = '.'; Desc = 'PRTS 终端服务' }
  }
  foreach ($b in @(@{ F = 'update.bat'; N = '更新 PRTS'; D = '安装安装目录里的 prts-update-*.zip' },
                   @{ F = 'rollback.bat'; N = '回滚 PRTS 版本'; D = '回到更新前的上一个版本' })) {
    $t = Join-Path $Root $b.F
    if (Test-Path -LiteralPath $t) { $defs += ,@{ Name = $b.N; Target = $t; Args = ''; Desc = $b.D } }
  }
  foreach ($d in $defs) {
    try {
      $lnkPath = Join-Path $Root ($d.Name + '.lnk')
      $lnk = $shell.CreateShortcut($lnkPath)
      $lnk.TargetPath = $d.Target
      if ($d.Args) { $lnk.Arguments = $d.Args }
      $lnk.WorkingDirectory = $Root
      $lnk.Description = $d.Desc
      if (Test-Path -LiteralPath $ico) { $lnk.IconLocation = $ico + ',0' }
      $lnk.Save()
    } catch { }
  }
  # 三个 .bat 藏起来：双击走快捷方式，文件本身不需要露在文件夹里
  foreach ($f in @('启动PRTS.bat', 'update.bat', 'rollback.bat')) {
    $t = Join-Path $Root $f
    if (Test-Path -LiteralPath $t) { try { & attrib.exe +h $t 2>$null | Out-Null } catch { } }
  }
  # 换了 prts.ico 之后，资源管理器 / 任务栏还会拿缓存里的旧图显示，
  # 表现就是「更新完图标没变」。ie4uinit 会让它重读一遍（Win10/11 都在 System32）。
  try {
    $ie4 = Join-Path $env:SystemRoot 'System32\ie4uinit.exe'
    if (Test-Path -LiteralPath $ie4) { Start-Process -FilePath $ie4 -ArgumentList '-show' -WindowStyle Hidden -ErrorAction SilentlyContinue }
  } catch { }
}
function StartPrts {
  $b = Join-Path $Root '启动PRTS.bat'
  if (-not (Test-Path -LiteralPath $b)) { Say '找不到 启动PRTS.bat，请手动启动。' 'Yellow'; return }
  # 更新器为了杀掉旧 PRTS 常常是提权跑的，直接 Start-Process 会把这份管理员权限
  # 遗传给新起的 PRTS。症状很隐蔽：Windows 的 UIPI 不允许普通权限的资源管理器把
  # 文件拖进管理员窗口，页面连 dragenter 都收不到 —— 表现就是「更新完拖不进文件了」。
  # 交给 explorer.exe 代跑（等于在资源管理器里双击），新进程就是普通权限。
  $ok = $false
  try { Start-Process -FilePath (Join-Path $env:SystemRoot 'explorer.exe') -ArgumentList ('"' + $b + '"'); $ok = $true } catch { }
  if (-not $ok) {
    try { Start-Process -FilePath $b -WorkingDirectory $Root } catch { Say ('请手动双击 启动PRTS.bat（' + $_.Exception.Message + '）') 'Yellow' }
  }
}

# ---------- GitHub：同步源码 + 发布 Release ----------
# 全部合并进 update.bat：一次双击 = 装机 + 推源码 + 发 Release。
# 走 REST API 而不是 git：这台机器上 git 自带的 libcurl 连 github.com:443 会 21 秒
# 超时，本机 SSH key 又属于另一个账号。两步都是附带的，失败不影响更新本身。
function Sync-GitHub([string]$Source = '', [string]$Version = '') {
  if (-not $Source) { $Source = $Root }
  if (-not $Version) { $Version = (Ver) }
  $sync = Join-Path $Source 'tools\github-sync.ps1'
  if (-not (Test-Path -LiteralPath $sync)) { return }
  if (-not (Test-Path -LiteralPath (Join-Path $env:APPDATA 'PRTS Terminal\github-token.dat'))) { return }
  Line
  Say '> 同步源码到 GitHub…' 'Cyan'
  try {
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $sync -Root $Source -Version $Version
  } catch {
    Say ('> GitHub 同步失败，不影响更新：' + $_.Exception.Message) 'Yellow'
  }
}
function Publish-Release([string]$Version = '') {
  if (-not $Version) { $Version = (Ver) }
  $pub = Join-Path $Root 'tools\publish-release.ps1'
  $exe = Join-Path $Root ('dist\PRTS-Terminal-Setup-' + $Version + '.exe')
  if (-not (Test-Path -LiteralPath $pub)) { return }
  if (-not (Test-Path -LiteralPath $exe)) {
    Say ('> dist 里没有 ' + $Version + ' 的安装包，跳过 Release 发布。') 'Yellow'
    return
  }
  if (-not (Test-Path -LiteralPath (Join-Path $env:APPDATA 'PRTS Terminal\github-token.dat'))) { return }
  Line
  Say '> 发布 Release…' 'Cyan'
  try {
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $pub
  } catch {
    Say ('> Release 发布失败，不影响更新：' + $_.Exception.Message) 'Yellow'
  }
}

Say ''
Say '  PRTS TERMINAL  //  UPDATE SEQUENCE' 'Yellow'
Line
Say ('  安装位置：' + $Root)
Say ('  当前版本：' + (Ver))
Line

MakeShortcuts

# PRTS 要是以管理员身份启动的，普通双击的 update.bat 既看不到它的路径、也杀不掉它。
# 先提权重跑自己，否则会出现「文件已换成新版、跑的还是旧进程」。
# 只在真的杀不掉时才提权：普通权限的 PRTS 普通双击就能更新，不弹 UAC。
if (NeedElevation) {
  Say '> PRTS 正在以管理员身份运行，需要提权才能关闭它。' 'Yellow'
  Say '  接下来会弹出一次 UAC 确认，点「是」即可继续。' 'Yellow'
  if (ElevateSelf) { exit 0 }
  Say '提权失败。请先完全退出 PRTS（托盘图标右键 → 退出），再运行 update.bat。' 'Red'
  exit 1
}

# 上次 npm install 没完成：先补装
if ((Test-Path -LiteralPath $NpmFlag) -and -not $Rollback) {
  Say '> 检测到上次依赖安装没有完成，先补装依赖。' 'Yellow'
  if (-not (StopPrts)) {
    Say '关不掉还在运行的 PRTS。请先从托盘完全退出它（托盘图标右键 → 退出），再运行 update.bat。' 'Red'
    exit 1
  }
  NpmInstall
  if (-not $Zip) { Say '[ OK ] 依赖已补装完成。' 'Green' }
}

# ---------- 回滚 ----------
if ($Rollback) {
  $last = Get-ChildItem -LiteralPath $Backup -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -ne 'applied' } | Sort-Object Name -Descending | Select-Object -First 1
  if (-not $last) { Say '没有可用的备份。' 'Red'; exit 1 }
  Say ('> 将回滚到备份：' + $last.Name) 'Cyan'
  if (-not (StopPrts)) {
    Say '关不掉还在运行的 PRTS。请先从托盘完全退出它（托盘图标右键 → 退出），再运行 update.bat。' 'Red'
    exit 1
  }
  $before = DepsHash $Root
  RestoreFrom $last.FullName
  $ub = Join-Path $last.FullName 'update.bat'
  if (Test-Path -LiteralPath $ub) { Copy-Item -LiteralPath $ub -Destination (Join-Path $Root 'update.bat.new') -Force }
  if ((DepsHash $Root) -ne $before) { NpmInstall }
  Remove-Item -LiteralPath $last.FullName -Recurse -Force
  Say ('[ OK ] 已回滚，当前版本：' + (Ver)) 'Green'
  StartPrts
  exit 0
}

# ---------- 找更新包 ----------
if (-not $Zip) {
  $dirsToScan = @($Root, (Join-Path $Root 'updates'), (Join-Path $env:USERPROFILE 'Downloads'), (Join-Path $env:USERPROFILE 'Desktop'))
  $cand = foreach ($d in $dirsToScan) { if (Test-Path -LiteralPath $d) { Get-ChildItem -LiteralPath $d -Filter 'prts-update*.zip' -File -ErrorAction SilentlyContinue } }
  $pick = $cand | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if ($pick) { $Zip = $pick.FullName }
}
if (-not $Zip -or -not (Test-Path -LiteralPath $Zip)) {
  # 没有更新包可装：如果本目录已经有当前版本的安装包，就只做「同步 + 发布」。
  $cur = Ver
  $exe = Join-Path $Root ('dist\PRTS-Terminal-Setup-' + $cur + '.exe')
  if (Test-Path -LiteralPath $exe) {
    Say ('没有可安装的更新包，直接发布当前版本 ' + $cur + '。') 'Yellow'
    Sync-GitHub -Source $Root -Version $cur
    Publish-Release -Version $cur
    Line
    Say '[ OK ] 发布流程结束。' 'Green'
    exit 0
  }
  if (Test-Path -LiteralPath (Join-Path $Root 'node_modules\electron')) { Say '没有找到新的更新包（prts-update-*.zip）。' 'Yellow' } else { Say '没有找到更新包（prts-update-*.zip）。' 'Red' }
  Say '把更新包放进安装文件夹、下载文件夹或桌面，或者直接拖到 update.bat 上，再运行一次。'
  exit 1
}
Say ('> 更新包：' + $Zip) 'Cyan'

# ---------- 解压并校验 ----------
Add-Type -AssemblyName System.IO.Compression.FileSystem
$tmp = Join-Path $env:TEMP ('prts-update-' + [guid]::NewGuid().ToString('N'))
try {
  [IO.Compression.ZipFile]::ExtractToDirectory($Zip, $tmp)
  $src = $tmp
  if (-not (Test-Path -LiteralPath (Join-Path $tmp 'package.json'))) {
    $inner = Get-ChildItem -LiteralPath $tmp -Directory | Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'package.json') } | Select-Object -First 1
    if ($inner) { $src = $inner.FullName }
  }
  $pj = Join-Path $src 'package.json'
  if (-not (Test-Path -LiteralPath $pj)) { throw '更新包格式不对：里面没有 package.json。' }
  if ((Get-Content -LiteralPath $pj -Raw -Encoding UTF8 | ConvertFrom-Json).name -ne 'prts-terminal') { throw '这不是 PRTS Terminal 的更新包。' }
  $manifest = $null
  $mf = Join-Path $src 'update-manifest.json'
  if (Test-Path -LiteralPath $mf) { $manifest = Get-Content -LiteralPath $mf -Raw -Encoding UTF8 | ConvertFrom-Json }
  $newVer = if ($manifest -and $manifest.version) { [string]$manifest.version } else { '?' }
  Say ('  新版本：' + $newVer) 'Green'
  if ($manifest -and $manifest.notes) { foreach ($n in $manifest.notes) { Say ('    - ' + $n) } }
  Line

  # 版本相同：本机不用重装，直接拿更新包里的内容去同步 + 发布
  if ($newVer -ne '?' -and (VerNum $newVer) -eq (VerNum (Ver)) -and -not $Force) {
    Say ('已经是 ' + $newVer + '，跳过本机安装，直接同步并发布。') 'Cyan'
    Sync-GitHub -Source $src -Version $newVer
    Publish-Release -Version $newVer
    Line
    Say '[ OK ] 完成。' 'Green'
    exit 0
  }
  if ($newVer -ne '?' -and (VerNum $newVer) -lt (VerNum (Ver)) -and -not $Force) {
    Say ('这个更新包（' + $newVer + '）比当前版本（' + (Ver) + '）旧。') 'Yellow'
    $ans = Read-Host '仍然要安装吗？输入 y 确认，直接回车取消'
    if ($ans -notmatch '^[yY]') { Say '已取消。'; exit 0 }
  }

  # ---------- 应用（失败自动还原） ----------
  if (-not (StopPrts)) {
    Say '关不掉还在运行的 PRTS。请先从托盘完全退出它（托盘图标右键 → 退出），再运行 update.bat。' 'Red'
    exit 1
  }
  $bk = Snapshot ('v' + (Ver))
  Say ('> 已备份当前版本到 ' + $bk)

  $before = DepsHash $Root
  try {
    # 博士自己放进 renderer\fonts 的字体不在更新包里，先暂存，换完再放回去
    $userFonts = Join-Path $env:TEMP ('prts-fonts-' + [guid]::NewGuid().ToString('N'))
    $fontDir = Join-Path $Root 'renderer\fonts'
    if (Test-Path -LiteralPath $fontDir) {
      New-Item -ItemType Directory -Force -Path $userFonts | Out-Null
      Get-ChildItem -LiteralPath $fontDir -File | Where-Object { -not (Test-Path -LiteralPath (Join-Path $src ('renderer\fonts\' + $_.Name))) } | Copy-Item -Destination $userFonts -Force
    }
    foreach ($d in $Dirs) {
      $s = Join-Path $src $d
      if (Test-Path -LiteralPath $s) {
        $t = Join-Path $Root $d
        if (Test-Path -LiteralPath $t) { Remove-Item -LiteralPath $t -Recurse -Force }   # 先删再拷，避免残留旧文件
        Copy-Item -LiteralPath $s -Destination $Root -Recurse -Force
      }
    }
    foreach ($k in $Keep) {
      if ($Dirs -contains $k -or $k -eq 'VERSION') { continue }
      $s = Join-Path $src $k
      if (Test-Path -LiteralPath $s) { Copy-Item -LiteralPath $s -Destination $Root -Force }
    }
    if (Test-Path -LiteralPath $userFonts) {
      New-Item -ItemType Directory -Force -Path $fontDir | Out-Null
      Get-ChildItem -LiteralPath $userFonts -File | Copy-Item -Destination $fontDir -Force
      Remove-Item -LiteralPath $userFonts -Recurse -Force -ErrorAction SilentlyContinue
    }
    if ($newVer -ne '?') { [IO.File]::WriteAllText((Join-Path $Root 'VERSION'), $newVer, $Utf8NoBom) }
  } catch {
    Say ('覆盖文件时出错：' + $_.Exception.Message) 'Red'
    Say '> 正在自动还原到更新前的版本……' 'Yellow'
    RestoreFrom $bk
    Say '已还原。请关闭可能占用 PRTS 文件的程序（编辑器、资源管理器预览等）后再试。' 'Yellow'
    exit 1
  }
  # update.bat 自身不能在运行中覆盖：先放成 .new，下次运行 update.bat 时替换
  $ub = Join-Path $src 'update.bat'
  if (Test-Path -LiteralPath $ub) { Copy-Item -LiteralPath $ub -Destination (Join-Path $Root 'update.bat.new') -Force }
  Say '> 文件已覆盖'
  if (@(PrtsProcs).Count) {
    Say '注意：还有旧进程没关掉，这次更新要等它完全退出、重新启动后才生效。' 'Yellow'
  }
  if (-not (Test-Path -LiteralPath (Join-Path $Root 'node_modules\electron')) -or (DepsHash $Root) -ne $before) { NpmInstall } else { Say '> 依赖未变化，跳过 npm install' }
} catch {
  Say ('更新失败：' + $_.Exception.Message) 'Red'
  exit 1
} finally {
  Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
}

# 更新包留在原处；把安装目录里的那份归档，避免下次重复扫描到
$applied = Join-Path $Backup 'applied'
if ((Split-Path -Parent $Zip).TrimEnd('\') -ieq $Root) {
  New-Item -ItemType Directory -Force -Path $applied | Out-Null
  try { Move-Item -LiteralPath $Zip -Destination (Join-Path $applied (Split-Path $Zip -Leaf)) -Force } catch {}
}
Line
Say ('[ OK ] 更新完成，当前版本：' + (Ver)) 'Green'
Say '       出问题可以双击 rollback.bat 回到上一个版本。'
Line
MakeShortcuts
StartPrts
# 装机完成后接着把源码推上仓库、发 Release（失败不影响已完成的更新）
Sync-GitHub -Source $Root -Version (Ver)
Publish-Release -Version (Ver)
Line
Say '[ OK ] 全部完成。' 'Green'
exit 0
