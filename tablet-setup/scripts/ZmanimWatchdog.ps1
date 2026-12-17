#requires -Version 5.1
<#
.SYNOPSIS
    Keeps the Aish Kodesh Zmanim Board running on the tablet without ever
    disturbing the Spotify side window or fighting with manual maintenance.

.DESCRIPTION
    - Exits immediately if kiosk-paused.flag exists (Pause Kiosk shortcut).
    - Finds processes of the configured kiosk browser whose command line uses
      the kiosk --user-data-dir profile folder.
    - Counts the browser as running if ANY visible top-level window belongs to
      a kiosk-profile process, INCLUDING the Spotify side popup window
      (aishkodesh-spotify) or an OAuth sign-in popup, whether normal or minimized.
    - Never closes, moves, minimizes, or restarts any existing window.
    - Only relaunches the board (using the exact same --user-data-dir so
      Spotify stays signed in) once ALL kiosk-profile windows are closed.
#>

[CmdletBinding()]
param(
    [string]$ConfigPath = (Join-Path -Path (Join-Path -Path $env:LOCALAPPDATA -ChildPath 'ZmanimBoard') -ChildPath 'kiosk-config.json'),
    [string]$PauseFlagPath = (Join-Path -Path (Join-Path -Path $env:LOCALAPPDATA -ChildPath 'ZmanimBoard') -ChildPath 'kiosk-paused.flag'),
    [int]$StartupGraceSeconds = 15,
    [switch]$WhatIfLaunch,
    [switch]$LoadFunctionsOnly
)

Set-StrictMode -Version Latest

function Initialize-WatchdogWindowHelper {
    [CmdletBinding()]
    param()
    if ('ZmanimWindowProbe' -as [type]) {
        return
    }
    $code = @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class ZmanimWindowProbe
{
    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT
    {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [DllImport("user32.dll")]
    private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

    [DllImport("user32.dll")]
    private static extern int GetWindowTextLength(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    // Read-only enumeration of visible top-level windows belonging to targetPids.
    // Includes minimized windows (IsIconic) so a minimized Spotify or board window
    // still counts as open and is never disturbed.
    public static int CountVisibleTopLevelWindows(int[] targetPids)
    {
        if (targetPids == null || targetPids.Length == 0)
        {
            return 0;
        }
        HashSet<uint> pidSet = new HashSet<uint>();
        foreach (int p in targetPids)
        {
            if (p > 0)
            {
                pidSet.Add((uint)p);
            }
        }
        int count = 0;
        EnumWindows(delegate(IntPtr hWnd, IntPtr lParam)
        {
            uint pid;
            GetWindowThreadProcessId(hWnd, out pid);
            if (!pidSet.Contains(pid))
            {
                return true;
            }
            if (!IsWindowVisible(hWnd))
            {
                return true;
            }
            bool minimized = IsIconic(hWnd);
            RECT rect;
            bool hasArea = false;
            if (GetWindowRect(hWnd, out rect))
            {
                int w = rect.Right - rect.Left;
                int h = rect.Bottom - rect.Top;
                hasArea = (w > 50 && h > 50);
            }
            if (!minimized && !hasArea)
            {
                return true;
            }
            StringBuilder cls = new StringBuilder(128);
            GetClassName(hWnd, cls, cls.Capacity);
            string className = cls.ToString();
            bool looksLikeBrowserWindow =
                className.StartsWith("Chrome_WidgetWin", StringComparison.OrdinalIgnoreCase) ||
                GetWindowTextLength(hWnd) > 0;
            if (looksLikeBrowserWindow)
            {
                count++;
            }
            return true;
        }, IntPtr.Zero);
        return count;
    }
}
'@
    Add-Type -TypeDefinition $code -Language CSharp
}

function ConvertTo-NormalizedProfilePath {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [string]$Path
    )
    return $Path.Trim().Trim('"').TrimEnd('\', '/').ToLowerInvariant()
}

function Test-CommandLineMatchesProfile {
    [CmdletBinding()]
    param(
        [AllowNull()]
        [string]$CommandLine,
        [Parameter(Mandatory = $true)]
        [string]$ProfileDir
    )
    if ([string]::IsNullOrWhiteSpace($CommandLine)) {
        return $false
    }
    $normProfile = ConvertTo-NormalizedProfilePath -Path $ProfileDir
    $normCmd = $CommandLine.ToLowerInvariant().Replace('/', '\')
    $normProfileBackslash = $normProfile.Replace('/', '\')

    # Match --user-data-dir="C:\...\Profile" or --user-data-dir=C:\...\Profile
    $quotedNeedle = "--user-data-dir=`"$normProfileBackslash`""
    $unquotedNeedle = "--user-data-dir=$normProfileBackslash"
    if ($normCmd.Contains($quotedNeedle)) {
        return $true
    }
    $idx = $normCmd.IndexOf($unquotedNeedle, [System.StringComparison]::Ordinal)
    if ($idx -ge 0) {
        $afterIdx = $idx + $unquotedNeedle.Length
        if ($afterIdx -ge $normCmd.Length) {
            return $true
        }
        $nextChar = $normCmd[$afterIdx]
        if ($nextChar -eq ' ' -or $nextChar -eq '"' -or $nextChar -eq '\') {
            return $true
        }
    }
    return $false
}

function Get-KioskProfileProcess {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [string]$BrowserExe,
        [Parameter(Mandatory = $true)]
        [string]$ProfileDir
    )
    $safeName = $BrowserExe.Replace("'", "''")
    $procs = Get-CimInstance -ClassName Win32_Process -Filter "Name = '$safeName'" -ErrorAction SilentlyContinue
    $matched = New-Object System.Collections.Generic.List[object]
    foreach ($p in $procs) {
        if (Test-CommandLineMatchesProfile -CommandLine $p.CommandLine -ProfileDir $ProfileDir) {
            $matched.Add($p)
        }
    }
    return ,$matched.ToArray()
}

function Get-WatchdogDecision {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [bool]$IsPaused,
        [Parameter(Mandatory = $true)]
        [int]$VisibleWindowCount,
        [Parameter(Mandatory = $true)]
        [bool]$HasRecentLaunch
    )
    if ($IsPaused) {
        return 'Paused'
    }
    if ($VisibleWindowCount -gt 0) {
        return 'Running'
    }
    if ($HasRecentLaunch) {
        return 'Starting'
    }
    return 'Relaunch'
}

function Invoke-ZmanimWatchdogCheck {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [string]$ConfigPath,
        [Parameter(Mandatory = $true)]
        [string]$PauseFlagPath,
        [int]$StartupGraceSeconds = 15,
        [switch]$WhatIfLaunch
    )

    if (Test-Path -LiteralPath $PauseFlagPath) {
        return [PSCustomObject]@{
            Decision           = 'Paused'
            VisibleWindowCount = 0
            MatchedPidCount    = 0
            Launched           = $false
        }
    }

    if (-not (Test-Path -LiteralPath $ConfigPath)) {
        return [PSCustomObject]@{
            Decision           = 'MissingConfig'
            VisibleWindowCount = 0
            MatchedPidCount    = 0
            Launched           = $false
        }
    }

    $config = Get-Content -LiteralPath $ConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if (-not $config.browserPath -or -not (Test-Path -LiteralPath $config.browserPath)) {
        return [PSCustomObject]@{
            Decision           = 'MissingBrowser'
            VisibleWindowCount = 0
            MatchedPidCount    = 0
            Launched           = $false
        }
    }

    $matchedProcs = @(Get-KioskProfileProcess -BrowserExe $config.browserExe -ProfileDir $config.profileDir)
    $pids = New-Object System.Collections.Generic.List[int]
    $hasRecentLaunch = $false
    $now = Get-Date

    foreach ($p in $matchedProcs) {
        $pids.Add([int]$p.ProcessId)
        if ($null -ne $p.CreationDate) {
            try {
                $ageSec = ($now - [datetime]$p.CreationDate).TotalSeconds
                if ($ageSec -ge -5 -and $ageSec -lt $StartupGraceSeconds) {
                    $hasRecentLaunch = $true
                }
            }
            catch {
                $null = $_
            }
        }
    }

    $visibleCount = 0
    if ($pids.Count -gt 0) {
        Initialize-WatchdogWindowHelper
        $visibleCount = [ZmanimWindowProbe]::CountVisibleTopLevelWindows($pids.ToArray())
    }

    $decision = Get-WatchdogDecision -IsPaused $false -VisibleWindowCount $visibleCount -HasRecentLaunch $hasRecentLaunch
    $launched = $false

    if ($decision -eq 'Relaunch' -and -not $WhatIfLaunch) {
        Start-Process -FilePath $config.browserPath -ArgumentList $config.arguments
        $launched = $true
    }

    return [PSCustomObject]@{
        Decision           = $decision
        VisibleWindowCount = $visibleCount
        MatchedPidCount    = $pids.Count
        Launched           = $launched
    }
}

if (-not $LoadFunctionsOnly) {
    $null = Invoke-ZmanimWatchdogCheck `
        -ConfigPath $ConfigPath `
        -PauseFlagPath $PauseFlagPath `
        -StartupGraceSeconds $StartupGraceSeconds `
        -WhatIfLaunch:$WhatIfLaunch
}
