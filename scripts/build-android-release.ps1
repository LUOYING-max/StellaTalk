param(
    [string]$SigningConfig,
    [string]$SdkPath,
    [string]$GradlePath,
    [string]$JdkPath
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$projectRoot = Split-Path -Parent $PSScriptRoot
$androidProject = Join-Path $projectRoot 'android'
$buildCache = Join-Path $projectRoot '.cache\android'
$releaseCache = Join-Path $buildCache 'release'

if (-not $SigningConfig) {
    if ($env:YINGBAN_SIGNING_CONFIG) { $SigningConfig = $env:YINGBAN_SIGNING_CONFIG }
    else { $SigningConfig = Join-Path $env:USERPROFILE 'Documents\StellaTalkSigning\signing-config.json' }
}
$SigningConfig = [System.IO.Path]::GetFullPath($SigningConfig)
if (-not (Test-Path -LiteralPath $SigningConfig -PathType Leaf)) {
    throw 'Release signing configuration is missing. This script never creates signing keys.'
}
$signingData = Get-Content -LiteralPath $SigningConfig -Raw -Encoding UTF8 | ConvertFrom-Json
foreach ($field in @('keystorePath', 'alias', 'passwordProtectedPath', 'storeType')) {
    $property = $signingData.PSObject.Properties[$field]
    if (-not $property -or [string]::IsNullOrWhiteSpace([string]$property.Value)) {
        throw "Release signing configuration is missing the public field: $field"
    }
}
if ([string]$signingData.storeType -ne 'PKCS12') { throw 'Only PKCS12 release keystores are supported.' }
$configDirectory = Split-Path -Parent $SigningConfig
function Resolve-SigningPath([string]$Value) {
    if ([System.IO.Path]::IsPathRooted($Value)) { return [System.IO.Path]::GetFullPath($Value) }
    return [System.IO.Path]::GetFullPath((Join-Path $configDirectory $Value))
}
$keystorePath = Resolve-SigningPath ([string]$signingData.keystorePath)
$passwordProtectedPath = Resolve-SigningPath ([string]$signingData.passwordProtectedPath)
$keyAlias = [string]$signingData.alias
$projectPrefix = [System.IO.Path]::GetFullPath($projectRoot).TrimEnd('\', '/') + [System.IO.Path]::DirectorySeparatorChar
foreach ($signingPath in @($keystorePath, $passwordProtectedPath)) {
    if ($signingPath.StartsWith($projectPrefix, [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Release keystore and DPAPI files must remain outside the project directory.'
    }
    if (-not (Test-Path -LiteralPath $signingPath -PathType Leaf)) {
        throw 'A configured local release signing file is missing. No signing file will be generated or overwritten.'
    }
}

if (-not $SdkPath) {
    if ($env:ANDROID_HOME) { $SdkPath = $env:ANDROID_HOME }
    elseif ($env:ANDROID_SDK_ROOT) { $SdkPath = $env:ANDROID_SDK_ROOT }
    else { $SdkPath = Join-Path $env:LOCALAPPDATA 'Android/Sdk' }
}
if (-not $GradlePath) {
    if ($env:GRADLE_EXECUTABLE) { $GradlePath = $env:GRADLE_EXECUTABLE }
    else { $GradlePath = Join-Path $androidProject 'gradlew.bat' }
}
if (-not $JdkPath) {
    if ($env:JAVA_HOME) { $JdkPath = $env:JAVA_HOME }
    else {
        $javaCommand = Get-Command java.exe -ErrorAction Stop
        $JdkPath = Split-Path -Parent (Split-Path -Parent $javaCommand.Source)
    }
}
$buildTools = Join-Path $SdkPath 'build-tools\35.0.0'
$aaptPath = Join-Path $buildTools 'aapt.exe'
$zipalignPath = Join-Path $buildTools 'zipalign.exe'
$apksignerJar = Join-Path $buildTools 'lib\apksigner.jar'
$javaExecutable = Join-Path $JdkPath 'bin\java.exe'
foreach ($requiredPath in @(
    (Join-Path $SdkPath 'platforms\android-35\android.jar'),
    $aaptPath, $zipalignPath, $apksignerJar, $javaExecutable,
    (Join-Path $JdkPath 'bin\javac.exe'), $GradlePath
)) {
    if (-not (Test-Path -LiteralPath $requiredPath -PathType Leaf)) {
        throw "Required Android release build tool is missing: $requiredPath"
    }
}

$packageData = Get-Content -LiteralPath (Join-Path $projectRoot 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$expectedVersion = [string]$packageData.version
$gradleSource = Get-Content -LiteralPath (Join-Path $androidProject 'app\build.gradle') -Raw -Encoding UTF8
$expectedVersionCode = [regex]::Match($gradleSource, '(?m)^\s*versionCode\s+(\d+)\s*$').Groups[1].Value
$gradleVersion = [regex]::Match($gradleSource, '(?m)^\s*versionName\s+"([^"]+)"\s*$').Groups[1].Value
if (-not $expectedVersionCode -or $gradleVersion -ne $expectedVersion) {
    throw 'Android and package.json versions must agree before a release build.'
}
$expectedPackage = 'com.stellatalk.app'
# Keep the script ASCII-only for Windows PowerShell 5; these code points spell the public app name.
$expectedLabel = [string][char]0x6A31 + [char]0x7ECA
$artifactDirectory = Join-Path $projectRoot 'artifacts'
$apkArtifact = Join-Path $artifactDirectory ($expectedLabel + '-release.apk')

function Assert-ArtifactDestination([string]$Destination) {
    if (-not (Test-Path -LiteralPath $Destination)) { return }
    if (-not (Test-Path -LiteralPath $Destination -PathType Leaf)) {
        throw 'The release artifact path is not a regular file.'
    }
    # A pre-existing file must be an APK, not unrelated data or signing material.
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = $null
    try {
        $archive = [System.IO.Compression.ZipFile]::OpenRead($Destination)
        if ($null -eq $archive.GetEntry('AndroidManifest.xml')) { throw 'Not an APK.' }
    } catch { throw 'The existing release artifact is not an APK. Refusing to overwrite it.' }
    finally { if ($null -ne $archive) { $archive.Dispose() } }
}
Assert-ArtifactDestination $apkArtifact

function Get-ApkMetadata([string]$ApkPath) {
    # Capture aapt as UTF-8 instead of Windows PowerShell's legacy console code page.
    $startInfo = New-Object System.Diagnostics.ProcessStartInfo
    $startInfo.FileName = $aaptPath
    $startInfo.Arguments = 'dump badging "' + $ApkPath + '"'
    $startInfo.UseShellExecute = $false
    $startInfo.CreateNoWindow = $true
    $startInfo.RedirectStandardOutput = $true
    $startInfo.RedirectStandardError = $true
    $startInfo.StandardOutputEncoding = New-Object System.Text.UTF8Encoding($false)
    $startInfo.StandardErrorEncoding = New-Object System.Text.UTF8Encoding($false)
    $process = New-Object System.Diagnostics.Process
    $process.StartInfo = $startInfo
    try {
        $null = $process.Start()
        $outputTask = $process.StandardOutput.ReadToEndAsync()
        $errorTask = $process.StandardError.ReadToEndAsync()
        $process.WaitForExit()
        $badging = $outputTask.Result
        $null = $errorTask.Result
        if ($process.ExitCode -ne 0) { throw 'aapt could not read the release APK metadata.' }
    } finally { $process.Dispose() }
    $packageLine = [regex]::Match($badging, '(?m)^package: .*$').Value
    $actualPackage = [regex]::Match($packageLine, "\bname='([^']+)'").Groups[1].Value
    $actualVersion = [regex]::Match($packageLine, "\bversionName='([^']+)'").Groups[1].Value
    $actualVersionCode = [regex]::Match($packageLine, "\bversionCode='([^']+)'").Groups[1].Value
    $actualLabel = [regex]::Match($badging, "(?m)^application-label:'([^']*)'").Groups[1].Value
    $debuggable = [regex]::IsMatch($badging, '(?m)^application-debuggable(?:\s|$)')
    if ($actualPackage -ne $expectedPackage -or $actualLabel -ne $expectedLabel) {
        throw 'The release APK package or application label is not the expected application.'
    }
    if ($actualVersion -ne $expectedVersion -or $actualVersionCode -ne $expectedVersionCode) {
        throw 'The release APK version does not match the source version.'
    }
    if ($debuggable) { throw 'Refusing to distribute a debuggable APK as release.' }
    return [pscustomobject]@{
        Package = $actualPackage; Label = $actualLabel; Version = $actualVersion
        VersionCode = $actualVersionCode; Debuggable = $false
    }
}

New-Item -ItemType Directory -Path $releaseCache -Force | Out-Null
$env:JAVA_HOME = $JdkPath
$env:ANDROID_HOME = $SdkPath
$env:ANDROID_SDK_ROOT = $SdkPath
$env:ANDROID_USER_HOME = Join-Path $buildCache 'user-home'
if (-not $env:GRADLE_USER_HOME) { $env:GRADLE_USER_HOME = Join-Path $buildCache 'gradle-home' }
$sdkProperty = $SdkPath.Replace('\', '/')
Set-Content -LiteralPath (Join-Path $androidProject 'local.properties') -Value "sdk.dir=$sdkProperty" -Encoding ASCII

& $GradlePath --no-daemon --console=plain --stacktrace --project-dir $androidProject assembleRelease
if ($LASTEXITCODE -ne 0) { throw 'Android unsigned release build failed.' }
$unsignedApk = Join-Path $androidProject 'app\build\outputs\apk\release\app-release-unsigned.apk'
if (-not (Test-Path -LiteralPath $unsignedApk -PathType Leaf)) {
    throw 'Gradle did not produce the expected unsigned release APK. Check the release build type.'
}
$null = Get-ApkMetadata $unsignedApk
$alignedApk = Join-Path $releaseCache 'app-release-aligned.apk'
$signedApk = Join-Path $releaseCache 'app-release-signed.apk'
& $zipalignPath -P 16 -f -v 4 $unsignedApk $alignedApk
if ($LASTEXITCODE -ne 0) { throw 'Release APK alignment failed.' }

# Decrypt only for the signer process. Never put a password in arguments, logs, Gradle, or source files.
$passwordEnvironmentName = 'YINGBAN_RELEASE_STORE_PASSWORD'
$previousPassword = [Environment]::GetEnvironmentVariable($passwordEnvironmentName, 'Process')
$securePassword = $null
$passwordPointer = [IntPtr]::Zero
$protectedPassword = $null
try {
    try {
        $protectedPassword = (Get-Content -LiteralPath $passwordProtectedPath -Raw -Encoding UTF8).Trim()
        $securePassword = ConvertTo-SecureString -String $protectedPassword -ErrorAction Stop
        if ($securePassword.Length -eq 0) { throw 'Empty signing password.' }
    } catch { throw 'Cannot unlock signing credentials with this Windows user. Check the local DPAPI configuration.' }
    $passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
    [Environment]::SetEnvironmentVariable($passwordEnvironmentName, [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer), 'Process')
    $signArguments = @(
        '-jar', $apksignerJar, 'sign', '--ks', $keystorePath, '--ks-type', 'PKCS12',
        '--ks-key-alias', $keyAlias, '--ks-pass', ('env:' + $passwordEnvironmentName),
        '--key-pass', ('env:' + $passwordEnvironmentName), '--v4-signing-enabled', 'false',
        '--out', $signedApk, $alignedApk
    )
    & $javaExecutable @signArguments
    if ($LASTEXITCODE -ne 0) { throw 'Release APK signing failed.' }
} finally {
    [Environment]::SetEnvironmentVariable($passwordEnvironmentName, $previousPassword, 'Process')
    if ($passwordPointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer) }
    if ($null -ne $securePassword) { $securePassword.Dispose() }
    $protectedPassword = $null
    $previousPassword = $null
}

$signatureReport = & $javaExecutable -jar $apksignerJar verify --verbose --print-certs $signedApk
$signatureExitCode = $LASTEXITCODE
$signatureReport | ForEach-Object { Write-Output $_ }
if ($signatureExitCode -ne 0) { throw 'The release APK signature did not verify.' }
if (($signatureReport -join "`n") -match 'certificate DN:.*CN=Android Debug(?:,|$)') {
    throw 'Refusing to distribute an APK with the Android Debug certificate as release.'
}
& $zipalignPath -c -P 16 -v 4 $signedApk
if ($LASTEXITCODE -ne 0) { throw 'The signed release APK alignment did not verify.' }
$metadata = Get-ApkMetadata $signedApk
New-Item -ItemType Directory -Path $artifactDirectory -Force | Out-Null
Assert-ArtifactDestination $apkArtifact
# Only a validated build artifact is replaced; keystore and DPAPI files are never written.
Copy-Item -LiteralPath $signedApk -Destination $apkArtifact -Force
Get-Item -LiteralPath $apkArtifact | Select-Object FullName, Length, LastWriteTime
Write-Output ('PACKAGE: ' + $metadata.Package)
Write-Output ('APP_NAME: ' + $metadata.Label)
Write-Output ('VERSION: ' + $metadata.Version + ' / versionCode ' + $metadata.VersionCode)
Write-Output 'DEBUGGABLE: false'
Write-Output ('SHA256: ' + (Get-FileHash -LiteralPath $apkArtifact -Algorithm SHA256).Hash)
