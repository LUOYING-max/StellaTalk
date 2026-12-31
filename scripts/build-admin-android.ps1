param(
    [string]$SdkPath,
    [string]$GradlePath,
    [string]$JdkPath
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$androidProject = Join-Path $projectRoot 'android-admin'
$buildCache = Join-Path $projectRoot '.cache\android'
& node (Join-Path $PSScriptRoot 'admin-version.mjs') check
if ($LASTEXITCODE -ne 0) { throw 'Administrator version validation failed.' }
$expectedVersion = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $projectRoot 'admin-version.json') | ConvertFrom-Json
$stagedVersion = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $androidProject 'app\src\main\assets\public\admin-version.json') | ConvertFrom-Json
if ($stagedVersion.version -ne $expectedVersion.version -or $stagedVersion.versionCode -ne $expectedVersion.versionCode -or $stagedVersion.packageName -ne $expectedVersion.packageName) {
    throw 'Administrator web assets have a stale or incorrect version. Run npm run admin:apk.'
}

if (-not $SdkPath) {
    if ($env:ANDROID_HOME) { $SdkPath = $env:ANDROID_HOME }
    elseif ($env:ANDROID_SDK_ROOT) { $SdkPath = $env:ANDROID_SDK_ROOT }
    else { $SdkPath = Join-Path $env:LOCALAPPDATA 'Android/Sdk' }
}
if (-not $GradlePath) {
    if ($env:GRADLE_EXECUTABLE) { $GradlePath = $env:GRADLE_EXECUTABLE }
    else { $GradlePath = (Get-Command gradle.bat -ErrorAction Stop).Source }
}
if (-not $JdkPath) {
    if ($env:JAVA_HOME) { $JdkPath = $env:JAVA_HOME }
    else {
        $javaCommand = Get-Command java.exe -ErrorAction Stop
        $JdkPath = Split-Path -Parent (Split-Path -Parent $javaCommand.Source)
    }
}
foreach ($requiredPath in @(
    (Join-Path $SdkPath 'platforms\android-35\android.jar'),
    (Join-Path $SdkPath 'build-tools\35.0.0\apksigner.bat'),
    (Join-Path $SdkPath 'build-tools\35.0.0\aapt.exe'),
    (Join-Path $JdkPath 'bin\javac.exe'),
    (Join-Path $JdkPath 'bin\keytool.exe'),
    $GradlePath,
    (Join-Path $androidProject 'app\src\main\assets\public\index.html')
)) {
    if (-not (Test-Path -LiteralPath $requiredPath -PathType Leaf)) {
        throw "Required administrator build input is missing: $requiredPath"
    }
}

New-Item -ItemType Directory -Path $buildCache -Force | Out-Null
$env:JAVA_HOME = $JdkPath
$env:ANDROID_HOME = $SdkPath
$env:ANDROID_SDK_ROOT = $SdkPath
$env:ANDROID_USER_HOME = Join-Path $buildCache 'user-home'
if (-not $env:GRADLE_USER_HOME) {
    $env:GRADLE_USER_HOME = Join-Path $buildCache 'gradle-home'
}
$sdkProperty = $SdkPath.Replace('\', '/')
Set-Content -LiteralPath (Join-Path $androidProject 'local.properties') -Value "sdk.dir=$sdkProperty" -Encoding ASCII
$debugKeystore = Join-Path $buildCache 'debug.keystore'
if (-not (Test-Path -LiteralPath $debugKeystore)) {
    & (Join-Path $JdkPath 'bin\keytool.exe') -genkeypair -keystore $debugKeystore -storepass android -keypass android -alias androiddebugkey -keyalg RSA -keysize 2048 -validity 10000 -dname 'CN=Android Debug,O=Android,C=US'
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the debug signing key.' }
}

& $GradlePath --no-daemon --console=plain --stacktrace --project-dir $androidProject assembleRelease
if ($LASTEXITCODE -ne 0) { throw 'Administrator APK build failed.' }
$builtApk = Join-Path $androidProject 'app\build\outputs\apk\release\app-release.apk'
if (-not (Test-Path -LiteralPath $builtApk)) { throw 'Gradle did not produce the administrator APK.' }
$signature = & (Join-Path $SdkPath 'build-tools\35.0.0\apksigner.bat') verify --verbose --print-certs $builtApk
if ($LASTEXITCODE -ne 0) { throw 'The administrator APK signature did not verify.' }
$signature | Write-Output
$certificate = [regex]::Match(($signature -join "`n"), 'Signer #1 certificate SHA-256 digest: ([a-fA-F0-9]+)').Groups[1].Value
if (-not $certificate) { throw 'Could not read administrator signing certificate fingerprint.' }
if ($certificate -ne $expectedVersion.signingCertificateSha256) { throw 'Administrator signing certificate changed. Refusing to distribute an incompatible update.' }
$badging = & (Join-Path $SdkPath 'build-tools\35.0.0\aapt.exe') dump badging $builtApk
if ($LASTEXITCODE -ne 0 -or -not ($badging -match "package: name='com.stellatalk.admin'")) {
    throw 'The administrator APK has an unexpected package identity.'
}
if ($badging -match 'application-debuggable') { throw 'Administrator distribution APK must not be debuggable.' }
$apkVersion = [regex]::Match(($badging -join "`n"), "versionName='([^']+)'").Groups[1].Value
$apkCode = [regex]::Match(($badging -join "`n"), "versionCode='([^']+)'").Groups[1].Value
if ($apkVersion -ne $expectedVersion.version -or [int]$apkCode -ne $expectedVersion.versionCode) { throw 'The APK version differs from the administrator release version.' }
$artifactDirectory = Join-Path $projectRoot 'artifacts'
New-Item -ItemType Directory -Path $artifactDirectory -Force | Out-Null
# Use code points so Windows PowerShell 5 also preserves the UTF-8 brand name.
$artifactName = [string][char]0x6A31 + [char]0x7ECA + "-admin-$apkVersion.apk"
$apkArtifact = Join-Path $artifactDirectory $artifactName
Copy-Item -LiteralPath $builtApk -Destination $apkArtifact -Force
Get-Item -LiteralPath $apkArtifact | Select-Object FullName,Length,LastWriteTime
Write-Output ('PACKAGE: com.stellatalk.admin')
Write-Output ('SHA256: ' + (Get-FileHash -LiteralPath $apkArtifact -Algorithm SHA256).Hash)
& node (Join-Path $PSScriptRoot 'package-admin-release.mjs') --apk $apkArtifact --certificate $certificate
if ($LASTEXITCODE -ne 0) { throw 'Administrator release staging failed.' }
