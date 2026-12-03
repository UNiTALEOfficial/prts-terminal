# 保存 PRTS 更新器用的 GitHub 令牌（只需运行一次）
#
# 用法：
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\set-github-token.ps1
#   （不带参数时会提示粘贴，输入的内容不回显）
#
#   也可以直接带参数：
#   ... -File tools\set-github-token.ps1 -Token ghp_xxx
#
# 令牌用 Windows DPAPI 加密后存到 %APPDATA%\PRTS Terminal\github-token.dat，
# 只有当前 Windows 账户能解密；文件不在项目目录里，不会被同步到 GitHub。
# 更新时 tools\github-sync.ps1 会自动读取。
param([string]$Token = '', [switch]$Clear)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}

$Dir  = Join-Path $env:APPDATA 'PRTS Terminal'
$File = Join-Path $Dir 'github-token.dat'
$Plain = Join-Path $Dir 'github-token.txt'
$Owner = 'UNiTALEOfficial'
$Repo  = 'prts-terminal'

if ($Clear) {
  Remove-Item -LiteralPath $File -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $Plain -Force -ErrorAction SilentlyContinue
  Write-Host '已删除本机保存的 GitHub 令牌。' -ForegroundColor Green
  exit 0
}

if (-not $Token -and $env:PRTS_GITHUB_TOKEN) { $Token = $env:PRTS_GITHUB_TOKEN }
if (-not $Token) {
  Write-Host ''
  Write-Host '  粘贴 GitHub 令牌（输入时不显示），回车确认，直接回车取消：' -ForegroundColor Yellow
  $sec = Read-Host -AsSecureString
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
  try { $Token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}
$Token = ($Token -as [string]).Trim()
if (-not $Token) { Write-Host '没有输入令牌，已取消。' -ForegroundColor Yellow; exit 1 }

# 先验证：令牌必须能读到 UNiTALEOfficial，并且对目标仓库有写权限
$h = @{ Authorization = "Bearer $Token"; Accept = 'application/vnd.github+json'; 'User-Agent' = 'PRTS-Terminal' }
try {
  $me = Invoke-RestMethod -Uri 'https://api.github.com/user' -Headers $h -TimeoutSec 30
} catch {
  Write-Host ('令牌无效或网络不通：' + $_.Exception.Message) -ForegroundColor Red
  exit 1
}
Write-Host ('  账号：' + $me.login + '（' + $me.html_url + '）') -ForegroundColor Cyan
if ($me.login -ne $Owner) {
  Write-Host ('  [警告] 这个令牌不是 ' + $Owner + ' 的，更新时会推到它自己的仓库名下、大概率失败。') -ForegroundColor Yellow
}
try {
  $repo = Invoke-RestMethod -Uri "https://api.github.com/repos/$Owner/$Repo" -Headers $h -TimeoutSec 30
  $perm = $repo.permissions
  if ($perm -and -not $perm.push) {
    Write-Host ('  [警告] 这个令牌对 ' + $Owner + '/' + $Repo + ' 没有写权限（Contents: Read and write）。') -ForegroundColor Yellow
  } else {
    Write-Host ('  仓库可写：' + $repo.full_name) -ForegroundColor Green
  }
} catch {
  Write-Host ('  [警告] 读不到仓库 ' + $Owner + '/' + $Repo + '，可能是令牌权限不足。') -ForegroundColor Yellow
}

New-Item -ItemType Directory -Force -Path $Dir | Out-Null
$enc = ConvertFrom-SecureString (ConvertTo-SecureString $Token -AsPlainText -Force)
[IO.File]::WriteAllText($File, $enc, (New-Object Text.UTF8Encoding $false))
Remove-Item -LiteralPath $Plain -Force -ErrorAction SilentlyContinue

Write-Host ''
Write-Host ('[ OK ] 已保存到 ' + $File + '（DPAPI 加密，仅本账户可读）') -ForegroundColor Green
Write-Host '       之后每次更新完都会自动上传，不会再问。' -ForegroundColor Gray
