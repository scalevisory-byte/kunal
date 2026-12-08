# Start the HRMS. Right-click -> Run with PowerShell.
# The task's name comes from EDITION.txt beside this file (HRMS on a client's
# PC); without it this is BOOKNFLY's copy, BNFHRMS.
$TaskName = 'BNFHRMS'
$edFile = Join-Path $PSScriptRoot 'EDITION.txt'
if (Test-Path $edFile) {
  $m = Select-String -Path $edFile -Pattern '^\s*TaskName\s*=\s*(\S+)' | Select-Object -First 1
  if ($m) { $TaskName = $m.Matches[0].Groups[1].Value }
}
Start-ScheduledTask -TaskName $TaskName
Start-Sleep -Seconds 3
Get-ScheduledTaskInfo -TaskName $TaskName | Format-List TaskName, LastRunTime, LastTaskResult
