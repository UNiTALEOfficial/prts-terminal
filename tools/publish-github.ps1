# 单独把当前安装目录的源码推到 GitHub，并把 dist 里的安装包发成 Release。
# 2026-12-10 从 update.ps1 拆出来：update.bat 装完就立刻重开 PRTS，
# 上传慢就让它慢慢传，不挡开机。由根目录的 上传到GitHub.bat 双击调用。
param(
  [string]$RootDir = '',
  [string]$Version = ''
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
function Line { Say ('-' * 56) 'DarkGray' }

$Root = if ($RootDir) { $RootDir.TrimEnd('\') } else { (Split-Path -Parent $PSScriptRoot).TrimEnd('\') }
if (-not $Version) {
  $vf = Join-Path $Root 'VERSION'
  if (Test-Path -LiteralPath $vf) { $Version = ([string](Get-Content -LiteralPath $vf -Raw)).Trim() }
}

$TokenFile = Join-Path $env:APPDATA 'PRTS Terminal\github-token.dat'
if (-not $env:PRTS_GITHUB_TOKEN -and -not (Test-Path -LiteralPath $TokenFile)) {
  Say '> 没有找到 GitHub 令牌。先运行 tools\set-github-token.ps1。' 'Red'
  exit 1
}

Say ''
Say '  PRTS TERMINAL  //  PUBLISH SEQUENCE' 'Yellow'
Line
Say ('  源码目录：' + $Root)
Say ('  版本：' + $Version)
Line

$fail = 0
$resultFile = Join-Path $env:TEMP ('prts-sync-result-' + [guid]::NewGuid().ToString('N') + '.json')
try { Remove-Item -LiteralPath $resultFile -Force -ErrorAction SilentlyContinue } catch { }
$sync = Join-Path $Root 'tools\github-sync.ps1'
$commitSha = ''
if (Test-Path -LiteralPath $sync) {
  Say '> 1/2 同步源码到 GitHub…' 'Cyan'
  try {
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $sync -Root $Root -Version $Version -ResultFile $resultFile
    if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) { throw ('退出码 ' + $LASTEXITCODE) }
    $res = $null
    if (Test-Path -LiteralPath $resultFile) {
      try { $res = Get-Content -LiteralPath $resultFile -Raw -Encoding UTF8 | ConvertFrom-Json } catch { $res = $null }
    }
    if ($null -eq $res) { throw '同步没有返回结果文件' }
    if ($res.ok -ne $true) { throw ('同步结果不是成功：' + [string]$res.error) }
    $commitSha = [string]$res.commit
    if ($commitSha -notmatch '^[0-9a-fA-F]{40}$') { throw ('同步结果缺少合法的 commit（' + $commitSha + '）') }
    Say ('  已同步到提交 ' + $commitSha.Substring(0, 12)) 'DarkGray'
  } catch {
    Say ('> 源码同步失败：' + $_.Exception.Message) 'Yellow'
    $fail = 1
  }
} else {
  Say '> 找不到 tools\github-sync.ps1，跳过源码同步。' 'Yellow'
  $fail = 1
}
try { Remove-Item -LiteralPath $resultFile -Force -ErrorAction SilentlyContinue } catch { }

# 源码同步失败时绝不发布 Release：否则会把安装包挂到旧的 / 不存在的提交上
if (-not $fail) {
  $pub = Join-Path $Root 'tools\publish-release.ps1'
  if (Test-Path -LiteralPath $pub) {
    Say '> 2/2 发布 Release…' 'Cyan'
    try {
      & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $pub -CommitSha $commitSha
      if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) { throw ('退出码 ' + $LASTEXITCODE) }
    } catch {
      Say ('> Release 发布失败：' + $_.Exception.Message) 'Yellow'
      $fail = 1
    }
  } else {
    Say '> 找不到 tools\publish-release.ps1，跳过 Release 发布。' 'Yellow'
    $fail = 1
  }
}

Line
if ($fail) {
  Say '[部分失败] 本机更新不受影响，检查上面的报错后重试。' 'Yellow'
  exit 1
}
Say '[ OK ] 上传与发布完成。' 'Green'
exit 0
