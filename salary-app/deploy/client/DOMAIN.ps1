# HRMS - put this PC's HRMS on a web address (a Cloudflare tunnel).
#
# The PC dials OUT to Cloudflare; nothing is opened on the office router and
# no port is forwarded. The office keeps using http://<PC name>:<port> as
# before - that does not change.
#
# Before running this, in the Cloudflare dashboard of the account that holds
# your domain:
#   Zero Trust -> Networks -> Tunnels -> Create a tunnel -> Cloudflared
#     name it after the HRMS, then add a Public Hostname:
#     Subdomain hrms / your domain / Type HTTP / URL localhost:<port>
#     (the port is the one INSTALL.ps1 printed, usually 3002)
#   Copy the token out of the install command it shows (the long eyJ... part).
#
# Then right-click this file -> Run with PowerShell. It asks for the address
# and the token.
#
# What it touches: a scheduled task of its own (<TaskName>-Tunnel), a copy of
# cloudflared inside the HRMS folder, and the PUBLIC_URL line in the HRMS
# settings so links (punch links, staff invitations, asset stickers) carry the
# new address. No other tunnel, service or config.yml on this PC is changed.
#
# PLAIN ASCII ONLY - Windows PowerShell 5.1 reads a BOM-less UTF-8 file as
# ANSI, so one accented character can break the whole script.

param(
  [string]$Hostname = '',
  [string]$Token = ''
)

# ---- which copy is this -------------------------------------------------
$AppTask = 'HRMS'
$edFile = Join-Path $PSScriptRoot 'EDITION.txt'
if (Test-Path $edFile) {
  $m = Select-String -Path $edFile -Pattern '^\s*TaskName\s*=\s*(\S+)' | Select-Object -First 1
  if ($m) { $AppTask = $m.Matches[0].Groups[1].Value }
}
$TunnelTask = $AppTask + '-Tunnel'

# ---- Administrator ----------------------------------------------------
$me = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Host 'Asking for Administrator...'
  $relaunch = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"")
  if ($Hostname) { $relaunch += @('-Hostname', $Hostname) }
  if ($Token) { $relaunch += @('-Token', $Token) }
  Start-Process powershell -Verb RunAs -ArgumentList $relaunch
  return
}

$ErrorActionPreference = 'Stop'
try {

  # ---- where the HRMS is installed, and on which port ----
  #
  # Found from its scheduled task, not from where this script sits: this may
  # be run from an unzipped copy in Downloads, and a tunnel whose exe lives
  # there stops the day somebody tidies Downloads.
  $app = Get-ScheduledTask -TaskName $AppTask -ErrorAction SilentlyContinue
  if (-not $app) { throw "There is no scheduled task called $AppTask. Run INSTALL.ps1 first." }
  $entry = ($app.Actions[0].Arguments -replace '"', '').Trim()
  if (-not ($entry -and (Test-Path $entry))) { throw "Could not find the HRMS from the $AppTask task." }
  $backend = Split-Path -Parent (Split-Path -Parent $entry)
  $root = Split-Path -Parent (Split-Path -Parent $backend)
  $envFile = Join-Path $backend '.env'
  $Port = '3002'
  if (Test-Path $envFile) {
    $p = Select-String -Path $envFile -Pattern '^\s*PORT\s*=\s*(\d+)' | Select-Object -First 1
    if ($p) { $Port = $p.Matches[0].Groups[1].Value }
  }
  Write-Host ("The HRMS is installed in {0}, on port {1}." -f $root, $Port)

  try {
    $r = Invoke-WebRequest -UseBasicParsing -Uri "http://localhost:$Port/healthz" -TimeoutSec 4
    if ($r.StatusCode -ne 200) { throw }
  } catch {
    throw "Nothing is answering on port $Port. Start the HRMS first (START.ps1)."
  }
  Write-Host 'It is answering.'

  # ---- the address ----
  if (-not $Hostname) {
    Write-Host ''
    Write-Host 'Type the address exactly as you added it in Cloudflare, e.g. hrms.yourcompany.com'
    $Hostname = (Read-Host 'Address').Trim()
  }
  $Hostname = ($Hostname -replace '^https?://', '').Trim().TrimEnd('/').ToLower()
  if ($Hostname -notmatch '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$') {
    throw "That does not look like a web address: $Hostname"
  }

  # ---- the token ----
  if (-not $Token) {
    Write-Host ''
    Write-Host 'Paste the tunnel token from the Cloudflare dashboard.'
    Write-Host 'It is the long run of letters starting eyJ, out of the install command.'
    $Token = (Read-Host 'Token').Trim()
  }
  $Token = $Token.Trim().Trim('"')
  # Sometimes the whole install command gets pasted; take the token out of it.
  if ($Token -match '(eyJ[A-Za-z0-9_\-\.=]+)') { $Token = $Matches[1] }
  if ($Token -notlike 'eyJ*') { throw 'That does not look like a tunnel token. It should start with eyJ.' }
  Write-Host ("Token looks right ({0} characters)." -f $Token.Length)

  # ---- its own copy of cloudflared ----
  $mine = Join-Path $root 'tunnel'
  $exe = Join-Path $mine 'cloudflared.exe'
  if (-not (Test-Path $exe)) {
    $source = Join-Path $PSScriptRoot 'tunnel\cloudflared.exe'
    if (-not (Test-Path $source)) { $source = Join-Path $root 'tunnel-setup\cloudflared.exe' }
    if (-not (Test-Path $source)) {
      throw 'cloudflared.exe is not in this folder. Use the setup zip that carries it (tunnel\cloudflared.exe).'
    }
    New-Item -ItemType Directory -Path $mine -Force | Out-Null
    Copy-Item $source $exe
  }
  Write-Host ("Using {0}" -f $exe)

  # ---- other tunnels are named and left alone ----
  Get-ScheduledTask -ErrorAction SilentlyContinue | Where-Object {
    $_.TaskName -ne $TunnelTask -and ($_.Actions | Where-Object { $_.Execute -like '*cloudflared*' })
  } | ForEach-Object { Write-Host ("  leaving task {0} alone [{1}]" -f $_.TaskName, $_.State) }
  Get-CimInstance Win32_Service | Where-Object { $_.PathName -like '*cloudflared*' } | ForEach-Object {
    Write-Host ("  leaving service {0} alone [{1}]" -f $_.Name, $_.State)
  }

  # ---- the task ----
  $existing = Get-ScheduledTask -TaskName $TunnelTask -ErrorAction SilentlyContinue
  if ($existing) {
    Write-Host "Replacing the existing $TunnelTask task (this script, run before)."
    Stop-ScheduledTask -TaskName $TunnelTask -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $TunnelTask -Confirm:$false
  }
  $action = New-ScheduledTaskAction -Execute $exe -Argument ("tunnel run --token {0}" -f $Token) -WorkingDirectory $mine
  $trigger = New-ScheduledTaskTrigger -AtStartup
  $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  $settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -StartWhenAvailable -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
    -ExecutionTimeLimit ([TimeSpan]::Zero)
  Register-ScheduledTask -TaskName $TunnelTask -Action $action -Trigger $trigger `
    -Principal $principal -Settings $settings | Out-Null
  Start-ScheduledTask -TaskName $TunnelTask
  Write-Host "Started $TunnelTask."

  # ---- the address goes into the settings ----
  #
  # Only PUBLIC_URL. The sign-in cookie is marked secure by itself when the
  # page arrives over https, so the office's plain http address keeps working.
  if (Test-Path $envFile) {
    $out = @()
    $seen = $false
    foreach ($line in Get-Content $envFile) {
      if ($line -match '^\s*#?\s*PUBLIC_URL\s*=') {
        if (-not $seen) { $out += ("PUBLIC_URL=https://{0}" -f $Hostname); $seen = $true }
      } else { $out += $line }
    }
    if (-not $seen) { $out += ("PUBLIC_URL=https://{0}" -f $Hostname) }
    [System.IO.File]::WriteAllLines($envFile, $out, (New-Object System.Text.UTF8Encoding($false)))
    Write-Host ("Set PUBLIC_URL=https://{0}" -f $Hostname)
    Stop-ScheduledTask -TaskName $AppTask -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 2
    Start-ScheduledTask -TaskName $AppTask -ErrorAction SilentlyContinue
    Write-Host 'Restarted the HRMS.'
  }

  # ---- did it come up ----
  Write-Host ''
  Write-Host ("Trying https://{0} ..." -f $Hostname)
  $live = $false
  for ($i = 0; $i -lt 12; $i++) {
    Start-Sleep -Seconds 6
    try {
      $r = Invoke-WebRequest -UseBasicParsing -Uri ("https://{0}/healthz" -f $Hostname) -TimeoutSec 8
      if ($r.StatusCode -eq 200) { $live = $true; break }
    } catch { }
    Write-Host '  not yet...'
  }

  Write-Host ''
  if ($live) {
    Write-Host ("  IT IS LIVE:  https://{0}" -f $Hostname)
    Write-Host ''
    Write-Host '  Sign in there with your own login. Once that works, the office'
    Write-Host '  password in app\backend\.env (APP_PASSWORD=) is full admin from'
    Write-Host '  anywhere on the internet: run RETIRE-KEY.ps1 to switch it off.'
  } else {
    Write-Host ("  {0} is not answering yet." -f $Hostname)
    Write-Host '  In the Cloudflare dashboard check that the tunnel shows a connector,'
    Write-Host ("  and that its Public Hostname is {0} -> HTTP -> localhost:{1}." -f $Hostname, $Port)
    Write-Host ("  Task state: {0}" -f (Get-ScheduledTask -TaskName $TunnelTask).State)
  }

} catch {
  Write-Host ''
  Write-Host '  ---- IT STOPPED ----' -ForegroundColor Red
  Write-Host ''
  Write-Host $_.Exception.Message -ForegroundColor Red
  Write-Host ''
  Write-Host '  Nothing else on this PC was changed. Send a photo of this window.'
} finally {
  Write-Host ''
  Read-Host 'Press Enter to close'
}
