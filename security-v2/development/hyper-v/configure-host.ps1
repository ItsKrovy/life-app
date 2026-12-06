[CmdletBinding()]
param([string] $VmName, [switch] $Inspect, [switch] $Checkpoint)

$ErrorActionPreference = 'Stop'
$principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if (!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Run in elevated Windows PowerShell. Hyper-V management requires host privileges.'
}

$vms = @(Get-VM)
$vms | Select-Object Name, Id, State, Generation, ProcessorCount, MemoryStartup, Version, CheckpointType | Format-Table
foreach ($item in $vms) {
    Get-VMNetworkAdapter -VM $item | Select-Object VMName, Name, SwitchName, MacAddress | Format-Table
}
if ($Inspect) { return }
if (!$VmName) {
    if ($vms.Count -ne 1) { throw 'Run with -VmName and the exact dedicated Life App Windows 11 VM name.' }
    $VmName = $vms[0].Name
}
$vm = Get-VM -Name $VmName
if ($vm.Name -ne $VmName -or $vm.Generation -ne 2) { throw 'Select the exact generation 2 Windows 11 test VM.' }

$switchName = 'Life App Isolated Test'
$alias = "vEthernet ($switchName)"
$hostIp = '192.168.249.1'
$guestIp = '192.168.249.2'
$checkpointName = 'Life App Windows pilot - clean baseline'
$config = Get-Content (Join-Path $PSScriptRoot 'lab.json') -Raw | ConvertFrom-Json
if ($config.pusherHost -notmatch '^ws-[a-z0-9-]+\.pusher\.com$') { throw 'Invalid test Pusher hostname.' }

$adapters = @(Get-VMNetworkAdapter -VM $vm)
if ($adapters.Count -ne 1) { throw 'Expected one Ethernet adapter on the dedicated VM.' }
$adapter = $adapters[0]
if ($Checkpoint) {
    if ($adapter.SwitchName -ne $switchName) { throw 'The VM is not on the isolated test switch.' }
    if (Get-VMSnapshot -VM $vm | Where-Object Name -eq $checkpointName) {
        throw 'The clean baseline already exists. Preserve it.'
    }
    Set-VM -VM $vm -CheckpointType ProductionOnly -AutomaticCheckpointsEnabled $false
    Checkpoint-VM -VM $vm -SnapshotName $checkpointName
    Get-VMSnapshot -VM $vm | Where-Object Name -eq $checkpointName | Select-Object Name, Id, CreationTime
    return
}

$caHash = [Security.Cryptography.SHA256]::Create()
$cert = Join-Path $PSScriptRoot 'realtime-acceptance-ca.pem'
$der = [Convert]::FromBase64String(((Get-Content $cert -Raw) -replace '-----BEGIN CERTIFICATE-----|-----END CERTIFICATE-----|\s'))
if ([BitConverter]::ToString($caHash.ComputeHash($der)).Replace('-', '') -ne $config.caSha256) {
    throw 'The isolated pilot TLS fingerprint does not match.'
}
foreach ($endpoint in @('https://localhost:8790/api/web/status', 'https://localhost:8791/api/security-v2/portal')) {
    & curl.exe --http1.1 --noproxy '*' --silent --show-error --fail --max-time 10 --cacert $cert -o NUL $endpoint
    if ($LASTEXITCODE -ne 0) { throw 'The pinned WSL pilot is unavailable on Windows loopback.' }
}
& curl.exe --http1.1 --noproxy '*' --silent --show-error --max-time 12 --connect-to "$($config.pusherHost):443:127.0.0.1:18943" -o NUL "https://$($config.pusherHost)/"
if ($LASTEXITCODE -ne 0) { throw 'The test Pusher TLS relay is unavailable on Windows loopback.' }

$existingSwitch = Get-VMSwitch -Name $switchName -ErrorAction SilentlyContinue
if ($existingSwitch -and $existingSwitch.SwitchType -ne 'Internal') { throw 'The lab switch must be Internal.' }
if ($vms | Where-Object Id -ne $vm.Id | Get-VMNetworkAdapter | Where-Object SwitchName -eq $switchName) {
    throw 'Another VM is attached to the dedicated switch.'
}
if (Get-NetNat | Where-Object InternalIPInterfaceAddressPrefix -eq '192.168.249.0/30') {
    throw 'The lab subnet conflicts with an existing NAT.'
}

$allow = @{ Action='Allow'; Direction='Outbound'; LocalIPAddress="$guestIp/32"; RemoteIPAddress="$hostIp/32"; Protocol='TCP'; Stateful=$true }
$ports = @{ 110=18790; 111=18791; 112=443 }
$oldAcls = @(Get-VMNetworkAdapterExtendedAcl -VMNetworkAdapter $adapter)
$oldBasic = @(Get-VMNetworkAdapterAcl -VMNetworkAdapter $adapter)
if ($oldBasic.Count -or ($oldAcls | Where-Object {
    $_.Weight -notin @(100, 101, 110, 111, 112) -or
    ($_.Weight -lt 110 -and $_.Action -ne 'Deny') -or
    ($_.Weight -ge 110 -and ($_.Action -ne 'Allow' -or $_.RemoteIPAddress -notin @($hostIp, "$hostIp/32")))
})) { throw 'Existing adapter ACLs require review before modifying this VM.' }

$priorFile = Join-Path $PSScriptRoot 'vm-before.json'
if (!(Test-Path $priorFile)) {
    [ordered]@{ Name=$vm.Name; Id=$vm.Id; PriorSwitch=$adapter.SwitchName; PriorCheckpointType=[string]$vm.CheckpointType } |
        ConvertTo-Json | Set-Content $priorFile
}
Disconnect-VMNetworkAdapter -VMNetworkAdapter $adapter
if (!$existingSwitch) { New-VMSwitch -Name $switchName -SwitchType Internal | Out-Null }
if (!(Get-NetIPAddress -InterfaceAlias $alias -IPAddress $hostIp -ErrorAction SilentlyContinue)) {
    New-NetIPAddress -InterfaceAlias $alias -IPAddress $hostIp -PrefixLength 30 | Out-Null
}
Set-NetIPInterface -InterfaceAlias $alias -AddressFamily IPv4 -Forwarding Disabled
Set-NetIPInterface -InterfaceAlias $alias -AddressFamily IPv6 -Forwarding Disabled
if ($oldAcls) { $oldAcls | Remove-VMNetworkAdapterExtendedAcl }
Add-VMNetworkAdapterExtendedAcl -VMNetworkAdapter $adapter -Action Deny -Direction Inbound -Weight 100
Add-VMNetworkAdapterExtendedAcl -VMNetworkAdapter $adapter -Action Deny -Direction Outbound -Weight 101
foreach ($weight in $ports.Keys) {
    Add-VMNetworkAdapterExtendedAcl -VMNetworkAdapter $adapter @allow -RemotePort $ports[$weight] -Weight $weight
}
Set-VMNetworkAdapter -VMNetworkAdapter $adapter -MacAddressSpoofing Off -DhcpGuard On -RouterGuard On

$firewallName = 'LifeAppIsolated-VmRelays'
$firewall = @{
    Name=$firewallName; DisplayName='Life App isolated VM relays'; Direction='Inbound'; Action='Allow'
    Protocol='TCP'; Profile='Any'; LocalPort=@('18790','18791','443'); LocalAddress=$hostIp
    RemoteAddress=$guestIp; InterfaceAlias=$alias; EdgeTraversalPolicy='Block'
}
if (!(Get-NetFirewallRule -Name $firewallName -ErrorAction SilentlyContinue)) {
    New-NetFirewallRule @firewall | Out-Null
}
foreach ($mapping in @(@(18790, 8790), @(18791, 8791), @(443, 18943))) {
    & netsh.exe interface portproxy add v4tov4 "listenaddress=$hostIp" "listenport=$($mapping[0])" 'connectaddress=127.0.0.1' "connectport=$($mapping[1])" protocol=tcp
    if ($LASTEXITCODE -ne 0) { throw 'Could not configure the host TCP relay.' }
}
foreach ($port in $ports.Values) {
    if (!(Test-NetConnection $hostIp -Port $port -InformationLevel Quiet -WarningAction SilentlyContinue)) {
        throw "Host relay did not open on port $port."
    }
}

Connect-VMNetworkAdapter -VMNetworkAdapter $adapter -SwitchName $switchName
Enable-VMIntegrationService -VM $vm -Name 'Guest Service Interface'
if ($vm.State -eq 'Off') { Start-VM -VM $vm | Out-Null }
if ($vm.State -notin @('Off','Running')) { throw 'Resume the isolated VM before transferring artifacts.' }

$files = @('setup-guest.ps1', 'lab.json', 'realtime-acceptance-ca.pem', 'Life-Security-V2-Pilot.cer',
    'Life-WPF-Security-Pilot-3.0.2-x64-setup.exe', 'Life-Tauri-Security-Pilot-3.0.0-rc.4-x64-setup.exe')
foreach ($name in $files) {
    $path = Join-Path $PSScriptRoot $name
    for ($attempt = 1; ; $attempt++) {
        try {
            Copy-VMFile -VM $vm -SourcePath $path -DestinationPath "C:\LifeAppLab\$name" -FileSource Host -CreateFullPath -Force
            break
        } catch {
            if ($attempt -ge 10) { throw }
            Start-Sleep -Seconds 3
        }
    }
}
Write-Host 'Host isolation and artifact transfer complete. Use the VM console for setup.'
Start-Process vmconnect.exe -ArgumentList @('localhost', ('"' + $vm.Name + '"'))
