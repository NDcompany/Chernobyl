# Builds release\CHERNOBYL-Setup.exe (ADR-023): the Windows app with the companion inside, using the
# C# compiler that ships with Windows. Build the companion first (cargo build --release).
#   powershell -ExecutionPolicy Bypass -File apps\windows\build.ps1
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$companion = Join-Path $root 'services\companion-rs\target\release\chernobyl-companion.exe'
if (-not (Test-Path $companion)) { throw "No companion at $companion. Run: cargo build --release --manifest-path services\companion-rs\Cargo.toml" }
$link = if ($env:CHERNOBYL_LINK) { $env:CHERNOBYL_LINK } else { Join-Path $root 'services\link-rs\target\release\chernobyl-link.exe' }
if (-not (Test-Path $link)) { throw "No link at $link. Run: cargo build --release --manifest-path services\link-rs\Cargo.toml" }
$net = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$out = Join-Path $root 'release'
New-Item -ItemType Directory -Force $out | Out-Null
$version = ([regex]'(?m)^version = "([0-9.]+)"').Match([IO.File]::ReadAllText((Join-Path $root 'services\companion-rs\Cargo.toml'))).Groups[1].Value
$info = Join-Path $out 'AppVersion.cs'
[IO.File]::WriteAllText($info, "[assembly: System.Reflection.AssemblyVersion(""$version.0"")]`r`n[assembly: System.Reflection.AssemblyFileVersion(""$version.0"")]`r`n")
$exe = Join-Path $out 'CHERNOBYL-Setup.exe'
$refs = 'WPF\PresentationFramework.dll', 'WPF\PresentationCore.dll', 'WPF\WindowsBase.dll', 'System.Xaml.dll', 'System.Web.Extensions.dll', 'System.Management.dll', 'System.Windows.Forms.dll', 'System.Drawing.dll', 'System.Core.dll', 'Microsoft.CSharp.dll' | ForEach-Object { "/r:$(Join-Path $net $_)" }
& (Join-Path $net 'csc.exe') /nologo /target:winexe /platform:x64 /optimize+ /warnaserror+ /codepage:65001 "/out:$exe" `
  "/win32icon:$(Join-Path $root 'services\companion-rs\assets\chernobyl.ico')" "/win32manifest:$(Join-Path $PSScriptRoot 'app.manifest')" `
  "/resource:$companion,companion.exe" "/resource:$link,link.exe" "/resource:$(Join-Path $PSScriptRoot 'Main.xaml'),Main.xaml" $refs (Join-Path $PSScriptRoot 'App.cs') $info
$code = $LASTEXITCODE
Remove-Item $info
if ($code -ne 0) { throw "csc failed ($code)" }
# a windowed program: wait for it, then read what it wrote
$log = Join-Path $out 'app-self-test.txt'
$p = Start-Process $exe '--self-test' -PassThru -Wait -RedirectStandardError $log
Get-Content $log
Remove-Item $log
if ($p.ExitCode -ne 0) { throw 'the app failed its self-test' }
Write-Host "Built $exe ($version, $([math]::Round((Get-Item $exe).Length / 1MB, 1)) MB)"
