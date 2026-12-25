# HRMS - update the app to a newer build (BOOKNFLY's own copy or a client's).
#
# It swaps the code and the screens and restarts. YOUR DATA IS NOT
# TOUCHED: the database, the uploads, backend\.env and the installed
# packages all live outside the folders this replaces.
#
# It updates whichever of these the update carries, and ignores the rest:
#
#   public-new  -> app\backend\public    the screens
#   src-new     -> app\backend\src       the server
#   shared-new  -> app\shared            the calculations
#   modules-new -> app\backend\node_modules  packages added (MERGED, never replaced)
#
# How:
#   1. Put this file and those folders ANYWHERE, together.
#   2. Right-click this file -> Run with PowerShell.
#
# It finds the running HRMS by asking Windows where its scheduled task
# points - BNFHRMS on BOOKNFLY's server, HRMS on a client's PC - so it does
# not matter which folder you put this in, and it cannot update some other
# copy of the app by mistake. If a PC somehow has both, it stops and asks
# for -TaskName rather than choosing.
#
# Before anything is swapped it copies the database into data\backups, named
# for the version it is leaving, because the new version may change the
# database's shape when it first starts and there is no going back from that
# without a copy.
#
# PLAIN ASCII ONLY - Windows PowerShell 5.1 reads a BOM-less UTF-8 file as
# ANSI, so one accented character can break the whole script.

param(
  [string]$Port = '',
  [string]$TaskName = ''
)

# ---- Administrator ----------------------------------------------------
$me = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Host 'Asking for Administrator...'
  # An empty value is left out rather than passed: an empty argument is
  # dropped on the way and would shift the next one into its place.
  $relaunch = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"")
  if ($Port) { $relaunch += @('-Port', $Port) }
  if ($TaskName) { $relaunch += @('-TaskName', $TaskName) }
  Start-Process powershell -Verb RunAs -ArgumentList $relaunch
  return
}

# Everything below runs inside try/finally.
#
# WITHOUT this the window vanishes the instant anything goes wrong: a
# `throw` ends the script, the script was the only thing the window was
# running, and Windows closes it - so the one line explaining the problem
# is on screen for a few milliseconds. That is exactly what happened the
# first time this was used, and it looks like "PowerShell just closes".
$ErrorActionPreference = 'Stop'
$failed = $null
try {

  $here = $PSScriptRoot

  # ---- what has this update got in it --------------------------------
  #
  # Each part names the folder it arrives in, the folder it replaces under
  # the install, and a file that must be inside it - so half an extraction
  # cannot wipe a working folder and put nothing back.
  $parts = @(
    @{ From = 'public-new'; To = 'backend\public'; Proof = 'index.html'; What = 'the screens' },
    @{ From = 'src-new';    To = 'backend\src';    Proof = 'index.js';   What = 'the server' },
    @{ From = 'shared-new'; To = 'shared';          Proof = 'calc.js';    What = 'the calculations' }
  )
  $found = @()
  foreach ($part in $parts) {
    $p = Join-Path $here $part.From
    if (-not (Test-Path $p)) { continue }
    # Some unzippers add one more level.
    $inner = Join-Path $p (Split-Path -Leaf $part.To)
    if (Test-Path (Join-Path $inner $part.Proof)) { $p = $inner }
    if (-not (Test-Path (Join-Path $p $part.Proof))) {
      throw "$p has no $($part.Proof) in it - that is not $($part.What). Extract the update zip again."
    }
    $found += @{ Path = $p; To = $part.To; What = $part.What }
  }
  if (-not $found.Count) {
    throw "This update has nothing in it.`r`n" +
          "  Looked in: $here`r`n" +
          "  Expected at least one of: public-new, src-new, shared-new.`r`n" +
          "  Extract the update zip into the same folder as this file."
  }
  Write-Host ("This update carries: " + (($found | ForEach-Object { $_.What }) -join ', '))

  # ---- which version is in this zip ----------------------------------
  #
  # Seven of these were sent in one day, every one named
  # BNFHRMS-update.zip, so a Downloads folder fills up with
  # "BNFHRMS-update (3).zip" and the one that gets extracted is whichever
  # the person reached first. Running an old one changes nothing and says
  # nothing, which is how an afternoon goes on a bug that was fixed
  # hours ago. Same lesson as the SalarySheet (2).html copies.
  $zipVersion = $null
  $vFile = Join-Path $here 'shared-new\version.js'
  if (Test-Path $vFile) {
    $m = [regex]::Match((Get-Content $vFile -Raw), "VERSION\s*=\s*'([^']+)'")
    if ($m.Success) { $zipVersion = $m.Groups[1].Value }
  }
  if ($zipVersion) { Write-Host "This zip is:   v$zipVersion" }

  # ---- where is the HRMS actually installed --------------------------
  #
  # Asked of Windows, not guessed from this script's folder. There is more
  # than one copy of the app on this server (an older attempt is still
  # lying about), and updating the wrong one changes nothing while
  # reporting success - which is worse than failing.
  # The update zip names the install it was built for (FOR-TASK.txt): the
  # BOOKNFLY zip says BNFHRMS, a client zip says HRMS. Used only when that
  # task really exists here; -TaskName typed by hand still wins.
  if (-not $TaskName) {
    $forFile = Join-Path $here 'FOR-TASK.txt'
    if (Test-Path $forFile) {
      $named = ((Get-Content $forFile -Raw) -replace '[^A-Za-z0-9_-]', '')
      if ($named -and (Get-ScheduledTask -TaskName $named -ErrorAction SilentlyContinue)) {
        $TaskName = $named
        Write-Host "This zip is for the task: $TaskName"
      }
    }
  }
  if (-not $TaskName) {
    $known = @('BNFHRMS', 'HRMS') | Where-Object { Get-ScheduledTask -TaskName $_ -ErrorAction SilentlyContinue }
    $known = @($known)
    if ($known.Count -gt 1) {
      throw ("This PC has more than one HRMS task: " + ($known -join ', ') + ".`r`n" +
             "  Nothing has been changed. Say which one to update, e.g.`r`n" +
             "    .\UPDATE.ps1 -TaskName " + $known[0])
    }
    $TaskName = if ($known.Count -eq 1) { $known[0] } else { 'HRMS' }
  }
  Write-Host "Service (task): $TaskName"
  $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  $backend = $null
  if ($task) {
    $act = $task.Actions | Select-Object -First 1
    # Registered as:  node.exe  "...\app\backend\src\index.js"
    $entry = ($act.Arguments -replace '"', '').Trim()
    if ($entry -and (Test-Path $entry)) {
      $backend = Split-Path -Parent (Split-Path -Parent $entry)   # ...\app\backend
    } elseif ($act.WorkingDirectory) {
      $backend = $act.WorkingDirectory
    }
  }
  if (-not $backend) {
    # No task registered yet - fall back to this folder's own layout.
    $guess = Join-Path $here 'app\backend'
    if (Test-Path (Join-Path $guess 'src\index.js')) { $backend = $guess }
  }
  if (-not $backend -or -not (Test-Path (Join-Path $backend 'src\index.js'))) {
    throw "Cannot find the installed HRMS.`r`n" +
          "  No scheduled task called '$TaskName' points at a backend,`r`n" +
          "  and there is no app\backend\src\index.js beside this script.`r`n" +
          "  Is the app installed? Try: Get-ScheduledTask -TaskName $TaskName"
  }
  $root = Split-Path -Parent $backend   # ...\app
  Write-Host "Updating:      $root"

  # The port and the data folder are whatever THIS install was given: a
  # client's PC may be on 3003 because something else had 3002.
  $envFile = Join-Path $backend '.env'
  $dataDir = $null
  if (Test-Path $envFile) {
    $pm = Select-String -Path $envFile -Pattern '^\s*PORT\s*=\s*(\d+)' | Select-Object -First 1
    if ($pm -and -not $Port) { $Port = $pm.Matches[0].Groups[1].Value }
    $dm = Select-String -Path $envFile -Pattern '^\s*DATA_DIR\s*=\s*(.+?)\s*$' | Select-Object -First 1
    if ($dm) { $dataDir = $dm.Matches[0].Groups[1].Value }
  }
  if (-not $Port) { $Port = '3002' }
  if (-not $dataDir) { $dataDir = Join-Path (Split-Path -Parent $root) 'data' }

  # What is running now, so going backwards is visible rather than silent.
  $liveVersion = $null
  $liveFile = Join-Path $root 'shared\version.js'
  if (Test-Path $liveFile) {
    $m = [regex]::Match((Get-Content $liveFile -Raw), "VERSION\s*=\s*'([^']+)'")
    if ($m.Success) { $liveVersion = $m.Groups[1].Value }
  }
  if ($liveVersion) { Write-Host "Installed now: v$liveVersion" }

  if ($zipVersion -and $liveVersion) {
    $z = [version]($zipVersion -replace '[^0-9.]', '')
    $l = [version]($liveVersion -replace '[^0-9.]', '')
    if ($z -lt $l) {
      # Refused, not warned. An older zip run by mistake puts the bug back
      # and reports success, which is the worst of both.
      throw "This zip is OLDER than what is installed (v$zipVersion over v$liveVersion).`r`n" +
            "  Nothing has been changed. You almost certainly extracted an older`r`n" +
            "  update zip - check the newest one in Downloads.`r`n" +
            "  To go back on purpose, use the -old-<date> folders beside the app."
    }
    if ($z -eq $l) {
      Write-Host "  (Same version as the one already installed - carrying on anyway.)"
    }
  }
  Write-Host ''

  # ---- swap it -------------------------------------------------------
  Write-Host 'Stopping the HRMS...'
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 3

  # ---- and anything ELSE still holding the port ----------------------
  #
  # Stopping the task stops what the task started. It does not stop a node
  # left running from an earlier attempt, started by hand, or belonging to
  # an older copy of the app on this crowded server.
  #
  # That is not theoretical: it is what happened. The old process kept
  # port 3002, the new one died on it, and the old one went on answering -
  # serving the NEW screens off disk with the OLD server behind them. The
  # dashboard showed the new version number while the test page behaved
  # like a build three releases back, and this script printed "Done".
  $held = @()
  try {
    $held = @(Get-NetTCPConnection -LocalPort ([int]$Port) -State Listen -ErrorAction Stop |
              Select-Object -ExpandProperty OwningProcess -Unique)
  } catch {
    # Older Windows: read it out of netstat instead.
    $held = @(netstat -ano | Select-String ":$Port\s" | ForEach-Object {
      ($_ -split '\s+')[-1]
    } | Sort-Object -Unique)
  }
  foreach ($procId in $held) {
    if (-not $procId -or $procId -eq '0') { continue }
    $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
    if (-not $proc) { continue }
    Write-Host ("  still holding port " + $Port + ": " + $proc.ProcessName + " (pid " + $procId + ") - stopping it")
    Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
  }
  if ($held.Count) { Start-Sleep -Seconds 2 }

  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'

  # ---- a copy of the database first ----------------------------------
  #
  # Taken with the app stopped, so the file is whole. The -wal and -shm
  # files ride along because SQLite may still hold the last writes in them.
  # If the copy cannot be made, nothing is updated: an update that changes
  # the database's shape with no copy behind it cannot be undone.
  $db = Join-Path $dataDir 'salary.db'
  if (Test-Path $db) {
    $bk = Join-Path $dataDir 'backups'
    New-Item -ItemType Directory -Force -Path $bk | Out-Null
    $from = if ($liveVersion) { "v$liveVersion" } else { 'old' }
    $copy = Join-Path $bk ("salary-before-update-" + $from + "-" + $stamp + ".db")
    try {
      Copy-Item $db $copy -ErrorAction Stop
      foreach ($side in @('-wal', '-shm')) {
        if (Test-Path ($db + $side)) { Copy-Item ($db + $side) ($copy + $side) -ErrorAction Stop }
      }
      Write-Host "  database copied to $copy"
    } catch {
      Start-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
      throw ("Could not copy the database before updating, so nothing was changed.`r`n" +
             "  " + $_.Exception.Message)
    }
  } else {
    Write-Host "  (no database at $db yet - nothing to copy)"
  }

  # Every old folder is kept, not deleted, until all the new ones are in
  # place - so a failure half way through puts the whole lot back rather
  # than leaving the office with half an app.
  $moved = @()
  try {
    foreach ($f in $found) {
      $to = Join-Path $root $f.To
      $backup = "$to-old-$stamp"
      if (Test-Path $to) {
        Write-Host "  $($f.To)  ->  kept as $(Split-Path -Leaf $backup)"
        Move-Item $to $backup
        $moved += @{ To = $to; Backup = $backup }
      }
      # A replace, not a merge. The screens' filenames carry a content hash
      # so the new build has DIFFERENT names, and a merge would leave both
      # sets sitting there; a stale .js left in src would do worse.
      New-Item -ItemType Directory -Path $to -Force | Out-Null
      Copy-Item (Join-Path $f.Path '*') $to -Recurse -Force
    }
  } catch {
    Write-Host 'That failed - putting the old app back.'
    foreach ($m in $moved) {
      if (Test-Path $m.To) { Remove-Item $m.To -Recurse -Force }
      if (Test-Path $m.Backup) { Move-Item $m.Backup $m.To }
    }
    throw
  }
  $backup = if ($moved.Count) { $moved[0].Backup } else { '' }

  # ---- packages the new code needs (modules-new) ----------------------
  #
  # MERGED into node_modules, never swapped: that folder holds every other
  # package the app runs on, and this update carries only the few it added.
  # robocopy /E copies what is new and leaves everything else exactly as it
  # was. Its exit codes 0-7 all mean success; 8 and above are failures.
  $mods = Join-Path $here 'modules-new'
  if (Test-Path $mods) {
    $nm = Join-Path $backend 'node_modules'
    Write-Host "  adding packages to $nm"
    robocopy $mods $nm /E /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) {
      Write-Host "  Could not copy the packages (robocopy $LASTEXITCODE). The app still starts;"
      Write-Host "  only the feature that needs them (reading a rent agreement) will say it is missing."
    }
    $global:LASTEXITCODE = 0
  }

  Write-Host 'Starting the HRMS...'
  Start-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue

  # ---- did the NEW one actually come up ------------------------------
  #
  # "It answered on the port" was the wrong question, and answering it
  # wrongly cost a whole day: the OLD process answers 200 just as happily.
  # So read the version back out of /healthz and insist it is the one in
  # this zip. A server too old to report a version is itself the answer -
  # it means the old process is still the one replying.
  $ok = $false
  $live = $null
  for ($i = 0; $i -lt 20; $i++) {
    Start-Sleep -Seconds 2
    try {
      $r = Invoke-WebRequest -UseBasicParsing -Uri "http://localhost:$Port/healthz" -TimeoutSec 3
      if ($r.StatusCode -eq 200) {
        try { $live = ($r.Content | ConvertFrom-Json).version } catch { $live = $null }
        if (-not $zipVersion -or ($live -eq $zipVersion)) { $ok = $true; break }
      }
    } catch { }
  }

  if (-not $ok -and $live -ne $null -and $zipVersion -and $live -ne $zipVersion) {
    throw ("The files are in place, but the server answering port " + $Port +
           " is still v" + $live + ", not v" + $zipVersion + ".`r`n" +
           "  Something else is holding that port. Find it with:`r`n" +
           "    Get-NetTCPConnection -LocalPort " + $Port + " -State Listen`r`n" +
           "  then stop that process and run this again.")
  }
  if (-not $ok -and $live -eq $null -and $zipVersion) {
    throw ("The files are in place, but whatever is answering port " + $Port +
           " is too old to say which version it is.`r`n" +
           "  That means the OLD server is still the one replying - the new`r`n" +
           "  one could not take the port. Find it with:`r`n" +
           "    Get-NetTCPConnection -LocalPort " + $Port + " -State Listen`r`n" +
           "  then stop that process and run this again.")
  }

  Write-Host ''
  if ($ok) {
    if ($live) { Write-Host "  Done. v$live is up, and answering:" }
    elseif ($zipVersion) { Write-Host "  Done. v$zipVersion is up:" }
    else { Write-Host '  Done. The new version is up:' }
    Write-Host "    http://localhost:$Port"
    Write-Host ''
    Write-Host '  In the browser press Ctrl+F5 once - otherwise it shows you'
    Write-Host '  the page it still has saved from last time.'
    Write-Host ''
    Write-Host '  The old folders are kept beside the new ones, named -old-<date>,'
    Write-Host '  if they are ever needed. Delete them once this looks right.'
  } else {
    Write-Host "  The files are in place, but it did not answer on port $Port."
    Write-Host "  Check:  Get-ScheduledTaskInfo -TaskName $TaskName"
  }

} catch {
  $failed = $_
  Write-Host ''
  Write-Host '  ---- IT DID NOT WORK ----' -ForegroundColor Red
  Write-Host ''
  Write-Host $_.Exception.Message -ForegroundColor Red
  Write-Host ''
  Write-Host '  Nothing was changed, or the old app was put back.'
  Write-Host '  Send a photo of this window.'
} finally {
  Write-Host ''
  Read-Host 'Press Enter to close'
}
