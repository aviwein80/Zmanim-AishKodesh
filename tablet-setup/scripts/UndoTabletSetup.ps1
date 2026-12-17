#requires -Version 5.1
<#
.SYNOPSIS
    Restores all Windows settings changed by the Aish Kodesh Zmanim Board
    tablet setup tool back to their previously recorded values.

.DESCRIPTION
    Restores:
      - Services (WSearch, SysMain) start types and running state
      - Startup entries (Registry Run values and Startup folder shortcuts)
      - Power plan, AC/DC timeouts, button/lid actions, and Hibernate state
      - Visual effects, notifications, tips, Cortana/search, and Active Hours
      - Any removed browser pop-up blocking policies
      - Auto Sign-In registry values and encrypted LSA secret
      - Removes the kiosk startup shortcut, watchdog task, and Desktop Pause/Resume shortcuts

    Note: Apps that were uninstalled during cleanup cannot be brought back by
    this Undo script. Use the Windows System Restore point ("Before Zmanim Tablet Setup")
    to restore uninstalled apps.
#>

[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [switch]$NoPause
)

Set-StrictMode -Version Latest

$scriptDir = Split-Path -Path $MyInvocation.MyCommand.Path -Parent
. (Join-Path -Path $scriptDir -ChildPath 'ZmanimTabletCommon.ps1')

function Restore-SingleRegistryRecord {
    [CmdletBinding(SupportsShouldProcess = $true)]
    param(
        [Parameter(Mandatory = $true)]
        [System.Collections.IDictionary]$Record
    )
    $keyPath = [string]$Record['KeyPath']
    $name = [string]$Record['Name']
    if (-not $PSCmdlet.ShouldProcess("$keyPath\$name", 'Restore registry value')) {
        return
    }
    $existed = [bool]$Record['Existed']
    $keyExisted = if ($Record.Contains('KeyExisted')) { [bool]$Record['KeyExisted'] } else { $true }

    if ($existed) {
        $kind = [string]$Record['Kind']
        Set-RegistryValueExact -KeyPath $keyPath -Name $name -Value $Record['Value'] -Kind $kind
        Write-LogLine -Level 'ACTION' -Message "Restored $keyPath\$name = $($Record['Value']) ($kind)"
    }
    else {
        Remove-RegistryValueExact -KeyPath $keyPath -Name $name -RemoveEmptyKey:(-not $keyExisted)
        Write-LogLine -Level 'ACTION' -Message "Removed added value $keyPath\$name (did not exist before setup)"
    }
}

$exitCode = 0
try {
    if (-not (Test-IsAdministrator)) {
        Write-UiLine 'ERROR: Undo needs Administrator permission.' -Color Red
        Write-UiLine 'Please double-click "Undo Tablet Setup.bat" and click Yes on the Windows popup.' -Color Yellow
        $exitCode = 1
        return
    }

    $desktop = Get-UserDesktopPath
    $dateStamp = (Get-Date).ToString('yyyy-MM-dd')
    $logPath = Join-Path -Path $desktop -ChildPath "Zmanim Tablet Setup Log $dateStamp.txt"
    Initialize-LogFile -Path $logPath

    Write-UiLine '====================================================================' -Color Cyan
    Write-UiLine '  AISH KODESH ZMANIM BOARD - UNDO TABLET SETUP' -Color Cyan
    Write-UiLine '====================================================================' -Color Cyan
    Write-LogLine -Level 'INFO' -Message 'Starting Undo Tablet Setup.'

    $backupPath = Get-BackupStatePath
    if (-not (Test-Path -LiteralPath $backupPath)) {
        Write-UiLine 'No saved backup state was found. Tablet Setup has not been applied (or was already undone).' -Color Yellow
        Write-LogLine -Level 'SKIP' -Message "No backup state file at '$backupPath'."
        return
    }

    $state = Get-BackupState

    # 1. Remove Kiosk artifacts (watchdog task, startup shortcut, desktop pause/resume shortcuts)
    if ($state['KioskArtifacts'].Contains('Installed')) {
        Write-UiLine 'Removing kiosk startup shortcut, watchdog task, and Pause/Resume shortcuts...' -Color Cyan
        $ka = $state['KioskArtifacts']['Installed']
        $taskName = if ($ka.Contains('TaskName') -and $ka['TaskName']) { [string]$ka['TaskName'] } else { $script:TaskName }
        try {
            $existingTask = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
            if ($null -ne $existingTask) {
                Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction Stop
                Write-LogLine -Level 'ACTION' -Message "Removed Scheduled Task '$taskName'."
            }
        }
        catch {
            Write-LogLine -Level 'WARN' -Message "Could not remove Scheduled Task '$taskName': $($_.Exception.Message)"
        }

        foreach ($pathKey in @('BoardShortcutPath', 'PauseShortcutPath', 'ResumeShortcutPath', 'PauseFlagPath', 'ConfigPath', 'WatchdogDest', 'VbsDest', 'ToggleDest')) {
            if ($ka.Contains($pathKey) -and $ka[$pathKey]) {
                $p = [string]$ka[$pathKey]
                if (Test-Path -LiteralPath $p) {
                    Remove-Item -LiteralPath $p -Force -ErrorAction SilentlyContinue
                    Write-LogLine -Level 'ACTION' -Message "Removed kiosk file: $p"
                }
            }
        }
    }

    # 2. Restore Auto Sign-In (Winlogon registry values + clear LSA secret)
    if ($state['AutoLogon'].Contains('Previous')) {
        Write-UiLine 'Restoring previous Windows sign-in settings...' -Color Cyan
        $al = $state['AutoLogon']['Previous']
        if ($al.Contains('UsedLsaSecret') -and [bool]$al['UsedLsaSecret']) {
            $clearErr = Set-AutoLogonLsaSecret -Secret $null
            Write-LogLine -Level 'ACTION' -Message "Cleared encrypted LSA DefaultPassword secret (win32=$clearErr)."
        }
        foreach ($field in @('AutoAdminLogon', 'DefaultUserName', 'DefaultDomainName', 'AutoLogonCount')) {
            if ($al.Contains($field) -and $null -ne $al[$field]) {
                Restore-SingleRegistryRecord -Record $al[$field]
            }
        }
    }

    # 3. Restore Registry values (visual effects, tips, Cortana, notifications, Active Hours, cleanmgr flags, popup policies)
    if ($state['RegistryValues'].Count -gt 0) {
        Write-UiLine "Restoring $($state['RegistryValues'].Count) Windows registry setting(s)..." -Color Cyan
        foreach ($entryKey in $state['RegistryValues'].Keys) {
            try {
                Restore-SingleRegistryRecord -Record $state['RegistryValues'][$entryKey]
            }
            catch {
                Write-LogLine -Level 'WARN' -Message "Failed restoring registry entry '$entryKey': $($_.Exception.Message)"
            }
        }
    }

    # 4. Restore disabled Startup entries (Run keys + Startup folder shortcuts)
    if ($state['StartupRun'].Count -gt 0) {
        Write-UiLine "Restoring $($state['StartupRun'].Count) startup Run entry/entries..." -Color Cyan
        foreach ($entryKey in $state['StartupRun'].Keys) {
            try {
                Restore-SingleRegistryRecord -Record $state['StartupRun'][$entryKey]
            }
            catch {
                Write-LogLine -Level 'WARN' -Message "Failed restoring startup Run entry '$entryKey': $($_.Exception.Message)"
            }
        }
    }

    if ($state['StartupFiles'].Count -gt 0) {
        Write-UiLine "Restoring $($state['StartupFiles'].Count) Startup folder shortcut(s)..." -Color Cyan
        foreach ($entryKey in $state['StartupFiles'].Keys) {
            $rec = $state['StartupFiles'][$entryKey]
            $orig = [string]$rec['OriginalPath']
            $bak = [string]$rec['BackupPath']
            if (Test-Path -LiteralPath $bak) {
                $parent = Split-Path -Path $orig -Parent
                if ($parent -and -not (Test-Path -LiteralPath $parent)) {
                    New-Item -Path $parent -ItemType Directory -Force | Out-Null
                }
                Move-Item -LiteralPath $bak -Destination $orig -Force
                Write-LogLine -Level 'ACTION' -Message "Restored Startup file '$bak' -> '$orig'"
            }
        }
    }

    # 5. Restore Services (WSearch, SysMain)
    if ($state['Services'].Count -gt 0) {
        Write-UiLine "Restoring $($state['Services'].Count) Windows service(s)..." -Color Cyan
        foreach ($svcName in $state['Services'].Keys) {
            $sRec = $state['Services'][$svcName]
            $svcKey = "HKLM:\SYSTEM\CurrentControlSet\Services\$svcName"
            try {
                if (Test-Path -LiteralPath $svcKey) {
                    Set-RegistryValueExact -KeyPath $svcKey -Name 'Start' -Value ([int]$sRec['PreviousStart']) -Kind 'DWord'
                    if ($sRec.Contains('HadDelayedAuto') -and [bool]$sRec['HadDelayedAuto']) {
                        Set-RegistryValueExact -KeyPath $svcKey -Name 'DelayedAutostart' -Value ([int]$sRec['DelayedAutoVal']) -Kind 'DWord'
                    }
                    Write-LogLine -Level 'ACTION' -Message "Restored service '$svcName' Start = $($sRec['PreviousStart'])"
                    if ($sRec.Contains('WasRunning') -and [bool]$sRec['WasRunning']) {
                        Start-Service -Name $svcName -ErrorAction SilentlyContinue
                        Write-LogLine -Level 'ACTION' -Message "Restarted service '$svcName'."
                    }
                }
            }
            catch {
                Write-LogLine -Level 'WARN' -Message "Could not fully restore service '$svcName': $($_.Exception.Message)"
            }
        }
    }

    # 6. Restore Power settings, Hibernate, and active power scheme
    if ($state['Power'].Count -gt 0) {
        Write-UiLine 'Restoring previous power settings...' -Color Cyan
        $lastScheme = $null
        foreach ($pKey in $state['Power'].Keys) {
            if ($pKey -like 'Setting|*') {
                $ps = $state['Power'][$pKey]
                $verb = if ([string]$ps['Mode'] -eq 'AC') { '/setacvalueindex' } else { '/setdcvalueindex' }
                $rSet = Invoke-NativeCommand -FilePath 'powercfg.exe' -ArgumentList @($verb, [string]$ps['SchemeGuid'], [string]$ps['SubGroupGuid'], [string]$ps['SettingGuid'], [string]$ps['Previous'])
                $lastScheme = [string]$ps['SchemeGuid']
                Write-LogLine -Level 'ACTION' -Message "Restored power setting $pKey -> $($ps['Previous']) (exit=$($rSet.ExitCode))"
            }
        }

        if ($state['Power'].Contains('OriginalHibernateEnabled') -and [bool]$state['Power']['OriginalHibernateEnabled']) {
            $hibRes = Invoke-NativeCommand -FilePath 'powercfg.exe' -ArgumentList @('/h', 'on')
            Write-LogLine -Level 'ACTION' -Message "Restored Hibernate (powercfg /h on, exit=$($hibRes.ExitCode)): $($hibRes.Output -join ' ')"
        }

        if ($state['Power'].Contains('OriginalSchemeGuid') -and $state['Power']['OriginalSchemeGuid']) {
            $origScheme = [string]$state['Power']['OriginalSchemeGuid']
            $null = Invoke-NativeCommand -FilePath 'powercfg.exe' -ArgumentList @('/setactive', $origScheme)
            Write-LogLine -Level 'ACTION' -Message "Restored original active power plan: $origScheme"
        }
        elseif ($lastScheme) {
            $null = Invoke-NativeCommand -FilePath 'powercfg.exe' -ArgumentList @('/setactive', $lastScheme)
        }
    }

    # Note uninstalled apps plainly
    $removedPkgs = @($state['RemovedPackages'] | Where-Object { $_ })

    # Clean up backup-state.json so a future Setup run starts cleanly
    Remove-Item -LiteralPath $backupPath -Force -ErrorAction SilentlyContinue
    $disabledFolder = Join-Path -Path (Get-ZmanimDataDir) -ChildPath 'DisabledStartup'
    if (Test-Path -LiteralPath $disabledFolder) {
        $remaining = @(Get-ChildItem -LiteralPath $disabledFolder -Force -ErrorAction SilentlyContinue)
        if ($remaining.Count -eq 0) {
            Remove-Item -LiteralPath $disabledFolder -Force -ErrorAction SilentlyContinue
        }
    }

    Write-LogLine -Level 'INFO' -Message 'Undo Tablet Setup completed.'
    Write-UiLine ''
    Write-UiLine '====================================================================' -Color Green
    Write-UiLine '  UNDO COMPLETE!' -Color Green
    Write-UiLine '====================================================================' -Color Green
    Write-UiLine 'All saved settings, services, startup items, power values, popup'
    Write-UiLine 'policies, auto sign-in, and kiosk shortcuts have been restored.'
    Write-UiLine ''
    Write-UiLine 'IMPORTANT NOTE ABOUT UNINSTALLED APPS:' -Color Yellow
    Write-UiLine '  Apps that were uninstalled during setup cannot be brought back by' -Color Yellow
    Write-UiLine '  Undo. To restore uninstalled apps, use the Windows System Restore' -Color Yellow
    Write-UiLine '  point named "Before Zmanim Tablet Setup".' -Color Yellow
    if ($removedPkgs.Count -gt 0) {
        Write-UiLine ("  Previously uninstalled apps: " + ($removedPkgs -join ', ')) -Color Gray
    }
    Write-UiLine ''
    Write-UiLine "Log saved to your Desktop: $logPath"
    Write-UiLine 'Restart the tablet to complete restoring all settings.' -Color Cyan
}
catch {
    Write-UiLine "ERROR: $($_.Exception.Message)" -Color Red
    Write-LogLine -Level 'ERROR' -Message "Unhandled undo error: $($_.Exception.ToString())"
    $exitCode = 1
}
finally {
    Wait-ForExitPrompt -NoPause:$NoPause
}

exit $exitCode
