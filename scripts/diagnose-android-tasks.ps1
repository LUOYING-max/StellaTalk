param(
    [string]$Serial,
    [string]$AdbPath,
    [ValidatePattern('^[A-Za-z0-9_-]{1,40}$')]
    [string]$Label = 'snapshot',
    [switch]$ListDevices
)

# Read-only device diagnostics: no install, force-stop, permission changes,
# notification contents, credential files, task snapshots or log clearing.
$ErrorActionPreference = 'Stop'
$taskProjectRoot = Split-Path -Parent $PSScriptRoot
$taskPackage = 'com.stellatalk.app'

if (-not $AdbPath) {
    $taskAdbCommand = Get-Command adb -ErrorAction SilentlyContinue
    if ($taskAdbCommand) { $AdbPath = $taskAdbCommand.Source }
    else {
        $taskCandidates = @()
        if ($env:ANDROID_HOME) { $taskCandidates += Join-Path $env:ANDROID_HOME 'platform-tools\adb.exe' }
        if ($env:LOCALAPPDATA) { $taskCandidates += Join-Path $env:LOCALAPPDATA 'Android\Sdk\platform-tools\adb.exe' }
        $AdbPath = $taskCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    }
}
if (-not $AdbPath -or -not (Test-Path -LiteralPath $AdbPath)) { throw 'ADB not found. Specify -AdbPath.' }

function Invoke-TaskAdb {
    param([string[]]$AdbArguments)
    # Windows PowerShell wraps native stderr in ErrorRecord objects. Collect it
    # locally so an unavailable optional diagnostic does not abort the snapshot.
    $ErrorActionPreference = 'Continue'
    $taskOutput = @(& $AdbPath @AdbArguments 2>&1 | ForEach-Object { $_.ToString() })
    $taskExitCode = $LASTEXITCODE
    return [pscustomobject]@{ ExitCode = $taskExitCode; Text = ($taskOutput -join "`n") }
}

$taskDevicesResult = Invoke-TaskAdb -AdbArguments @('devices', '-l')
if ($taskDevicesResult.ExitCode -ne 0) {
    throw 'ADB could not list devices. Check SDK access and the USB debugging connection.'
}
$taskDevices = @()
foreach ($taskLine in ($taskDevicesResult.Text -split "`n")) {
    if ($taskLine -match '^(\S+)\s+(device|unauthorized|offline)(?:\s|$)') {
        $taskDevices += [pscustomobject]@{ Serial = $Matches[1]; State = $Matches[2] }
    }
}
if ($ListDevices) {
    if ($taskDevices.Count -eq 0) { Write-Output 'No USB debugging devices detected.' }
    else { $taskDevices | Format-Table -AutoSize }
    exit 0
}
if (-not $Serial) {
    if ($taskDevices.Count -eq 0) { throw 'No device detected. Connect USB and authorize USB debugging first.' }
    if ($taskDevices.Count -ne 1) { throw 'Multiple devices detected. Select the phone with -Serial.' }
    $Serial = $taskDevices[0].Serial
}
if ($Serial -notmatch '^[A-Za-z0-9_.:-]+$') { throw 'Invalid device serial.' }
$taskSelected = @($taskDevices | Where-Object { $_.Serial -eq $Serial })
if ($taskSelected.Count -ne 1 -or $taskSelected[0].State -ne 'device') {
    throw 'Selected device is missing, offline or not authorized. Unlock the phone and approve USB debugging.'
}

function Read-TaskShell {
    param([string[]]$ShellArguments)
    return Invoke-TaskAdb -AdbArguments (@('-s', $Serial, 'shell') + $ShellArguments)
}
function Select-TaskLines {
    param([string]$Text, [string]$Pattern)
    return ,@($Text -split "`n" | Where-Object { $_ -match $Pattern } | ForEach-Object { $_.Trim() })
}

$taskWarnings = [System.Collections.Generic.List[string]]::new()
$taskReport = [ordered]@{
    reportSchemaVersion = 1
    label = $Label
    capturedAt = [DateTimeOffset]::Now.ToString('o')
    deviceSerial = $Serial
    package = $taskPackage
}
$taskDeviceInfo = [ordered]@{}
foreach ($taskProperty in @('ro.product.manufacturer', 'ro.product.model', 'ro.build.version.release', 'ro.build.version.sdk', 'persist.sys.timezone')) {
    $taskResult = Read-TaskShell -ShellArguments @('getprop', $taskProperty)
    if ($taskResult.ExitCode -eq 0) { $taskDeviceInfo[$taskProperty] = $taskResult.Text.Trim() }
    else { $taskWarnings.Add('Unable to read device property: ' + $taskProperty) }
}
$taskDeviceDate = Read-TaskShell -ShellArguments @('date', '+%Y-%m-%dT%H:%M:%S%z')
if ($taskDeviceDate.ExitCode -eq 0) { $taskDeviceInfo['deviceWallClock'] = $taskDeviceDate.Text.Trim() }
$taskReport.device = $taskDeviceInfo

$taskPackageResult = Read-TaskShell -ShellArguments @('dumpsys', 'package', $taskPackage)
$taskReport.installedPackage = Select-TaskLines -Text $taskPackageResult.Text -Pattern '(versionCode=|versionName=|targetSdk=|firstInstallTime=|lastUpdateTime=|pkgFlags=|flags=\[|User \d+:|android\.permission\.(POST_NOTIFICATIONS|SCHEDULE_EXACT_ALARM|FOREGROUND_SERVICE(?:_SPECIAL_USE)?|RECEIVE_BOOT_COMPLETED|WAKE_LOCK|INTERNET):)'
if ($taskPackageResult.ExitCode -ne 0 -or $taskPackageResult.Text -notmatch 'versionCode=') {
    $taskWarnings.Add('Package metadata unavailable; the app may not be installed for this device/user.')
}

$taskAppOps = [ordered]@{}
foreach ($taskOperation in @('SCHEDULE_EXACT_ALARM', 'POST_NOTIFICATION', 'RUN_ANY_IN_BACKGROUND', 'START_FOREGROUND')) {
    $taskResult = Read-TaskShell -ShellArguments @('cmd', 'appops', 'get', $taskPackage, $taskOperation)
    $taskAppOps[$taskOperation] = [ordered]@{ exitCode = $taskResult.ExitCode; value = $taskResult.Text.Trim() }
}
$taskReport.appOps = $taskAppOps

# Never read SecureCredentials preferences or no_backup/native-tasks-v1.enc.
$taskStatusResult = Read-TaskShell -ShellArguments @('run-as', $taskPackage, 'cat', 'shared_prefs/stellatalk_native_task_status.xml')
$taskNativeStatus = [ordered]@{ readable = $false; stages = [ordered]@{} }
if ($taskStatusResult.ExitCode -eq 0 -and $taskStatusResult.Text.TrimStart().StartsWith('<?xml')) {
    try {
        [xml]$taskStatusXml = $taskStatusResult.Text
        foreach ($taskEntry in $taskStatusXml.map.ChildNodes) {
            $taskName = $taskEntry.GetAttribute('name')
            if ($taskName -eq 'lastError' -and $taskEntry.InnerText -cmatch '^[A-Z][A-Z0-9_]{0,99}$') {
                $taskNativeStatus.lastError = $taskEntry.InnerText
            }
            elseif ($taskName -in @('lastAlarmAt', 'lastStartedAt', 'lastCompletedAt', 'lastNotificationAt', 'lastErrorAt')) {
                $taskMillis = 0L
                if ([long]::TryParse($taskEntry.GetAttribute('value'), [ref]$taskMillis) -and $taskMillis -gt 0) {
                    $taskNativeStatus.stages[$taskName] = [ordered]@{
                        epochMs = $taskMillis
                        utc = [DateTimeOffset]::FromUnixTimeMilliseconds($taskMillis).ToString('o')
                    }
                }
            }
        }
        $taskNativeStatus.readable = $true
    }
    catch { $taskWarnings.Add('Native status XML could not be parsed; no raw app data was saved.') }
}
else { $taskWarnings.Add('Native status unavailable: run-as needs a debuggable app; the status file may not exist before the first event.') }
$taskReport.nativeStatus = $taskNativeStatus

$taskAlarmResult = Read-TaskShell -ShellArguments @('dumpsys', 'alarm')
$taskReport.alarms = Select-TaskLines -Text $taskAlarmResult.Text -Pattern 'com\.stellatalk\.app|stellatalk://native-task/'
# Keep this package's active alarm policy fields, without neighbouring apps.
# OEM adjustment may move delivery even when requester/app_standby are due.
$taskAlarmLines = $taskAlarmResult.Text -split "`n"
$taskAlarmDetails = @()
for ($taskIndex = 0; $taskIndex -lt $taskAlarmLines.Length; $taskIndex++) {
    if ($taskAlarmLines[$taskIndex] -notmatch '^\s*[A-Z_]+\s+#\d+: Alarm\{.*com\.stellatalk\.app\}') { continue }
    $taskAlarmDetails += $taskAlarmLines[$taskIndex].Trim()
    for ($taskOffset = 1; $taskOffset -le 10 -and ($taskIndex + $taskOffset) -lt $taskAlarmLines.Length; $taskOffset++) {
        $taskPolicyLine = $taskAlarmLines[$taskIndex + $taskOffset]
        if ($taskPolicyLine -match '^\s*[A-Z_]+\s+#\d+:|^\s*$') { break }
        if ($taskPolicyLine -match '^\s*(tag=|type=|policyWhenElapsed:|whenElapsed=|operation=)') {
            $taskAlarmDetails += $taskPolicyLine.Trim()
        }
    }
}
$taskReport.alarmDetails = @($taskAlarmDetails)
if ($taskAlarmResult.ExitCode -ne 0) { $taskWarnings.Add('Unable to read system alarm state.') }

$taskBucketResult = Read-TaskShell -ShellArguments @('am', 'get-standby-bucket', $taskPackage)
$taskReport.standbyBucket = if ($taskBucketResult.ExitCode -eq 0 -and $taskBucketResult.Text.Trim() -match '^\d+$') { [int]$taskBucketResult.Text.Trim() } else { $null }

$taskServiceResult = Read-TaskShell -ShellArguments @('dumpsys', 'activity', 'services', $taskPackage)
$taskReport.services = Select-TaskLines -Text $taskServiceResult.Text -Pattern 'com\.stellatalk\.app|isForeground=|foregroundId=|startRequested=|createTime=|lastActivity='

# This command returns notification keys only. Do not use a complete
# notification dump, which may include private contents from other apps.
$taskNotificationResult = Read-TaskShell -ShellArguments @('cmd', 'notification', 'list')
$taskNotificationKeys = Select-TaskLines -Text $taskNotificationResult.Text -Pattern '^\d+\|com\.stellatalk\.app\|'
$taskReport.notifications = [ordered]@{
    readable = ($taskNotificationResult.ExitCode -eq 0 -and $taskNotificationResult.Text -notmatch '(?i)unknown command|permission denial|SecurityException|not found')
    keys = @($taskNotificationKeys)
    channelConfiguration = 'Inspect in app/system settings after preserving the baseline.'
}
if (-not $taskReport.notifications.readable) { $taskWarnings.Add('Notification key listing is unsupported or unavailable on this device.') }

$taskIdleResult = Read-TaskShell -ShellArguments @('dumpsys', 'deviceidle')
$taskReport.deviceIdle = Select-TaskLines -Text $taskIdleResult.Text -Pattern '^\s*m(?:State|LightState|ScreenOn|Charging|NetworkConnected|ForceIdle)=|com\.stellatalk\.app'
$taskPowerResult = Read-TaskShell -ShellArguments @('dumpsys', 'power')
$taskReport.power = Select-TaskLines -Text $taskPowerResult.Text -Pattern '^\s*m(?:Wakefulness|IsPowered|StayOn)=|StellaTalk:NativeTask'
$taskZenResult = Read-TaskShell -ShellArguments @('settings', 'get', 'global', 'zen_mode')
$taskReport.zenMode = if ($taskZenResult.ExitCode -eq 0) { $taskZenResult.Text.Trim() } else { $null }
$taskReport.captureFinishedAt = [DateTimeOffset]::Now.ToString('o')
$taskReport.warnings = @($taskWarnings.ToArray())

$taskOutputDirectory = Join-Path $taskProjectRoot '.cache\android-task-diagnostics'
New-Item -ItemType Directory -Path $taskOutputDirectory -Force | Out-Null
$taskReportPath = Join-Path $taskOutputDirectory ((Get-Date -Format 'yyyyMMdd-HHmmss-fff') + '-' + $Label + '.json')
$taskReport | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $taskReportPath -Encoding UTF8
Write-Output ('Saved diagnostic snapshot: ' + $taskReportPath)
Write-Output ('Native status readable: ' + $taskNativeStatus.readable)
if ($taskNativeStatus.lastError) { Write-Output ('Last native error: ' + $taskNativeStatus.lastError) }
foreach ($taskWarning in $taskWarnings) { Write-Output ('Note: ' + $taskWarning) }
