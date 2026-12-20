# 把增量更新包发到 GitHub Releases。由 上传到GitHub.bat 调用。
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
  [string]$CommitSha = '',
  [switch]$Draft,
  [switch]$Prerelease
)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}

function Say($t, $c = 'Gray') {
  # Windows PowerShell 5.1 在父子进程切换时偶尔会让 Write-Host 走回系统代码页。
  # 直接写 Console，并显式恢复颜色，避免中文标题出现乱码或重复字符。
  try {
    $oldColor = [Console]::ForegroundColor
    if ($c -and [Enum]::IsDefined([System.ConsoleColor], $c)) { [Console]::ForegroundColor = [System.ConsoleColor]::$c }
    [Console]::WriteLine([string]$t)
    [Console]::ForegroundColor = $oldColor
  } catch { Write-Host $t -ForegroundColor $c }
}

$Root = (Split-Path -Parent $PSScriptRoot).TrimEnd('\')
$Ver = ([string](Get-Content -LiteralPath (Join-Path $Root 'VERSION') -Raw)).Trim()
$Tag = 'v' + $Ver
if ($CommitSha) {
  if ($CommitSha -notmatch '^[0-9a-fA-F]{40}$') {
    Say ('> -CommitSha 不是合法的 40 位十六进制提交号：' + $CommitSha) 'Red'
    exit 1
  }
  $Target = $CommitSha.ToLowerInvariant()
} else {
  $Target = 'main'
}
if (-not $Exe) { $Exe = Join-Path $Root ('dist\PRTS-Terminal-Setup-' + $Ver + '.exe') }
# 当前发布流程以增量包为唯一必需资产。安装包可选，缺失时直接跳过。
if ($Exe -and -not (Test-Path -LiteralPath $Exe)) {
  Say ('> 找不到安装包，跳过安装包发布：' + $Exe) 'Yellow'
  $Exe = ''
}
$zipCandidate = Join-Path $Root ('prts-update-' + $Ver + '.zip')
if (-not (Test-Path -LiteralPath $zipCandidate)) {
  $zipCandidate = Join-Path $Root ('backup\applied\prts-update-' + $Ver + '.zip')
}
if (-not (Test-Path -LiteralPath $zipCandidate)) {
  Say ('> 找不到增量包：prts-update-' + $Ver + '.zip') 'Red'
  Say '  请先把增量包放回安装目录，或用本机 BAT 生成后再发布。' 'Yellow'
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
$BodyTemplate = @'
## PRTS Terminal {{VER}}

本 Release 以已安装用户使用的增量更新包为主，更新时由安装目录里的 BAT 执行覆盖。

### 更新说明

{{NOTES}}

### 获取方式

- **增量更新包**（已安装用户）：下载 `prts-update-{{VER}}.zip`，放进安装目录后运行 `update.bat`。

### 关于 Claude Code

- 需要自备 Anthropic API Key（或兼容中转）。本应用不提供 Claude.ai 账号登录，不代付、不转售、不经手 Claude 用量。
- 本项目为个人项目，与 Anthropic 无关联，也未获其背书。使用受 Anthropic 的 [Commercial Terms](https://www.anthropic.com/legal/commercial-terms) / [Consumer Terms](https://www.anthropic.com/legal/consumer-terms) 约束。

### 关于

- 源码：<https://github.com/{{OWNER}}/{{REPO}}>
- 未做代码签名，首次运行 Windows 可能提示「已保护你的电脑」，点「更多信息 → 仍要运行」即可。
- 设置、API Key 与作战记录保存在 `%APPDATA%\PRTS Terminal`，卸载时不会删除。
'@
$Body = $BodyTemplate.Replace('{{VER}}', $Ver).Replace('{{NOTES}}', $Notes).Replace('{{OWNER}}', $Owner).Replace('{{REPO}}', $Repo)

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
    target_commitish = $Target
  } | ConvertTo-Json -Depth 6
  $rel = Invoke-RestMethod -Uri "$Api/releases" -Method Post -Headers $H -Body ([Text.Encoding]::UTF8.GetBytes($payload)) -ContentType 'application/json; charset=utf-8' -TimeoutSec 60
} else {
  Say ('> 复用已有 release ' + $Tag)
  $payload = @{ name = "PRTS Terminal $Ver"; body = $Body; draft = [bool]$Draft; prerelease = [bool]$Prerelease } | ConvertTo-Json -Depth 6
  $rel = Invoke-RestMethod -Uri "$Api/releases/$($rel.id)" -Method Patch -Headers $H -Body ([Text.Encoding]::UTF8.GetBytes($payload)) -ContentType 'application/json; charset=utf-8' -TimeoutSec 60
}

# ---------- 传资产（同名就覆盖） ----------
function Get-Assets {
  $r = Invoke-RestMethod -Uri "$Api/releases/$($rel.id)" -Headers $H -TimeoutSec 60
  return @($r.assets)
}
function Put-Asset([string]$path) {
  $name = Split-Path -Leaf $path
  $size = (Get-Item -LiteralPath $path).Length
  $tmpName = $name + '.uploading-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
  Say ('  - 上传 ' + $name + '（' + [math]::Round($size / 1MB, 1) + ' MB）')
  # 先把新文件以临时名上传成功，再去动旧资产；上传失败时旧资产原样保留。
  $tmpUri = "https://uploads.github.com/repos/$Owner/$Repo/releases/$($rel.id)/assets?name=$([uri]::EscapeDataString($tmpName))"
  $uh = $H.Clone()
  $uh['Content-Type'] = 'application/octet-stream'
  $up = Invoke-RestMethod -Uri $tmpUri -Method Post -Headers $uh -InFile $path -TimeoutSec 1800
  $newId = $up.id
  $old = @(Get-Assets | Where-Object { $_.name -eq $name }) | Select-Object -First 1
  if ($old) {
    $oldId = $old.id
    $parkName = $name + '.old-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
    $parked = $false
    try {
      Invoke-RestMethod -Uri "$Api/releases/assets/$oldId" -Method Patch -Headers $H -Body ([Text.Encoding]::UTF8.GetBytes((@{ name = $parkName } | ConvertTo-Json -Compress))) -ContentType 'application/json; charset=utf-8' -TimeoutSec 60 | Out-Null
      $parked = $true
      Invoke-RestMethod -Uri "$Api/releases/assets/$newId" -Method Patch -Headers $H -Body ([Text.Encoding]::UTF8.GetBytes((@{ name = $name } | ConvertTo-Json -Compress))) -ContentType 'application/json; charset=utf-8' -TimeoutSec 60 | Out-Null
    } catch {
      # 改名失败：尽量把旧资产改回原名，新上传的临时资产删掉，旧资产保持可用
      try { if ($parked) { Invoke-RestMethod -Uri "$Api/releases/assets/$oldId" -Method Patch -Headers $H -Body ([Text.Encoding]::UTF8.GetBytes((@{ name = $name } | ConvertTo-Json -Compress))) -ContentType 'application/json; charset=utf-8' -TimeoutSec 60 | Out-Null } } catch { }
      try { Invoke-RestMethod -Uri "$Api/releases/assets/$newId" -Method Delete -Headers $H -TimeoutSec 60 | Out-Null } catch { }
      throw
    }
    Say ('  - 替换旧资产 ' + $name)
    try { Invoke-RestMethod -Uri "$Api/releases/assets/$oldId" -Method Delete -Headers $H -TimeoutSec 60 | Out-Null } catch { }
  } else {
    try {
      Invoke-RestMethod -Uri "$Api/releases/assets/$newId" -Method Patch -Headers $H -Body ([Text.Encoding]::UTF8.GetBytes((@{ name = $name } | ConvertTo-Json -Compress))) -ContentType 'application/json; charset=utf-8' -TimeoutSec 60 | Out-Null
    } catch {
      try { Invoke-RestMethod -Uri "$Api/releases/assets/$newId" -Method Delete -Headers $H -TimeoutSec 60 | Out-Null } catch { }
      throw
    }
  }
}

if ($Exe) { Put-Asset $Exe } else { Say '  - 跳过安装包资产，仅发布增量包。' 'DarkGray' }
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
