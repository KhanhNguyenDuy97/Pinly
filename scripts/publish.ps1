param(
  [ValidateSet('patch', 'minor')]
  [string]$Type = 'patch',
  [string]$Message = ''
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$gradlePath = Join-Path $root 'app\build.gradle'

# 1. Doc va tu dong tang versionCode + versionName trong app/build.gradle
$content = Get-Content -Path $gradlePath -Raw
if ($content -notmatch "versionCode\s+(\d+)") { throw "Khong tim thay versionCode trong app/build.gradle" }
$oldCode = [int]$Matches[1]
$newCode = $oldCode + 1

if ($content -notmatch "versionName\s+'([^']+)'") { throw "Khong tim thay versionName trong app/build.gradle" }
$oldName = $Matches[1]
$parts = $oldName.Split('.') | ForEach-Object { [int]$_ }
while ($parts.Count -lt 3) { $parts += 0 }
if ($Type -eq 'minor') {
  $parts[1] = $parts[1] + 1
  $parts[2] = 0
} else {
  $parts[2] = $parts[2] + 1
}
$newName = "$($parts[0]).$($parts[1]).$($parts[2])"
$tag = "v$newName"

$updated = [regex]::Replace($content, "versionCode\s+\d+", "versionCode $newCode", 1)
$updated = [regex]::Replace($updated, "versionName\s+'[^']+'", "versionName '$newName'", 1)
[System.IO.File]::WriteAllText($gradlePath, $updated, (New-Object System.Text.UTF8Encoding($false)))
Write-Output "Da tang phien ban: $oldName ($oldCode) -> $newName ($newCode)"

# 2. Kiem tra ma giao dien JavaScript truoc khi day len GitHub
$node = "C:\Program Files\nodejs\node.exe"
if (-not (Test-Path $node)) { $node = "node" }
& $node (Join-Path $root 'tests\check-assets.mjs')
if ($LASTEXITCODE -ne 0) { throw "Loi kiem tra ma giao dien JS." }

# 3. Luu thay doi, gan the phien ban va day len GitHub de kich hoat CI/CD
if ([string]::IsNullOrWhiteSpace($Message)) {
  $Message = "Phat hanh Pinly $tag (versionCode $newCode)"
}
git -C $root add -A
git -C $root commit -m $Message
git -C $root tag -f $tag
git -C $root push origin main
git -C $root push origin $tag

$remoteUrl = (git -C $root remote get-url origin).Trim() -replace '\.git$', ''
$apkUrl = "$remoteUrl/releases/download/$tag/Pinly-$tag.apk"
Write-Output ""
Write-Output "=== DA DAY LEN GITHUB & KICH HOAT TU DONG DONG GOI ==="
Write-Output "Phien ban : $tag (versionCode $newCode)"
Write-Output "Trang tai : $remoteUrl/releases/tag/$tag"
Write-Output "Link APK  : $apkUrl"
