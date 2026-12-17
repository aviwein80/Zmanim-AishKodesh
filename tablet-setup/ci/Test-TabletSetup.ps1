#requires -Version 5.1
<#
.SYNOPSIS
    Automated Windows CI test harness for tablet-setup.
    Verifies:
      1. PowerShell syntax + PSScriptAnalyzer lint (zero errors/warnings)
      2. Report mode (Pass 1) via spaces-in-path .bat makes ZERO system changes
      3. Apply mode (Pass 2 with 'Y' piped) applies expected settings, keeps
         security/protected items, respects CLAUDE.md launch flags, and removes
         pop-up blocking policy
      4. Running Apply twice is idempotent (second run reports 0 pending changes
         and changes nothing)
      5. Watchdog logic protects Spotify side window and respects Pause/Resume
      6. Undo restores all settings, services, startup entries, power settings,
         and popup policies back to the pre-setup snapshot
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$RepoRoot
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$tabletSetupDir = Join-Path -Path $RepoRoot -ChildPath 'tablet-setup'
$commonScript = Join-Path -Path $tabletSetupDir -ChildPath 'scripts\ZmanimTabletCommon.ps1'
. $commonScript

function Assert-Condition {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [bool]$Condition,
        [Parameter(Mandatory = $true)]
        [string]$Message
    )
    if (-not $Condition) {
        throw "ASSERTION FAILED: $Message"
    }
    Write-UiLine "  [PASS] $Message" -Color Green
}

function Invoke-BatchWithInput {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [string]$BatPath,
        [string[]]$ArgumentList = @(),
        [AllowNull()]
        [string]$StdinText = $null
    )
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        if ($null -ne $StdinText) {
            $out = @($StdinText | & $BatPath @ArgumentList 2>&1 | ForEach-Object { $_.ToString() })
        }
        else {
            $out = @(& $BatPath @ArgumentList 2>&1 | ForEach-Object { $_.ToString() })
        }
        return [PSCustomObject]@{
            ExitCode = $LASTEXITCODE
            Output   = $out
        }
    }
    finally {
        $ErrorActionPreference = $prevEap
    }
}

function Get-CiRegistryKeyList {
    [CmdletBinding()]
    param()
    return @(
        @{ KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\BackgroundAccessApplications'; Name = 'GlobalUserDisabled' }
        @{ KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Search'; Name = 'BackgroundAppGlobalToggle' }
        @{ KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'; Name = 'ContentDeliveryAllowed' }
        @{ KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'; Name = 'OemPreInstalledAppsEnabled' }
        @{ KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'; Name = 'PreInstalledAppsEnabled' }
        @{ KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'; Name = 'PreInstalledAppsEverEnabled' }
        @{ KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'; Name = 'SilentInstalledAppsEnabled' }
        @{ KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'; Name = 'SubscribedContent-338388Enabled' }
        @{ KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'; Name = 'SubscribedContent-338389Enabled' }
        @{ KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'; Name = 'SubscribedContent-338393Enabled' }
        @{ KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'; Name = 'SubscribedContent-353694Enabled' }
        @{ KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'; Name = 'SubscribedContent-353696Enabled' }
        @{ KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'; Name = 'SystemPaneSuggestionsEnabled' }
        @{ KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'; Name = 'SoftLandingEnabled' }
        @{ KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'; Name = 'RotatingLockScreenEnabled' }
        @{ KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'; Name = 'RotatingLockScreenOverlayEnabled' }
        @{ KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\UserProfileEngagement'; Name = 'ScoobeSystemSettingEnabled' }
        @{ KeyPath = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\Windows Search'; Name = 'AllowCortana' }
        @{ KeyPath = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\Windows Search'; Name = 'DisableWebSearch' }
        @{ KeyPath = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\Windows Search'; Name = 'ConnectedSearchUseWeb' }
        @{ KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Search'; Name = 'BingSearchEnabled' }
        @{ KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Search'; Name = 'CortanaConsent' }
        @{ KeyPath = 'HKCU:\Software\Policies\Microsoft\Windows\Explorer'; Name = 'DisableSearchBoxSuggestions' }
        @{ KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\VisualEffects'; Name = 'VisualFXSetting' }
        @{ KeyPath = 'HKCU:\Control Panel\Desktop\WindowMetrics'; Name = 'MinAnimate' }
        @{ KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced'; Name = 'TaskbarAnimations' }
        @{ KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced'; Name = 'ListviewAlphaSelect' }
        @{ KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced'; Name = 'ListviewShadow' }
        @{ KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize'; Name = 'EnableTransparency' }
        @{ KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\PushNotifications'; Name = 'ToastEnabled' }
        @{ KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Notifications\Settings'; Name = 'NOC_GLOBAL_SETTING_ALLOW_TOASTS_ABOVE_LOCK' }
        @{ KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Notifications\Settings'; Name = 'NOC_GLOBAL_SETTING_ALLOW_CRITICAL_TOASTS_ABOVE_LOCK' }
        @{ KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Notifications\Settings'; Name = 'NOC_GLOBAL_SETTING_TOASTS_ENABLED' }
        @{ KeyPath = 'HKCU:\Control Panel\Desktop'; Name = 'ScreenSaveActive' }
        @{ KeyPath = 'HKCU:\Control Panel\Desktop'; Name = 'ScreenSaverIsSecure' }
        @{ KeyPath = 'HKLM:\SOFTWARE\Microsoft\WindowsUpdate\UX\Settings'; Name = 'ActiveHoursStart' }
        @{ KeyPath = 'HKLM:\SOFTWARE\Microsoft\WindowsUpdate\UX\Settings'; Name = 'ActiveHoursEnd' }
        @{ KeyPath = 'HKLM:\SOFTWARE\Microsoft\WindowsUpdate\UX\Settings'; Name = 'IsActiveHoursEnabled' }
        @{ KeyPath = 'HKLM:\SOFTWARE\Microsoft\WindowsUpdate\UX\Settings'; Name = 'SmartActiveHoursState' }
        @{ KeyPath = 'HKLM:\SOFTWARE\Policies\Google\Chrome'; Name = 'DefaultPopupsSetting' }
        @{ KeyPath = 'HKCU:\SOFTWARE\Policies\Google\Chrome'; Name = 'DefaultPopupsSetting' }
        @{ KeyPath = 'HKLM:\SOFTWARE\Policies\Microsoft\Edge'; Name = 'DefaultPopupsSetting' }
        @{ KeyPath = 'HKCU:\SOFTWARE\Policies\Microsoft\Edge'; Name = 'DefaultPopupsSetting' }
        @{ KeyPath = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon'; Name = 'AutoAdminLogon' }
        @{ KeyPath = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon'; Name = 'DefaultUserName' }
        @{ KeyPath = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon'; Name = 'DefaultDomainName' }
    )
}

function Get-SystemSnapshot {
    [CmdletBinding()]
    param()

    $regSnap = [ordered]@{}
    foreach ($item in (Get-CiRegistryKeyList)) {
        $info = Get-RegistryValueInfo -KeyPath $item.KeyPath -Name $item.Name
        $k = "$($item.KeyPath)|$($item.Name)"
        $regSnap[$k] = if ($info.Existed) { "$($info.Kind):$($info.Value)" } else { '<ABSENT>' }
    }

    $svcSnap = [ordered]@{}
    foreach ($svcName in @('WSearch', 'SysMain', 'WinDefend', 'mpssvc', 'wuauserv', 'WaaSMedicSvc', 'Audiosrv')) {
        $svcKey = "HKLM:\SYSTEM\CurrentControlSet\Services\$svcName"
        $info = Get-RegistryValueInfo -KeyPath $svcKey -Name 'Start'
        $svcSnap[$svcName] = if ($info.Existed) { [string]$info.Value } else { '<NOT_INSTALLED>' }
    }

    $activeScheme = Get-ActivePowerSchemeGuid
    $powerSnap = [ordered]@{
        ActiveScheme     = $activeScheme
        HibernateEnabled = Get-HibernateEnabledState
    }
    $targetScheme = if ($activeScheme) { $activeScheme } else { $script:BalancedPlanGuid }
    $powerChecks = @(
        @{ Id = 'VideoIdle';     Sub = $script:PowerGuid.SubVideo;   Set = $script:PowerGuid.VideoIdle }
        @{ Id = 'StandbyIdle';   Sub = $script:PowerGuid.SubSleep;   Set = $script:PowerGuid.StandbyIdle }
        @{ Id = 'HibernateIdle'; Sub = $script:PowerGuid.SubSleep;   Set = $script:PowerGuid.HibernateIdle }
        @{ Id = 'LidAction';     Sub = $script:PowerGuid.SubButtons; Set = $script:PowerGuid.LidAction }
        @{ Id = 'PowerButton';   Sub = $script:PowerGuid.SubButtons; Set = $script:PowerGuid.PowerButton }
        @{ Id = 'SleepButton';   Sub = $script:PowerGuid.SubButtons; Set = $script:PowerGuid.SleepButton }
        @{ Id = 'ConsoleLock';   Sub = $script:PowerGuid.SubNone;    Set = $script:PowerGuid.ConsoleLock }
    )
    foreach ($pc in $powerChecks) {
        $v = Get-PowerSettingValue -SchemeGuid $targetScheme -SubGroupGuid $pc.Sub -SettingGuid $pc.Set
        if ($null -ne $v) {
            $powerSnap["$($pc.Id)_AC"] = $v.AC
            $powerSnap["$($pc.Id)_DC"] = $v.DC
        }
    }

    $appxSnap = @(Get-AppxPackage -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Name | Sort-Object -Unique)

    $startupSnap = [ordered]@{}
    foreach ($rk in @(
        'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
        'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Run'
        'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Run'
    )) {
        $parsed = Resolve-RegistryHiveAndSubKey -Path $rk
        $sub = $parsed.Hive.OpenSubKey($parsed.SubKey, $false)
        if ($null -ne $sub) {
            try {
                foreach ($vn in ($sub.GetValueNames() | Sort-Object)) {
                    if ($vn) {
                        $val = [string]$sub.GetValue($vn, '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
                        $startupSnap["$rk|$vn"] = $val
                    }
                }
            }
            finally {
                $sub.Dispose()
            }
        }
    }
    foreach ($dir in @([Environment]::GetFolderPath('Startup'), [Environment]::GetFolderPath('CommonStartup'))) {
        if ($dir -and (Test-Path -LiteralPath $dir)) {
            $files = @(Get-ChildItem -LiteralPath $dir -File -ErrorAction SilentlyContinue |
                Where-Object { $_.Name -ne 'desktop.ini' } |
                Select-Object -ExpandProperty Name | Sort-Object)
            $startupSnap["DIR|$dir"] = ($files -join ';')
        }
    }

    return [PSCustomObject]@{
        Registry = $regSnap
        Services = $svcSnap
        Power    = $powerSnap
        Appx     = $appxSnap
        Startup  = $startupSnap
    }
}

function Compare-Snapshot {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [psobject]$Before,
        [Parameter(Mandatory = $true)]
        [psobject]$After,
        [switch]$AllowAppxUninstalls
    )

    $diffs = New-Object System.Collections.Generic.List[string]

    foreach ($sectionName in @('Registry', 'Services', 'Power', 'Startup')) {
        $bMap = $Before.$sectionName
        $aMap = $After.$sectionName
        $allKeys = @($bMap.Keys) + @($aMap.Keys) | Sort-Object -Unique
        foreach ($k in $allKeys) {
            $bv = if ($bMap.Contains($k)) { [string]$bMap[$k] } else { '<MISSING>' }
            $av = if ($aMap.Contains($k)) { [string]$aMap[$k] } else { '<MISSING>' }
            if ($bv -cne $av) {
                $diffs.Add("[$sectionName] $k : '$bv' -> '$av'")
            }
        }
    }

    $removedAppx = @($Before.Appx | Where-Object { $After.Appx -notcontains $_ })
    $addedAppx = @($After.Appx | Where-Object { $Before.Appx -notcontains $_ })
    if (-not $AllowAppxUninstalls) {
        foreach ($r in $removedAppx) { $diffs.Add("[Appx] Removed: $r") }
    }
    else {
        foreach ($r in $removedAppx) {
            if ($script:BloatAppxAllowlist -notcontains $r) {
                $diffs.Add("[Appx] Non-allowlisted package removed: $r")
            }
        }
    }
    foreach ($a in $addedAppx) { $diffs.Add("[Appx] Unexpectedly added: $a") }

    return $diffs.ToArray()
}

# --- 1. Syntax & PSScriptAnalyzer Lint ----------------------------------------

Write-UiLine '=== STEP 1: PowerShell Parse + PSScriptAnalyzer Lint ===' -Color Cyan
$psFiles = Get-ChildItem -Path $tabletSetupDir -Filter '*.ps1' -Recurse
Assert-Condition -Condition ($psFiles.Count -ge 4) -Message "Found $($psFiles.Count) PowerShell files to lint"

foreach ($f in $psFiles) {
    $tokens = $null
    $parseErrors = $null
    $null = [System.Management.Automation.Language.Parser]::ParseFile($f.FullName, [ref]$tokens, [ref]$parseErrors)
    Assert-Condition -Condition ($parseErrors.Count -eq 0) -Message "Zero syntax errors in $($f.Name)"
}

Import-Module PSScriptAnalyzer -ErrorAction Stop
$lintFindings = @(Invoke-ScriptAnalyzer -Path $tabletSetupDir -Recurse -Severity Warning, Error)
if ($lintFindings.Count -gt 0) {
    foreach ($lf in $lintFindings) {
        Write-UiLine ("  [LINT] $($lf.ScriptName):$($lf.Line) [$($lf.Severity)] $($lf.RuleName): $($lf.Message)") -Color Red
    }
}
Assert-Condition -Condition ($lintFindings.Count -eq 0) -Message 'Zero PSScriptAnalyzer warnings or errors across all scripts'

# --- 2. Stage Delivery Copy into a Folder Path Containing Spaces --------------

Write-UiLine ''
Write-UiLine '=== STEP 2: Stage Delivery Files in Spaces-in-Path Folder + Synthetic Fixtures ===' -Color Cyan
$stageRoot = Join-Path -Path "$($env:SystemDrive)\" -ChildPath 'ZmanimCiStage'
$spacedDir = Join-Path -Path $stageRoot -ChildPath 'Zmanim Tablet Setup (Spaces Test)'
if (Test-Path -LiteralPath $spacedDir) {
    Remove-Item -LiteralPath $spacedDir -Recurse -Force
}
New-Item -Path (Join-Path -Path $spacedDir -ChildPath 'scripts') -ItemType Directory -Force | Out-Null
Copy-Item -LiteralPath (Join-Path -Path $tabletSetupDir -ChildPath 'Start Tablet Setup.bat') -Destination $spacedDir -Force
Copy-Item -LiteralPath (Join-Path -Path $tabletSetupDir -ChildPath 'Undo Tablet Setup.bat') -Destination $spacedDir -Force
Copy-Item -LiteralPath (Join-Path -Path $tabletSetupDir -ChildPath 'README.txt') -Destination $spacedDir -Force
Copy-Item -Path (Join-Path -Path $tabletSetupDir -ChildPath 'scripts\*.ps1') -Destination (Join-Path -Path $spacedDir -ChildPath 'scripts') -Force

$startBat = Join-Path -Path $spacedDir -ChildPath 'Start Tablet Setup.bat'
$undoBat = Join-Path -Path $spacedDir -ChildPath 'Undo Tablet Setup.bat'

# Synthetic fixtures to prove Run startup disabling, protected startup keeping,
# popup policy removal & restoration, and personal Downloads preservation.
$hkcuRun = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$fakeStartupName = 'TestBloatAppCiNonEssential'
$protectedStartupName = 'SecurityHealthCiProtected'
$popupTestKey = 'HKCU:\SOFTWARE\Policies\Google\Chrome'
$popupExistedBefore = (Get-RegistryValueInfo -KeyPath $popupTestKey -Name 'DefaultPopupsSetting').Existed
$downloadsDir = Join-Path -Path $env:USERPROFILE -ChildPath 'Downloads'
if (-not (Test-Path -LiteralPath $downloadsDir)) {
    New-Item -Path $downloadsDir -ItemType Directory -Force | Out-Null
}
$personalFile = Join-Path -Path $downloadsDir -ChildPath 'zmanim-ci-personal-keep.txt'
Set-Content -LiteralPath $personalFile -Value 'Personal document - must never be deleted' -Encoding UTF8
Set-RegistryValueExact -KeyPath $hkcuRun -Name $fakeStartupName -Value 'C:\Windows\notepad.exe' -Kind 'String'
Set-RegistryValueExact -KeyPath $hkcuRun -Name $protectedStartupName -Value 'C:\Windows\System32\SecurityHealthSystray.exe' -Kind 'String'
if (-not $popupExistedBefore) {
    Set-RegistryValueExact -KeyPath $popupTestKey -Name 'DefaultPopupsSetting' -Value 2 -Kind 'DWord'
}

try {
    $snapBefore = Get-SystemSnapshot
    $desktop = Get-UserDesktopPath
    $dateStamp = (Get-Date).ToString('yyyy-MM-dd')
    $reportPath = Join-Path -Path $desktop -ChildPath "Zmanim Tablet Setup Report $dateStamp.txt"
    $logPath = Join-Path -Path $desktop -ChildPath "Zmanim Tablet Setup Log $dateStamp.txt"

    # --- 3. Report Mode (Pass 1 with 'N' piped via spaces-in-path .bat) -------
    Write-UiLine ''
    Write-UiLine '=== STEP 3: Report Mode (Pass 1) - Prove Zero System Changes ===' -Color Cyan
    $reportRes = Invoke-BatchWithInput -BatPath $startBat -ArgumentList @('-NoPause') -StdinText 'N'
    if ($reportRes.ExitCode -ne 0) {
        Write-UiLine ($reportRes.Output -join "`n") -Color Red
    }
    Assert-Condition -Condition ($reportRes.ExitCode -eq 0) -Message "Report mode via spaces-in-path .bat exited 0 (got $($reportRes.ExitCode))"
    Assert-Condition -Condition (Test-Path -LiteralPath $reportPath) -Message "Desktop report created at $reportPath"

    $reportText = Get-Content -LiteralPath $reportPath -Raw -Encoding UTF8
    Assert-Condition -Condition ($reportText -match '--app=https://aviwein80\.github\.io/Zmanim-AishKodesh/ --start-fullscreen') -Message 'Report uses exact CLAUDE.md --app + --start-fullscreen flags'
    Assert-Condition -Condition ($reportText -notmatch '--kiosk') -Message 'Report does not use --kiosk'
    Assert-Condition -Condition ($reportText -match 'DefaultPopupsSetting') -Message 'Report detects existing DefaultPopupsSetting=2 popup-blocking policy'
    Assert-Condition -Condition ($reportText -match $fakeStartupName) -Message 'Report lists non-essential startup entry to disable'
    Assert-Condition -Condition ($reportText -match 'cannot be brought back by Undo') -Message 'Report warns plainly about uninstalled apps vs System Restore'

    $snapAfterReport = Get-SystemSnapshot
    $reportDiffs = @(Compare-Snapshot -Before $snapBefore -After $snapAfterReport)
    if ($reportDiffs.Count -gt 0) {
        foreach ($d in $reportDiffs) { Write-UiLine "  [DIFF] $d" -Color Red }
    }
    Assert-Condition -Condition ($reportDiffs.Count -eq 0) -Message 'Zero system changes after Report mode (before vs after-report identical)'

    # --- 4. Apply Mode (Pass 2 with 'Y' piped via spaces-in-path .bat) --------
    Write-UiLine ''
    Write-UiLine '=== STEP 4: Apply Mode (Pass 2 with Y piped) ===' -Color Cyan
    $applyRes = Invoke-BatchWithInput -BatPath $startBat -ArgumentList @('-NoPause', '-SkipAutoLogon') -StdinText 'Y'
    if ($applyRes.ExitCode -ne 0) {
        Write-UiLine ($applyRes.Output -join "`n") -Color Red
    }
    Assert-Condition -Condition ($applyRes.ExitCode -eq 0) -Message "Apply mode exited 0 (got $($applyRes.ExitCode))"
    Assert-Condition -Condition (Test-Path -LiteralPath $logPath) -Message "Desktop log created at $logPath"

    # Verify expected changes took effect
    Assert-Condition -Condition ((Get-RegistryValueInfo -KeyPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\BackgroundAccessApplications' -Name 'GlobalUserDisabled').Value -eq 1) -Message 'Background Store apps disabled'
    Assert-Condition -Condition ((Get-RegistryValueInfo -KeyPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize' -Name 'EnableTransparency').Value -eq 0) -Message 'Transparency turned off'
    Assert-Condition -Condition ((Get-RegistryValueInfo -KeyPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\PushNotifications' -Name 'ToastEnabled').Value -eq 0) -Message 'Toast notifications disabled'
    Assert-Condition -Condition (-not (Get-RegistryValueInfo -KeyPath $popupTestKey -Name 'DefaultPopupsSetting').Existed) -Message 'Popup-blocking policy DefaultPopupsSetting=2 removed'
    Assert-Condition -Condition (-not (Get-RegistryValueInfo -KeyPath $hkcuRun -Name $fakeStartupName).Existed) -Message 'Non-essential startup entry disabled'
    Assert-Condition -Condition ((Get-RegistryValueInfo -KeyPath $hkcuRun -Name $protectedStartupName).Existed) -Message 'Protected security startup entry left untouched'
    Assert-Condition -Condition (Test-Path -LiteralPath $personalFile) -Message 'Personal file in Downloads was NOT deleted'

    # Verify Defender, Firewall, Windows Update, Audio untouched
    $snapAfterApply = Get-SystemSnapshot
    foreach ($protSvc in @('WinDefend', 'mpssvc', 'wuauserv', 'WaaSMedicSvc', 'Audiosrv')) {
        Assert-Condition -Condition ($snapBefore.Services[$protSvc] -eq $snapAfterApply.Services[$protSvc]) -Message "Protected service '$protSvc' start type untouched"
    }

    # Verify Kiosk shortcut, flags, task, and Pause/Resume shortcuts
    $boardLnk = Join-Path -Path ([Environment]::GetFolderPath('Startup')) -ChildPath 'Zmanim Board.lnk'
    $pauseLnk = Join-Path -Path $desktop -ChildPath 'Pause Kiosk.lnk'
    $resumeLnk = Join-Path -Path $desktop -ChildPath 'Resume Kiosk.lnk'
    Assert-Condition -Condition (Test-Path -LiteralPath $boardLnk) -Message 'Startup shortcut Zmanim Board.lnk created'
    Assert-Condition -Condition (Test-Path -LiteralPath $pauseLnk) -Message 'Desktop Pause Kiosk.lnk created'
    Assert-Condition -Condition (Test-Path -LiteralPath $resumeLnk) -Message 'Desktop Resume Kiosk.lnk created'

    $lnkInfo = Get-ShortcutInfo -ShortcutPath $boardLnk
    Assert-Condition -Condition ($lnkInfo.Arguments -like '*--app=https://aviwein80.github.io/Zmanim-AishKodesh/*') -Message 'Shortcut URL matches board URL with trailing slash'
    Assert-Condition -Condition ($lnkInfo.Arguments -like '*--start-fullscreen*') -Message 'Shortcut uses --start-fullscreen from CLAUDE.md'
    Assert-Condition -Condition ($lnkInfo.Arguments -like '*--user-data-dir=*ZmanimBoard*') -Message 'Shortcut uses dedicated --user-data-dir profile'
    Assert-Condition -Condition ($lnkInfo.Arguments -notlike '*--kiosk*' -and $lnkInfo.Arguments -notlike '*--start-maximized*' -and $lnkInfo.Arguments -notlike '*--block-new-web-contents*') -Message 'Shortcut avoids --kiosk, --start-maximized, and --block-new-web-contents'

    $task = Get-ScheduledTask -TaskName $script:TaskName -ErrorAction SilentlyContinue
    Assert-Condition -Condition ($null -ne $task) -Message "Scheduled Task '$($script:TaskName)' registered"

    # --- 5. Idempotency: Second Apply Run Changes Nothing ---------------------
    Write-UiLine ''
    Write-UiLine '=== STEP 5: Second Apply Run (Idempotency Check) ===' -Color Cyan
    $secondRes = Invoke-BatchWithInput -BatPath $startBat -ArgumentList @('-NoPause', '-SkipAutoLogon') -StdinText 'Y'
    if ($secondRes.ExitCode -ne 0) {
        Write-UiLine ($secondRes.Output -join "`n") -Color Red
    }
    Assert-Condition -Condition ($secondRes.ExitCode -eq 0) -Message "Second apply run exited 0 (got $($secondRes.ExitCode))"
    $reportText2 = Get-Content -LiteralPath $reportPath -Raw -Encoding UTF8
    Assert-Condition -Condition ($reportText2 -match 'Total pending changes:\s*0') -Message 'Second run reports 0 pending changes'

    $snapAfterSecond = Get-SystemSnapshot
    $secondDiffs = @(Compare-Snapshot -Before $snapAfterApply -After $snapAfterSecond)
    if ($secondDiffs.Count -gt 0) {
        foreach ($d in $secondDiffs) { Write-UiLine "  [DIFF] $d" -Color Red }
    }
    Assert-Condition -Condition ($secondDiffs.Count -eq 0) -Message 'Second apply run made zero changes'

    # --- 6. Watchdog & Pause/Resume Tests -------------------------------------
    Write-UiLine ''
    Write-UiLine '=== STEP 6: Watchdog & Spotify-Window Protection Tests ===' -Color Cyan
    $wdPath = Join-Path -Path (Get-ZmanimDataDir) -ChildPath 'ZmanimWatchdog.ps1'
    $togglePath = Join-Path -Path (Get-ZmanimDataDir) -ChildPath 'ToggleKioskPause.ps1'
    $wdRaw = Get-Content -LiteralPath $wdPath -Raw -Encoding UTF8
    Assert-Condition -Condition ($wdRaw -notmatch 'Stop-Process|CloseMainWindow|ShowWindow|MoveWindow|PostMessage|SendMessage') -Message 'Watchdog contains zero process-kill or window-mutating calls'

    . $wdPath -LoadFunctionsOnly
    $prof = 'C:\Users\Avi\AppData\Local\ZmanimBoard\ChromeProfile'
    Assert-Condition -Condition (Test-CommandLineMatchesProfile -CommandLine "chrome.exe --user-data-dir=`"$prof`" --app=https://aviwein80.github.io/Zmanim-AishKodesh/" -ProfileDir $prof) -Message 'Watchdog matches quoted kiosk --user-data-dir'
    Assert-Condition -Condition (-not (Test-CommandLineMatchesProfile -CommandLine 'chrome.exe --user-data-dir="C:\Users\Avi\AppData\Local\Google\Chrome\User Data"' -ProfileDir $prof)) -Message 'Watchdog ignores non-kiosk browser profiles'
    Assert-Condition -Condition ((Get-WatchdogDecision -IsPaused $true -VisibleWindowCount 0 -HasRecentLaunch $false) -eq 'Paused') -Message 'Watchdog pauses when kiosk-paused.flag is set'
    Assert-Condition -Condition ((Get-WatchdogDecision -IsPaused $false -VisibleWindowCount 1 -HasRecentLaunch $false) -eq 'Running') -Message 'Watchdog treats 1 visible kiosk window (e.g. Spotify popup alone) as Running and does NOT relaunch'
    Assert-Condition -Condition ((Get-WatchdogDecision -IsPaused $false -VisibleWindowCount 0 -HasRecentLaunch $true) -eq 'Starting') -Message 'Watchdog waits during startup grace period to avoid duplicate launch'
    Assert-Condition -Condition ((Get-WatchdogDecision -IsPaused $false -VisibleWindowCount 0 -HasRecentLaunch $false) -eq 'Relaunch') -Message 'Watchdog relaunches only when all kiosk windows (board + Spotify) are closed'

    & $togglePath -Action Pause -Silent
    $pauseFlag = Join-Path -Path (Get-ZmanimLocalDir) -ChildPath 'kiosk-paused.flag'
    Assert-Condition -Condition (Test-Path -LiteralPath $pauseFlag) -Message 'Pause Kiosk creates kiosk-paused.flag'
    $wdResPaused = Invoke-ZmanimWatchdogCheck -ConfigPath (Join-Path -Path (Get-ZmanimLocalDir) -ChildPath 'kiosk-config.json') -PauseFlagPath $pauseFlag -WhatIfLaunch
    Assert-Condition -Condition ($wdResPaused.Decision -eq 'Paused' -and -not $wdResPaused.Launched) -Message 'Live watchdog check honors Pause flag'
    Remove-Item -LiteralPath $pauseFlag -Force -ErrorAction SilentlyContinue
    $wdResReady = Invoke-ZmanimWatchdogCheck -ConfigPath (Join-Path -Path (Get-ZmanimLocalDir) -ChildPath 'kiosk-config.json') -PauseFlagPath $pauseFlag -WhatIfLaunch
    Assert-Condition -Condition ($wdResReady.Decision -eq 'Relaunch') -Message 'Live watchdog check detects Relaunch needed when no kiosk window is open'

    # --- 7. Undo Mode & Before vs After-Undo Snapshot Diff --------------------
    Write-UiLine ''
    Write-UiLine '=== STEP 7: Undo Mode & Snapshot Restoration Proof ===' -Color Cyan
    $undoRes = Invoke-BatchWithInput -BatPath $undoBat -ArgumentList @('-NoPause')
    if ($undoRes.ExitCode -ne 0) {
        Write-UiLine ($undoRes.Output -join "`n") -Color Red
    }
    Assert-Condition -Condition ($undoRes.ExitCode -eq 0) -Message "Undo mode via spaces-in-path .bat exited 0 (got $($undoRes.ExitCode))"
    Assert-Condition -Condition (-not (Test-Path -LiteralPath $boardLnk)) -Message 'Undo removed Startup shortcut Zmanim Board.lnk'
    Assert-Condition -Condition (-not (Test-Path -LiteralPath $pauseLnk)) -Message 'Undo removed Desktop Pause Kiosk.lnk'
    Assert-Condition -Condition (-not (Test-Path -LiteralPath $resumeLnk)) -Message 'Undo removed Desktop Resume Kiosk.lnk'
    Assert-Condition -Condition ($null -eq (Get-ScheduledTask -TaskName $script:TaskName -ErrorAction SilentlyContinue)) -Message 'Undo removed Scheduled Task ZmanimBoardWatchdog'
    Assert-Condition -Condition (-not (Test-Path -LiteralPath (Get-BackupStatePath))) -Message 'Undo cleaned up backup-state.json'

    $snapAfterUndo = Get-SystemSnapshot
    $undoDiffs = @(Compare-Snapshot -Before $snapBefore -After $snapAfterUndo -AllowAppxUninstalls)
    if ($undoDiffs.Count -gt 0) {
        foreach ($d in $undoDiffs) { Write-UiLine "  [DIFF] $d" -Color Red }
    }
    Assert-Condition -Condition ($undoDiffs.Count -eq 0) -Message 'Before vs After-Undo snapshots match 100% (all settings, services, power, startup, and popup policy restored)'

    Write-UiLine ''
    Write-UiLine 'ALL TABLET-SETUP CI CHECKS PASSED!' -Color Green
}
finally {
    # Clean up synthetic CI test fixtures
    Remove-RegistryValueExact -KeyPath $hkcuRun -Name $fakeStartupName -ErrorAction SilentlyContinue
    Remove-RegistryValueExact -KeyPath $hkcuRun -Name $protectedStartupName -ErrorAction SilentlyContinue
    if (-not $popupExistedBefore) {
        Remove-RegistryValueExact -KeyPath $popupTestKey -Name 'DefaultPopupsSetting' -RemoveEmptyKey -ErrorAction SilentlyContinue
    }
    if (Test-Path -LiteralPath $personalFile) {
        Remove-Item -LiteralPath $personalFile -Force -ErrorAction SilentlyContinue
    }
    if (Test-Path -LiteralPath $stageRoot) {
        Remove-Item -LiteralPath $stageRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
}
