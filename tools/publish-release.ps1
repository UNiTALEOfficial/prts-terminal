# 把 dist 里的 NSIS 安装包发到 GitHub Releases。由 tools/update.ps1 在更新完成后调用。
#
# 用法：
#   npm run dist                     # 先构建，产物在 dist\PRTS-Terminal-Setup-<版本>.exe
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\publish-release.ps1
#   ... -File tools\publish-release.ps1 -Notes "自定义说明" -Draft
#
# 令牌沿用 %APPDATA%\PRTS Terminal\github-token.dat（tools\set-github-token.ps1 存的那份），
# 只需要 repo 权限。已经存在同 tag 的 release 时会复用，只补传/覆盖资产。
param(
  [string]$Owner = 'UNiTALEOfficial',
  [string]$Repo = 'prts-terminal',
  [string]$Exe = '',
  [string]$Notes = '',
  [switch]$Draft,
  [switch]$Prerelease
)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}

function Say($t, $c = 'Gray') { Write-Host $t -ForegroundColor $c }

$Root = (Split-Path -Parent $PSScriptRoot).TrimEnd('\')
$Ver = ([string](Get-Content -LiteralPath (Join-Path $Root 'VERSION') -Raw)).Trim()
$Tag = 'v' + $Ver
if (-not $Exe) { $Exe = Join-Path $Root ('dist\PRTS-Terminal-Setup-' + $Ver + '.exe') }
if (-not (Test-Path -LiteralPath $Exe)) {
  Say ('> 找不到安装包：' + $Exe) 'Red'
  Say '  先跑 npm run dist，或用 -Exe 指定路径。' 'Yellow'
  exit 1
}

# ---------- 令牌 ----------
$TokenFile = Join-Path $env:APPDATA 'PRTS Terminal\github-token.dat'
if ($env:PRTS_GITHUB_TOKEN) { $tok = $env:PRTS_GITHUB_TOKEN.Trim() }
elseif (Test-Path -LiteralPath $TokenFile) {
  $enc = (Get-Content -LiteralPath $TokenFile -Raw).Trim()
  $sec = ConvertTo-SecureString $enc
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
  try { $tok = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}
if (-not $tok) {
  Say '> 没有找到 GitHub 令牌。先运行 tools\set-github-token.ps1。' 'Red'
  exit 1
}
$H = @{ Authorization = "Bearer $tok"; Accept = 'application/vnd.github+json'; 'User-Agent' = 'PRTS-Terminal-Release' }
$Api = "https://api.github.com/repos/$Owner/$Repo"

# ---------- 说明 ----------
if (-not $Notes) {
  # 更新说明优先从本版的更新包里取：4.2.24 及更早的更新器不覆盖安装目录里的
  # update-manifest.json，那里可能还是旧版本的说明。zip 在装完后已被挪进
  # backup\applied，两条路径都看一下。
  $notesArr = @()
  $zp = Join-Path $Root ('prts-update-' + $Ver + '.zip')
  if (-not (Test-Path -LiteralPath $zp)) {
    $arch = Join-Path $Root ('backup\applied\prts-update-' + $Ver + '.zip')
    if (Test-Path -LiteralPath $arch) { $zp = $arch }
  }
  if (Test-Path -LiteralPath $zp) {
    try {
      Add-Type -AssemblyName System.IO.Compression.FileSystem
      $za = [IO.Compression.ZipFile]::OpenRead($zp)
      try {
        $e = $za.Entries | Where-Object { $_.FullName -eq 'update-manifest.json' } | Select-Object -First 1
        if ($e) {
          $sr = New-Object IO.StreamReader($e.Open())
          try { $zj = $sr.ReadToEnd() | ConvertFrom-Json } finally { $sr.Dispose() }
          if ($zj.notes) { $notesArr = @($zj.notes) }
        }
      } finally { $za.Dispose() }
    } catch { }
  }
  if (-not $notesArr.Count) {
    $mf = Join-Path $Root 'update-manifest.json'
    if (Test-Path -LiteralPath $mf) {
      try { $m = Get-Content -LiteralPath $mf -Raw -Encoding UTF8 | ConvertFrom-Json; if ($m.notes) { $notesArr = @($m.notes) } } catch { }
    }
  }
  $Notes = (@($notesArr) | ForEach-Object { '- ' + $_ }) -join "`n"
}
$Body = @"
## PRTS Terminal $Ver

Windows 10 / 11（x64）安装包。安装后从开始菜单或桌面图标启动，**不需要另外安装 Node.js 或 Git**。

### 更新说明

$Notes

### 两种获取方式

- **安装包**（推荐给新用户）：下载下面的 `PRTS-Terminal-Setup-$Ver.exe`，双击安装。装到 `%LOCALAPPDATA%\Programs\PRTS Terminal`，不需要管理员权限。
- **增量更新包**（已安装用户）：`prts-update-$Ver.zip` 双击 `update.bat` 覆盖，约 700 KB。

### 关于 Claude Code

- 安装包内置的 Claude Code 内核与 npm 发布版逐字节一致，未做任何修改。
- 需要自备 Anthropic API Key（或兼容中转）。本应用不提供 Claude.ai 账号登录，不代付、不转售、不经手 Claude 用量。
- 本项目为个人项目，与 Anthropic 无关联，也未获其背书。使用受 Anthropic 的 [Commercial Terms](https://www.anthropic.com/legal/commercial-terms) / [Consumer Terms](https://www.anthropic.com/legal/consumer-terms) 约束。

### 关于

- 源码：<https://github.com/$Owner/$Repo>
- 未做代码签名，首次运行 Windows 可能提示「已保护你的电脑」，点「更多信息 → 仍要运行」即可。
- 设置、API Key 与作战记录保存在 `%APPDATA%\PRTS Terminal`，卸载时不会删除。
"@

# ---------- 找 / 建 release ----------
$rel = $null
try { $rel = Invoke-RestMethod -Uri "$Api/releases/tags/$Tag" -Headers $H -TimeoutSec 40 } catch { }
if (-not $rel) {
  Say ('> 新建 release ' + $Tag)
  $payload = @{
    tag_name         = $Tag
    name             = "PRTS Terminal $Ver"
    body             = $Body
    draft            = [bool]$Draft
    prerelease       = [bool]$Prerelease
    target_commitish = 'main'
  } | ConvertTo-Json -Depth 6
  $rel = Invoke-RestMethod -Uri "$Api/releases" -Method Post -Headers $H -Body ([Text.Encoding]::UTF8.GetBytes($payload)) -ContentType 'application/json; charset=utf-8' -TimeoutSec 60
} else {
  Say ('> 复用已有 release ' + $Tag)
  $payload = @{ name = "PRTS Terminal $Ver"; body = $Body; draft = [bool]$Draft; prerelease = [bool]$Prerelease } | ConvertTo-Json -Depth 6
  $rel = Invoke-RestMethod -Uri "$Api/releases/$($rel.id)" -Method Patch -Headers $H -Body ([Text.Encoding]::UTF8.GetBytes($payload)) -ContentType 'application/json; charset=utf-8' -TimeoutSec 60
}

# ---------- 传资产（同名就覆盖） ----------
function Put-Asset([string]$path) {
  $name = Split-Path -Leaf $path
  $size = (Get-Item -LiteralPath $path).Length
  foreach ($a in @($rel.assets)) {
    if ($a.name -eq $name) {
      Say ('  - 删除旧资产 ' + $name)
      Invoke-RestMethod -Uri "$Api/releases/assets/$($a.id)" -Method Delete -Headers $H -TimeoutSec 60 | Out-Null
    }
  }
  Say ('  - 上传 ' + $name + '（' + [math]::Round($size / 1MB, 1) + ' MB）')
  $uri = "https://uploads.github.com/repos/$Owner/$Repo/releases/$($rel.id)/assets?name=$([uri]::EscapeDataString($name))"
  $uh = $H.Clone()
  $uh['Content-Type'] = 'application/octet-stream'
  Invoke-RestMethod -Uri $uri -Method Post -Headers $uh -InFile $path -TimeoutSec 1800 | Out-Null
}

Put-Asset $Exe
$zip = Join-Path $Root ('prts-update-' + $Ver + '.zip')
# update.ps1 装完会把安装目录里的更新包挪进 backup\applied，两个窗口并行时
# 发布这一步总是晚于它，所以这里回退去找归档位置。
if (-not (Test-Path -LiteralPath $zip)) {
  $archived = Join-Path $Root ('backup\applied\prts-update-' + $Ver + '.zip')
  if (Test-Path -LiteralPath $archived) { $zip = $archived }
}
if (Test-Path -LiteralPath $zip) { Put-Asset $zip }

Say ''
Say ('[ OK ] https://github.com/' + $Owner + '/' + $Repo + '/releases/tag/' + $Tag) 'Green'
