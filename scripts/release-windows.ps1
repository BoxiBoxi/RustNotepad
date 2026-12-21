# Build bản cài Windows (setup.exe + .msi) có chữ ký tự cập nhật và tải lên release GitHub.
#
#   .\scripts\release-windows.ps1            # tag = v<version trong tauri.conf.json>
#   .\scripts\release-windows.ps1 -NoUpload  # chỉ build
#
# Cần khoá ký cập nhật (tạo một lần bằng: npx tauri signer generate -w $HOME\.tauri\oxpad-updater.key).
# Mặc định đọc $HOME\.tauri\oxpad-updater.key, hoặc đặt biến TAURI_SIGNING_PRIVATE_KEY.
# Release phải có sẵn trên GitHub (tạo bằng gh release create hoặc trên web).
# Sau khi đủ bản cài các nền tảng: node scripts/publish-release.mjs <tag>
param([switch]$NoUpload)
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root

$version = (Get-Content src-tauri\tauri.conf.json -Raw | ConvertFrom-Json).version
$tag = "v$version"

if (-not $env:TAURI_SIGNING_PRIVATE_KEY) {
  $keyFile = Join-Path $HOME ".tauri\oxpad-updater.key"
  if (-not (Test-Path $keyFile)) { throw "Không thấy khoá ký cập nhật $keyFile" }
  $env:TAURI_SIGNING_PRIVATE_KEY = Get-Content $keyFile -Raw
}
if ($null -eq $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD) { $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = "" }

# tauri.updater.conf.json bật createUpdaterArtifacts (tạo file .sig): chỉ dùng khi phát hành,
# để build thường không bị đòi khoá
# Tauri ghi log ra stderr: PowerShell 5.1 coi đó là lỗi khi ErrorActionPreference = Stop
$ErrorActionPreference = "Continue"
npx tauri build --config src-tauri/tauri.updater.conf.json
$code = $LASTEXITCODE
$ErrorActionPreference = "Stop"
if ($code -ne 0) { throw "tauri build lỗi ($code)" }

$b = "src-tauri\target\release\bundle"
$files = @(
  "$b\nsis\Oxpad_${version}_x64-setup.exe", "$b\nsis\Oxpad_${version}_x64-setup.exe.sig",
  "$b\msi\Oxpad_${version}_x64_en-US.msi", "$b\msi\Oxpad_${version}_x64_en-US.msi.sig"
)
foreach ($f in $files) { if (-not (Test-Path $f)) { throw "Thiếu $f" } }
$files | ForEach-Object { "{0,10:N0}  {1}" -f (Get-Item $_).Length, $_ }

if ($NoUpload) { return }
$ErrorActionPreference = "Continue"
gh release upload $tag @files --clobber --repo BoxiBoxi/RustNotepad
$code = $LASTEXITCODE
$ErrorActionPreference = "Stop"
if ($code -ne 0) { throw "Tải lên release $tag lỗi" }
Write-Host "Đã tải lên $tag. Khi đủ bản cài mọi nền tảng: node scripts/publish-release.mjs $tag"
