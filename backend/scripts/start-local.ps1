param(
    [ValidateRange(1, 65535)]
    [int]$Port = 8080,
    [switch]$BaselineExistingSchema
)

$ErrorActionPreference = "Stop"
$backendRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot ".."))
$settingsPath = Join-Path $backendRoot ".local/application-local.properties"
$jarPath = Join-Path $backendRoot "target/stellatalk-backend-0.1.0-SNAPSHOT.jar"

if (-not (Test-Path -LiteralPath $settingsPath -PathType Leaf)) {
    throw "Missing backend/.local/application-local.properties. Configure the local database connection first."
}
if (-not (Test-Path -LiteralPath $jarPath -PathType Leaf)) {
    throw "Build the backend JAR with mvn -f backend/pom.xml package before starting."
}

$settingsUri = (New-Object System.Uri($settingsPath)).AbsoluteUri
$javaArguments = @(
    "-Duser.timezone=UTC",
    "-jar", $jarPath,
    "--spring.profiles.active=local",
    "--spring.config.additional-location=$settingsUri",
    "--server.address=127.0.0.1",
    "--server.port=$Port"
)
if ($BaselineExistingSchema) {
    $javaArguments += "--spring.flyway.baseline-on-migrate=true"
    $javaArguments += "--spring.flyway.baseline-version=1"
}

& java @javaArguments
if ($LASTEXITCODE -ne 0) {
    throw "Backend exited with code $LASTEXITCODE."
}
