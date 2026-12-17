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
$firstHash = (Get-FileHash -LiteralPath "$target/release/portable-calculator-tool.exe").Hash
$env:CARGO_TARGET_DIR = $target
Push-Location -LiteralPath $fixture
try {
    cargo tauri build --ci --bundles nsis,msi -- --locked
    if ($LASTEXITCODE) { throw "Could not build the temporary upgrade" }
} finally { Pop-Location }
$second = Join-Path $target "release/portable-calculator-tool.exe"
$secondHash = (Get-FileHash -LiteralPath $second).Hash
if ($secondHash -eq $firstHash) { throw "The fixture must be a different executable" }
$settings = @(Get-ChildItem -LiteralPath "$target/release/bundle/nsis" -Filter "*$next*setup*.exe" -File)
$packages = @(Get-ChildItem -LiteralPath "$target/release/bundle/msi" -Filter "*$next*.msi" -File)
if ($settings.Count -ne 1 -or $packages.Count -ne 1) { throw "Missing upgrade package for $next" }

function Invoke-PctInstaller([string]$Program, [string[]]$Arguments) {
    $process = Start-Process -FilePath $Program -ArgumentList $Arguments -WindowStyle Hidden -Wait -PassThru
    if ($process.ExitCode -ne 0) { throw "$Program failed with exit code $($process.ExitCode)" }
}
function Test-PctSession([string]$Format, [string]$Phase, [string]$Expected, [string]$Hash) {
    $exe = Join-Path $env:RUNNER_TEMP "pct-$Format/portable-calculator-tool.exe"
    if ((Get-FileHash -LiteralPath $exe).Hash -ne $Hash) { throw "Wrong installed program for $Format $Expected" }
    node scripts/installed-session-qa.mjs $Format $Phase $Expected
    if ($LASTEXITCODE) { throw "$Format $Phase did not preserve the worksheet and History" }
}
function Assert-PctUninstalled([string]$Directory) {
    $exe = Join-Path $Directory "portable-calculator-tool.exe"
    for ($i = 0; $i -lt 30 -and (Test-Path -LiteralPath $exe); $i++) { Start-Sleep -Seconds 1 }
    if (Test-Path -LiteralPath $exe) { throw "Installed executable remained at $exe" }
}

$portable = Join-Path $env:RUNNER_TEMP "pct-portable"
Expand-Archive -LiteralPath "$prefix-portable.zip" -DestinationPath $portable
Test-PctSession portable save $version $firstHash
Copy-Item -LiteralPath $second -Destination $portable -Force
Test-PctSession portable read $next $secondHash

$msi = Join-Path $env:RUNNER_TEMP "pct-msi"
$options = @("/qn", "/norestart", ('INSTALLDIR="' + $msi + '"'))
Invoke-PctInstaller msiexec.exe (@("/i", ('"' + $prefix + '-x64.msi"')) + $options)
Test-PctSession msi save $version $firstHash
Invoke-PctInstaller msiexec.exe (@("/i", ('"' + $packages[0].FullName + '"')) + $options)
Test-PctSession msi read $next $secondHash
Invoke-PctInstaller msiexec.exe @("/x", ('"' + $packages[0].FullName + '"'), "/qn", "/norestart")
Assert-PctUninstalled $msi

$nsis = Join-Path $env:RUNNER_TEMP "pct-nsis"
$options = @("/S", "/CURRENTUSER", "/D=$nsis")
Invoke-PctInstaller "$prefix-x64-setup.exe" $options
Test-PctSession nsis save $version $firstHash
Invoke-PctInstaller $settings[0].FullName $options
Test-PctSession nsis read $next $secondHash
Invoke-PctInstaller "$nsis/uninstall.exe" @("/S", "/CURRENTUSER")
Assert-PctUninstalled $nsis
foreach ($file in $original) {
    if ((Get-FileHash -LiteralPath $file.Path).Hash -ne $file.Hash) { throw "A release asset changed" }
}
Write-Output "The three original release files are unchanged after the simulated update."
