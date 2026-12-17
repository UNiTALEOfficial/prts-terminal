# PRTS Terminal -> GitHub 同步（Git Data API 版）
# 由 tools/publish-github.ps1 / tools/update.ps1 调用。
#
# 只上传「受管源码清单」（tools/sync-manifest.json）覆盖的文件，并按共用的
# 用户资源排除规则（tools/user-resources.json）跳过音频、字体、假密钥、构建目录等。
# 删除远端文件必须同时满足：在上次成功同步清单（.sync-state.json）里、在受管范围内、
# 且本地已不存在。纯远端文件（例如别人放的文档）不会被删除。
# 远端树读取失败 / truncated / 来源不符 / 清单异常时以非 0 退出，绝不静默成功。
#
# 支持 -PlanOnly -RemoteFile <模拟远端 JSON> 用于离线验收：不联网、不读令牌，输出差异计划。

param(
  [string]$Root = (Split-Path -Parent $PSScriptRoot),
  [string]$Version = '',
  [switch]$PlanOnly,
  [string]$RemoteFile = '',
  [string]$StateFile = '',
  [string]$ResultFile = '',
  [string]$LocalManifestFile = ''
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
function Write-Result($obj) {
  if (-not $ResultFile) { return }
  try {
    $tmp = $ResultFile + '.' + $PID + '.tmp'
    [IO.File]::WriteAllText($tmp, ($obj | ConvertTo-Json -Depth 8 -Compress), (New-Object Text.UTF8Encoding $false))
    Move-Item -LiteralPath $tmp -Destination $ResultFile -Force
  } catch { }
}
function Fail([string]$msg) {
  Say ('> 同步中止：' + $msg) 'Red'
  Write-Result @{ ok = $false; error = $msg }
  if ($PlanOnly) {
    try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
    Write-Output (@{ ok = $false; error = $msg } | ConvertTo-Json -Depth 6 -Compress)
  }
  exit 1
}

function Read-JsonStrict([string]$p, [string]$label) {
  if (-not (Test-Path -LiteralPath $p)) { Fail ('缺少' + $label + '：' + $p) }
  try {
    $text = [IO.File]::ReadAllText($p, [Text.Encoding]::UTF8)
    return ($text | ConvertFrom-Json)
  } catch { Fail ($label + '解析失败：' + $_.Exception.Message) }
}

$RulesPath = Join-Path $Root 'tools\user-resources.json'
$ManifestPath = if ($LocalManifestFile) { $LocalManifestFile } else { Join-Path $Root 'tools\sync-manifest.json' }
$Rules = Read-JsonStrict $RulesPath '用户资源排除规则'
$Manifest = Read-JsonStrict $ManifestPath '源码受管清单'

function As-Array($v) {
  if ($null -eq $v) { return @() }
  return @($v | ForEach-Object { [string]$_ })
}
$ExDirs   = As-Array $Rules.excludeDirs
$ExNames  = As-Array $Rules.excludeNames
$ExExt    = As-Array $Rules.excludeExt
$ExGlobs  = As-Array $Rules.excludeGlobs
$ExRel    = As-Array $Rules.excludeRel
$KeepRel  = As-Array $Rules.keepRel
$MDirs    = As-Array $Manifest.managedDirs
$MRoot    = As-Array $Manifest.managedRootFiles
$SrcExt   = As-Array $Manifest.sourceExt
$ReqLocal = As-Array $Manifest.requiredLocal
$Anchors  = As-Array $Manifest.remoteAnchors

if ($Rules.version -ne 1 -or -not $ExDirs.Count) { Fail '用户资源排除规则结构异常' }
if ($Manifest.version -ne 1 -or -not $MDirs.Count -or -not $MRoot.Count -or -not $SrcExt.Count) { Fail '源码受管清单结构异常' }

function Normalize-Rel([string]$rel) {
  $r = $rel.Replace('\', '/')
  while ($r.StartsWith('./')) { $r = $r.Substring(2) }
  return $r.TrimStart('/')
}
function Test-UserExcluded([string]$rel) {
  $rel = Normalize-Rel $rel
  $parts = $rel -split '/'
  foreach ($p in $parts) {
    if ($p -eq '..' -or $p -eq '.') { return $true }
    if ($ExDirs -contains $p) { return $true }
  }
  $leaf = $parts[$parts.Length - 1]
  foreach ($n in $ExNames) { if ($leaf -like $n) { return $true } }
  $ext = ''
  $i = $leaf.LastIndexOf('.')
  if ($i -gt 0) { $ext = $leaf.Substring($i).ToLowerInvariant() }
  if ($ExExt -contains $ext) { return $true }
  foreach ($g in $ExGlobs) {
    if ($leaf -like $g) { return $true }
  }
  if ($KeepRel -contains $rel) { return $false }
  foreach ($g in $ExRel) {
    if ($rel -like $g) { return $true }
  }
  return $false
}
function Test-InManifestScope([string]$rel) {
  $rel = Normalize-Rel $rel
  if ($MRoot -contains $rel) { return $true }
  foreach ($d in $MDirs) {
    if ($rel.StartsWith($d + '/')) { return $true }
  }
  return $false
}
function Test-SourceExt([string]$rel) {
  $leaf = ($rel -split '/')[-1]
  $i = $leaf.LastIndexOf('.')
  if ($i -lt 1) { return $false }
  $ext = $leaf.Substring($i).ToLowerInvariant()
  return ($SrcExt -contains $ext)
}

# ---------- 本地来源校验与文件清单 ----------
$rootFull = [IO.Path]::GetFullPath($Root).TrimEnd('\')
foreach ($req in $ReqLocal) {
  if (-not (Test-Path -LiteralPath (Join-Path $rootFull ($req.Replace('/', '\'))) -PathType Leaf)) {
    Fail ('来源目录不符：缺少必需文件 ' + $req)
  }
}
try {
  $pj = [IO.File]::ReadAllText((Join-Path $rootFull 'package.json'), [Text.Encoding]::UTF8) | ConvertFrom-Json
  if ($pj.name -ne 'prts-terminal') { Fail '来源目录不符：package.json 的 name 不是 prts-terminal' }
} catch { if ($_.Exception.Message -like '来源目录不符*') { throw } else { Fail 'package.json 解析失败' } }

$localMap = @{}
foreach ($r in $MRoot) {
  $p = Join-Path $rootFull ($r.Replace('/', '\'))
  if (-not (Test-Path -LiteralPath $p -PathType Leaf)) { continue }
  if (Test-UserExcluded $r) { continue }
  $localMap[$r] = $p
}
foreach ($d in $MDirs) {
  $dir = Join-Path $rootFull ($d.Replace('/', '\'))
  if (-not (Test-Path -LiteralPath $dir -PathType Container)) { continue }
  foreach ($f in (Get-ChildItem -LiteralPath $dir -Recurse -File -Force)) {
    $rel = Normalize-Rel $f.FullName.Substring($rootFull.Length + 1)
    if ($rel -split '/' -contains '..') { continue }
    if (Test-UserExcluded $rel) { continue }
    if ($KeepRel -notcontains $rel -and -not (Test-SourceExt $rel)) { continue }
    $localMap[$rel] = $f.FullName
  }
}
if (-not $localMap.Count) { Fail '本地没有可上传的受管源码' }
$localRels = @($localMap.Keys | Sort-Object)

# ---------- 上次同步清单（删除依据） ----------
$statePath = if ($StateFile) { $StateFile } else { Join-Path $rootFull '.sync-state.json' }
$stateSet = New-Object System.Collections.Generic.HashSet[string]
$hasState = Test-Path -LiteralPath $statePath
if ($hasState) {
  $stObj = $null
  try { $stObj = ([IO.File]::ReadAllText($statePath, [Text.Encoding]::UTF8) | ConvertFrom-Json) } catch { Fail '同步清单异常：无法解析 ' + $statePath }
  if ($null -eq $stObj -or $stObj.version -ne 1 -or $null -eq $stObj.files) { Fail '同步清单异常：缺少 version / files' }
  $fileList = @($stObj.files)
  if ($null -eq $stObj.files -or $fileList.Count -gt 20000) { Fail '同步清单异常：files 不是合法数组' }
  foreach ($sf in $fileList) {
    if ($sf -isnot [string] -and -not ($sf -is [ValueType])) { Fail '同步清单异常：files 含有非字符串项' }
    $sr = Normalize-Rel ([string]$sf)
    if (-not $sr -or $sr -split '/' -contains '..') { Fail '同步清单异常：包含非法路径' }
    [void]$stateSet.Add($sr)
  }
}
function Save-State {
  $obj = @{ version = 1; files = @($localRels) }
  $tmp = $statePath + '.' + $PID + '.tmp'
  [IO.File]::WriteAllText($tmp, ($obj | ConvertTo-Json -Depth 5), (New-Object Text.UTF8Encoding $false))
  Move-Item -LiteralPath $tmp -Destination $statePath -Force
}

# ---------- 凭据与 HTTP ----------
# 凭据来源按顺序尝试：
#   1. 环境变量 PRTS_GITHUB_TOKEN
#   2. %APPDATA%\PRTS Terminal\github-token.dat —— DPAPI 加密，仅本账户可解
#   3. 同目录 github-token.txt —— 明文，兼容手写
#   4. git credential fill —— 放最后，无控制台时可能卡住
$TokenFile = Join-Path $env:APPDATA 'PRTS Terminal\github-token.dat'
$PlainFile = Join-Path $env:APPDATA 'PRTS Terminal\github-token.txt'
function ReadDpapi([string]$f) {
  try {
    $enc = (Get-Content -LiteralPath $f -Raw).Trim()
    if (-not $enc) { return '' }
    $sec = ConvertTo-SecureString $enc
    $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
  } catch { return '' }
}
function GetToken {
  if ($env:PRTS_GITHUB_TOKEN) { return $env:PRTS_GITHUB_TOKEN.Trim() }
  if (Test-Path -LiteralPath $TokenFile) {
    $t = ReadDpapi $TokenFile
    if ($t) { return $t }
  }
  if (Test-Path -LiteralPath $PlainFile) {
    $t = (Get-Content -LiteralPath $PlainFile -Raw).Trim()
    if ($t) { return $t }
  }
  $git = Get-Command git.exe -ErrorAction SilentlyContinue
  if (-not $git) { return '' }
  try {
    $env:GIT_TERMINAL_PROMPT = '0'
    $env:GCM_INTERACTIVE = 'never'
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
  for ($i = 1; ; $i++) {
    try { return Invoke-RestMethod @p }
    catch {
      $code = 0
      try { $code = [int]$_.Exception.Response.StatusCode } catch { }
      $retryable = ($code -eq 0 -or $code -eq 408 -or $code -eq 429 -or $code -ge 500)
      if (-not $retryable -or $i -ge 4) { throw }
      $wait = 4 * $i
      Say ('> HTTP ' + $(if ($code) { $code } else { '网络' }) + ' 超时，' + $wait + ' 秒后重试（第 ' + $i + '/3 次）…') 'DarkGray'
      Start-Sleep -Seconds $wait
    }
  }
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

# ---------- 远端现状 ----------
function Read-RemoteFromFile([string]$f) {
  if (-not $f -or -not (Test-Path -LiteralPath $f)) { Fail 'PlanOnly 需要 -RemoteFile 指向模拟远端树 JSON' }
  $obj = $null
  try { $obj = ([IO.File]::ReadAllText($f, [Text.Encoding]::UTF8) | ConvertFrom-Json) } catch { Fail '模拟远端 JSON 解析失败' }
  $map = @{}
  if ($obj -is [System.Array]) {
    foreach ($it in $obj) {
      if ($it -is [string]) { $map[(Normalize-Rel $it)] = '' }
      elseif ($null -ne $it -and $it.path) { if ($it.type -eq 'blob' -or -not $it.type) { $map[(Normalize-Rel ([string]$it.path))] = [string]$it.sha } }
    }
  } elseif ($null -ne $obj -and $obj.PSObject.Properties.Name -contains 'tree') {
    if ($obj.truncated -eq $true) { Fail '远端树被截断（truncated），拒绝生成不完整计划' }
    foreach ($it in $obj.tree) {
      if ($it.type -eq 'blob') { $map[(Normalize-Rel ([string]$it.path))] = [string]$it.sha }
    }
  } elseif ($null -ne $obj) {
    foreach ($p in $obj.PSObject.Properties) { $map[(Normalize-Rel $p.Name)] = [string]$p.Value }
  } else { Fail '模拟远端 JSON 为空' }
  return $map
}
$remote = $null
if ($PlanOnly) {
  $remote = Read-RemoteFromFile $RemoteFile
} else {
  $tok = GetToken
  if (-not $tok) {
    Say '> 没有找到 GitHub 令牌，同步失败。' 'Red'
    Say '  运行 tools\set-github-token.ps1 填一次令牌即可（只在第一次需要）。' 'Yellow'
    Write-Result @{ ok = $false; error = 'no-token' }
    exit 1
  }
  $script:Headers = @{
    Authorization = "Bearer $tok"
    Accept        = 'application/vnd.github+json'
    'User-Agent'  = 'PRTS-Terminal-Updater'
  }
  $parent = $null
  $baseTree = $null
  try {
    $ref = Api 'GET' "$Api/git/ref/heads/$Branch"
    $parent = [string]$ref.object.sha
    if ($parent) {
      $cm = Api 'GET' "$Api/git/commits/$parent"
      $baseTree = [string]$cm.tree.sha
    }
  } catch {
    $code = 0
    try { $code = [int]$_.Exception.Response.StatusCode } catch { }
    if ($code -eq 404) { $parent = $null; $baseTree = $null }
    else { Fail ('读取远端分支失败：' + $_.Exception.Message) }
  }
  $remote = @{}
  if ($baseTree) {
    try {
      $t = Api 'GET' "$Api/git/trees/${baseTree}?recursive=1"
    } catch { Fail ('读取远端树失败：' + $_.Exception.Message) }
    if ($t.truncated -eq $true) { Fail '远端树被截断（truncated），拒绝在残缺树上同步' }
    foreach ($it in $t.tree) { if ($it.type -eq 'blob') { $remote[(Normalize-Rel ([string]$it.path))] = [string]$it.sha } }
  }
}

# ---------- 远端来源校验 ----------
if ($remote.Count -gt 0) {
  foreach ($a in $Anchors) {
    if (-not $remote.ContainsKey($a)) { Fail ('远端来源不符：缺少锚点文件 ' + $a) }
  }
}

# ---------- 差异计划 ----------
$uploads = @()
$unchanged = 0
foreach ($rel in $localRels) {
  $bytes = [IO.File]::ReadAllBytes($localMap[$rel])
  $sha = BlobSha $bytes
  if ($remote.ContainsKey($rel) -and $remote[$rel] -eq $sha) { $unchanged++; continue }
  $uploads += ,@{ rel = $rel; path = $localMap[$rel]; sha = $sha; bytes = $bytes }
}
$deletes = @()
foreach ($rp in @($remote.Keys | Sort-Object)) {
  if ($localMap.ContainsKey($rp)) { continue }
  if (-not $hasState) { continue }                 # 没有上次清单：不做任何删除
  if (-not $stateSet.Contains($rp)) { continue }   # 纯远端文件：保留
  if (-not (Test-InManifestScope $rp)) { continue }
  $deletes += $rp
}

if ($PlanOnly) {
  $plan = @{
    ok = $true
    upload = @($uploads | ForEach-Object { $_.rel })
    delete = @($deletes)
    unchanged = $unchanged
    localCount = $localRels.Count
    remoteCount = $remote.Count
  }
  Write-Output ($plan | ConvertTo-Json -Depth 6 -Compress)
  exit 0
}

if ($uploads.Count -eq 0 -and $deletes.Count -eq 0) {
  Save-State
  Say '> 源码没有变化，跳过上传。'
  Write-Result @{ ok = $true; changed = $false; commit = $parent; branch = $Branch }
  exit 0
}
Say ("> 待上传：新增/修改 " + $uploads.Count + " 个，删除 " + $deletes.Count + " 个")

# ---------- 上传变化的 blob ----------
try {
  $tree = New-Object System.Collections.ArrayList
  foreach ($u in $uploads) {
    $r = Api 'POST' "$Api/git/blobs" @{ content = [Convert]::ToBase64String([byte[]]$u.bytes); encoding = 'base64' }
    [void]$tree.Add(@{ path = $u.rel; mode = '100644'; type = 'blob'; sha = [string]$r.sha })
  }
  foreach ($dp in $deletes) {
    [void]$tree.Add(@{ path = $dp; mode = '100644'; type = 'blob'; sha = $null })
  }

  # ---------- 建 tree / commit / 移动分支 ----------
  $tb = @{ tree = @($tree.ToArray()) }
  if ($baseTree) { $tb.base_tree = $baseTree }
  $nt = Api 'POST' "$Api/git/trees" $tb

  $msg = if ($Version) { "chore: sync v$Version ($(Get-Date -Format 'yyyy-MM-dd HH:mm'))" }
         else { "chore: sync ($(Get-Date -Format 'yyyy-MM-dd HH:mm'))" }
  $cb = @{
    message = $msg
    tree    = [string]$nt.sha
    author  = @{ name = $GitName; email = $GitMail; date = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ') }
  }
  if ($parent) { $cb.parents = @($parent) }
  $nc = Api 'POST' "$Api/git/commits" $cb

  if ($parent) {
    Api 'PATCH' "$Api/git/refs/heads/$Branch" @{ sha = [string]$nc.sha; force = $false } | Out-Null
  } else {
    Api 'POST' "$Api/git/refs" @{ ref = "refs/heads/$Branch"; sha = [string]$nc.sha } | Out-Null
  }
  $commitSha = [string]$nc.sha
  Save-State
  Say ("[ OK ] 已上传到 GitHub：https://github.com/$Owner/$Repo（" + $msg + '）') 'Green'
  Write-Result @{ ok = $true; changed = $true; commit = $commitSha; branch = $Branch; uploads = $uploads.Count; deletes = $deletes.Count }
  exit 0
}
catch {
  $code = 0
  try { $code = [int]$_.Exception.Response.StatusCode } catch { }
  $why = $_.Exception.Message
  try {
    $sr = New-Object IO.StreamReader($_.Exception.Response.GetResponseStream())
    $body = $sr.ReadToEnd(); $sr.Dispose()
    $j = $body | ConvertFrom-Json
    if ($j.message) { $why = [string]$j.message }
  } catch { }
  switch ($code) {
    401 { Say '> GitHub 令牌无效或已过期，同步失败。' 'Yellow'; Say '  重新运行 tools\set-github-token.ps1 换一个令牌。' 'Yellow' }
    403 { Say '> GitHub 令牌没有这个仓库的写权限，同步失败。' 'Yellow'; Say ('  ' + $why) 'DarkGray' }
    404 { Say '> GitHub 上找不到仓库或分支，同步失败。' 'Yellow' }
    default {
      if ($code) { Say ('> GitHub 上传失败（HTTP ' + $code + '）。') 'Red' }
      else { Say '> GitHub 上传失败（连不上 api.github.com？）。' 'Red' }
      Say ('  ' + $why) 'DarkGray'
    }
  }
  Write-Result @{ ok = $false; error = $why; code = $code }
  exit 1
}
