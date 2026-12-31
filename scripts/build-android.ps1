param(
    [string]$SdkPath,
    [string]$GradlePath,
    [string]$JdkPath
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$androidProject = Join-Path $projectRoot 'android'
$buildCache = Join-Path $projectRoot '.cache\android'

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

foreach ($requiredPath in @(
    (Join-Path $SdkPath 'platforms\android-35\android.jar'),
    (Join-Path $SdkPath 'build-tools\35.0.0\apksigner.bat'),
    (Join-Path $JdkPath 'bin\javac.exe'),
    (Join-Path $JdkPath 'bin\keytool.exe'),
    $GradlePath
)) {
    if (-not (Test-Path -LiteralPath $requiredPath -PathType Leaf)) {
        throw "Required Android build tool is missing: $requiredPath"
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

# Keep SDK paths, caches and the debug signing key local to this checkout.
$sdkProperty = $SdkPath.Replace('\', '/')
Set-Content -LiteralPath (Join-Path $androidProject 'local.properties') -Value "sdk.dir=$sdkProperty" -Encoding ASCII
$debugKeystore = Join-Path $buildCache 'debug.keystore'
if (-not (Test-Path -LiteralPath $debugKeystore)) {
    & (Join-Path $JdkPath 'bin\keytool.exe') -genkeypair -keystore $debugKeystore -storepass android -keypass android -alias androiddebugkey -keyalg RSA -keysize 2048 -validity 10000 -dname 'CN=Android Debug,O=Android,C=US'
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the debug signing key.' }
}

& $GradlePath --no-daemon --console=plain --stacktrace --project-dir $androidProject assembleDebug
if ($LASTEXITCODE -ne 0) { throw 'Android APK build failed.' }

$builtApk = Join-Path $androidProject 'app\build\outputs\apk\debug\app-debug.apk'
if (-not (Test-Path -LiteralPath $builtApk)) { throw 'Gradle did not produce the debug APK.' }
& (Join-Path $SdkPath 'build-tools\35.0.0\apksigner.bat') verify --verbose $builtApk
if ($LASTEXITCODE -ne 0) { throw 'The APK signature did not verify.' }

$artifactDirectory = Join-Path $projectRoot 'artifacts'
New-Item -ItemType Directory -Path $artifactDirectory -Force | Out-Null
# Use code points so Windows PowerShell 5 also preserves the UTF-8 brand name.
$artifactName = [string][char]0x6A31 + [char]0x7ECA + '-debug.apk'
$apkArtifact = Join-Path $artifactDirectory $artifactName
Copy-Item -LiteralPath $builtApk -Destination $apkArtifact -Force
Get-Item -LiteralPath $apkArtifact | Select-Object FullName,Length,LastWriteTime
$apkHash = (Get-FileHash -LiteralPath $apkArtifact -Algorithm SHA256).Hash
Write-Output "SHA256: $apkHash"
