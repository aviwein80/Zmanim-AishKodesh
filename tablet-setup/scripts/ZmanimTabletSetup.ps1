#requires -Version 5.1
<#
.SYNOPSIS
    Aish Kodesh Zmanim Board - Windows 10 Tablet Setup Tool (Two-Pass).

.DESCRIPTION
    Pass 1 (Report Only):
      Inspects the tablet without making any system changes and writes a
      plain-English report to the Desktop listing every planned change,
      expected disk space savings, startup apps, bloat apps from the explicit
      allowlist, large items in Downloads (never deleted), browser detection,
      popup policy check, and battery charge-limit check.

    Pass 2 (Apply, only after user types Y):
      Creates a System Restore point (enabling System Restore on C: if off),
      backs up all previous settings to %ProgramData%\ZmanimBoard\backup-state.json
      for Undo, logs every action to the Desktop, cleans disk caches and
      allowlisted bloat, reduces background RAM/CPU load, configures always-on
      Balanced power settings, configures the kiosk browser startup shortcut
      and Spotify-safe watchdog, and optionally configures encrypted LSA-secret
      auto sign-in.
#>

[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [switch]$ReportOnly,
    [switch]$SkipAutoLogon,
    [switch]$SkipDism,
    [switch]$NoPause
)

Set-StrictMode -Version Latest

$scriptDir = Split-Path -Path $MyInvocation.MyCommand.Path -Parent
. (Join-Path -Path $scriptDir -ChildPath 'ZmanimTabletCommon.ps1')

# --- Discovery Functions (Strictly Read-Only for Pass 1) ----------------------

function Get-RecycleBinByteSize {
    [CmdletBinding()]
    param()
    [int64]$total = 0
    try {
        $shell = New-Object -ComObject Shell.Application
        $bin = $shell.NameSpace(0xA)
        if ($null -ne $bin) {
            foreach ($item in $bin.Items()) {
                try {
                    if ($item.IsFolder) {
                        $total += Measure-FolderByteSize -Path $item.Path
                    }
                    else {
                        $total += [int64]$item.Size
                    }
                }
                catch {
                    $null = $_
                }
            }
        }
    }
    catch {
        Write-LogLine -Level 'WARN' -Message "Could not measure Recycle Bin: $($_.Exception.Message)"
    }
    return $total
}

function Get-LargeDownloadItem {
    [CmdletBinding()]
    param()
    $results = New-Object System.Collections.Generic.List[object]
    $downloadsDir = Join-Path -Path $env:USERPROFILE -ChildPath 'Downloads'
    if (-not (Test-Path -LiteralPath $downloadsDir)) {
        return $results.ToArray()
    }
    $items = Get-ChildItem -LiteralPath $downloadsDir -Force -ErrorAction SilentlyContinue
    foreach ($item in $items) {
        [int64]$size = 0
        if ($item.PSIsContainer) {
            $size = Measure-FolderByteSize -Path $item.FullName
        }
        else {
            $size = $item.Length
        }
        if ($size -ge $script:LargeDownloadThresholdBytes) {
            $results.Add([PSCustomObject]@{
                Name      = $item.Name
                IsFolder  = $item.PSIsContainer
                SizeBytes = $size
                SizeText  = Format-ByteSize -Bytes $size
            })
        }
    }
    $sorted = @($results | Sort-Object -Property SizeBytes -Descending)
    return $sorted
}

function Get-InstalledBloatPlan {
    [CmdletBinding()]
    param()

    $appxMatches = New-Object System.Collections.Generic.List[object]
    $provMatches = New-Object System.Collections.Generic.List[object]
    $win32Matches = New-Object System.Collections.Generic.List[object]

    try {
        $installedAppx = Get-AppxPackage -ErrorAction SilentlyContinue
        foreach ($pkg in $installedAppx) {
            if ($script:BloatAppxAllowlist -contains $pkg.Name) {
                [int64]$sz = 0
                if ($pkg.InstallLocation -and (Test-Path -LiteralPath $pkg.InstallLocation)) {
                    $sz = Measure-FolderByteSize -Path $pkg.InstallLocation
                }
                $appxMatches.Add([PSCustomObject]@{
                    Name            = $pkg.Name
                    PackageFullName = $pkg.PackageFullName
                    SizeBytes       = $sz
                    SizeText        = if ($sz -gt 0) { Format-ByteSize -Bytes $sz } else { 'unknown size' }
                })
            }
        }
    }
    catch {
        Write-LogLine -Level 'WARN' -Message "Could not enumerate Appx packages: $($_.Exception.Message)"
    }

    try {
        $provAppx = Get-AppxProvisionedPackage -Online -ErrorAction SilentlyContinue
        foreach ($prov in $provAppx) {
            if ($script:BloatAppxAllowlist -contains $prov.DisplayName) {
                $provMatches.Add([PSCustomObject]@{
                    DisplayName = $prov.DisplayName
                    PackageName = $prov.PackageName
                })
            }
        }
    }
    catch {
        Write-LogLine -Level 'WARN' -Message "Could not enumerate provisioned Appx packages: $($_.Exception.Message)"
    }

    $uninstallHives = @(
        'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'
        'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
        'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'
    )
    foreach ($hive in $uninstallHives) {
        $entries = Get-ItemProperty -Path $hive -ErrorAction SilentlyContinue
        foreach ($e in $entries) {
            if ($e.PSObject.Properties['DisplayName'] -and $script:BloatWin32Allowlist -contains $e.DisplayName) {
                $quiet = $null
                if ($e.PSObject.Properties['QuietUninstallString'] -and $e.QuietUninstallString) {
                    $quiet = [string]$e.QuietUninstallString
                }
                elseif ($e.PSObject.Properties['UninstallString'] -and $e.UninstallString) {
                    $quiet = [string]$e.UninstallString
                }
                if ($quiet) {
                    [int64]$estBytes = 0
                    if ($e.PSObject.Properties['EstimatedSize'] -and $e.EstimatedSize) {
                        $estBytes = [int64]$e.EstimatedSize * 1KB
                    }
                    $win32Matches.Add([PSCustomObject]@{
                        DisplayName     = [string]$e.DisplayName
                        UninstallString = $quiet
                        SizeBytes       = $estBytes
                        SizeText        = if ($estBytes -gt 0) { Format-ByteSize -Bytes $estBytes } else { 'unknown size' }
                    })
                }
            }
        }
    }

    return [PSCustomObject]@{
        Appx        = $appxMatches.ToArray()
        Provisioned = $provMatches.ToArray()
        Win32       = $win32Matches.ToArray()
    }
}

function Get-StartupPlan {
    [CmdletBinding()]
    param()

    $toDisable = New-Object System.Collections.Generic.List[object]
    $toKeep = New-Object System.Collections.Generic.List[object]

    $runKeys = @(
        'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
        'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Run'
        'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Run'
    )

    foreach ($keyPath in $runKeys) {
        $parsed = Resolve-RegistryHiveAndSubKey -Path $keyPath
        $regKey = $parsed.Hive.OpenSubKey($parsed.SubKey, $false)
        if ($null -eq $regKey) {
            continue
        }
        try {
            foreach ($valName in $regKey.GetValueNames()) {
                if ([string]::IsNullOrEmpty($valName)) {
                    continue
                }
                $valData = [string]$regKey.GetValue($valName, '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
                $valKind = $regKey.GetValueKind($valName).ToString()
                $entry = [PSCustomObject]@{
                    Source  = 'RegistryRun'
                    KeyPath = $keyPath
                    Name    = $valName
                    Command = $valData
                    Kind    = $valKind
                    Reason  = if ($valName -match 'OneDrive' -or $valData -match 'OneDrive') {
                        'Stops OneDrive cloud sync from using RAM and CPU on a display-only tablet.'
                    }
                    else {
                        'Non-essential startup app that slows boot and uses limited 2 GB RAM.'
                    }
                }
                if (Test-IsProtectedStartupEntry -Name $valName -Command $valData) {
                    $toKeep.Add($entry)
                }
                else {
                    $toDisable.Add($entry)
                }
            }
        }
        finally {
            $regKey.Dispose()
        }
    }

    $startupDirs = @(
        [Environment]::GetFolderPath('Startup')
        [Environment]::GetFolderPath('CommonStartup')
    ) | Where-Object { $_ -and (Test-Path -LiteralPath $_) }

    foreach ($dir in $startupDirs) {
        $files = Get-ChildItem -LiteralPath $dir -File -ErrorAction SilentlyContinue |
            Where-Object { $_.Name -ne 'desktop.ini' }
        foreach ($f in $files) {
            $cmdText = $f.FullName
            if ($f.Extension -ieq '.lnk') {
                $info = Get-ShortcutInfo -ShortcutPath $f.FullName
                if ($null -ne $info) {
                    $cmdText = "$($info.TargetPath) $($info.Arguments)"
                }
            }
            $entry = [PSCustomObject]@{
                Source  = 'StartupFolder'
                KeyPath = $dir
                Name    = $f.Name
                Path    = $f.FullName
                Command = $cmdText
                Kind    = 'File'
                Reason  = 'Non-essential Startup folder shortcut that uses RAM at sign-in.'
            }
            if (Test-IsProtectedStartupEntry -Name $f.BaseName -Command $cmdText) {
                $toKeep.Add($entry)
            }
            else {
                $toDisable.Add($entry)
            }
        }
    }

    return [PSCustomObject]@{
        ToDisable = $toDisable.ToArray()
        ToKeep    = $toKeep.ToArray()
    }
}

function Get-DesiredRegistryTweak {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [int]$OsBuild
    )

    # Windows 10 1703+ (build >= 15063) allows up to 18 hours of Active Hours (06:00 to 00:00).
    # Older builds (1607) allow up to 12 hours (08:00 to 20:00).
    $activeStart = if ($OsBuild -ge 15063) { 6 } else { 8 }
    $activeEnd = if ($OsBuild -ge 15063) { 0 } else { 20 }
    $activeDesc = if ($OsBuild -ge 15063) {
        'Keeps Windows Update from restarting during the day (06:00 to 00:00, widest 18h Windows 10 range).'
    }
    else {
        'Keeps Windows Update from restarting during the day (08:00 to 20:00, widest 12h range on this build).'
    }

    $tweaks = @(
        # Background Store apps
        @{ Category = 'Background Load'; KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\BackgroundAccessApplications'; Name = 'GlobalUserDisabled'; Value = 1; Kind = 'DWord'; Reason = 'Stops Microsoft Store apps from running in the background and using RAM.' }
        @{ Category = 'Background Load'; KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Search'; Name = 'BackgroundAppGlobalToggle'; Value = 0; Kind = 'DWord'; Reason = 'Matches the Windows Settings toggle to block background Store apps.' }

        # Tips, suggestions, suggested apps, and lock screen ads
        @{ Category = 'Tips & Suggestions'; KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'; Name = 'ContentDeliveryAllowed'; Value = 0; Kind = 'DWord'; Reason = 'Turns off promotional content delivery on Start and lock screen.' }
        @{ Category = 'Tips & Suggestions'; KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'; Name = 'OemPreInstalledAppsEnabled'; Value = 0; Kind = 'DWord'; Reason = 'Prevents Windows from silently reinstalling OEM suggested apps.' }
        @{ Category = 'Tips & Suggestions'; KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'; Name = 'PreInstalledAppsEnabled'; Value = 0; Kind = 'DWord'; Reason = 'Prevents Windows from installing suggested Microsoft apps.' }
        @{ Category = 'Tips & Suggestions'; KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'; Name = 'PreInstalledAppsEverEnabled'; Value = 0; Kind = 'DWord'; Reason = 'Stops preinstalled app suggestions from reappearing.' }
        @{ Category = 'Tips & Suggestions'; KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'; Name = 'SilentInstalledAppsEnabled'; Value = 0; Kind = 'DWord'; Reason = 'Prevents silent installation of sponsored apps like games.' }
        @{ Category = 'Tips & Suggestions'; KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'; Name = 'SubscribedContent-338388Enabled'; Value = 0; Kind = 'DWord'; Reason = 'Turns off suggested apps in the Start menu.' }
        @{ Category = 'Tips & Suggestions'; KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'; Name = 'SubscribedContent-338389Enabled'; Value = 0; Kind = 'DWord'; Reason = 'Turns off Windows tips, tricks, and suggestions.' }
        @{ Category = 'Tips & Suggestions'; KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'; Name = 'SubscribedContent-338393Enabled'; Value = 0; Kind = 'DWord'; Reason = 'Turns off suggested content in Windows Settings.' }
        @{ Category = 'Tips & Suggestions'; KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'; Name = 'SubscribedContent-353694Enabled'; Value = 0; Kind = 'DWord'; Reason = 'Turns off additional suggested content in Windows Settings.' }
        @{ Category = 'Tips & Suggestions'; KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'; Name = 'SubscribedContent-353696Enabled'; Value = 0; Kind = 'DWord'; Reason = 'Turns off additional suggested tips.' }
        @{ Category = 'Tips & Suggestions'; KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'; Name = 'SystemPaneSuggestionsEnabled'; Value = 0; Kind = 'DWord'; Reason = 'Turns off Start menu suggestions.' }
        @{ Category = 'Tips & Suggestions'; KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'; Name = 'SoftLandingEnabled'; Value = 0; Kind = 'DWord'; Reason = 'Turns off Windows tip popups.' }
        @{ Category = 'Tips & Suggestions'; KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'; Name = 'RotatingLockScreenEnabled'; Value = 0; Kind = 'DWord'; Reason = 'Turns off Windows Spotlight background downloads on lock screen.' }
        @{ Category = 'Tips & Suggestions'; KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'; Name = 'RotatingLockScreenOverlayEnabled'; Value = 0; Kind = 'DWord'; Reason = 'Turns off tips and facts on the lock screen.' }
        @{ Category = 'Tips & Suggestions'; KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\UserProfileEngagement'; Name = 'ScoobeSystemSettingEnabled'; Value = 0; Kind = 'DWord'; Reason = 'Turns off full-screen "Finish setting up your device" nag screens.' }

        # Cortana and web results in Search
        @{ Category = 'Cortana & Search'; KeyPath = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\Windows Search'; Name = 'AllowCortana'; Value = 0; Kind = 'DWord'; Reason = 'Turns off Cortana background assistant to save RAM and CPU.' }
        @{ Category = 'Cortana & Search'; KeyPath = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\Windows Search'; Name = 'DisableWebSearch'; Value = 1; Kind = 'DWord'; Reason = 'Turns off Bing web results in Windows Search.' }
        @{ Category = 'Cortana & Search'; KeyPath = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\Windows Search'; Name = 'ConnectedSearchUseWeb'; Value = 0; Kind = 'DWord'; Reason = 'Stops Search from querying the web in the background.' }
        @{ Category = 'Cortana & Search'; KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Search'; Name = 'BingSearchEnabled'; Value = 0; Kind = 'DWord'; Reason = 'Turns off Bing search integration for this user.' }
        @{ Category = 'Cortana & Search'; KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Search'; Name = 'CortanaConsent'; Value = 0; Kind = 'DWord'; Reason = 'Turns off Cortana for this user.' }
        @{ Category = 'Cortana & Search'; KeyPath = 'HKCU:\Software\Policies\Microsoft\Windows\Explorer'; Name = 'DisableSearchBoxSuggestions'; Value = 1; Kind = 'DWord'; Reason = 'Turns off web search box suggestions.' }

        # Visual effects (Best Performance + transparency off)
        @{ Category = 'Visual Effects'; KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\VisualEffects'; Name = 'VisualFXSetting'; Value = 2; Kind = 'DWord'; Reason = 'Sets Windows visual effects to Best Performance for the Atom CPU.' }
        @{ Category = 'Visual Effects'; KeyPath = 'HKCU:\Control Panel\Desktop\WindowMetrics'; Name = 'MinAnimate'; Value = '0'; Kind = 'String'; Reason = 'Turns off window minimize/maximize animations.' }
        @{ Category = 'Visual Effects'; KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced'; Name = 'TaskbarAnimations'; Value = 0; Kind = 'DWord'; Reason = 'Turns off taskbar animations.' }
        @{ Category = 'Visual Effects'; KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced'; Name = 'ListviewAlphaSelect'; Value = 0; Kind = 'DWord'; Reason = 'Turns off translucent selection rectangles.' }
        @{ Category = 'Visual Effects'; KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced'; Name = 'ListviewShadow'; Value = 0; Kind = 'DWord'; Reason = 'Turns off drop shadows for desktop icon labels.' }
        @{ Category = 'Visual Effects'; KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize'; Name = 'EnableTransparency'; Value = 0; Kind = 'DWord'; Reason = 'Turns off transparency effects to reduce GPU and RAM overhead.' }

        # Notifications, toasts, and screen saver
        @{ Category = 'Kiosk Distractions'; KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\PushNotifications'; Name = 'ToastEnabled'; Value = 0; Kind = 'DWord'; Reason = 'Stops Windows toast notifications from popping up over the board.' }
        @{ Category = 'Kiosk Distractions'; KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Notifications\Settings'; Name = 'NOC_GLOBAL_SETTING_ALLOW_TOASTS_ABOVE_LOCK'; Value = 0; Kind = 'DWord'; Reason = 'Stops notifications from appearing above the lock screen.' }
        @{ Category = 'Kiosk Distractions'; KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Notifications\Settings'; Name = 'NOC_GLOBAL_SETTING_ALLOW_CRITICAL_TOASTS_ABOVE_LOCK'; Value = 0; Kind = 'DWord'; Reason = 'Stops critical toast banners above the lock screen.' }
        @{ Category = 'Kiosk Distractions'; KeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Notifications\Settings'; Name = 'NOC_GLOBAL_SETTING_TOASTS_ENABLED'; Value = 0; Kind = 'DWord'; Reason = 'Keeps notification banners quiet over the wall board.' }
        @{ Category = 'Kiosk Distractions'; KeyPath = 'HKCU:\Control Panel\Desktop'; Name = 'ScreenSaveActive'; Value = '0'; Kind = 'String'; Reason = 'Disables the screen saver so the board stays visible 24/7.' }
        @{ Category = 'Kiosk Distractions'; KeyPath = 'HKCU:\Control Panel\Desktop'; Name = 'ScreenSaverIsSecure'; Value = '0'; Kind = 'String'; Reason = 'Prevents the screen saver from locking the screen.' }

        # Windows Update Active Hours (keeps updates active while avoiding daytime restarts)
        @{ Category = 'Windows Update'; KeyPath = 'HKLM:\SOFTWARE\Microsoft\WindowsUpdate\UX\Settings'; Name = 'ActiveHoursStart'; Value = $activeStart; Kind = 'DWord'; Reason = $activeDesc }
        @{ Category = 'Windows Update'; KeyPath = 'HKLM:\SOFTWARE\Microsoft\WindowsUpdate\UX\Settings'; Name = 'ActiveHoursEnd'; Value = $activeEnd; Kind = 'DWord'; Reason = $activeDesc }
        @{ Category = 'Windows Update'; KeyPath = 'HKLM:\SOFTWARE\Microsoft\WindowsUpdate\UX\Settings'; Name = 'IsActiveHoursEnabled'; Value = 1; Kind = 'DWord'; Reason = 'Enables Active Hours so restarts happen overnight.' }
        @{ Category = 'Windows Update'; KeyPath = 'HKLM:\SOFTWARE\Microsoft\WindowsUpdate\UX\Settings'; Name = 'SmartActiveHoursState'; Value = 0; Kind = 'DWord'; Reason = 'Uses fixed Active Hours instead of auto-adjusting them.' }
    )

    $items = New-Object System.Collections.Generic.List[object]
    foreach ($t in $tweaks) {
        $curr = Get-RegistryValueInfo -KeyPath $t.KeyPath -Name $t.Name
        $isMatch = Test-RegistryValueMatch -CurrentInfo $curr -DesiredValue $t.Value -DesiredKind $t.Kind
        $items.Add([PSCustomObject]@{
            Category    = $t.Category
            KeyPath     = $t.KeyPath
            Name        = $t.Name
            Value       = $t.Value
            Kind        = $t.Kind
            Reason      = $t.Reason
            Current     = $curr
            NeedsChange = (-not $isMatch)
        })
    }
    return $items.ToArray()
}

function Get-PopupPolicyRemovalPlan {
    [CmdletBinding()]
    param()
    $found = New-Object System.Collections.Generic.List[object]
    foreach ($keyPath in $script:PopupPolicyKeys) {
        $curr = Get-RegistryValueInfo -KeyPath $keyPath -Name 'DefaultPopupsSetting'
        if ($curr.Existed -and [int]$curr.Value -eq 2) {
            $found.Add([PSCustomObject]@{
                KeyPath = $keyPath
                Name    = 'DefaultPopupsSetting'
                Current = $curr
                Reason  = 'Removes browser policy that blocks popups so the Spotify button can open its side window.'
            })
        }
    }
    return $found.ToArray()
}

function Get-ServicePlan {
    [CmdletBinding()]
    param()

    $targets = @(
        @{ Name = 'WSearch'; Label = 'Windows Search indexing (WSearch)'; Reason = 'Stops background search indexing from slowing down eMMC storage and 2 GB RAM.' }
        @{ Name = 'SysMain'; Label = 'SysMain / Superfetch (SysMain)'; Reason = 'Avoids constant memory and eMMC disk churn on a 2 GB RAM tablet.' }
    )

    $plan = New-Object System.Collections.Generic.List[object]
    foreach ($t in $targets) {
        $svc = Get-Service -Name $t.Name -ErrorAction SilentlyContinue
        if ($null -eq $svc) {
            $plan.Add([PSCustomObject]@{
                Name        = $t.Name
                Label       = $t.Label
                Reason      = $t.Reason
                Exists      = $false
                CurrentStart = $null
                Status      = 'NotInstalled'
                NeedsChange = $false
            })
            continue
        }
        $regInfo = Get-RegistryValueInfo -KeyPath "HKLM:\SYSTEM\CurrentControlSet\Services\$($t.Name)" -Name 'Start'
        $startNum = if ($regInfo.Existed) { [int]$regInfo.Value } else { 3 }
        # Only change if currently Automatic (2). Leave Manual (3) or Disabled (4) alone.
        $needsChange = ($startNum -eq 2)
        $plan.Add([PSCustomObject]@{
            Name         = $t.Name
            Label        = $t.Label
            Reason       = $t.Reason
            Exists       = $true
            CurrentStart = $startNum
            Status       = $svc.Status.ToString()
            NeedsChange  = $needsChange
        })
    }
    return $plan.ToArray()
}

function Get-PowerPlan {
    [CmdletBinding()]
    param()

    $activeScheme = Get-ActivePowerSchemeGuid
    $targetScheme = $script:BalancedPlanGuid
    $needsSchemeSwitch = ($activeScheme -ne $targetScheme)

    # Check if Balanced plan exists on this machine; if not, fall back to active scheme
    $schemeRes = Invoke-NativeCommand -FilePath 'powercfg.exe' -ArgumentList @('/list')
    $schemeList = $schemeRes.Output -join "`n"
    if ($schemeList -notmatch $targetScheme) {
        $targetScheme = $activeScheme
        $needsSchemeSwitch = $false
    }

    $specs = @(
        @{ Id = 'VideoIdleAC';     Label = 'Plugged in: Turn off display';     Sub = $script:PowerGuid.SubVideo;   Set = $script:PowerGuid.VideoIdle;     Mode = 'AC'; Target = 0;   Reason = 'Screen stays on 24/7 while plugged in.' }
        @{ Id = 'StandbyIdleAC';   Label = 'Plugged in: Sleep after';          Sub = $script:PowerGuid.SubSleep;   Set = $script:PowerGuid.StandbyIdle;   Mode = 'AC'; Target = 0;   Reason = 'Tablet never sleeps while plugged in.' }
        @{ Id = 'HibernateIdleAC'; Label = 'Plugged in: Hibernate after';      Sub = $script:PowerGuid.SubSleep;   Set = $script:PowerGuid.HibernateIdle; Mode = 'AC'; Target = 0;   Reason = 'Tablet never hibernates while plugged in.' }
        @{ Id = 'LidActionAC';     Label = 'Plugged in: Lid close action';     Sub = $script:PowerGuid.SubButtons; Set = $script:PowerGuid.LidAction;     Mode = 'AC'; Target = 0;   Reason = 'Keyboard dock/cover close does not turn off the wall display.' }
        @{ Id = 'PowerButtonAC';   Label = 'Plugged in: Power button action';  Sub = $script:PowerGuid.SubButtons; Set = $script:PowerGuid.PowerButton;   Mode = 'AC'; Target = 0;   Reason = 'Accidental power button tap does not shut off the display.' }
        @{ Id = 'SleepButtonAC';   Label = 'Plugged in: Sleep button action';  Sub = $script:PowerGuid.SubButtons; Set = $script:PowerGuid.SleepButton;   Mode = 'AC'; Target = 0;   Reason = 'Accidental sleep button tap does not sleep the tablet.' }
        @{ Id = 'ConsoleLockAC';   Label = 'Plugged in: Password on wakeup';   Sub = $script:PowerGuid.SubNone;    Set = $script:PowerGuid.ConsoleLock;   Mode = 'AC'; Target = 0;   Reason = 'Avoids lock screen prompt when waking while plugged in.' }
        @{ Id = 'VideoIdleDC';     Label = 'On battery: Turn off display (5m)'; Sub = $script:PowerGuid.SubVideo;  Set = $script:PowerGuid.VideoIdle;     Mode = 'DC'; Target = 300; Reason = 'Saves battery if tablet is unplugged and forgotten.' }
        @{ Id = 'StandbyIdleDC';   Label = 'On battery: Sleep after (15m)';    Sub = $script:PowerGuid.SubSleep;   Set = $script:PowerGuid.StandbyIdle;   Mode = 'DC'; Target = 900; Reason = 'Prevents battery from draining to zero if unplugged.' }
    )

    $settings = New-Object System.Collections.Generic.List[object]
    foreach ($sp in $specs) {
        $curr = Get-PowerSettingValue -SchemeGuid $targetScheme -SubGroupGuid $sp.Sub -SettingGuid $sp.Set
        if ($null -eq $curr) {
            continue
        }
        $currVal = if ($sp.Mode -eq 'AC') { $curr.AC } else { $curr.DC }
        $settings.Add([PSCustomObject]@{
            Id          = $sp.Id
            Label       = $sp.Label
            SubGroup    = $sp.Sub
            Setting     = $sp.Set
            Mode        = $sp.Mode
            Current     = $currVal
            Target      = $sp.Target
            Reason      = $sp.Reason
            NeedsChange = ($currVal -ne $sp.Target)
        })
    }

    $hibEnabled = Get-HibernateEnabledState

    return [PSCustomObject]@{
        ActiveScheme      = $activeScheme
        TargetScheme      = $targetScheme
        NeedsSchemeSwitch = $needsSchemeSwitch
        HibernateEnabled  = $hibEnabled
        NeedsDisableHib   = $hibEnabled
        Settings          = $settings.ToArray()
    }
}

function Get-DiskCleanupPlan {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [System.Collections.IDictionary]$ExistingBackup
    )

    $userTemp = $env:TEMP
    $winTemp = Join-Path -Path $env:SystemRoot -ChildPath 'Temp'
    $wuDownload = Join-Path -Path $env:SystemRoot -ChildPath 'SoftwareDistribution\Download'
    $doCache = Join-Path -Path $env:SystemRoot -ChildPath 'ServiceProfiles\NetworkService\AppData\Local\Microsoft\Windows\DeliveryOptimization\Cache'

    $userTempSize = Measure-FolderByteSize -Path $userTemp
    $winTempSize = Measure-FolderByteSize -Path $winTemp
    $wuSize = Measure-FolderByteSize -Path $wuDownload
    $doSize = Measure-FolderByteSize -Path $doCache
    $binSize = Get-RecycleBinByteSize

    $measurableBytes = $userTempSize + $winTempSize + $wuSize + $doSize + $binSize
    $cleanMgrExe = Join-Path -Path $env:SystemRoot -ChildPath 'System32\cleanmgr.exe'
    $hasCleanMgr = Test-Path -LiteralPath $cleanMgrExe

    # If disk cleanup already ran in the last 24h, treat cleanup as done so running
    # setup twice in a row makes zero changes even if locked in-use temp files remain.
    $ranRecently = $false
    if ($ExistingBackup.Contains('DiskCleanupCompletedAt') -and $ExistingBackup['DiskCleanupCompletedAt']) {
        try {
            $lastRun = [datetime]::Parse([string]$ExistingBackup['DiskCleanupCompletedAt'])
            if (((Get-Date) - $lastRun).TotalHours -lt 24) {
                $ranRecently = $true
            }
        }
        catch {
            $null = $_
        }
    }

    $needsCleanup = (-not $ranRecently)

    return [PSCustomObject]@{
        UserTempPath        = $userTemp
        UserTempBytes       = $userTempSize
        WinTempPath         = $winTemp
        WinTempBytes        = $winTempSize
        WuDownloadPath      = $wuDownload
        WuDownloadBytes     = $wuSize
        DoCachePath         = $doCache
        DoCacheBytes        = $doSize
        RecycleBinBytes     = $binSize
        MeasurableBytes     = $measurableBytes
        HasCleanMgr         = $hasCleanMgr
        CleanMgrPath        = $cleanMgrExe
        NeedsCleanup        = $needsCleanup
        RanRecently         = $ranRecently
    }
}

function Get-KioskPlan {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [psobject]$Browser
    )

    $startupDir = [Environment]::GetFolderPath('Startup')
    $desktopDir = Get-UserDesktopPath
    $dataDir = Get-ZmanimDataDir
    $localDir = Get-ZmanimLocalDir

    $boardShortcut = Join-Path -Path $startupDir -ChildPath 'Zmanim Board.lnk'
    $pauseShortcut = Join-Path -Path $desktopDir -ChildPath 'Pause Kiosk.lnk'
    $resumeShortcut = Join-Path -Path $desktopDir -ChildPath 'Resume Kiosk.lnk'
    $configPath = Join-Path -Path $localDir -ChildPath 'kiosk-config.json'
    $watchdogDest = Join-Path -Path $dataDir -ChildPath 'ZmanimWatchdog.ps1'
    $vbsDest = Join-Path -Path $dataDir -ChildPath 'RunWatchdogHidden.vbs'
    $toggleDest = Join-Path -Path $dataDir -ChildPath 'ToggleKioskPause.ps1'

    $needsInstall = $false
    if ($Browser.Found) {
        $existingLnk = Get-ShortcutInfo -ShortcutPath $boardShortcut
        $lnkMatches = ($null -ne $existingLnk) -and
            ($existingLnk.TargetPath -ieq $Browser.BrowserPath) -and
            ($existingLnk.Arguments -eq $Browser.Arguments)

        $taskExists = $null -ne (Get-ScheduledTask -TaskName $script:TaskName -ErrorAction SilentlyContinue)
        $filesExist = (Test-Path -LiteralPath $configPath) -and
            (Test-Path -LiteralPath $watchdogDest) -and
            (Test-Path -LiteralPath $vbsDest) -and
            (Test-Path -LiteralPath $toggleDest) -and
            (Test-Path -LiteralPath $pauseShortcut) -and
            (Test-Path -LiteralPath $resumeShortcut)

        $needsInstall = (-not $lnkMatches) -or (-not $taskExists) -or (-not $filesExist)
    }

    $winlogonKey = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon'
    $autoLogonVal = Get-RegistryValueInfo -KeyPath $winlogonKey -Name 'AutoAdminLogon'
    $defaultUserVal = Get-RegistryValueInfo -KeyPath $winlogonKey -Name 'DefaultUserName'
    $autoLogonAlreadySet = ($autoLogonVal.Existed -and [string]$autoLogonVal.Value -eq '1' -and
        $defaultUserVal.Existed -and [string]$defaultUserVal.Value -ieq $env:USERNAME)
    $accountHasNoPassword = Test-CurrentAccountHasNoPassword

    return [PSCustomObject]@{
        Browser              = $Browser
        BoardShortcutPath    = $boardShortcut
        PauseShortcutPath    = $pauseShortcut
        ResumeShortcutPath   = $resumeShortcut
        ConfigPath           = $configPath
        WatchdogDest         = $watchdogDest
        VbsDest              = $vbsDest
        ToggleDest           = $toggleDest
        NeedsInstall         = $needsInstall
        AutoLogonAlreadySet  = $autoLogonAlreadySet
        AccountHasNoPassword = $accountHasNoPassword
    }
}

function Get-SetupPlan {
    [CmdletBinding()]
    param()

    $os = Get-CimInstance -ClassName Win32_OperatingSystem -ErrorAction SilentlyContinue
    $cs = Get-CimInstance -ClassName Win32_ComputerSystem -ErrorAction SilentlyContinue
    $diskC = Get-CimInstance -ClassName Win32_LogicalDisk -Filter "DeviceID='C:'" -ErrorAction SilentlyContinue
    $osBuild = if ($os -and $os.BuildNumber) { [int]$os.BuildNumber } else { [Environment]::OSVersion.Version.Build }

    $existingBackup = Get-BackupState
    $browser = Find-KioskBrowser
    $disk = Get-DiskCleanupPlan -ExistingBackup $existingBackup
    $bloat = Get-InstalledBloatPlan
    $startup = Get-StartupPlan
    $services = @(Get-ServicePlan)
    $regTweaks = @(Get-DesiredRegistryTweak -OsBuild $osBuild)
    $popupPolicies = @(Get-PopupPolicyRemovalPlan)
    $power = Get-PowerPlan
    $kiosk = Get-KioskPlan -Browser $browser
    $largeDownloads = @(Get-LargeDownloadItem)
    $batteryCheck = Get-AcerBatteryLimitStatus

    [int64]$bloatBytes = 0
    foreach ($a in $bloat.Appx) { $bloatBytes += $a.SizeBytes }
    foreach ($w in $bloat.Win32) { $bloatBytes += $w.SizeBytes }

    $pendingRegCount = (@($regTweaks | Where-Object { $_.NeedsChange })).Count
    $pendingSvcCount = (@($services | Where-Object { $_.NeedsChange })).Count
    $pendingPowerCount = (@($power.Settings | Where-Object { $_.NeedsChange })).Count +
        $(if ($power.NeedsSchemeSwitch) { 1 } else { 0 }) +
        $(if ($power.NeedsDisableHib) { 1 } else { 0 })
    $pendingBloatCount = $bloat.Appx.Count + $bloat.Provisioned.Count + $bloat.Win32.Count
    $pendingStartupCount = $startup.ToDisable.Count
    $pendingPopupCount = $popupPolicies.Count
    $pendingDiskCount = if ($disk.NeedsCleanup) { 1 } else { 0 }
    $pendingKioskCount = if ($kiosk.NeedsInstall) { 1 } else { 0 }

    $totalPending = $pendingRegCount + $pendingSvcCount + $pendingPowerCount +
        $pendingBloatCount + $pendingStartupCount + $pendingPopupCount +
        $pendingDiskCount + $pendingKioskCount

    return [PSCustomObject]@{
        GeneratedAt         = Get-Date
        OsCaption           = if ($os) { $os.Caption } else { 'Windows' }
        OsBuild             = $osBuild
        TotalRamBytes       = if ($cs) { [int64]$cs.TotalPhysicalMemory } else { [int64]0 }
        DiskCFreeBytes      = if ($diskC) { [int64]$diskC.FreeSpace } else { [int64]0 }
        DiskCTotalBytes     = if ($diskC) { [int64]$diskC.Size } else { [int64]0 }
        Browser             = $browser
        Disk                = $disk
        Bloat               = $bloat
        BloatBytes          = $bloatBytes
        ExpectedFreeBytes   = $disk.MeasurableBytes + $bloatBytes
        Startup             = $startup
        Services            = $services
        RegistryTweaks      = $regTweaks
        PopupPolicies       = $popupPolicies
        Power               = $power
        Kiosk               = $kiosk
        LargeDownloads      = $largeDownloads
        BatteryCheck        = $batteryCheck
        TotalPendingChanges = $totalPending
    }
}

# --- Pass 1 Report Generator (Writes Readable Report to Desktop) --------------

function Write-PlanReport {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [psobject]$Plan,
        [Parameter(Mandatory = $true)]
        [string]$ReportPath
    )

    $lines = New-Object System.Collections.Generic.List[string]
    $lines.Add('====================================================================')
    $lines.Add('  AISH KODESH ZMANIM BOARD - TABLET SETUP REPORT (PASS 1 - DRY RUN)')
    $lines.Add('====================================================================')
    $lines.Add("Generated: $($Plan.GeneratedAt.ToString('yyyy-MM-dd HH:mm:ss'))")
    $lines.Add('NO CHANGES HAVE BEEN MADE YET. Review this report before typing Y.')
    $lines.Add('')
    $lines.Add('--- SYSTEM INFORMATION ---')
    $lines.Add("  Windows:         $($Plan.OsCaption) (Build $($Plan.OsBuild))")
    if ($Plan.TotalRamBytes -gt 0) {
        $lines.Add("  Memory (RAM):    $(Format-ByteSize -Bytes $Plan.TotalRamBytes)")
    }
    if ($Plan.DiskCTotalBytes -gt 0) {
        $lines.Add("  C: Drive Space:  $(Format-ByteSize -Bytes $Plan.DiskCFreeBytes) free of $(Format-ByteSize -Bytes $Plan.DiskCTotalBytes)")
    }
    $lines.Add("  Active Power:    $($Plan.Power.ActiveScheme)")
    $lines.Add("  Acer Battery:    $($Plan.BatteryCheck.Details)")
    if (-not $Plan.BatteryCheck.Installed) {
        $lines.Add('    Note: No Acer battery charge-limit utility was found. This tablet model')
        $lines.Add('    has no known charge-limit setting; unplug it occasionally to help battery life.')
    }
    if ($Plan.Browser.Found) {
        $lines.Add("  Kiosk Browser:   $($Plan.Browser.BrowserName) ($($Plan.Browser.BrowserPath))")
        $lines.Add("  Launch Flags:    $($Plan.Browser.Arguments)")
    }
    else {
        $lines.Add('  Kiosk Browser:   NOT FOUND (Chrome or new Microsoft Edge is required)')
        $lines.Add("    ACTION NEEDED: Install Google Chrome from $($script:ChromeDownloadUrl)")
        $lines.Add('    The kiosk setup part will be skipped until Chrome or new Edge is installed.')
    }
    $lines.Add('')
    $lines.Add('--- EXPECTED DISK SPACE TO FREE ---')
    $lines.Add("  Measurable space to free: ~$(Format-ByteSize -Bytes $Plan.ExpectedFreeBytes) (plus DISM/Disk Cleanup update leftovers)")
    $lines.Add("    - User Temp ($($Plan.Disk.UserTempPath)): $(Format-ByteSize -Bytes $Plan.Disk.UserTempBytes)")
    $lines.Add("    - Windows Temp ($($Plan.Disk.WinTempPath)): $(Format-ByteSize -Bytes $Plan.Disk.WinTempBytes)")
    $lines.Add("    - Windows Update Download Cache: $(Format-ByteSize -Bytes $Plan.Disk.WuDownloadBytes)")
    $lines.Add("    - Delivery Optimization Cache:   $(Format-ByteSize -Bytes $Plan.Disk.DoCacheBytes)")
    $lines.Add("    - Recycle Bin:                   $(Format-ByteSize -Bytes $Plan.Disk.RecycleBinBytes)")
    $lines.Add("    - Allowlisted Bloat Apps:        $(Format-ByteSize -Bytes $Plan.BloatBytes)")
    if ($Plan.Disk.NeedsCleanup) {
        $lines.Add('    - DISM /StartComponentCleanup (safe, keeps update uninstall ability)')
        if ($Plan.Disk.HasCleanMgr) {
            $lines.Add('    - Windows Disk Cleanup (cleanmgr) on safe system categories only (never Downloads)')
        }
    }
    else {
        $lines.Add('    [Already cleaned recently - nothing to clean on this run]')
    }
    $lines.Add('')
    $lines.Add('--- LARGE ITEMS IN YOUR DOWNLOADS FOLDER (> 100 MB, NEVER DELETED) ---')
    $lines.Add('  Personal files in Documents, Pictures, Desktop, Downloads, Music, and Videos are NEVER touched.')
    if ($Plan.LargeDownloads.Count -eq 0) {
        $lines.Add('  (None found over 100 MB.)')
    }
    else {
        foreach ($d in $Plan.LargeDownloads) {
            $kindTag = if ($d.IsFolder) { '[Folder]' } else { '[File]' }
            $lines.Add("  - $($d.Name) $kindTag - $($d.SizeText)  (kept untouched; you can delete manually if unneeded)")
        }
    }
    $lines.Add('')
    $lines.Add('--- INSTALLED BLOAT APPS TO UNINSTALL (EXPLICIT ALLOWLIST ONLY) ---')
    $lines.Add('  Kept untouched: Edge/Chrome, Microsoft Store, Calculator, Settings, all drivers & Acer hardware tools.')
    $totalBloatFound = $Plan.Bloat.Appx.Count + $Plan.Bloat.Provisioned.Count + $Plan.Bloat.Win32.Count
    if ($totalBloatFound -eq 0) {
        $lines.Add('  (No allowlisted bloat apps found.)')
    }
    else {
        foreach ($a in $Plan.Bloat.Appx) {
            $lines.Add("  - [Store App] $($a.Name) ($($a.SizeText))")
        }
        foreach ($p in $Plan.Bloat.Provisioned) {
            $lines.Add("  - [Provisioned App] $($p.DisplayName)")
        }
        foreach ($w in $Plan.Bloat.Win32) {
            $lines.Add("  - [Desktop App] $($w.DisplayName) ($($w.SizeText))")
        }
    }
    $lines.Add('')
    $lines.Add('--- STARTUP APPS ---')
    $lines.Add('  Will DISABLE (reversible by Undo):')
    if ($Plan.Startup.ToDisable.Count -eq 0) {
        $lines.Add('    (None to disable.)')
    }
    else {
        foreach ($s in $Plan.Startup.ToDisable) {
            $lines.Add("    - $($s.Name) [$($s.Source)] -- $($s.Reason)")
        }
    }
    $lines.Add('  Will KEEP (security, audio, touch/rotation/dock, or board):')
    if ($Plan.Startup.ToKeep.Count -eq 0) {
        $lines.Add('    (None found.)')
    }
    else {
        foreach ($s in $Plan.Startup.ToKeep) {
            $lines.Add("    - $($s.Name) [$($s.Source)]")
        }
    }
    $lines.Add('')
    $lines.Add('--- BACKGROUND SERVICES ---')
    $lines.Add('  Left completely untouched: Windows Defender, Firewall, Windows Update, Update Medic, Audio.')
    foreach ($svc in $Plan.Services) {
        if (-not $svc.Exists) {
            $lines.Add("  - $($svc.Label): Not installed on this Windows version (no change)")
        }
        elseif ($svc.NeedsChange) {
            $lines.Add("  - $($svc.Label): Automatic -> Manual -- $($svc.Reason)")
        }
        else {
            $lines.Add("  - $($svc.Label): Already Manual/Disabled (no change)")
        }
    }
    $lines.Add('')
    $lines.Add('--- WINDOWS SETTINGS & BACKGROUND LOAD ---')
    $pendingTweaks = @($Plan.RegistryTweaks | Where-Object { $_.NeedsChange })
    if ($pendingTweaks.Count -eq 0) {
        $lines.Add('  (All Windows tweaks are already applied.)')
    }
    else {
        foreach ($t in $pendingTweaks) {
            $lines.Add("  - [$($t.Category)] $($t.Name) = $($t.Value) -- $($t.Reason)")
        }
    }
    $lines.Add('')
    $lines.Add('--- POP-UP BLOCKING POLICY CHECK (FOR SPOTIFY SIDE WINDOW) ---')
    if ($Plan.PopupPolicies.Count -eq 0) {
        $lines.Add('  No Chrome/Edge pop-up blocking policies (DefaultPopupsSetting=2) found. Popups from the board will work.')
    }
    else {
        foreach ($pp in $Plan.PopupPolicies) {
            $lines.Add("  - Will REMOVE $($pp.KeyPath)\$($pp.Name) (currently 2) -- $($pp.Reason)")
        }
    }
    $lines.Add('')
    $lines.Add('--- POWER SETTINGS (ALWAYS-ON WALL DISPLAY) ---')
    if ($Plan.Power.NeedsSchemeSwitch) {
        $lines.Add('  - Switch power plan to Balanced -- Best for fanless Atom CPU (avoids extra heat/throttling).')
    }
    else {
        $lines.Add('  - Power plan: Already Balanced (or active scheme kept).')
    }
    if ($Plan.Power.NeedsDisableHib) {
        $lines.Add('  - Turn off Hibernate (powercfg /h off) -- Frees gigabytes of eMMC disk space and prevents hibernate.')
    }
    else {
        $lines.Add('  - Hibernate: Already off.')
    }
    $pendingPower = @($Plan.Power.Settings | Where-Object { $_.NeedsChange })
    if ($pendingPower.Count -eq 0) {
        $lines.Add('  - Plugged-in and battery timeouts/buttons: Already configured.')
    }
    else {
        foreach ($ps in $pendingPower) {
            $lines.Add("  - $($ps.Label): $($ps.Current) -> $($ps.Target) -- $($ps.Reason)")
        }
    }
    $lines.Add('')
    $lines.Add('--- KIOSK MODE, WATCHDOG & AUTO SIGN-IN ---')
    if (-not $Plan.Browser.Found) {
        $lines.Add("  SKIPPED: Install Google Chrome ($($script:ChromeDownloadUrl)) or new Edge first, then re-run.")
    }
    else {
        if ($Plan.Kiosk.NeedsInstall) {
            $lines.Add("  - Startup shortcut: $($Plan.Kiosk.BoardShortcutPath)")
            $lines.Add("    Uses exact CLAUDE.md flags: --app=$($script:BoardUrl) --start-fullscreen --user-data-dir=`"$($Plan.Browser.ProfileDir)`"")
            $lines.Add("  - Watchdog task ($($script:TaskName)): Runs hidden every 1 minute to reopen the board if closed.")
            $lines.Add('    NEVER closes, moves, minimizes, or restarts the Spotify side window.')
            $lines.Add('  - Desktop shortcuts: "Pause Kiosk" and "Resume Kiosk" so you can change Windows settings easily.')
        }
        else {
            $lines.Add('  - Kiosk startup shortcut, watchdog task, and Pause/Resume shortcuts: Already installed.')
        }
        if ($Plan.Kiosk.AccountHasNoPassword) {
            $lines.Add('  - Auto Sign-In: Your Windows account currently has NO password.')
            $lines.Add('    Windows 10 usually signs in automatically without a password; Winlogon auto-logon will be skipped.')
        }
        elseif ($Plan.Kiosk.AutoLogonAlreadySet) {
            $lines.Add("  - Auto Sign-In: Already configured for user '$($env:USERNAME)'.")
        }
        else {
            $lines.Add("  - Auto Sign-In: In Pass 2, you will be asked (hidden prompt) if you want Windows to sign into '$($env:USERNAME)' automatically.")
            $lines.Add('    Password is stored encrypted in Windows LSA secret (never plain text).')
            $lines.Add('    Tradeoff: anyone who turns on the tablet gets into this Windows account without a password.')
        }
    }
    $lines.Add('')
    $lines.Add('--- SAFETY & UNDO SUMMARY ---')
    $lines.Add('  1. Before making any change, a System Restore point will be created (enabling System Restore on C: if off).')
    $lines.Add('  2. Every setting, service, startup item, power value, popup policy, and auto-logon change is saved for Undo.')
    $lines.Add('  3. Double-click "Undo Tablet Setup.bat" to restore all settings back to their original values.')
    $lines.Add('  4. IMPORTANT: Apps that are uninstalled CANNOT be brought back by Undo Tablet Setup.bat.')
    $lines.Add('     To bring back uninstalled apps, use the Windows System Restore point created before setup.')
    $lines.Add('')
    $lines.Add("Total pending changes: $($Plan.TotalPendingChanges)")
    $lines.Add('====================================================================')

    Set-Content -LiteralPath $ReportPath -Value $lines -Encoding UTF8
}

# --- Pass 2 Apply Functions ---------------------------------------------------

function New-SafetyRestorePoint {
    [CmdletBinding(SupportsShouldProcess = $true)]
    param()
    if (-not $PSCmdlet.ShouldProcess('C:\', 'Create System Restore point')) {
        return
    }
    Write-UiLine 'Creating System Restore point (safety backup)...' -Color Cyan
    Write-LogLine -Level 'ACTION' -Message 'Checking and enabling System Restore on C:\'
    try {
        Enable-ComputerRestore -Drive 'C:\' -ErrorAction Stop
        Write-LogLine -Level 'INFO' -Message 'System Restore enabled on C:\.'
    }
    catch {
        Write-LogLine -Level 'WARN' -Message "Enable-ComputerRestore unavailable on this Windows edition: $($_.Exception.Message)"
    }

    try {
        Checkpoint-Computer -Description 'Before Zmanim Tablet Setup' -RestorePointType 'MODIFY_SETTINGS' -ErrorAction Stop
        Write-UiLine '  System Restore point created.' -Color Green
        Write-LogLine -Level 'ACTION' -Message 'Created System Restore point: Before Zmanim Tablet Setup'
    }
    catch {
        $msg = $_.Exception.Message
        Write-UiLine "  Note: Could not create restore point ($msg). Continuing safely." -Color Yellow
        Write-LogLine -Level 'WARN' -Message "Checkpoint-Computer skipped/failed: $msg"
    }
}

function Invoke-DiskCleanupPass {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [psobject]$DiskPlan,
        [Parameter(Mandatory = $true)]
        [System.Collections.IDictionary]$BackupState,
        [switch]$SkipDism
    )

    if (-not $DiskPlan.NeedsCleanup) {
        Write-LogLine -Level 'SKIP' -Message 'Disk cleanup already ran recently and caches are minimal.'
        return
    }

    Write-UiLine 'Cleaning temporary files and system caches...' -Color Cyan

    # 1. User Temp and Windows Temp
    foreach ($dir in @($DiskPlan.UserTempPath, $DiskPlan.WinTempPath)) {
        if ($dir -and (Test-Path -LiteralPath $dir)) {
            Write-LogLine -Level 'ACTION' -Message "Cleaning temp directory: $dir"
            Get-ChildItem -LiteralPath $dir -Force -ErrorAction SilentlyContinue | ForEach-Object {
                try {
                    Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction Stop
                }
                catch {
                    # Files currently in use by Windows or this session are expected to stay locked.
                    $null = $_
                }
            }
        }
    }

    # 2. Windows Update download cache (never disables wuauserv; restores running state right away)
    if ($DiskPlan.WuDownloadBytes -gt 0 -and (Test-Path -LiteralPath $DiskPlan.WuDownloadPath)) {
        $wuSvc = Get-Service -Name 'wuauserv' -ErrorAction SilentlyContinue
        $bitsSvc = Get-Service -Name 'bits' -ErrorAction SilentlyContinue
        $wuWasRunning = ($null -ne $wuSvc -and $wuSvc.Status -eq 'Running')
        $bitsWasRunning = ($null -ne $bitsSvc -and $bitsSvc.Status -eq 'Running')
        try {
            if ($wuWasRunning) { Stop-Service -Name 'wuauserv' -Force -ErrorAction SilentlyContinue }
            if ($bitsWasRunning) { Stop-Service -Name 'bits' -Force -ErrorAction SilentlyContinue }
            Write-LogLine -Level 'ACTION' -Message "Cleaning Windows Update download cache: $($DiskPlan.WuDownloadPath)"
            Get-ChildItem -LiteralPath $DiskPlan.WuDownloadPath -Force -ErrorAction SilentlyContinue | ForEach-Object {
                try {
                    Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction Stop
                }
                catch {
                    $null = $_
                }
            }
        }
        finally {
            if ($bitsWasRunning) { Start-Service -Name 'bits' -ErrorAction SilentlyContinue }
            if ($wuWasRunning) { Start-Service -Name 'wuauserv' -ErrorAction SilentlyContinue }
        }
    }

    # 3. Delivery Optimization cache
    if ($DiskPlan.DoCacheBytes -gt 0) {
        $doCmd = Get-Command -Name 'Delete-DeliveryOptimizationCache' -ErrorAction SilentlyContinue
        if ($null -ne $doCmd) {
            try {
                Delete-DeliveryOptimizationCache -Force -ErrorAction Stop
                Write-LogLine -Level 'ACTION' -Message 'Cleared Delivery Optimization cache via cmdlet.'
            }
            catch {
                Write-LogLine -Level 'WARN' -Message "Delete-DeliveryOptimizationCache failed: $($_.Exception.Message)"
            }
        }
        elseif (Test-Path -LiteralPath $DiskPlan.DoCachePath) {
            Get-ChildItem -LiteralPath $DiskPlan.DoCachePath -Force -ErrorAction SilentlyContinue | ForEach-Object {
                try {
                    Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction Stop
                }
                catch {
                    $null = $_
                }
            }
            Write-LogLine -Level 'ACTION' -Message 'Cleared Delivery Optimization cache folder.'
        }
    }

    # 4. Recycle Bin
    if ($DiskPlan.RecycleBinBytes -gt 0) {
        try {
            Clear-RecycleBin -Force -ErrorAction Stop
            Write-LogLine -Level 'ACTION' -Message "Emptied Recycle Bin ($(Format-ByteSize -Bytes $DiskPlan.RecycleBinBytes))."
        }
        catch {
            Write-LogLine -Level 'WARN' -Message "Clear-RecycleBin failed: $($_.Exception.Message)"
        }
    }

    # 5. DISM /StartComponentCleanup (explicitly WITHOUT /ResetBase so updates stay uninstallable)
    if (-not $SkipDism) {
        Write-UiLine '  Running safe Windows component cleanup (DISM)... this may take a few minutes.' -Color Gray
        Write-LogLine -Level 'ACTION' -Message 'Running dism.exe /Online /Cleanup-Image /StartComponentCleanup (no /ResetBase)'
        try {
            $dismProc = Start-Process -FilePath 'dism.exe' -ArgumentList '/Online /Cleanup-Image /StartComponentCleanup' -Wait -PassThru -NoNewWindow
            Write-LogLine -Level 'INFO' -Message "DISM exited with code $($dismProc.ExitCode)."
        }
        catch {
            Write-LogLine -Level 'WARN' -Message "DISM failed: $($_.Exception.Message)"
        }
    }
    else {
        Write-LogLine -Level 'SKIP' -Message 'DISM skipped by -SkipDism switch.'
    }

    # 6. Windows Disk Cleanup (cleanmgr) on safe categories only (DownloadsFolder forced to 0)
    if ($DiskPlan.HasCleanMgr) {
        $vcRoot = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\VolumeCaches'
        $flagName = ('StateFlags{0:D4}' -f $script:CleanMgrStateNumber)
        if (Test-Path -LiteralPath $vcRoot) {
            foreach ($cat in $script:SafeCleanMgrCategories) {
                $catKey = Join-Path -Path $vcRoot -ChildPath $cat
                if (Test-Path -LiteralPath $catKey) {
                    $prev = Get-RegistryValueInfo -KeyPath $catKey -Name $flagName
                    Add-BackupRecordOnce -Section $BackupState['RegistryValues'] -Key "$catKey|$flagName" -Value $prev
                    Set-RegistryValueExact -KeyPath $catKey -Name $flagName -Value 2 -Kind 'DWord'
                }
            }
            # Explicitly guarantee DownloadsFolder is NEVER selected by cleanmgr
            $dlKey = Join-Path -Path $vcRoot -ChildPath 'DownloadsFolder'
            if (Test-Path -LiteralPath $dlKey) {
                $prevDl = Get-RegistryValueInfo -KeyPath $dlKey -Name $flagName
                Add-BackupRecordOnce -Section $BackupState['RegistryValues'] -Key "$dlKey|$flagName" -Value $prevDl
                Set-RegistryValueExact -KeyPath $dlKey -Name $flagName -Value 0 -Kind 'DWord'
            }
            Save-BackupState -State $BackupState
            Write-UiLine '  Running Windows Disk Cleanup (safe system categories only)...' -Color Gray
            Write-LogLine -Level 'ACTION' -Message "Running cleanmgr.exe /sagerun:$($script:CleanMgrStateNumber)"
            try {
                $cmProc = Start-Process -FilePath $DiskPlan.CleanMgrPath -ArgumentList "/sagerun:$($script:CleanMgrStateNumber)" -PassThru -WindowStyle Hidden
                if ($cmProc.WaitForExit(180000)) {
                    Write-LogLine -Level 'INFO' -Message "cleanmgr exited with code $($cmProc.ExitCode)."
                }
                else {
                    Write-LogLine -Level 'WARN' -Message 'cleanmgr exceeded 180s timeout; stopping cleanmgr and continuing.'
                    try { $cmProc.Kill() } catch { $null = $_ }
                }
            }
            catch {
                Write-LogLine -Level 'WARN' -Message "cleanmgr failed: $($_.Exception.Message)"
            }
        }
    }
    else {
        Write-LogLine -Level 'SKIP' -Message 'cleanmgr.exe not installed on this Windows edition.'
    }

    $BackupState['DiskCleanupCompletedAt'] = (Get-Date).ToString('o')
    Save-BackupState -State $BackupState
}

function Invoke-BloatRemovalPass {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [psobject]$BloatPlan,
        [Parameter(Mandatory = $true)]
        [System.Collections.IDictionary]$BackupState
    )

    $total = $BloatPlan.Appx.Count + $BloatPlan.Provisioned.Count + $BloatPlan.Win32.Count
    if ($total -eq 0) {
        Write-LogLine -Level 'SKIP' -Message 'No allowlisted bloat apps to remove.'
        return
    }

    Write-UiLine "Removing $total allowlisted bloat app(s)..." -Color Cyan
    $removedList = New-Object System.Collections.Generic.List[string]
    foreach ($existing in @($BackupState['RemovedPackages'])) {
        if ($existing) { $removedList.Add([string]$existing) }
    }

    foreach ($pkg in $BloatPlan.Appx) {
        try {
            Remove-AppxPackage -Package $pkg.PackageFullName -ErrorAction Stop
            Write-LogLine -Level 'ACTION' -Message "Removed Store app: $($pkg.Name) ($($pkg.SizeText))"
            if (-not $removedList.Contains($pkg.Name)) { $removedList.Add($pkg.Name) }
        }
        catch {
            Write-LogLine -Level 'WARN' -Message "Could not remove Store app '$($pkg.Name)': $($_.Exception.Message)"
        }
    }

    foreach ($prov in $BloatPlan.Provisioned) {
        try {
            $null = Remove-AppxProvisionedPackage -Online -PackageName $prov.PackageName -ErrorAction Stop
            Write-LogLine -Level 'ACTION' -Message "Removed provisioned Store app: $($prov.DisplayName)"
            if (-not $removedList.Contains($prov.DisplayName)) { $removedList.Add($prov.DisplayName) }
        }
        catch {
            Write-LogLine -Level 'WARN' -Message "Could not remove provisioned app '$($prov.DisplayName)': $($_.Exception.Message)"
        }
    }

    foreach ($w in $BloatPlan.Win32) {
        try {
            Write-LogLine -Level 'ACTION' -Message "Uninstalling allowlisted desktop app: $($w.DisplayName)"
            $cmdStr = $w.UninstallString.Trim()
            if ($cmdStr -match '(?i)msiexec(\.exe)?') {
                $argsStr = ($cmdStr -replace '(?i)^.*?msiexec(\.exe)?\s*', '') -replace '(?i)/I', '/X'
                if ($argsStr -notmatch '(?i)/q') { $argsStr = "$argsStr /qn /norestart" }
                $null = Start-Process -FilePath 'msiexec.exe' -ArgumentList $argsStr -Wait -PassThru -NoNewWindow
            }
            else {
                $null = Start-Process -FilePath 'cmd.exe' -ArgumentList "/c $cmdStr" -Wait -PassThru -NoNewWindow
            }
            if (-not $removedList.Contains($w.DisplayName)) { $removedList.Add($w.DisplayName) }
        }
        catch {
            Write-LogLine -Level 'WARN' -Message "Could not uninstall desktop app '$($w.DisplayName)': $($_.Exception.Message)"
        }
    }

    $BackupState['RemovedPackages'] = $removedList.ToArray()
    Save-BackupState -State $BackupState
}

function Invoke-StartupDisablePass {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [psobject]$StartupPlan,
        [Parameter(Mandatory = $true)]
        [System.Collections.IDictionary]$BackupState
    )

    if ($StartupPlan.ToDisable.Count -eq 0) {
        Write-LogLine -Level 'SKIP' -Message 'No non-essential startup entries to disable.'
        return
    }

    Write-UiLine "Disabling $($StartupPlan.ToDisable.Count) non-essential startup item(s)..." -Color Cyan
    $disabledFolder = Join-Path -Path (Get-ZmanimDataDir) -ChildPath 'DisabledStartup'

    foreach ($item in $StartupPlan.ToDisable) {
        if ($item.Source -eq 'RegistryRun') {
            $prev = Get-RegistryValueInfo -KeyPath $item.KeyPath -Name $item.Name
            $backupKey = "$($item.KeyPath)|$($item.Name)"
            Add-BackupRecordOnce -Section $BackupState['StartupRun'] -Key $backupKey -Value $prev
            Remove-RegistryValueExact -KeyPath $item.KeyPath -Name $item.Name
            Write-LogLine -Level 'ACTION' -Message "Disabled Run startup entry: $($item.KeyPath)\$($item.Name) (was: $($item.Command))"
        }
        elseif ($item.Source -eq 'StartupFolder' -and (Test-Path -LiteralPath $item.Path)) {
            if (-not (Test-Path -LiteralPath $disabledFolder)) {
                New-Item -Path $disabledFolder -ItemType Directory -Force | Out-Null
            }
            $destPath = Join-Path -Path $disabledFolder -ChildPath $item.Name
            if (Test-Path -LiteralPath $destPath) {
                $stamp = (Get-Date).ToString('yyyyMMddHHmmss')
                $destPath = Join-Path -Path $disabledFolder -ChildPath "$stamp-$($item.Name)"
            }
            Add-BackupRecordOnce -Section $BackupState['StartupFiles'] -Key $item.Path -Value @{
                OriginalPath = $item.Path
                BackupPath   = $destPath
            }
            Move-Item -LiteralPath $item.Path -Destination $destPath -Force
            Write-LogLine -Level 'ACTION' -Message "Moved Startup shortcut '$($item.Path)' -> '$destPath'"
        }
    }
    Save-BackupState -State $BackupState
}

function Invoke-ServiceTuningPass {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [AllowEmptyCollection()]
        [array]$ServicePlan,
        [Parameter(Mandatory = $true)]
        [System.Collections.IDictionary]$BackupState
    )

    $pending = @($ServicePlan | Where-Object { $_.NeedsChange })
    if ($pending.Count -eq 0) {
        Write-LogLine -Level 'SKIP' -Message 'Target services already set to Manual or not installed.'
        return
    }

    Write-UiLine "Tuning $($pending.Count) background service(s) to Manual..." -Color Cyan
    foreach ($svcItem in $pending) {
        $svcKey = "HKLM:\SYSTEM\CurrentControlSet\Services\$($svcItem.Name)"
        $startInfo = Get-RegistryValueInfo -KeyPath $svcKey -Name 'Start'
        $delayedInfo = Get-RegistryValueInfo -KeyPath $svcKey -Name 'DelayedAutostart'
        $liveSvc = Get-Service -Name $svcItem.Name -ErrorAction SilentlyContinue
        $wasRunning = ($null -ne $liveSvc -and $liveSvc.Status -eq 'Running')

        Add-BackupRecordOnce -Section $BackupState['Services'] -Key $svcItem.Name -Value @{
            Name            = $svcItem.Name
            PreviousStart   = if ($startInfo.Existed) { [int]$startInfo.Value } else { 2 }
            HadDelayedAuto  = $delayedInfo.Existed
            DelayedAutoVal  = if ($delayedInfo.Existed) { [int]$delayedInfo.Value } else { $null }
            WasRunning      = $wasRunning
        }

        try {
            Set-Service -Name $svcItem.Name -StartupType Manual -ErrorAction Stop
            if ($wasRunning) {
                Stop-Service -Name $svcItem.Name -Force -ErrorAction SilentlyContinue
            }
            Write-LogLine -Level 'ACTION' -Message "Set service '$($svcItem.Name)' StartType: $($svcItem.CurrentStart) -> Manual (3), WasRunning=$wasRunning"
        }
        catch {
            Write-LogLine -Level 'WARN' -Message "Could not change service '$($svcItem.Name)': $($_.Exception.Message)"
        }
    }
    Save-BackupState -State $BackupState
}

function Invoke-RegistryTweaksPass {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [AllowEmptyCollection()]
        [array]$Tweaks,
        [Parameter(Mandatory = $true)]
        [AllowEmptyCollection()]
        [array]$PopupPolicies,
        [Parameter(Mandatory = $true)]
        [System.Collections.IDictionary]$BackupState
    )

    $pending = @($Tweaks | Where-Object { $_.NeedsChange })
    if ($pending.Count -gt 0) {
        Write-UiLine "Applying $($pending.Count) Windows performance & kiosk setting(s)..." -Color Cyan
        foreach ($t in $pending) {
            $bKey = "$($t.KeyPath)|$($t.Name)"
            Add-BackupRecordOnce -Section $BackupState['RegistryValues'] -Key $bKey -Value $t.Current
            try {
                Set-RegistryValueExact -KeyPath $t.KeyPath -Name $t.Name -Value $t.Value -Kind $t.Kind
                Write-LogLine -Level 'ACTION' -Message "Set $($t.KeyPath)\$($t.Name) = $($t.Value) ($($t.Kind)); previous Existed=$($t.Current.Existed) Value=$($t.Current.Value)"
            }
            catch {
                Write-LogLine -Level 'WARN' -Message "Failed setting $($t.KeyPath)\$($t.Name): $($_.Exception.Message)"
            }
        }
    }
    else {
        Write-LogLine -Level 'SKIP' -Message 'All Windows performance & kiosk registry settings already applied.'
    }

    if ($PopupPolicies.Count -gt 0) {
        Write-UiLine "Removing $($PopupPolicies.Count) pop-up blocking browser policy value(s)..." -Color Cyan
        foreach ($pp in $PopupPolicies) {
            $bKey = "$($pp.KeyPath)|$($pp.Name)"
            Add-BackupRecordOnce -Section $BackupState['RegistryValues'] -Key $bKey -Value $pp.Current
            try {
                Remove-RegistryValueExact -KeyPath $pp.KeyPath -Name $pp.Name
                Write-LogLine -Level 'ACTION' -Message "Removed pop-up blocking policy $($pp.KeyPath)\$($pp.Name) (was $($pp.Current.Value))"
            }
            catch {
                Write-LogLine -Level 'WARN' -Message "Failed removing $($pp.KeyPath)\$($pp.Name): $($_.Exception.Message)"
            }
        }
    }

    Save-BackupState -State $BackupState
}

function Invoke-PowerPass {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [psobject]$PowerPlan,
        [Parameter(Mandatory = $true)]
        [System.Collections.IDictionary]$BackupState
    )

    $pendingSettings = @($PowerPlan.Settings | Where-Object { $_.NeedsChange })
    if (-not $PowerPlan.NeedsSchemeSwitch -and -not $PowerPlan.NeedsDisableHib -and $pendingSettings.Count -eq 0) {
        Write-LogLine -Level 'SKIP' -Message 'Power plan and always-on settings already configured.'
        return
    }

    Write-UiLine 'Configuring always-on Balanced power settings...' -Color Cyan

    if ($PowerPlan.NeedsSchemeSwitch) {
        Add-BackupRecordOnce -Section $BackupState['Power'] -Key 'OriginalSchemeGuid' -Value $PowerPlan.ActiveScheme
        $null = Invoke-NativeCommand -FilePath 'powercfg.exe' -ArgumentList @('/setactive', $PowerPlan.TargetScheme)
        Write-LogLine -Level 'ACTION' -Message "Switched power plan: $($PowerPlan.ActiveScheme) -> $($PowerPlan.TargetScheme) (Balanced)"
    }

    if ($PowerPlan.NeedsDisableHib) {
        Add-BackupRecordOnce -Section $BackupState['Power'] -Key 'OriginalHibernateEnabled' -Value $true
        $hibRes = Invoke-NativeCommand -FilePath 'powercfg.exe' -ArgumentList @('/h', 'off')
        Write-LogLine -Level 'ACTION' -Message "Ran powercfg /h off (exit=$($hibRes.ExitCode)): $($hibRes.Output -join ' ')"
    }

    foreach ($ps in $pendingSettings) {
        $bKey = "Setting|$($PowerPlan.TargetScheme)|$($ps.SubGroup)|$($ps.Setting)|$($ps.Mode)"
        Add-BackupRecordOnce -Section $BackupState['Power'] -Key $bKey -Value @{
            SchemeGuid   = $PowerPlan.TargetScheme
            SubGroupGuid = $ps.SubGroup
            SettingGuid  = $ps.Setting
            Mode         = $ps.Mode
            Previous     = $ps.Current
        }
        $verb = if ($ps.Mode -eq 'AC') { '/setacvalueindex' } else { '/setdcvalueindex' }
        $setRes = Invoke-NativeCommand -FilePath 'powercfg.exe' -ArgumentList @($verb, $PowerPlan.TargetScheme, $ps.SubGroup, $ps.Setting, [string]$ps.Target)
        Write-LogLine -Level 'ACTION' -Message "Power $($ps.Label): $($ps.Current) -> $($ps.Target) (exit=$($setRes.ExitCode))"
    }

    $null = Invoke-NativeCommand -FilePath 'powercfg.exe' -ArgumentList @('/setactive', $PowerPlan.TargetScheme)
    Save-BackupState -State $BackupState
}

function Invoke-KioskInstallPass {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [psobject]$KioskPlan,
        [Parameter(Mandatory = $true)]
        [System.Collections.IDictionary]$BackupState
    )

    if (-not $KioskPlan.Browser.Found) {
        Write-UiLine ''
        Write-UiLine 'KIOSK SETUP SKIPPED: Neither Google Chrome nor new Microsoft Edge was found.' -Color Yellow
        Write-UiLine "Please install Google Chrome from $($script:ChromeDownloadUrl) and run this tool again." -Color Yellow
        Write-LogLine -Level 'WARN' -Message 'Skipped kiosk install: no Chromium browser found.'
        return
    }

    if (-not $KioskPlan.NeedsInstall) {
        Write-LogLine -Level 'SKIP' -Message 'Kiosk shortcut, watchdog task, and Pause/Resume shortcuts already installed.'
        return
    }

    Write-UiLine "Setting up kiosk mode with $($KioskPlan.Browser.BrowserName)..." -Color Cyan

    $dataDir = Get-ZmanimDataDir
    $localDir = Get-ZmanimLocalDir
    if (-not (Test-Path -LiteralPath $dataDir)) {
        New-Item -Path $dataDir -ItemType Directory -Force | Out-Null
    }
    if (-not (Test-Path -LiteralPath $localDir)) {
        New-Item -Path $localDir -ItemType Directory -Force | Out-Null
    }
    if (-not (Test-Path -LiteralPath $KioskPlan.Browser.ProfileDir)) {
        New-Item -Path $KioskPlan.Browser.ProfileDir -ItemType Directory -Force | Out-Null
    }

    # Copy watchdog and toggle scripts into %ProgramData%\ZmanimBoard\
    Copy-Item -LiteralPath (Join-Path -Path $scriptDir -ChildPath 'ZmanimWatchdog.ps1') -Destination $KioskPlan.WatchdogDest -Force
    Copy-Item -LiteralPath (Join-Path -Path $scriptDir -ChildPath 'ToggleKioskPause.ps1') -Destination $KioskPlan.ToggleDest -Force

    # Hidden VBS launcher prevents any console window flash every minute over the fullscreen board
    $vbsLines = @(
        'Option Explicit'
        'Dim sh, cmd'
        'Set sh = CreateObject("WScript.Shell")'
        ("cmd = ""powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File """"" + $KioskPlan.WatchdogDest + """""""")
        'sh.Run cmd, 0, False'
    )
    Set-Content -LiteralPath $KioskPlan.VbsDest -Value $vbsLines -Encoding ASCII

    # Write kiosk-config.json (read by watchdog; uses same profileDir so Spotify stays signed in)
    $configObj = [ordered]@{
        browserName = $KioskPlan.Browser.BrowserName
        browserExe  = $KioskPlan.Browser.BrowserExe
        browserPath = $KioskPlan.Browser.BrowserPath
        profileDir  = $KioskPlan.Browser.ProfileDir
        boardUrl    = $KioskPlan.Browser.BoardUrl
        arguments   = $KioskPlan.Browser.Arguments
    }
    Set-Content -LiteralPath $KioskPlan.ConfigPath -Value (ConvertTo-Json -InputObject $configObj -Depth 5) -Encoding UTF8

    # Startup shortcut using exact flags from CLAUDE.md "Tablet launch flags"
    New-DesktopShortcut `
        -ShortcutPath $KioskPlan.BoardShortcutPath `
        -TargetPath $KioskPlan.Browser.BrowserPath `
        -Arguments $KioskPlan.Browser.Arguments `
        -Description 'Aish Kodesh Zmanim Board (Full Screen)'

    # Desktop Pause / Resume Kiosk shortcuts (no admin rights needed)
    $psExe = Join-Path -Path $env:SystemRoot -ChildPath 'System32\WindowsPowerShell\v1.0\powershell.exe'
    New-DesktopShortcut `
        -ShortcutPath $KioskPlan.PauseShortcutPath `
        -TargetPath $psExe `
        -Arguments "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$($KioskPlan.ToggleDest)`" -Action Pause" `
        -Description 'Pause Zmanim Board auto-reopen so you can change Windows settings' `
        -IconLocation "$env:SystemRoot\System32\shell32.dll,109" `
        -WindowStyle 7

    New-DesktopShortcut `
        -ShortcutPath $KioskPlan.ResumeShortcutPath `
        -TargetPath $psExe `
        -Arguments "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$($KioskPlan.ToggleDest)`" -Action Resume" `
        -Description 'Resume Zmanim Board auto-reopen' `
        -IconLocation "$env:SystemRoot\System32\shell32.dll,137" `
        -WindowStyle 7

    # Register 1-minute watchdog Scheduled Task (runs hidden under current user, interactive session)
    try {
        $wscriptExe = Join-Path -Path $env:SystemRoot -ChildPath 'System32\wscript.exe'
        $taskAction = New-ScheduledTaskAction -Execute $wscriptExe -Argument "//B //Nologo `"$($KioskPlan.VbsDest)`""
        $trigLogon = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
        try {
            $trigRepeat = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1) -ErrorAction Stop
        }
        catch {
            $trigRepeat = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1) -RepetitionDuration (New-TimeSpan -Days 3650)
        }
        $taskSettings = New-ScheduledTaskSettingsSet `
            -AllowStartIfOnBatteries `
            -DontStopIfGoingOnBatteries `
            -MultipleInstances IgnoreNew `
            -ExecutionTimeLimit (New-TimeSpan -Minutes 1) `
            -StartWhenAvailable
        $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited

        $null = Register-ScheduledTask `
            -TaskName $script:TaskName `
            -Action $taskAction `
            -Trigger @($trigLogon, $trigRepeat) `
            -Settings $taskSettings `
            -Principal $principal `
            -Description 'Reopens Aish Kodesh Zmanim Board if all kiosk windows are closed (never disturbs Spotify).' `
            -Force
        Write-LogLine -Level 'ACTION' -Message "Registered Scheduled Task '$($script:TaskName)' (every 1 minute + at logon)."
    }
    catch {
        Write-LogLine -Level 'WARN' -Message "Could not register Scheduled Task '$($script:TaskName)': $($_.Exception.Message)"
    }

    Add-BackupRecordOnce -Section $BackupState['KioskArtifacts'] -Key 'Installed' -Value @{
        TaskName           = $script:TaskName
        BoardShortcutPath  = $KioskPlan.BoardShortcutPath
        PauseShortcutPath  = $KioskPlan.PauseShortcutPath
        ResumeShortcutPath = $KioskPlan.ResumeShortcutPath
        ConfigPath         = $KioskPlan.ConfigPath
        WatchdogDest       = $KioskPlan.WatchdogDest
        VbsDest            = $KioskPlan.VbsDest
        ToggleDest         = $KioskPlan.ToggleDest
        PauseFlagPath      = (Join-Path -Path $localDir -ChildPath 'kiosk-paused.flag')
    }
    Save-BackupState -State $BackupState
    Write-LogLine -Level 'ACTION' -Message "Installed kiosk startup shortcut, watchdog, and Pause/Resume Desktop shortcuts."
}

function Invoke-AutoLogonPass {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [psobject]$KioskPlan,
        [Parameter(Mandatory = $true)]
        [System.Collections.IDictionary]$BackupState,
        [switch]$SkipAutoLogon
    )

    if (-not $KioskPlan.Browser.Found) {
        return
    }
    if ($SkipAutoLogon) {
        Write-LogLine -Level 'SKIP' -Message 'Auto Sign-In skipped by -SkipAutoLogon switch.'
        return
    }
    if ($KioskPlan.AccountHasNoPassword) {
        Write-UiLine ''
        Write-UiLine 'Auto Sign-In: Your Windows account has no password set.' -Color Yellow
        Write-UiLine '  Windows 10 usually signs in automatically without a password.' -Color Yellow
        Write-UiLine '  If the tablet pauses at a Sign-In button on boot, set a password in' -Color Yellow
        Write-UiLine '  Settings -> Accounts -> Sign-in options and re-run this tool.' -Color Yellow
        Write-LogLine -Level 'SKIP' -Message 'Auto Sign-In skipped: current Windows account has no password.'
        return
    }
    if ($KioskPlan.AutoLogonAlreadySet) {
        Write-LogLine -Level 'SKIP' -Message "Auto Sign-In is already enabled for '$($env:USERNAME)'."
        return
    }

    $isRedirected = $false
    try {
        $isRedirected = [Console]::IsInputRedirected
    }
    catch {
        $isRedirected = $true
    }
    if ($isRedirected) {
        Write-LogLine -Level 'SKIP' -Message 'Auto Sign-In requires interactive hidden password entry (skipped in non-interactive run).'
        return
    }

    Write-UiLine ''
    Write-UiLine '--- OPTIONAL: AUTOMATIC WINDOWS SIGN-IN ---' -Color Cyan
    Write-UiLine "Account: $env:USERDOMAIN\$env:USERNAME"
    Write-UiLine 'This lets the tablet restart and open the Zmanim Board without asking for a password.'
    Write-UiLine 'Your password is saved encrypted inside Windows (LSA secret), never in plain text.'
    Write-UiLine 'Tradeoff: anyone who turns on the tablet gets into this Windows account without a password.' -Color Yellow
    $ans = Read-Host -Prompt 'Enable automatic sign-in now? Type Y for Yes, or N to skip'
    if ($ans.Trim() -ine 'Y') {
        Write-UiLine '  Skipped automatic sign-in.' -Color Gray
        Write-LogLine -Level 'SKIP' -Message 'User chose to skip Auto Sign-In.'
        return
    }

    $loginUser = $env:USERNAME
    $loginDomain = $env:USERDOMAIN
    $upn = $null
    try {
        $upnRes = Invoke-NativeCommand -FilePath 'whoami.exe' -ArgumentList @('/upn')
        $upnStr = ($upnRes.Output -join '').Trim()
        if ($upnRes.ExitCode -eq 0 -and $upnStr -match '@') {
            $upn = $upnStr
        }
    }
    catch {
        $null = $_
    }

    while ($true) {
        $sec = Read-Host -AsSecureString -Prompt 'Enter your Windows password (hidden; press Enter empty to skip)'
        if ($null -eq $sec -or $sec.Length -eq 0) {
            Write-UiLine '  Skipped automatic sign-in.' -Color Gray
            Write-LogLine -Level 'SKIP' -Message 'User pressed Enter without password; skipped Auto Sign-In.'
            return
        }

        $verified = Test-SecureCredential -UserName $loginUser -Domain '.' -Secret $sec
        if (-not $verified -and $upn) {
            $verified = Test-SecureCredential -UserName $upn -Domain '' -Secret $sec
            if ($verified) {
                $loginUser = $upn
                $loginDomain = ''
            }
        }

        if (-not $verified) {
            Write-UiLine '  Windows could not verify that password locally (normal for some Microsoft accounts, or a typo).' -Color Yellow
            $retry = Read-Host -Prompt 'Type R to re-type, Y to save it anyway, or N to skip'
            if ($retry.Trim() -ieq 'R') {
                continue
            }
            if ($retry.Trim() -ine 'Y') {
                Write-UiLine '  Skipped automatic sign-in.' -Color Gray
                Write-LogLine -Level 'SKIP' -Message 'User skipped Auto Sign-In after verification mismatch.'
                return
            }
        }

        $winlogonKey = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon'
        $prevAuto = Get-RegistryValueInfo -KeyPath $winlogonKey -Name 'AutoAdminLogon'
        $prevUser = Get-RegistryValueInfo -KeyPath $winlogonKey -Name 'DefaultUserName'
        $prevDom = Get-RegistryValueInfo -KeyPath $winlogonKey -Name 'DefaultDomainName'
        $prevCount = Get-RegistryValueInfo -KeyPath $winlogonKey -Name 'AutoLogonCount'
        $prevPlain = Get-RegistryValueInfo -KeyPath $winlogonKey -Name 'DefaultPassword'

        Add-BackupRecordOnce -Section $BackupState['AutoLogon'] -Key 'Previous' -Value @{
            AutoAdminLogon    = $prevAuto
            DefaultUserName   = $prevUser
            DefaultDomainName = $prevDom
            AutoLogonCount    = $prevCount
            UsedLsaSecret     = $true
            HadPlainPassword  = $prevPlain.Existed
        }

        $lsaErr = Set-AutoLogonLsaSecret -Secret $sec
        if ($lsaErr -ne 0) {
            Write-UiLine "  Could not save encrypted Windows LSA secret (error $lsaErr). Auto Sign-In was not changed." -Color Red
            Write-LogLine -Level 'ERROR' -Message "LsaStorePrivateData failed with Win32 error $lsaErr."
            return
        }

        # Ensure plaintext DefaultPassword is never stored in the registry
        if ($prevPlain.Existed) {
            Remove-RegistryValueExact -KeyPath $winlogonKey -Name 'DefaultPassword'
        }
        if ($prevCount.Existed) {
            Remove-RegistryValueExact -KeyPath $winlogonKey -Name 'AutoLogonCount'
        }
        Set-RegistryValueExact -KeyPath $winlogonKey -Name 'AutoAdminLogon' -Value '1' -Kind 'String'
        Set-RegistryValueExact -KeyPath $winlogonKey -Name 'DefaultUserName' -Value $loginUser -Kind 'String'
        Set-RegistryValueExact -KeyPath $winlogonKey -Name 'DefaultDomainName' -Value $loginDomain -Kind 'String'
        Save-BackupState -State $BackupState

        Write-UiLine "  Automatic sign-in enabled for '$loginUser' (stored encrypted in LSA secret)." -Color Green
        Write-LogLine -Level 'ACTION' -Message "Configured LSA-secret AutoAdminLogon for '$loginUser'."
        return
    }
}

# --- Main Entrypoint ----------------------------------------------------------

$exitCode = 0
try {
    if (-not (Test-IsAdministrator)) {
        Write-UiLine 'ERROR: This tool needs Administrator permission.' -Color Red
        Write-UiLine 'Please double-click "Start Tablet Setup.bat" and click Yes on the Windows popup.' -Color Yellow
        $exitCode = 1
        return
    }

    $desktop = Get-UserDesktopPath
    $dateStamp = (Get-Date).ToString('yyyy-MM-dd')
    $reportPath = Join-Path -Path $desktop -ChildPath "Zmanim Tablet Setup Report $dateStamp.txt"
    $logPath = Join-Path -Path $desktop -ChildPath "Zmanim Tablet Setup Log $dateStamp.txt"

    Write-UiLine '====================================================================' -Color Cyan
    Write-UiLine '  AISH KODESH ZMANIM BOARD - TABLET SETUP' -Color Cyan
    Write-UiLine '====================================================================' -Color Cyan
    Write-UiLine 'Pass 1: Scanning your tablet (making NO changes)...' -Color Cyan

    $plan = Get-SetupPlan
    Write-PlanReport -Plan $plan -ReportPath $reportPath

    Write-UiLine ''
    Write-UiLine "Report saved to your Desktop:" -Color Green
    Write-UiLine "  $reportPath" -Color Green
    Write-UiLine ''
    Write-UiLine "Summary of what Pass 2 will do:"
    Write-UiLine "  - Pending changes found:   $($plan.TotalPendingChanges)"
    Write-UiLine "  - Expected space to free:  ~$(Format-ByteSize -Bytes $plan.ExpectedFreeBytes) (plus DISM/Disk Cleanup)"
    Write-UiLine "  - Allowlisted bloat apps:  $($plan.Bloat.Appx.Count + $plan.Bloat.Provisioned.Count + $plan.Bloat.Win32.Count)"
    Write-UiLine "  - Startup apps to disable: $($plan.Startup.ToDisable.Count) (keeping $($plan.Startup.ToKeep.Count) security/hardware items)"
    Write-UiLine "  - Downloads > 100 MB:      $($plan.LargeDownloads.Count) listed in report (NEVER deleted)"
    if ($plan.Browser.Found) {
        Write-UiLine "  - Kiosk browser:           $($plan.Browser.BrowserName)"
    }
    else {
        Write-UiLine "  - Kiosk browser:           NOT FOUND - install Chrome from $($script:ChromeDownloadUrl)" -Color Yellow
    }
    Write-UiLine ''
    Write-UiLine 'Safety: A System Restore point is created before any change, and' -Color Gray
    Write-UiLine '"Undo Tablet Setup.bat" restores all settings (uninstalled apps' -Color Gray
    Write-UiLine 'cannot be brought back by Undo; use the Restore Point for those).' -Color Gray

    if ($ReportOnly) {
        Write-UiLine ''
        Write-UiLine 'Report-only mode finished. No changes were made.' -Color Green
        return
    }

    if ($plan.TotalPendingChanges -eq 0 -and ($plan.Kiosk.AutoLogonAlreadySet -or $plan.Kiosk.AccountHasNoPassword -or $SkipAutoLogon -or -not $plan.Browser.Found)) {
        Write-UiLine ''
        Write-UiLine 'Everything is already set up! Nothing left to change.' -Color Green
        return
    }

    Write-UiLine ''
    $confirm = Read-Host -Prompt 'Read the Desktop report first. Type Y and press Enter to apply (anything else exits with no changes)'
    if ($null -eq $confirm -or $confirm.Trim() -ine 'Y') {
        Write-UiLine ''
        Write-UiLine 'Exited without making any changes.' -Color Yellow
        return
    }

    # --- Pass 2: Apply ---
    Initialize-LogFile -Path $logPath
    Write-LogLine -Level 'INFO' -Message "User confirmed Pass 2 (Y). Total pending changes: $($plan.TotalPendingChanges)"

    if ($plan.TotalPendingChanges -eq 0) {
        Write-UiLine ''
        Write-UiLine 'All system, cleanup, power, and kiosk items are already configured.' -Color Green
        Write-LogLine -Level 'SKIP' -Message 'Zero pending system changes on this run.'
        $backupState = Get-BackupState
        Invoke-AutoLogonPass -KioskPlan $plan.Kiosk -BackupState $backupState -SkipAutoLogon:$SkipAutoLogon
        return
    }

    Write-UiLine ''
    Write-UiLine 'Pass 2: Applying changes...' -Color Cyan

    New-SafetyRestorePoint
    $backupState = Get-BackupState

    Invoke-DiskCleanupPass -DiskPlan $plan.Disk -BackupState $backupState -SkipDism:$SkipDism
    Invoke-BloatRemovalPass -BloatPlan $plan.Bloat -BackupState $backupState
    Invoke-StartupDisablePass -StartupPlan $plan.Startup -BackupState $backupState
    Invoke-ServiceTuningPass -ServicePlan $plan.Services -BackupState $backupState
    Invoke-RegistryTweaksPass -Tweaks $plan.RegistryTweaks -PopupPolicies $plan.PopupPolicies -BackupState $backupState
    Invoke-PowerPass -PowerPlan $plan.Power -BackupState $backupState
    Invoke-KioskInstallPass -KioskPlan $plan.Kiosk -BackupState $backupState
    Invoke-AutoLogonPass -KioskPlan $plan.Kiosk -BackupState $backupState -SkipAutoLogon:$SkipAutoLogon

    Write-LogLine -Level 'INFO' -Message 'Pass 2 completed successfully.'
    Write-UiLine ''
    Write-UiLine '====================================================================' -Color Green
    Write-UiLine '  SETUP COMPLETE!' -Color Green
    Write-UiLine '====================================================================' -Color Green
    Write-UiLine "Log saved to your Desktop: $logPath"
    Write-UiLine 'Next step: RESTART the tablet so all changes take effect and the' -Color Cyan
    Write-UiLine 'Aish Kodesh Zmanim Board opens automatically full screen.' -Color Cyan
}
catch {
    Write-UiLine "ERROR: $($_.Exception.Message)" -Color Red
    Write-LogLine -Level 'ERROR' -Message "Unhandled error: $($_.Exception.ToString())"
    $exitCode = 1
}
finally {
    Wait-ForExitPrompt -NoPause:$NoPause
}

exit $exitCode
