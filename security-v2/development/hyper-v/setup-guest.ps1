$ErrorActionPreference = 'Stop'
$principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if (!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Open Windows PowerShell as administrator inside the dedicated Windows 11 VM.'
}
$system = Get-CimInstance Win32_ComputerSystem
if ($system.Manufacturer -ne 'Microsoft Corporation' -or $system.Model -ne 'Virtual Machine') {
    throw 'This script must run inside the Hyper-V guest.'
}

$config = Get-Content (Join-Path $PSScriptRoot 'lab.json') -Raw | ConvertFrom-Json
if ($config.pusherHost -notmatch '^ws-[a-z0-9-]+\.pusher\.com$') { throw 'Invalid test Pusher hostname.' }
$hostIp = '192.168.249.1'
$guestIp = '192.168.249.2'
$adapters = @(Get-NetAdapter -Physical)
if ($adapters.Count -ne 1 -or $adapters[0].InterfaceDescription -notmatch '^Microsoft Hyper-V Network Adapter') {
    throw 'Expected one Hyper-V Ethernet adapter.'
}
$nic = $adapters[0].ifIndex

function CertificateHash($bytes) {
    [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($bytes)).Replace('-', '')
}
function TrustCertificate($certificate, $storeName) {
    $store = [Security.Cryptography.X509Certificates.X509Store]::new($storeName, 'CurrentUser')
    $store.Open([Security.Cryptography.X509Certificates.OpenFlags]::ReadWrite)
    try {
        if (!$store.Certificates.Find('FindByThumbprint', $certificate.Thumbprint, $false).Count) { $store.Add($certificate) }
    } finally { $store.Close() }
}

$caFile = Join-Path $PSScriptRoot 'realtime-acceptance-ca.pem'
$caDer = [Convert]::FromBase64String(((Get-Content $caFile -Raw) -replace '-----BEGIN CERTIFICATE-----|-----END CERTIFICATE-----|\s'))
if ((CertificateHash $caDer) -ne $config.caSha256) { throw 'The isolated HTTPS CA fingerprint does not match.' }
$ca = [Security.Cryptography.X509Certificates.X509Certificate2]::new($caDer)
$signer = [Security.Cryptography.X509Certificates.X509Certificate2]::new((Join-Path $PSScriptRoot 'Life-Security-V2-Pilot.cer'))
if ((CertificateHash $signer.RawData) -ne $config.signerSha256) { throw 'The isolated Authenticode fingerprint does not match.' }
foreach ($artifact in $config.artifacts) {
    $path = Join-Path $PSScriptRoot $artifact.name
    if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $artifact.sha256) {
        throw "Installer digest mismatch for $($artifact.name)."
    }
    $signature = Get-AuthenticodeSignature -LiteralPath $path
    if (!$signature.SignerCertificate -or (CertificateHash $signature.SignerCertificate.RawData) -ne $config.signerSha256) {
        throw "Unexpected installer signing certificate for $($artifact.name)."
    }
}

Set-NetIPInterface -InterfaceIndex $nic -AddressFamily IPv4 -Dhcp Disabled
Get-NetRoute -InterfaceIndex $nic -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue |
    Remove-NetRoute -Confirm:$false
Get-NetIPAddress -InterfaceIndex $nic -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object IPAddress -ne $guestIp | Remove-NetIPAddress -Confirm:$false
if (!(Get-NetIPAddress -InterfaceIndex $nic -IPAddress $guestIp -ErrorAction SilentlyContinue)) {
    New-NetIPAddress -InterfaceIndex $nic -IPAddress $guestIp -PrefixLength 30 | Out-Null
}
Set-DnsClientServerAddress -InterfaceIndex $nic -ResetServerAddresses
Disable-NetAdapterBinding -Name $adapters[0].Name -ComponentID ms_tcpip6
$ts = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows NT\Terminal Services'
New-Item -Path $ts -Force | Out-Null
foreach ($property in @('fDisableCdm','fDisableClip')) {
    New-ItemProperty -Path $ts -Name $property -Value 1 -PropertyType DWord -Force | Out-Null
}
if (Get-NetRoute -ErrorAction SilentlyContinue | Where-Object DestinationPrefix -in @('0.0.0.0/0', '::/0')) {
    throw 'The VM still has a default route. Check for other networks and VPNs.'
}
Start-Service iphlpsvc
foreach ($mapping in @(@(8790,18790), @(8791,18791))) {
    foreach ($type in @('v4tov4','v6tov4')) {
        $local = if ($type -eq 'v4tov4') { '127.0.0.1' } else { '::1' }
        & netsh.exe interface portproxy add $type "listenaddress=$local" "listenport=$($mapping[0])" "connectaddress=$hostIp" "connectport=$($mapping[1])" protocol=tcp
        if ($LASTEXITCODE -ne 0) { throw 'Could not configure the guest loopback relay.' }
    }
}

$hostsPath = "$env:windir\System32\drivers\etc\hosts"
$pattern = '^\s*[^#\s]+\s+' + [regex]::Escape($config.pusherHost) + '(?:\s|$)'
$hosts = @(Get-Content $hostsPath | Where-Object { $_ -notmatch $pattern -and $_ -notmatch '# Life App test Pusher$' })
$hosts + "$hostIp $($config.pusherHost) # Life App test Pusher" | Set-Content -Encoding ascii $hostsPath
Clear-DnsClientCache

foreach ($endpoint in @('https://localhost:8790/api/web/status', 'https://localhost:8791/api/security-v2/portal')) {
    & curl.exe --http1.1 --noproxy '*' --silent --show-error --fail --max-time 10 --cacert $caFile -o NUL $endpoint
    if ($LASTEXITCODE -ne 0) { throw 'The WSL pilot did not respond through the verified guest TLS relay.' }
}
& curl.exe --http1.1 --noproxy '*' --silent --show-error --ssl-revoke-best-effort --max-time 10 -o NUL "https://$($config.pusherHost)/"
if ($LASTEXITCODE -ne 0) { throw 'Pusher did not present a trusted provider certificate through the VM relay.' }
foreach ($target in @(@($hostIp,445), @('192.0.2.1',443))) {
    $client = [Net.Sockets.TcpClient]::new()
    try {
        $connection = $client.ConnectAsync([string]$target[0], [int]$target[1])
        if (([IAsyncResult]$connection).AsyncWaitHandle.WaitOne(1000) -and $client.Connected) {
            throw "Unexpected network access to $($target[0]):$($target[1])."
        }
    } finally { $client.Dispose() }
}

TrustCertificate $ca 'Root'
TrustCertificate $signer 'Root'
TrustCertificate $signer 'TrustedPublisher'
foreach ($artifact in $config.artifacts) {
    $path = Join-Path $PSScriptRoot $artifact.name
    if ((Get-AuthenticodeSignature -LiteralPath $path).Status -ne 'Valid') {
        throw "Windows did not accept Authenticode for $($artifact.name)."
    }
    Write-Host "Installing $($artifact.name)"
    $installer = Start-Process -FilePath $path -PassThru
    $installer.WaitForExit()
    if ($installer.ExitCode -ne 0) { throw "Installer exit code $($installer.ExitCode) for $($artifact.name)." }
}
Write-Host "Pilot HTTPS CA SHA-256 $($config.caSha256)"
Write-Host "Pilot Authenticode SHA-256 $($config.signerSha256)"
Write-Host 'Life App VM ready for clean checkpoint. Leave both pilots signed out.'
