param([string]$MysqlDirectory = $env:MYSQL_HOME, [switch]$AllTests)

$ErrorActionPreference = 'Stop'
$backendRoot = Split-Path -Parent $PSScriptRoot
$projectRoot = Split-Path -Parent $backendRoot
$mysqld = Join-Path $MysqlDirectory 'bin\mysqld.exe'
$mysql = Join-Path $MysqlDirectory 'bin\mysql.exe'
$mysqladmin = Join-Path $MysqlDirectory 'bin\mysqladmin.exe'
foreach ($tool in @($mysqld, $mysql, $mysqladmin)) {
    if (-not (Test-Path -LiteralPath $tool -PathType Leaf)) { throw 'The isolated MySQL test requires local server binaries.' }
}
$runId = [Guid]::NewGuid().ToString('N')
$runRoot = Join-Path $projectRoot ('.cache\moments-mysql-' + $runId)
$dataDirectory = Join-Path $runRoot 'data'
New-Item -ItemType Directory -Path $dataDirectory -Force | Out-Null
$listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
$listener.Start()
$port = $listener.LocalEndpoint.Port
$listener.Stop()
if ($port -eq 3306) { throw 'Refusing the normal MySQL port.' }
$database = 'moments_test_' + $runId
$server = $null
$validatedServer = $false
function Invoke-QuietAdmin([string]$Action) {
    $savedPreference = $ErrorActionPreference
    try {
        # Windows PowerShell 5 turns native stderr into ErrorRecords even with 2>$null.
        $ErrorActionPreference = 'Continue'
        & $mysqladmin --no-defaults --protocol=TCP --host=127.0.0.1 --port=$port --user=root --connect-timeout=1 $Action *> $null
        return [int]$LASTEXITCODE
    } finally { $ErrorActionPreference = $savedPreference }
}
$previousUrl = [Environment]::GetEnvironmentVariable('MOMENTS_TEST_JDBC_URL', 'Process')
$previousDirectory = [Environment]::GetEnvironmentVariable('MOMENTS_TEST_DATADIR', 'Process')
try {
    $initialize = Start-Process -FilePath $mysqld -ArgumentList @('--no-defaults', '--initialize-insecure',
        ('--basedir="' + $MysqlDirectory + '"'), ('--datadir="' + $dataDirectory + '"'),
        '--innodb-redo-log-capacity=33554432', ('--log-error="' + (Join-Path $runRoot 'initialize.log') + '"')) `
        -PassThru -WindowStyle Hidden
    if (-not $initialize.WaitForExit(60000)) { $initialize.Kill(); throw 'Isolated MySQL initialization timed out.' }
    if ($initialize.ExitCode -ne 0) { throw 'Isolated MySQL initialization failed. Inspect its cache log.' }
    $server = Start-Process -FilePath $mysqld -ArgumentList @('--no-defaults',
        ('--basedir="' + $MysqlDirectory + '"'), ('--datadir="' + $dataDirectory + '"'),
        ('--port=' + $port), '--bind-address=127.0.0.1', '--mysqlx=OFF',
        '--innodb-buffer-pool-size=33554432', '--innodb-redo-log-capacity=33554432', '--performance-schema=OFF',
        ('--log-error="' + (Join-Path $runRoot 'server.log') + '"')) -PassThru -WindowStyle Hidden
    $ready = $false
    for ($i = 0; $i -lt 60; $i++) {
        if ($server.HasExited) { throw 'Isolated MySQL exited before becoming ready.' }
        if ((Invoke-QuietAdmin 'ping') -eq 0) { $ready = $true; break }
        Start-Sleep -Milliseconds 500
    }
    if (-not $ready) { throw 'Isolated MySQL did not become ready.' }
    $actualDirectory = & $mysql --no-defaults --protocol=TCP --host=127.0.0.1 --port=$port --user=root `
        --batch --skip-column-names --execute='SELECT @@datadir'
    if ($LASTEXITCODE -ne 0 -or [System.IO.Path]::GetFullPath([string]$actualDirectory).TrimEnd('\', '/') -ne
            [System.IO.Path]::GetFullPath($dataDirectory).TrimEnd('\', '/')) {
        throw 'The test port does not belong to this private data directory. No schema will be changed.'
    }
    $validatedServer = $true
    & $mysql --no-defaults --protocol=TCP --host=127.0.0.1 --port=$port --user=root `
        --execute="CREATE DATABASE $database CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the isolated moments test database.' }
    [Environment]::SetEnvironmentVariable('MOMENTS_TEST_JDBC_URL',
        ('jdbc:mysql://127.0.0.1:' + $port + '/' + $database + '?useUnicode=true&characterEncoding=UTF-8&serverTimezone=UTC&allowPublicKeyRetrieval=true&useSSL=false'), 'Process')
    [Environment]::SetEnvironmentVariable('MOMENTS_TEST_DATADIR', $dataDirectory, 'Process')
    Push-Location $backendRoot
    try {
        # PowerShell 5 classifies harmless JVM stderr warnings as errors; use the native exit code instead.
        $testPreference = $ErrorActionPreference
        try {
            $ErrorActionPreference = 'Continue'
            $testArguments = @('-q')
            if (-not $AllTests) { $testArguments += '-Dtest=MomentsMysqlIntegrationTest' }
            $testArguments += 'test'
            & mvn.cmd @testArguments *> (Join-Path $runRoot 'test.log')
            $testExitCode = $LASTEXITCODE
        } finally { $ErrorActionPreference = $testPreference }
        if ($testExitCode -ne 0) { Get-Content -LiteralPath (Join-Path $runRoot 'test.log') -Tail 80; throw 'Isolated moments integration tests failed.' }
        Get-Content -LiteralPath (Join-Path $backendRoot 'target\surefire-reports\com.stellatalk.backend.moments.MomentsMysqlIntegrationTest.txt') |
            Select-String 'Tests run:'
        if ($AllTests) {
            $suiteResults = Get-ChildItem (Join-Path $backendRoot 'target\surefire-reports\TEST-*.xml') | ForEach-Object {
                [xml]$suiteXml = Get-Content -Encoding UTF8 $_.FullName
                $suiteXml.testsuite
            }
            [pscustomobject]@{
                Suites = @($suiteResults).Count
                Tests = ($suiteResults | Measure-Object -Property tests -Sum).Sum
                Failures = ($suiteResults | Measure-Object -Property failures -Sum).Sum
                Errors = ($suiteResults | Measure-Object -Property errors -Sum).Sum
                Skipped = ($suiteResults | Measure-Object -Property skipped -Sum).Sum
            }
        }
    } finally { Pop-Location }
} finally {
    [Environment]::SetEnvironmentVariable('MOMENTS_TEST_JDBC_URL', $previousUrl, 'Process')
    [Environment]::SetEnvironmentVariable('MOMENTS_TEST_DATADIR', $previousDirectory, 'Process')
    if ($server -and -not $server.HasExited) {
        try {
            if ($validatedServer) { $null = Invoke-QuietAdmin 'shutdown' }
        } finally {
            if (-not $server.WaitForExit(10000)) { $server.Kill(); $server.WaitForExit() }
            # Windows mysqld may use a watchdog process; target only this exact private datadir.
            $escapedDataDirectory = [regex]::Escape($dataDirectory)
            Get-CimInstance Win32_Process -Filter "Name='mysqld.exe'" | Where-Object {
                $_.CommandLine -match $escapedDataDirectory
            } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
        }
    }
}
Write-Output ('Isolated MySQL stopped. Logs and disposable test data remain only in: ' + $runRoot)
