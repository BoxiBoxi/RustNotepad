# Đóng gói RustNotepad thành MSIX để upload lên Microsoft Store (Partner Center).
#
# Chạy sau "npm run tauri build". Ví dụ:
#   .\scripts\build-msix.ps1 -IdentityName "12345Ten.RustNotepad" -Publisher "CN=XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX" -PublisherDisplayName "Ten Nha Phat Hanh"
# Ba giá trị trên lấy ở Partner Center › app của bạn › Product management › Product identity.
# Không truyền thì dùng giá trị thử (chỉ để kiểm tra, Store sẽ từ chối).
#
# Thêm -Sign để tự tạo chứng chỉ thử và ký gói, cài thử trên máy này (cần quyền admin để tin chứng chỉ).
param(
  [string]$IdentityName = "RustNotepad.Test",
  [string]$Publisher = "CN=RustNotepad Test",
  [string]$PublisherDisplayName = "RustNotepad",
  [switch]$Sign
)
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent

$conf = Get-Content "$root\src-tauri\tauri.conf.json" -Raw | ConvertFrom-Json
$version = "$($conf.version).0"   # Store cần 4 số, số cuối là 0
$exe = "$root\src-tauri\target\release\rustnotepad.exe"
if (-not (Test-Path $exe)) { throw "Chưa có $exe. Chạy 'npm run tauri build' trước." }

$kit = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\makeappx.exe" | Sort-Object FullName | Select-Object -Last 1
if (-not $kit) { throw "Không thấy makeappx.exe. Cài Windows SDK." }
$bin = $kit.DirectoryName

$stage = "$root\src-tauri\target\msix\stage"
$outDir = "$root\src-tauri\target\msix"
if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
New-Item -ItemType Directory -Force "$stage\Assets" | Out-Null

Copy-Item $exe $stage
Copy-Item "$root\packaging\msix\Assets\*" "$stage\Assets\"
$manifest = (Get-Content "$root\packaging\msix\AppxManifest.template.xml" -Raw -Encoding UTF8).
  Replace("{{IDENTITY_NAME}}", $IdentityName).
  Replace("{{PUBLISHER}}", [Security.SecurityElement]::Escape($Publisher)).
  Replace("{{PUBLISHER_DISPLAY_NAME}}", [Security.SecurityElement]::Escape($PublisherDisplayName)).
  Replace("{{VERSION}}", $version)
[IO.File]::WriteAllText("$stage\AppxManifest.xml", $manifest, (New-Object Text.UTF8Encoding $false))

# resources.pri cho các ảnh scale-100/200, targetsize…
Push-Location $stage
& "$bin\makepri.exe" createconfig /cf priconfig.xml /dq en-US /o | Out-Null
# gói đơn (không phải bundle): gom mọi ảnh vào một resources.pri, không tách theo scale
$cfg = Get-Content priconfig.xml -Raw
[IO.File]::WriteAllText("$stage\priconfig.xml", ($cfg -replace '(?s)<packaging>.*?</packaging>', ''))
& "$bin\makepri.exe" new /pr . /cf priconfig.xml /of resources.pri /o | Out-Null
Remove-Item priconfig.xml
Pop-Location

$msix = "$outDir\RustNotepad_${version}_x64.msix"
& "$bin\makeappx.exe" pack /d $stage /p $msix /o | Out-Null
if ($LASTEXITCODE -ne 0) { throw "makeappx lỗi ($LASTEXITCODE)" }

if ($Sign) {
  $cert = New-SelfSignedCertificate -Type Custom -Subject $Publisher -KeyUsage DigitalSignature `
    -FriendlyName "RustNotepad test" -CertStoreLocation "Cert:\CurrentUser\My" `
    -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.3", "2.5.29.19={text}")
  & "$bin\signtool.exe" sign /fd SHA256 /sha1 $cert.Thumbprint $msix | Out-Null
  Export-Certificate -Cert $cert -FilePath "$outDir\RustNotepad-test.cer" | Out-Null
  Write-Host "Đã ký thử. Tin chứng chỉ $outDir\RustNotepad-test.cer (Local Machine › Trusted People) rồi mở file .msix để cài."
}

Write-Host "Xong: $msix"
