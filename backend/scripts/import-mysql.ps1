param(
    [string]$CredentialsFile = ".cache/mysql-import.cnf"
)

$ErrorActionPreference = "Stop"
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot "../.."))
$credentialsPath = if ([IO.Path]::IsPathRooted($CredentialsFile)) {
    [IO.Path]::GetFullPath($CredentialsFile)
} else {
    [IO.Path]::GetFullPath((Join-Path $projectRoot $CredentialsFile))
}

if (-not (Test-Path -LiteralPath $credentialsPath -PathType Leaf)) {
    throw "MySQL credentials file is missing. Fill .cache/mysql-import.cnf first."
}
$credentialText = [IO.File]::ReadAllText($credentialsPath)
if ($credentialText.Contains("REPLACE_WITH_YOUR_MYSQL_PASSWORD")) {
    throw "Fill the MySQL username and password in .cache/mysql-import.cnf before importing."
}

$mysqlExecutable = (Get-Command mysql -ErrorAction Stop).Source

function Invoke-MySqlSql([string]$Sql) {
    $startInfo = New-Object System.Diagnostics.ProcessStartInfo
    $startInfo.FileName = $mysqlExecutable
    $startInfo.Arguments = '--defaults-extra-file="' + $credentialsPath + '" --protocol=TCP --connect-timeout=5 --batch --raw --skip-column-names --default-character-set=utf8mb4'
    $startInfo.UseShellExecute = $false
    $startInfo.CreateNoWindow = $true
    $startInfo.RedirectStandardInput = $true
    $startInfo.RedirectStandardOutput = $true
    $startInfo.RedirectStandardError = $true
    $startInfo.StandardOutputEncoding = New-Object System.Text.UTF8Encoding($false)
    $process = New-Object System.Diagnostics.Process
    $process.StartInfo = $startInfo
    try {
        [void]$process.Start()
        $outputTask = $process.StandardOutput.ReadToEndAsync()
        $errorTask = $process.StandardError.ReadToEndAsync()
        $inputWriter = New-Object System.IO.StreamWriter(
            $process.StandardInput.BaseStream,
            (New-Object System.Text.UTF8Encoding($false))
        )
        $inputWriter.Write($Sql)
        $inputWriter.Dispose()
        if (-not $process.WaitForExit(30000)) {
            $process.Kill()
            $process.WaitForExit()
            throw "MySQL command timed out. Inspect the target schema before retrying."
        }
        $output = $outputTask.Result
        $errorOutput = $errorTask.Result
        if ($process.ExitCode -ne 0) {
            throw ("MySQL operation failed: " + $errorOutput.Trim())
        }
        return $output.Trim()
    } finally {
        $process.Dispose()
    }
}

$manualSqlPath = Join-Path $projectRoot "backend/db/001_identity.sql"
$migrationPath = Join-Path $projectRoot "backend/src/main/resources/db/migration/V1__identity.sql"
$manualSql = [IO.File]::ReadAllText($manualSqlPath).Replace("`r`n", "`n")
$migrationSql = [IO.File]::ReadAllText($migrationPath).Replace("`r`n", "`n")
$tableStart = $manualSql.IndexOf("CREATE TABLE users (")
if ($tableStart -lt 0 -or $manualSql.Substring($tableStart).Trim() -cne $migrationSql.Trim()) {
    throw "Manual SQL differs from Flyway V1. Refusing to import an incompatible schema."
}

$version = Invoke-MySqlSql "SELECT VERSION();"
if ($version -notmatch '^8\.') {
    throw "This bootstrap targets MySQL 8.0 / 8.4. Detected server: $version"
}

$existing = Invoke-MySqlSql "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = 'stellatalk' ORDER BY TABLE_NAME;"
if (-not [string]::IsNullOrWhiteSpace($existing)) {
    Write-Output $existing
    throw "stellatalk already contains tables. No schema changes were made; inspect them before importing."
}

[void](Invoke-MySqlSql $manualSql)
$actualText = Invoke-MySqlSql "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = 'stellatalk' ORDER BY TABLE_NAME;"
$actual = @($actualText -split '\r?\n' | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
$expected = @("auth_rate_limits", "auth_sessions", "email_verification_codes", "user_profiles", "users")
if (@(Compare-Object $expected $actual).Count -ne 0) {
    throw "The imported table list does not match the identity schema. Inspect the database before retrying."
}

Write-Output "Imported stellatalk identity schema into MySQL $version."
Write-Output ($actual -join ", ")
Write-Output "First application startup needs the one-time Flyway V1 baseline described in backend/db/README.md."
