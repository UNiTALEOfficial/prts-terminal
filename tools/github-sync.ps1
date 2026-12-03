# PRTS Terminal -> GitHub 同步（Git Data API 版）
# 由 tools/update.ps1 在更新完成后调用。
#
# 为什么不用 git push：
#   这台机器上 git 自带的 libcurl 连 github.com:443 会 21 秒超时（curl.exe 和
#   api.github.com 都正常），而本机的 SSH key 属于另一个 GitHub 账号，对
#   UNiTALEOfficial/prts-terminal 没有写权限。所以这里直接走 REST API：
#   只上传内容变化的 blob，历史仍然是完整的提交链，不依赖 git 二进制和 443。
#
# 只上传框架：node_modules / sounds（游戏原声，有版权）/ backup / 更新包 /
# 本机快捷方式 / 用户字体 全部跳过，规则与仓库根目录的 .gitignore 对齐。

param(
  [string]$Root = (Split-Path -Parent $PSScriptRoot),
  [string]$Version = ''
)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}

$Owner   = 'UNiTALEOfficial'
$Repo    = 'prts-terminal'
$Branch  = 'main'
$Api     = "https://api.github.com/repos/$Owner/$Repo"
$GitName = 'UNiTALEOfficial'
$GitMail = 'UNiTALEOfficial@users.noreply.github.com'

function Say($t, $c = 'Gray') { Write-Host $t -ForegroundColor $c }

$SkipDirs  = @('node_modules', 'backup', 'sounds', '.git')
$SkipNames = @('update.bat.new', '.needs-npm', 'Thumbs.db', 'desktop.ini')
function Excluded([string]$rel) {
  $parts = $rel -split '/'
  foreach ($p in $parts) { if ($SkipDirs -contains $p) { return $true } }
  $leaf = $parts[$parts.Length - 1]
  if ($SkipNames -contains $leaf) { return $true }
  if ($leaf -like 'prts-update-*.zip' -or $leaf -like '*.lnk' -or
      $leaf -like '*.log' -or $leaf -like '*.tmp') { return $true }
  if ($rel -like 'renderer/fonts/*' -and $leaf -ne '放字体到这里.txt') { return $true }
  return $false
}

# 凭据从 Windows 凭据管理器拿，不落任何文件
function GetToken {
  $git = Get-Command git.exe -ErrorAction SilentlyContinue
  if (-not $git) { return '' }
  try {
    $out = @('protocol=https', 'host=github.com', '') | & $git.Source credential fill 2>$null
    foreach ($l in $out) { if ($l -like 'password=*') { return $l.Substring(9).Trim() } }
  } catch { }
  return ''
}

$script:Headers = $null
function Api([string]$Method, [string]$Url, $Body = $null) {
  $p = @{ Uri = $Url; Method = $Method; Headers = $script:Headers; TimeoutSec = 90 }
  if ($null -ne $Body) {
    $json = ConvertTo-Json $Body -Depth 12 -Compress
    $p.Body = [Text.Encoding]::UTF8.GetBytes($json)
    $p.ContentType = 'application/json; charset=utf-8'
  }
  return Invoke-RestMethod @p
}

function BlobSha([byte[]]$b) {
  $hdr = [Text.Encoding]::ASCII.GetBytes("blob $($b.Length)`0")
  $ms = New-Object IO.MemoryStream
  $ms.Write($hdr, 0, $hdr.Length)
  $ms.Write($b, 0, $b.Length)
  $ms.Position = 0
  $sha1 = [Security.Cryptography.SHA1]::Create()
  $hash = $sha1.ComputeHash($ms)
  $ms.Dispose(); $sha1.Dispose()
  return (($hash | ForEach-Object { $_.ToString('x2') }) -join '')
}

$tok = GetToken
if (-not $tok) { Say '> 没有找到 GitHub 凭据（git credential），跳过上传。' 'Yellow'; exit 0 }
$script:Headers = @{
  Authorization = "Bearer $tok"
  Accept        = 'application/vnd.github+json'
  'User-Agent'  = 'PRTS-Terminal-Updater'
}

# ---------- 本地文件清单 ----------
$local = @()
foreach ($f in (Get-ChildItem -LiteralPath $Root -Recurse -File -Force)) {
  $rel = $f.FullName.Substring($Root.Length + 1).Replace('\', '/')
  if (-not (Excluded $rel)) { $local += ,@($rel, $f.FullName) }
}
if (-not $local.Count) { Say '> 没有可上传的文件。' 'Yellow'; exit 0 }

# ---------- 远端现状 ----------
$parent = $null
$baseTree = $null
try {
  $ref = Api 'GET' "$Api/git/ref/heads/$Branch"
  $parent = $ref.object.sha
  $cm = Api 'GET' "$Api/git/commits/$parent"
  $baseTree = $cm.tree.sha
} catch { }

$remote = @{}
if ($baseTree) {
  $t = Api 'GET' "$Api/git/trees/${baseTree}?recursive=1"
  foreach ($it in $t.tree) { if ($it.type -eq 'blob') { $remote[$it.path] = $it.sha } }
}

# ---------- 上传变化的 blob ----------
$tree = New-Object System.Collections.ArrayList
$seen = New-Object System.Collections.Generic.HashSet[string]
$adds = 0
foreach ($pair in $local) {
  $rel = [string]$pair[0]; $path = [string]$pair[1]
  [void]$seen.Add($rel)
  $bytes = [IO.File]::ReadAllBytes($path)
  $sha = BlobSha $bytes
  if ($remote.ContainsKey($rel) -and $remote[$rel] -eq $sha) { continue }
  $r = Api 'POST' "$Api/git/blobs" @{ content = [Convert]::ToBase64String($bytes); encoding = 'base64' }
  [void]$tree.Add(@{ path = $rel; mode = '100644'; type = 'blob'; sha = $r.sha })
  $adds++
}
$dels = 0
foreach ($p in $remote.Keys) {
  if (-not $seen.Contains($p)) {
    [void]$tree.Add(@{ path = $p; mode = '100644'; type = 'blob'; sha = $null })
    $dels++
  }
}
if ($adds -eq 0 -and $dels -eq 0) {
  Say '> 源码没有变化，跳过上传。'
  exit 0
}
Say ("> 待上传：新增/修改 $adds 个，删除 $dels 个")

# ---------- 建 tree / commit / 移动分支 ----------
$tb = @{ tree = @($tree) }
if ($baseTree) { $tb.base_tree = $baseTree }
$nt = Api 'POST' "$Api/git/trees" $tb

$msg = if ($Version) { "chore: sync v$Version ($(Get-Date -Format 'yyyy-MM-dd HH:mm'))" }
       else { "chore: sync ($(Get-Date -Format 'yyyy-MM-dd HH:mm'))" }
$cb = @{
  message = $msg
  tree    = $nt.sha
  author  = @{ name = $GitName; email = $GitMail; date = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ') }
}
if ($parent) { $cb.parents = @($parent) }
$nc = Api 'POST' "$Api/git/commits" $cb

if ($parent) {
  Api 'PATCH' "$Api/git/refs/heads/$Branch" @{ sha = $nc.sha; force = $false } | Out-Null
} else {
  Api 'POST' "$Api/git/refs" @{ ref = "refs/heads/$Branch"; sha = $nc.sha } | Out-Null
}

Say ("[ OK ] 已上传到 GitHub：https://github.com/$Owner/$Repo（" + $msg + '）') 'Green'
