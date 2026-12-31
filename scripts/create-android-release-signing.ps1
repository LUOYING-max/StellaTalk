param(
    [string]$OutputDirectory = (Join-Path $env:USERPROFILE 'Documents\StellaTalkSigning'),
    [string]$RecoveryDirectory = (Join-Path $env:USERPROFILE 'Documents\StellaTalkSigningRecovery'),
    [string]$JdkPath
)

$ErrorActionPreference = 'Stop'
if (-not $JdkPath) {
    $javaCommand = Get-Command keytool.exe -ErrorAction Stop
    $JdkPath = Split-Path -Parent (Split-Path -Parent $javaCommand.Source)
}
$keytool = Join-Path $JdkPath 'bin\keytool.exe'
if (-not (Test-Path -LiteralPath $keytool -PathType Leaf)) { throw 'JDK keytool is unavailable.' }

$projectRoot = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot)).TrimEnd('\') + '\'
$outputPath = [IO.Path]::GetFullPath($OutputDirectory)
$recoveryPath = [IO.Path]::GetFullPath($RecoveryDirectory)
foreach ($target in @($outputPath, $recoveryPath)) {
    if ($target.StartsWith($projectRoot, [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Signing material must be stored outside the source repository.'
    }
    if (Test-Path -LiteralPath $target) {
        if ((Get-Item -LiteralPath $target).Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw 'Signing directories must not be reparse points.'
        }
        if (@(Get-ChildItem -LiteralPath $target -Force).Count -gt 0) {
            throw 'Target directory is not empty. Existing signing material will never be replaced.'
        }
    }
}
if ($outputPath.Equals($recoveryPath, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Store the recovery password separately from the keystore.'
}

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$systemSid = New-Object Security.Principal.SecurityIdentifier('S-1-5-18')
function Initialize-PrivateDirectory([string]$Path) {
    New-Item -ItemType Directory -Path $Path -Force | Out-Null
    $acl = New-Object Security.AccessControl.DirectorySecurity
    $acl.SetAccessRuleProtection($true, $false)
    $acl.SetOwner($identity.User)
    foreach ($sid in @($identity.User, $systemSid)) {
        $rule = New-Object Security.AccessControl.FileSystemAccessRule(
            $sid,
            [Security.AccessControl.FileSystemRights]::FullControl,
            ([Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [Security.AccessControl.InheritanceFlags]::ObjectInherit),
            [Security.AccessControl.PropagationFlags]::None,
            [Security.AccessControl.AccessControlType]::Allow
        )
        $acl.AddAccessRule($rule)
    }
    Set-Acl -LiteralPath $Path -AclObject $acl
}
Initialize-PrivateDirectory $outputPath
Initialize-PrivateDirectory $recoveryPath

$keystore = Join-Path $outputPath 'yingban-release.p12'
$protectedPassword = Join-Path $outputPath 'store-password.dpapi'
$recoveryFile = Join-Path $recoveryPath 'release-password.txt'
$configPath = Join-Path $outputPath 'signing-config.json'
$alias = 'yingban-release'
$bytes = New-Object byte[] 48
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($bytes)
$rng.Dispose()
$password = [Convert]::ToBase64String($bytes)
[Array]::Clear($bytes, 0, $bytes.Length)
$previousPassword = [Environment]::GetEnvironmentVariable('YINGBAN_KEY_CREATION_PASSWORD', 'Process')
$utf8 = New-Object Text.UTF8Encoding($false)

try {
    [Environment]::SetEnvironmentVariable('YINGBAN_KEY_CREATION_PASSWORD', $password, 'Process')
    $brand = [string][char]0x6A31 + [char]0x7ECA
    $studio = 'StellaTalk'
    $dn = "CN=$brand Android Release,OU=Android,O=$studio,C=CN"
    & $keytool -genkeypair -noprompt -storetype PKCS12 -keystore $keystore `
        -storepass:env YINGBAN_KEY_CREATION_PASSWORD -keypass:env YINGBAN_KEY_CREATION_PASSWORD `
        -alias $alias -keyalg RSA -keysize 4096 -sigalg SHA256withRSA -validity 10000 -dname $dn
    if ($LASTEXITCODE -ne 0) { throw 'Release key generation failed. Preserve and inspect any partial output before retrying.' }

    & $keytool -list -keystore $keystore -storetype PKCS12 -storepass:env YINGBAN_KEY_CREATION_PASSWORD -alias $alias | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not verify the new release keystore.' }
    & $keytool -exportcert -keystore $keystore -storetype PKCS12 -storepass:env YINGBAN_KEY_CREATION_PASSWORD `
        -alias $alias -file (Join-Path $outputPath 'yingban-release.cer')
    if ($LASTEXITCODE -ne 0) { throw 'Public certificate export failed.' }
    & $keytool -exportcert -rfc -keystore $keystore -storetype PKCS12 -storepass:env YINGBAN_KEY_CREATION_PASSWORD `
        -alias $alias -file (Join-Path $outputPath 'yingban-release.pem')
    if ($LASTEXITCODE -ne 0) { throw 'PEM public certificate export failed.' }

    $securePassword = ConvertTo-SecureString $password -AsPlainText -Force
    [IO.File]::WriteAllText($protectedPassword, (ConvertFrom-SecureString $securePassword), $utf8)
    [IO.File]::WriteAllText($recoveryFile, $password + [Environment]::NewLine, $utf8)
    $config = [ordered]@{
        keystorePath = $keystore
        alias = $alias
        storeType = 'PKCS12'
        passwordProtectedPath = $protectedPassword
    }
    [IO.File]::WriteAllText($configPath, ($config | ConvertTo-Json) + [Environment]::NewLine, $utf8)
    [IO.File]::WriteAllText((Join-Path $outputPath 'README.txt'), @"
Yingban Android release signing identity

Private key: yingban-release.p12 (encrypted PKCS12). Alias: yingban-release.
Public certificates: yingban-release.cer and yingban-release.pem.
store-password.dpapi is protected for this Windows account. It is not portable.
The recovery password is stored separately in: $recoveryFile
That recovery file is plaintext and is restricted by Windows ACL to this user and SYSTEM.
Keep the keystore and recovery password in separate secure backups.
Do not upload the keystore, DPAPI file, configuration or recovery password to a website, Git repository, chat, or server.
Future Android releases must retain this signing identity. Do not regenerate it for each version.
"@, $utf8)

    $cert = New-Object Security.Cryptography.X509Certificates.X509Certificate2((Join-Path $outputPath 'yingban-release.cer'))
    $allowed = @($identity.User.Value, $systemSid.Value)
    foreach ($target in @($keystore, $protectedPassword, $recoveryFile)) {
        $acl = Get-Acl -LiteralPath $target
        foreach ($rule in $acl.Access) {
            $sid = $rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value
            if ($rule.AccessControlType -eq 'Allow' -and $sid -notin $allowed) { throw 'Unexpected access rule on signing material.' }
        }
    }
    [pscustomobject]@{
        SigningConfig = $configPath
        PrivateKeystore = $keystore
        PublicCertificate = (Join-Path $outputPath 'yingban-release.cer')
        RecoveryPasswordFile = $recoveryFile
        Alias = $alias
        Subject = $cert.Subject
        NotBeforeUtc = $cert.NotBefore.ToUniversalTime().ToString('o')
        NotAfterUtc = $cert.NotAfter.ToUniversalTime().ToString('o')
        CertificateSha256 = (Get-FileHash -LiteralPath (Join-Path $outputPath 'yingban-release.cer') -Algorithm SHA256).Hash
        PrivateAccess = 'Current Windows user and SYSTEM only'
    } | ConvertTo-Json
} finally {
    [Environment]::SetEnvironmentVariable('YINGBAN_KEY_CREATION_PASSWORD', $previousPassword, 'Process')
    $password = $null
    if ($securePassword) { $securePassword.Dispose() }
}
