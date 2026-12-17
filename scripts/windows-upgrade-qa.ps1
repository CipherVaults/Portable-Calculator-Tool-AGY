# Only run this on a disposable Windows runner. Use the real local store.
# The fixture is a second package with the same identity and a higher beta
# number. Only the original files in dist-windows can be uploaded.
$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest
if (!$IsWindows -or $env:GITHUB_ACTIONS -ne "true" -or $env:RUNNER_ENVIRONMENT -ne "github-hosted") {
    throw "Use the Windows release job on a fresh GitHub-hosted runner."
}
$root = (Get-Location).Path
$version = (Get-Content -LiteralPath "src-tauri/tauri.conf.json" -Raw | ConvertFrom-Json).version
if ($version -notmatch '^(\d+\.\d+\.\d+)-beta\.(\d+)$') { throw "Expected a numbered beta" }
$next = $Matches[1] + '-beta.' + ([int]$Matches[2] + 1)
$files = Join-Path $root "dist-windows"
$original = Get-ChildItem -LiteralPath $files -File | Get-FileHash
if ($original.Count -ne 3) { throw "Expected the staged setup, MSI and portable zip" }
$prefix = Join-Path $files "portable-calculator-tool-v$version-windows"
$fixture = Join-Path $env:RUNNER_TEMP "pct-update-fixture"
New-Item -Path $fixture -ItemType Directory | Out-Null
$archive = Join-Path $fixture "native.tar"
# Tauri embeds these source icons at compile time, separately from frontendDist.
git archive --format=tar --output=$archive HEAD Cargo.toml Cargo.lock crates src-tauri rust-toolchain.toml web/src/install-icons
if ($LASTEXITCODE) { throw "Unable to prepare the upgrade fixture" }
tar -xf $archive -C $fixture
if ($LASTEXITCODE) { throw "Unable to unpack the upgrade fixture" }
foreach ($image in "192x192.png", "daylight/192x192.png", "retro/192x192.png") {
    $path = "web/src/install-icons/$image"
    if ((Get-FileHash -LiteralPath "$fixture/$path").Hash -ne (Get-FileHash -LiteralPath $path).Hash) {
        throw "The fixture must use the original launcher image at $path"
    }
}
New-Item -Path "$fixture/target" -ItemType Directory | Out-Null
Copy-Item -LiteralPath "target/web" -Destination "$fixture/target/web" -Recurse
foreach ($path in "src-tauri/Cargo.toml","src-tauri/tauri.conf.json","Cargo.lock","crates/pcalc-api/Cargo.toml","crates/pcalc-store/Cargo.toml","crates/pcalc-wasm/Cargo.toml") {
    $file = Join-Path $fixture $path
    $text = [System.IO.File]::ReadAllText($file)
    $updated = $text.Replace('"' + $version + '"', '"' + $next + '"')
    if ($text -eq $updated) { throw "Missing version in $path" }
    [System.IO.File]::WriteAllText($file, $updated)
}
$target = Join-Path $root "target"
# Tauri restores the original executable after packaging. The two installers
# set the three-byte bundle type before embedding the file. Predict each
# complete digest from that original. Never normalize the installed program.
function Get-PctBundleHashes([string]$Executable) {
    $bytes = [System.IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $Executable).ProviderPath)
    $prefix = '__TAURI_BUNDLE_TYPE_VAR_'
    $text = [System.Text.Encoding]::Latin1.GetString($bytes)
    $offset = $text.IndexOf($prefix, [StringComparison]::Ordinal)
    if ($offset -lt 0 -or $offset -ne $text.LastIndexOf($prefix, [StringComparison]::Ordinal) -or
        $text.Substring($offset + $prefix.Length, 3) -cne 'UNK') {
        throw "Expected one unpatched Tauri bundle marker in the portable program"
    }
    $hashes = @{}
    foreach ($marker in @('UNK', 'MSI', 'NSS')) {
        [System.Text.Encoding]::ASCII.GetBytes($marker).CopyTo($bytes, $offset + $prefix.Length)
        $hashes[$marker] = [Convert]::ToHexString([System.Security.Cryptography.SHA256]::HashData($bytes))
    }
    return $hashes
}
$firstHash = Get-PctBundleHashes "$target/release/portable-calculator-tool.exe"
$env:CARGO_TARGET_DIR = $target
Push-Location -LiteralPath $fixture
try {
    cargo tauri build --ci --bundles nsis,msi -- --locked
    if ($LASTEXITCODE) { throw "Could not build the temporary upgrade" }
} finally { Pop-Location }
$second = Join-Path $target "release/portable-calculator-tool.exe"
$secondHash = Get-PctBundleHashes $second
if ($secondHash.UNK -eq $firstHash.UNK) { throw "The fixture must be a different executable" }
$settings = @(Get-ChildItem -LiteralPath "$target/release/bundle/nsis" -Filter "*$next*setup*.exe" -File)
$packages = @(Get-ChildItem -LiteralPath "$target/release/bundle/msi" -Filter "*$next*.msi" -File)
if ($settings.Count -ne 1 -or $packages.Count -ne 1) { throw "Missing upgrade package for $next" }

function Invoke-PctInstaller([string]$Program, [string[]]$Arguments) {
    $process = Start-Process -FilePath $Program -ArgumentList $Arguments -WindowStyle Hidden -Wait -PassThru
    if ($process.ExitCode -ne 0) { throw "$Program failed with exit code $($process.ExitCode)" }
}
# The hosted Windows image runs elevated. WebView2 drops environment
# flags from elevated processes. Use the documented per-executable setting
# for this one test, on loopback, and refuse to replace an existing value.
function Test-PctWebView([string]$Format, [string]$Phase, [string]$Expected, [string]$Executable) {
    if (!$IsWindows -or $env:GITHUB_ACTIONS -ne "true" -or $env:RUNNER_ENVIRONMENT -ne "github-hosted") {
        throw "The session check requires a disposable GitHub-hosted runner."
    }
    $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
    try {
        $listener.Start()
        $port = $listener.LocalEndpoint.Port
    } finally { $listener.Stop() }
    $app = 'portable-calculator-tool.exe'
    $flags = "--mute-audio --remote-debugging-port=$port --remote-debugging-address=127.0.0.1"
    $path = 'SOFTWARE\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments'
    $key = [Microsoft.Win32.Registry]::LocalMachine.CreateSubKey($path)
    try {
        if ($key.GetValueNames() -contains $app) { throw "Existing test configuration for $app" }
        $key.SetValue($app, $flags, [Microsoft.Win32.RegistryValueKind]::String)
        try {
            node scripts/installed-session-qa.mjs $Format $Phase $Expected $port $Executable
            if ($LASTEXITCODE) { throw "$Format $Phase did not preserve the worksheet and History" }
        } finally {
            if ($key.GetValue($app) -cne $flags) { throw "WebView2 test configuration changed" }
            $key.DeleteValue($app)
            if ($key.GetValueNames() -contains $app) { throw "Failed to remove the test setting" }
        }
    } finally { $key.Dispose() }
}
function Test-PctSession([string]$Format, [string]$Phase, [string]$Expected, [string]$Hash, [string]$Directory) {
    $exe = Join-Path $Directory "portable-calculator-tool.exe"
    if ((Get-FileHash -LiteralPath $exe).Hash -ne $Hash) { throw "Wrong installed program for $Format $Expected" }
    Test-PctWebView $Format $Phase $Expected $exe
}
function Assert-PctUninstalled([string]$Directory) {
    $exe = Join-Path $Directory "portable-calculator-tool.exe"
    for ($i = 0; $i -lt 30 -and (Test-Path -LiteralPath $exe); $i++) { Start-Sleep -Seconds 1 }
    if (Test-Path -LiteralPath $exe) { throw "Installed executable remained at $exe" }
}

$portable = Join-Path $env:RUNNER_TEMP "pct-portable"
Expand-Archive -LiteralPath "$prefix-portable.zip" -DestinationPath $portable
Test-PctSession portable save $version $firstHash.UNK $portable
Copy-Item -LiteralPath $second -Destination $portable -Force
Test-PctSession portable read $next $secondHash.UNK $portable

$msi = Join-Path $env:RUNNER_TEMP "pct-msi"
$options = @("/qn", "/norestart", ('INSTALLDIR="' + $msi + '"'))
Invoke-PctInstaller msiexec.exe (@("/i", ('"' + $prefix + '-x64.msi"')) + $options)
Test-PctSession msi save $version $firstHash.MSI $msi
Invoke-PctInstaller msiexec.exe (@("/i", ('"' + $packages[0].FullName + '"')) + $options)
Test-PctSession msi read $next $secondHash.MSI $msi
Invoke-PctInstaller msiexec.exe @("/x", ('"' + $packages[0].FullName + '"'), "/qn", "/norestart")
Assert-PctUninstalled $msi

# In "both" mode MultiUser.nsh selects the per-user Programs directory
# during initialization, after NSIS has processed /D. Test the normal user
# choice. Verify the Windows registration before opening either installation.
function Confirm-PctSetup([object]$Record, [string]$Expected, [string]$Local) {
    $location = $Record.InstallLocation.Trim('"')
    if ($Record.DisplayVersion -cne $Expected -or $Record.CurrentUser -ne "1" -or
        $Record.MainBinaryName -ne "portable-calculator-tool.exe" -or
        $location -ne (Join-Path $Local "Programs\Portable Calculator Tool") -or
        $Record.UninstallString.Trim('"') -ne (Join-Path $location "uninstall.exe")) {
        throw "Unexpected per-user Setup registration for $Expected"
    }
    return $location
}
$setupKey = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Portable Calculator Tool"
if (Test-Path -LiteralPath $setupKey) { throw "Setup is already registered" }
$options = @("/S", "/CurrentUser")
Invoke-PctInstaller "$prefix-x64-setup.exe" $options
$nsis = Confirm-PctSetup (Get-ItemProperty -LiteralPath $setupKey) $version $env:LOCALAPPDATA
Test-PctSession nsis save $version $firstHash.NSS $nsis
Invoke-PctInstaller $settings[0].FullName $options
$updated = Confirm-PctSetup (Get-ItemProperty -LiteralPath $setupKey) $next $env:LOCALAPPDATA
if ($updated -ne $nsis) { throw "Setup moved the application during the upgrade" }
Test-PctSession nsis read $next $secondHash.NSS $updated
Invoke-PctInstaller "$nsis/uninstall.exe" $options
Assert-PctUninstalled $nsis
if (Test-Path -LiteralPath $setupKey) { throw "Setup is still registered after uninstall" }
foreach ($file in $original) {
    if ((Get-FileHash -LiteralPath $file.Path).Hash -ne $file.Hash) { throw "A release asset changed" }
}
Write-Output "The three original release files are unchanged after the simulated update."
