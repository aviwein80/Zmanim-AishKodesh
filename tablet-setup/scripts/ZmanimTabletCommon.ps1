#requires -Version 5.1
<#
.SYNOPSIS
    Shared helpers, constants, allowlists, and backup/restore utilities for
    the Aish Kodesh Zmanim Board Windows tablet setup tool.
#>

Set-StrictMode -Version Latest

# --- Constants ----------------------------------------------------------------

$script:BoardUrl = 'https://aviwein80.github.io/Zmanim-AishKodesh/'
$script:ChromeDownloadUrl = 'https://www.google.com/chrome/'
$script:TaskName = 'ZmanimBoardWatchdog'
$script:BalancedPlanGuid = '381b4222-f694-41f0-9685-ff5bb260df2e'
$script:CleanMgrStateNumber = 64
$script:LargeDownloadThresholdBytes = 100MB

# Power GUIDs (standard across Windows 10 and Windows Server)
$script:PowerGuid = @{
    SubVideo      = '7516b95f-f776-4464-8c53-06167f40cc99'
    VideoIdle     = '3c0bc021-c8a8-4e07-a973-6b14cbcb2b7e'
    SubSleep      = '238c9fa8-0aad-41ed-83f4-97be242c8f20'
    StandbyIdle   = '29f6c1db-86da-48c5-9f05-859ed2e7e5e8'
    HibernateIdle = '9d7815a6-7ee4-497e-8888-515a05f02364'
    SubButtons    = '4f971e89-eebd-4455-a8de-9e59040e7347'
    LidAction     = '5ca83367-6e45-459f-a27b-476b1d01c936'
    PowerButton   = '7648efa3-dd9c-4e3e-b566-50f929386280'
    SleepButton   = '96996bc0-ad50-47ec-923b-6f41874dd9eb'
    SubNone       = 'fea3413e-7e05-4911-9a71-700331f1c294'
    ConsoleLock   = '0e796bdb-100d-47d6-a2d5-f7d2daa51f51'
}

# Explicit allowlist of Microsoft Store (Appx) bloat packages safe to remove.
# NEVER includes browsers (Edge/Chrome), Microsoft Store, Calculator, Settings,
# or hardware/touch/rotation/dock utilities.
$script:BloatAppxAllowlist = @(
    # Games and Xbox overlays
    'king.com.CandyCrushSaga'
    'king.com.CandyCrushSodaSaga'
    'king.com.CandyCrushFriends'
    'king.com.BubbleWitch3Saga'
    'king.com.FarmHeroesSaga'
    'Microsoft.MicrosoftSolitaireCollection'
    'Microsoft.XboxApp'
    'Microsoft.XboxGameOverlay'
    'Microsoft.XboxGamingOverlay'
    'Microsoft.XboxSpeechToTextOverlay'
    'Microsoft.Xbox.TCUI'
    'Microsoft.GamingApp'
    'A278AB0D.MarchofEmpires'
    'A278AB0D.DisneyMagicKingdoms'
    '89006A2E.AutodeskSketchBook'
    'ThumbmunkeysLtd.PhototasticCollage'
    'Fitbit.FitbitCoach'
    '4DF9E0F8.Netflix'
    'PandoraMediaInc.29680B314EFC2'
    'Flipboard.Flipboard'
    'Duolingo-LearnLanguagesforFree'
    'TheNewYorkTimes.NYTCrossword'
    'Microsoft.NetworkSpeedTest'
    # Preinstalled Microsoft consumer bloat
    'Microsoft.BingNews'
    'Microsoft.BingWeather'
    'Microsoft.BingFinance'
    'Microsoft.BingSports'
    'Microsoft.GetHelp'
    'Microsoft.Getstarted'
    'Microsoft.ZuneMusic'
    'Microsoft.ZuneVideo'
    'Microsoft.People'
    'Microsoft.SkypeApp'
    'Microsoft.Messaging'
    'Microsoft.OneConnect'
    'Microsoft.Microsoft3DViewer'
    'Microsoft.Print3D'
    'Microsoft.MixedReality.Portal'
    'Microsoft.YourPhone'
    'Microsoft.Wallet'
    'Microsoft.549981C3F5F10'
    'Microsoft.Office.OneNote'
    'Microsoft.MicrosoftOfficeHub'
    'Microsoft.WindowsFeedbackHub'
    'Microsoft.WindowsMaps'
    'Microsoft.WindowsSoundRecorder'
    # Acer consumer extras (NOT hardware/touch/rotation/battery utilities)
    'AcerIncorporated.AcerCollection'
    'AcerIncorporated.AcerCollectionS'
    'AcerIncorporated.abDocs'
    'AcerIncorporated.abFiles'
    'AcerIncorporated.abMedia'
    'AcerIncorporated.abPhoto'
    'AcerIncorporated.AcerExplorer'
    'AcerIncorporated.UserExperienceImprovementProgram'
)

# Explicit allowlist of classic Win32 bloat DisplayNames (exact match).
# Never includes drivers, Acer Care Center, Acer Quick Access, Launch Manager, or ePower.
$script:BloatWin32Allowlist = @(
    'Acer Collection'
    'Acer abFiles'
    'Acer abPhoto'
    'Acer abDocs'
    'Acer abMedia'
    'Acer Portal'
    'WildTangent Games'
    'Candy Crush Saga'
)

# Startup entry patterns that MUST NEVER be disabled (security, audio, touch, rotation, dock, our board).
$script:ProtectedStartupPatterns = @(
    'SecurityHealth'
    'WindowsDefender'
    'MSASCui'
    'WinDefend'
    'RtkAud'
    'RTHDVCPL'
    'Realtek'
    'Waves'
    'Dolby'
    'Audio'
    'igfx'
    'Intel'
    'Goodix'
    'Elan'
    'ETDCtrl'
    'SynTP'
    'Touch'
    'Sensor'
    'Rotation'
    'HID'
    'QuickAccess'
    'AcerQuickAccess'
    'LaunchManager'
    'ePower'
    'CareCenter'
    'ACCStd'
    'Zmanim\s*Board'
)

# Safe cleanmgr VolumeCaches subkeys (DownloadsFolder is explicitly excluded / forced to 0;
# Update Cleanup is handled directly by DISM /StartComponentCleanup without /ResetBase)
$script:SafeCleanMgrCategories = @(
    'Active Setup Temp Folders'
    'Delivery Optimization Files'
    'Old ChkDsk Files'
    'Previous Installations'
    'Recycle Bin'
    'Setup Log Files'
    'System error memory dump files'
    'System error minidump files'
    'Temporary Files'
    'Temporary Setup Files'
    'Thumbnail Cache'
    'Upgrade Discarded Files'
    'Windows Error Reporting Files'
    'Windows Upgrade Log Files'
)

# Registry keys checked for pop-up blocking policies (DefaultPopupsSetting = 2)
$script:PopupPolicyKeys = @(
    'HKLM:\SOFTWARE\Policies\Google\Chrome'
    'HKCU:\SOFTWARE\Policies\Google\Chrome'
    'HKLM:\SOFTWARE\Policies\Microsoft\Edge'
    'HKCU:\SOFTWARE\Policies\Microsoft\Edge'
)

# --- Console & Logging Helpers ------------------------------------------------

$script:LogFilePath = $null

function Initialize-LogFile {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [string]$Path
    )
    $script:LogFilePath = $Path
    $parentDir = Split-Path -Path $Path -Parent
    if ($parentDir -and -not (Test-Path -LiteralPath $parentDir)) {
        New-Item -Path $parentDir -ItemType Directory -Force | Out-Null
    }
    $stamp = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
    Add-Content -LiteralPath $Path -Value ("=== Log session started $stamp ===") -Encoding UTF8
}

function Write-LogLine {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [string]$Message,
        [ValidateSet('INFO', 'ACTION', 'SKIP', 'WARN', 'ERROR')]
        [string]$Level = 'INFO'
    )
    if ($script:LogFilePath) {
        $stamp = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
        Add-Content -LiteralPath $script:LogFilePath -Value ("[$stamp] [$Level] $Message") -Encoding UTF8
    }
}

function Write-UiLine {
    [CmdletBinding()]
    param(
        [AllowEmptyString()]
        [string]$Message = '',
        [ValidateSet('Default', 'Cyan', 'Green', 'Yellow', 'Red', 'Gray')]
        [string]$Color = 'Default'
    )
    $useColor = ($Color -ne 'Default')
    if ($useColor) {
        try {
            if ([Console]::IsOutputRedirected) {
                $useColor = $false
            }
        }
        catch {
            $useColor = $false
        }
    }

    if ($useColor) {
        $prev = [Console]::ForegroundColor
        try {
            [Console]::ForegroundColor = [ConsoleColor]::$Color
            Write-Information -MessageData $Message -InformationAction Continue
        }
        finally {
            [Console]::ForegroundColor = $prev
        }
    }
    else {
        Write-Information -MessageData $Message -InformationAction Continue
    }
}

function Test-IsAdministrator {
    [CmdletBinding()]
    param()
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Get-UserDesktopPath {
    [CmdletBinding()]
    param()
    $desktop = [Environment]::GetFolderPath('Desktop')
    if (-not $desktop -or -not (Test-Path -LiteralPath $desktop)) {
        $desktop = Join-Path -Path $env:USERPROFILE -ChildPath 'Desktop'
    }
    if (-not (Test-Path -LiteralPath $desktop)) {
        New-Item -Path $desktop -ItemType Directory -Force | Out-Null
    }
    return $desktop
}

function Get-ZmanimDataDir {
    [CmdletBinding()]
    param()
    return (Join-Path -Path $env:ProgramData -ChildPath 'ZmanimBoard')
}

function Get-ZmanimLocalDir {
    [CmdletBinding()]
    param()
    return (Join-Path -Path $env:LOCALAPPDATA -ChildPath 'ZmanimBoard')
}

function Get-BackupStatePath {
    [CmdletBinding()]
    param()
    return (Join-Path -Path (Get-ZmanimDataDir) -ChildPath 'backup-state.json')
}

function Format-ByteSize {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [double]$Bytes
    )
    if ($Bytes -ge 1GB) {
        return ('{0:N2} GB' -f ($Bytes / 1GB))
    }
    if ($Bytes -ge 1MB) {
        return ('{0:N1} MB' -f ($Bytes / 1MB))
    }
    if ($Bytes -ge 1KB) {
        return ('{0:N0} KB' -f ($Bytes / 1KB))
    }
    return ('{0:N0} bytes' -f $Bytes)
}

function Measure-FolderByteSize {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [string]$Path
    )
    if (-not (Test-Path -LiteralPath $Path)) {
        return [int64]0
    }
    [int64]$total = 0
    try {
        $files = Get-ChildItem -LiteralPath $Path -File -Recurse -Force -ErrorAction SilentlyContinue
        foreach ($f in $files) {
            $total += $f.Length
        }
    }
    catch {
        Write-LogLine -Level 'WARN' -Message "Could not fully measure folder '$Path': $($_.Exception.Message)"
    }
    return $total
}

function Wait-ForExitPrompt {
    [CmdletBinding()]
    param(
        [switch]$NoPause
    )
    if ($NoPause) {
        return
    }
    $redirected = $false
    try {
        $redirected = [Console]::IsInputRedirected
    }
    catch {
        $redirected = $true
    }
    if (-not $redirected) {
        Write-UiLine ''
        $null = Read-Host -Prompt 'Press Enter to close this window'
    }
}

# --- Browser Detection & Launch Flags (from CLAUDE.md "Tablet launch flags") --

function Find-KioskBrowser {
    [CmdletBinding()]
    param()

    $chromeCandidates = @(
        (Join-Path -Path $env:ProgramFiles -ChildPath 'Google\Chrome\Application\chrome.exe')
        (Join-Path -Path ${env:ProgramFiles(x86)} -ChildPath 'Google\Chrome\Application\chrome.exe')
        (Join-Path -Path $env:LOCALAPPDATA -ChildPath 'Google\Chrome\Application\chrome.exe')
    ) | Where-Object { $_ -and (Test-Path -LiteralPath $_) }

    $edgeCandidates = @(
        (Join-Path -Path ${env:ProgramFiles(x86)} -ChildPath 'Microsoft\Edge\Application\msedge.exe')
        (Join-Path -Path $env:ProgramFiles -ChildPath 'Microsoft\Edge\Application\msedge.exe')
        (Join-Path -Path $env:LOCALAPPDATA -ChildPath 'Microsoft\Edge\Application\msedge.exe')
    ) | Where-Object { $_ -and (Test-Path -LiteralPath $_) }

    $chromePath = $chromeCandidates | Select-Object -First 1
    $edgePath = $edgeCandidates | Select-Object -First 1

    $selected = $null
    if ($chromePath) {
        $profileDir = Join-Path -Path (Get-ZmanimLocalDir) -ChildPath 'ChromeProfile'
        $selected = [PSCustomObject]@{
            Found         = $true
            BrowserName   = 'Google Chrome'
            BrowserExe    = 'chrome.exe'
            BrowserPath   = $chromePath
            ProfileDir    = $profileDir
            BoardUrl      = $script:BoardUrl
            # Exact flags from CLAUDE.md "Tablet launch flags" plus crash-bubble suppression
            # (never --kiosk, never --start-maximized, never --block-new-web-contents)
            Arguments     = "--app=$($script:BoardUrl) --start-fullscreen --user-data-dir=`"$profileDir`" --no-first-run --no-default-browser-check --disable-session-crashed-bubble"
            AlternatePath = $edgePath
        }
    }
    elseif ($edgePath) {
        $profileDir = Join-Path -Path (Get-ZmanimLocalDir) -ChildPath 'EdgeProfile'
        $selected = [PSCustomObject]@{
            Found         = $true
            BrowserName   = 'Microsoft Edge'
            BrowserExe    = 'msedge.exe'
            BrowserPath   = $edgePath
            ProfileDir    = $profileDir
            BoardUrl      = $script:BoardUrl
            # Exact flags from CLAUDE.md "Tablet launch flags" plus crash-bubble suppression
            # (never --kiosk, never --start-maximized, never --block-new-web-contents)
            Arguments     = "--app=$($script:BoardUrl) --start-fullscreen --user-data-dir=`"$profileDir`" --no-first-run --no-default-browser-check --disable-session-crashed-bubble"
            AlternatePath = $null
        }
    }
    else {
        $selected = [PSCustomObject]@{
            Found         = $false
            BrowserName   = $null
            BrowserExe    = $null
            BrowserPath   = $null
            ProfileDir    = $null
            BoardUrl      = $script:BoardUrl
            Arguments     = $null
            AlternatePath = $null
        }
    }

    return $selected
}

# --- Registry Helpers (exact type preservation for clean Undo) ----------------

function Resolve-RegistryHiveAndSubKey {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [string]$Path
    )
    if ($Path -match '^HKCU:\\(.*)$') {
        return [PSCustomObject]@{
            Hive   = [Microsoft.Win32.Registry]::CurrentUser
            SubKey = $Matches[1]
        }
    }
    if ($Path -match '^HKLM:\\(.*)$') {
        return [PSCustomObject]@{
            Hive   = [Microsoft.Win32.Registry]::LocalMachine
            SubKey = $Matches[1]
        }
    }
    throw "Unsupported registry path: $Path"
}

function Get-RegistryValueInfo {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [string]$KeyPath,
        [Parameter(Mandatory = $true)]
        [string]$Name
    )
    $parsed = Resolve-RegistryHiveAndSubKey -Path $KeyPath
    $regKey = $parsed.Hive.OpenSubKey($parsed.SubKey, $false)
    if ($null -eq $regKey) {
        return [PSCustomObject]@{
            KeyPath    = $KeyPath
            Name       = $Name
            KeyExisted = $false
            Existed    = $false
            Kind       = $null
            Value      = $null
        }
    }
    try {
        $names = $regKey.GetValueNames()
        if ($names -notcontains $Name) {
            return [PSCustomObject]@{
                KeyPath    = $KeyPath
                Name       = $Name
                KeyExisted = $true
                Existed    = $false
                Kind       = $null
                Value      = $null
            }
        }
        $kind = $regKey.GetValueKind($Name).ToString()
        $raw = $regKey.GetValue($Name, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
        $stored = $raw
        if ($kind -eq 'Binary' -and $null -ne $raw) {
            $stored = [Convert]::ToBase64String([byte[]]$raw)
        }
        return [PSCustomObject]@{
            KeyPath    = $KeyPath
            Name       = $Name
            KeyExisted = $true
            Existed    = $true
            Kind       = $kind
            Value      = $stored
        }
    }
    finally {
        $regKey.Dispose()
    }
}

function Test-RegistryValueMatch {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [psobject]$CurrentInfo,
        [Parameter(Mandatory = $true)]
        $DesiredValue,
        [Parameter(Mandatory = $true)]
        [string]$DesiredKind
    )
    if (-not $CurrentInfo.Existed) {
        return $false
    }
    if ($CurrentInfo.Kind -ne $DesiredKind) {
        return $false
    }
    if ($DesiredKind -eq 'DWord' -or $DesiredKind -eq 'QWord') {
        return ([int64]$CurrentInfo.Value -eq [int64]$DesiredValue)
    }
    return ([string]$CurrentInfo.Value -ceq [string]$DesiredValue)
}

function Set-RegistryValueExact {
    [CmdletBinding(SupportsShouldProcess = $true)]
    param(
        [Parameter(Mandatory = $true)]
        [string]$KeyPath,
        [Parameter(Mandatory = $true)]
        [string]$Name,
        [Parameter(Mandatory = $true)]
        $Value,
        [Parameter(Mandatory = $true)]
        [ValidateSet('DWord', 'QWord', 'String', 'ExpandString', 'Binary', 'MultiString')]
        [string]$Kind
    )
    if (-not $PSCmdlet.ShouldProcess("$KeyPath\$Name", "Set registry value ($Kind)")) {
        return
    }
    $parsed = Resolve-RegistryHiveAndSubKey -Path $KeyPath
    $regKey = $parsed.Hive.CreateSubKey($parsed.SubKey, $true)
    if ($null -eq $regKey) {
        throw "Failed to open or create registry key: $KeyPath"
    }
    try {
        $regKind = [Microsoft.Win32.RegistryValueKind]::$Kind
        $writeVal = $Value
        if ($Kind -eq 'DWord') {
            $writeVal = [int]$Value
        }
        elseif ($Kind -eq 'QWord') {
            $writeVal = [int64]$Value
        }
        elseif ($Kind -eq 'Binary' -and $Value -is [string]) {
            $writeVal = [Convert]::FromBase64String($Value)
        }
        elseif ($Kind -eq 'MultiString') {
            $writeVal = [string[]]@($Value)
        }
        else {
            $writeVal = [string]$Value
        }
        $regKey.SetValue($Name, $writeVal, $regKind)
    }
    finally {
        $regKey.Dispose()
    }
}

function Remove-RegistryValueExact {
    [CmdletBinding(SupportsShouldProcess = $true)]
    param(
        [Parameter(Mandatory = $true)]
        [string]$KeyPath,
        [Parameter(Mandatory = $true)]
        [string]$Name,
        [switch]$RemoveEmptyKey
    )
    if (-not $PSCmdlet.ShouldProcess("$KeyPath\$Name", 'Remove registry value')) {
        return
    }
    $parsed = Resolve-RegistryHiveAndSubKey -Path $KeyPath
    $regKey = $parsed.Hive.OpenSubKey($parsed.SubKey, $true)
    if ($null -eq $regKey) {
        return
    }
    $shouldDeleteKey = $false
    try {
        if ($regKey.GetValueNames() -contains $Name) {
            $regKey.DeleteValue($Name, $false)
        }
        if ($RemoveEmptyKey -and $regKey.ValueCount -eq 0 -and $regKey.SubKeyCount -eq 0) {
            $shouldDeleteKey = $true
        }
    }
    finally {
        $regKey.Dispose()
    }
    if ($shouldDeleteKey) {
        try {
            $parsed.Hive.DeleteSubKey($parsed.SubKey, $false)
        }
        catch {
            Write-LogLine -Level 'WARN' -Message "Could not remove empty key '$KeyPath': $($_.Exception.Message)"
        }
    }
}

# --- Power & Native Command Helpers -------------------------------------------

function Invoke-NativeCommand {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [string]$FilePath,
        [string[]]$ArgumentList = @()
    )
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $output = @(& $FilePath @ArgumentList 2>&1 | ForEach-Object { $_.ToString() })
        return [PSCustomObject]@{
            ExitCode = $LASTEXITCODE
            Output   = $output
        }
    }
    finally {
        $ErrorActionPreference = $prevEap
    }
}

function Get-ActivePowerSchemeGuid {
    [CmdletBinding()]
    param()
    $res = Invoke-NativeCommand -FilePath 'powercfg.exe' -ArgumentList @('/getactivescheme')
    $out = $res.Output -join ' '
    if ($out -match '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})') {
        return $Matches[1].ToLowerInvariant()
    }
    return $null
}

function Get-PowerSettingValue {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [string]$SchemeGuid,
        [Parameter(Mandatory = $true)]
        [string]$SubGroupGuid,
        [Parameter(Mandatory = $true)]
        [string]$SettingGuid
    )
    $res = Invoke-NativeCommand -FilePath 'powercfg.exe' -ArgumentList @('/q', $SchemeGuid, $SubGroupGuid, $SettingGuid)
    if ($res.ExitCode -ne 0 -or $res.Output.Count -eq 0) {
        return $null
    }
    $hexMatches = New-Object System.Collections.Generic.List[int]
    foreach ($line in $res.Output) {
        if ($line -match ':\s*0x([0-9a-fA-F]{8})\s*$') {
            $hexMatches.Add([Convert]::ToInt32($Matches[1], 16))
        }
    }
    if ($hexMatches.Count -lt 2) {
        return $null
    }
    # The last two 0xXXXXXXXX lines from powercfg /q are always AC index then DC index.
    $acVal = $hexMatches[$hexMatches.Count - 2]
    $dcVal = $hexMatches[$hexMatches.Count - 1]
    return [PSCustomObject]@{
        AC = $acVal
        DC = $dcVal
    }
}

function Get-HibernateEnabledState {
    [CmdletBinding()]
    param()
    $info = Get-RegistryValueInfo -KeyPath 'HKLM:\SYSTEM\CurrentControlSet\Control\Power' -Name 'HibernateEnabled'
    if ($info.Existed) {
        return ([int]$info.Value -ne 0)
    }
    return (Test-Path -LiteralPath 'C:\hiberfil.sys')
}

# --- LSA Secret & Credential Verification (Win32 advapi32.dll) ----------------

function Initialize-LsaHelperType {
    [CmdletBinding()]
    param()
    if ('ZmanimLsaHelper' -as [type]) {
        return
    }
    $code = @'
using System;
using System.Runtime.InteropServices;

public static class ZmanimLsaHelper
{
    [StructLayout(LayoutKind.Sequential)]
    private struct LSA_UNICODE_STRING
    {
        public ushort Length;
        public ushort MaximumLength;
        public IntPtr Buffer;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct LSA_OBJECT_ATTRIBUTES
    {
        public int Length;
        public IntPtr RootDirectory;
        public IntPtr ObjectName;
        public uint Attributes;
        public IntPtr SecurityDescriptor;
        public IntPtr SecurityQualityOfService;
    }

    private const uint POLICY_CREATE_SECRET = 0x00000020;

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern uint LsaOpenPolicy(
        IntPtr SystemName,
        ref LSA_OBJECT_ATTRIBUTES ObjectAttributes,
        uint DesiredAccess,
        out IntPtr PolicyHandle);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern uint LsaStorePrivateData(
        IntPtr PolicyHandle,
        ref LSA_UNICODE_STRING KeyName,
        IntPtr PrivateData);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern uint LsaClose(IntPtr ObjectHandle);

    [DllImport("advapi32.dll")]
    private static extern uint LsaNtStatusToWinError(uint Status);

    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool LogonUser(
        string lpszUsername,
        string lpszDomain,
        string lpszPassword,
        int dwLogonType,
        int dwLogonProvider,
        out IntPtr phToken);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr hObject);

    public static int TestLogon(string username, string domain, string secret)
    {
        IntPtr token = IntPtr.Zero;
        bool ok = LogonUser(username, domain, secret, 2, 0, out token);
        if (ok)
        {
            if (token != IntPtr.Zero)
            {
                CloseHandle(token);
            }
            return 0;
        }
        return Marshal.GetLastWin32Error();
    }

    public static uint SetDefaultSecret(string secretValue)
    {
        LSA_OBJECT_ATTRIBUTES objAttr = new LSA_OBJECT_ATTRIBUTES();
        objAttr.Length = Marshal.SizeOf(typeof(LSA_OBJECT_ATTRIBUTES));
        IntPtr policyHandle = IntPtr.Zero;

        uint status = LsaOpenPolicy(IntPtr.Zero, ref objAttr, POLICY_CREATE_SECRET, out policyHandle);
        if (status != 0)
        {
            return LsaNtStatusToWinError(status);
        }

        IntPtr keyBuf = IntPtr.Zero;
        IntPtr valBuf = IntPtr.Zero;
        IntPtr valStructPtr = IntPtr.Zero;
        try
        {
            string keyName = "DefaultPassword";
            keyBuf = Marshal.StringToHGlobalUni(keyName);
            LSA_UNICODE_STRING lsaKey = new LSA_UNICODE_STRING
            {
                Length = (ushort)(keyName.Length * 2),
                MaximumLength = (ushort)((keyName.Length + 1) * 2),
                Buffer = keyBuf
            };

            if (secretValue == null)
            {
                status = LsaStorePrivateData(policyHandle, ref lsaKey, IntPtr.Zero);
            }
            else
            {
                valBuf = Marshal.StringToHGlobalUni(secretValue);
                LSA_UNICODE_STRING lsaVal = new LSA_UNICODE_STRING
                {
                    Length = (ushort)(secretValue.Length * 2),
                    MaximumLength = (ushort)((secretValue.Length + 1) * 2),
                    Buffer = valBuf
                };
                valStructPtr = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(LSA_UNICODE_STRING)));
                Marshal.StructureToPtr(lsaVal, valStructPtr, false);
                status = LsaStorePrivateData(policyHandle, ref lsaKey, valStructPtr);
            }

            return status == 0 ? 0 : LsaNtStatusToWinError(status);
        }
        finally
        {
            if (valStructPtr != IntPtr.Zero)
            {
                Marshal.FreeHGlobal(valStructPtr);
            }
            if (valBuf != IntPtr.Zero)
            {
                if (secretValue != null)
                {
                    for (int i = 0; i < secretValue.Length * 2; i++)
                    {
                        Marshal.WriteByte(valBuf, i, 0);
                    }
                }
                Marshal.FreeHGlobal(valBuf);
            }
            if (keyBuf != IntPtr.Zero)
            {
                Marshal.FreeHGlobal(keyBuf);
            }
            if (policyHandle != IntPtr.Zero)
            {
                LsaClose(policyHandle);
            }
        }
    }
}
'@
    Add-Type -TypeDefinition $code -Language CSharp
}

function Test-CurrentAccountHasNoPassword {
    [CmdletBinding()]
    param()
    try {
        Initialize-LsaHelperType
        $err = [ZmanimLsaHelper]::TestLogon($env:USERNAME, '.', '')
        # 0 = blank logon succeeded; 1327 = ERROR_ACCOUNT_RESTRICTION (blank password exists but restricted)
        return ($err -eq 0 -or $err -eq 1327)
    }
    catch {
        Write-LogLine -Level 'WARN' -Message "Could not probe blank password status: $($_.Exception.Message)"
        return $false
    }
}

function Test-SecureCredential {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [string]$UserName,
        [Parameter(Mandatory = $true)]
        [string]$Domain,
        [Parameter(Mandatory = $true)]
        [System.Security.SecureString]$Secret
    )
    Initialize-LsaHelperType
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Secret)
    try {
        $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
        $err = [ZmanimLsaHelper]::TestLogon($UserName, $Domain, $plain)
        return ($err -eq 0)
    }
    finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    }
}

function Set-AutoLogonLsaSecret {
    [CmdletBinding(SupportsShouldProcess = $true)]
    param(
        [AllowNull()]
        [System.Security.SecureString]$Secret
    )
    if (-not $PSCmdlet.ShouldProcess('LSA Secret DefaultPassword', 'Update encrypted AutoLogon secret')) {
        return [uint32]0
    }
    Initialize-LsaHelperType
    if ($null -eq $Secret) {
        return [ZmanimLsaHelper]::SetDefaultSecret($null)
    }
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Secret)
    try {
        $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
        return [ZmanimLsaHelper]::SetDefaultSecret($plain)
    }
    finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    }
}

# --- Backup State Management (preserves original pre-setup values across reruns)

function New-EmptyBackupState {
    [CmdletBinding(SupportsShouldProcess = $true)]
    param()
    if (-not $PSCmdlet.ShouldProcess('BackupState', 'Create empty backup state object')) {
        return $null
    }
    return [ordered]@{
        SchemaVersion   = 1
        CreatedAt       = (Get-Date).ToString('o')
        UpdatedAt       = (Get-Date).ToString('o')
        ComputerName    = $env:COMPUTERNAME
        UserName        = $env:USERNAME
        RegistryValues  = @{}
        Services        = @{}
        StartupRun      = @{}
        StartupFiles    = @{}
        Power           = @{}
        AutoLogon       = @{}
        KioskArtifacts  = @{}
        RemovedPackages = @()
    }
}

function ConvertTo-HashtableDeep {
    [CmdletBinding()]
    param(
        [AllowNull()]
        $InputObject
    )
    if ($null -eq $InputObject) {
        return $null
    }
    if ($InputObject -is [System.Collections.IDictionary]) {
        $h = [ordered]@{}
        foreach ($k in $InputObject.Keys) {
            $h[$k] = ConvertTo-HashtableDeep -InputObject $InputObject[$k]
        }
        return $h
    }
    if ($InputObject -is [pscustomobject]) {
        $h = [ordered]@{}
        foreach ($prop in $InputObject.PSObject.Properties) {
            $h[$prop.Name] = ConvertTo-HashtableDeep -InputObject $prop.Value
        }
        return $h
    }
    if ($InputObject -is [System.Collections.IEnumerable] -and -not ($InputObject -is [string])) {
        $arr = New-Object System.Collections.Generic.List[object]
        foreach ($item in $InputObject) {
            $arr.Add((ConvertTo-HashtableDeep -InputObject $item))
        }
        return ,$arr.ToArray()
    }
    return $InputObject
}

function Get-BackupState {
    [CmdletBinding()]
    param()
    $path = Get-BackupStatePath
    if (-not (Test-Path -LiteralPath $path)) {
        return (New-EmptyBackupState)
    }
    $raw = Get-Content -LiteralPath $path -Raw -Encoding UTF8
    if (-not $raw -or -not $raw.Trim()) {
        return (New-EmptyBackupState)
    }
    $parsed = ConvertFrom-Json -InputObject $raw
    $state = ConvertTo-HashtableDeep -InputObject $parsed
    foreach ($section in @('RegistryValues', 'Services', 'StartupRun', 'StartupFiles', 'Power', 'AutoLogon', 'KioskArtifacts')) {
        if (-not $state.Contains($section) -or $null -eq $state[$section]) {
            $state[$section] = [ordered]@{}
        }
    }
    if (-not $state.Contains('RemovedPackages') -or $null -eq $state['RemovedPackages']) {
        $state['RemovedPackages'] = @()
    }
    return $state
}

function Save-BackupState {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [System.Collections.IDictionary]$State
    )
    $dir = Get-ZmanimDataDir
    if (-not (Test-Path -LiteralPath $dir)) {
        New-Item -Path $dir -ItemType Directory -Force | Out-Null
    }
    $State['UpdatedAt'] = (Get-Date).ToString('o')
    $json = ConvertTo-Json -InputObject $State -Depth 10
    $path = Get-BackupStatePath
    Set-Content -LiteralPath $path -Value $json -Encoding UTF8
}

function Add-BackupRecordOnce {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [System.Collections.IDictionary]$Section,
        [Parameter(Mandatory = $true)]
        [string]$Key,
        [Parameter(Mandatory = $true)]
        $Value
    )
    # Never overwrite an already-recorded pre-setup value so running setup twice
    # still allows Undo to return to the true original state.
    if (-not $Section.Contains($Key)) {
        $Section[$Key] = $Value
    }
}

# --- Shortcut Helper ----------------------------------------------------------

function New-DesktopShortcut {
    [CmdletBinding(SupportsShouldProcess = $true)]
    param(
        [Parameter(Mandatory = $true)]
        [string]$ShortcutPath,
        [Parameter(Mandatory = $true)]
        [string]$TargetPath,
        [string]$Arguments = '',
        [string]$WorkingDirectory = '',
        [string]$Description = '',
        [string]$IconLocation = '',
        [int]$WindowStyle = 1
    )
    if (-not $PSCmdlet.ShouldProcess($ShortcutPath, 'Create Windows shortcut')) {
        return
    }
    $parent = Split-Path -Path $ShortcutPath -Parent
    if ($parent -and -not (Test-Path -LiteralPath $parent)) {
        New-Item -Path $parent -ItemType Directory -Force | Out-Null
    }
    $shell = New-Object -ComObject WScript.Shell
    $lnk = $shell.CreateShortcut($ShortcutPath)
    $lnk.TargetPath = $TargetPath
    $lnk.Arguments = $Arguments
    if ($WorkingDirectory) {
        $lnk.WorkingDirectory = $WorkingDirectory
    }
    if ($Description) {
        $lnk.Description = $Description
    }
    if ($IconLocation) {
        $lnk.IconLocation = $IconLocation
    }
    $lnk.WindowStyle = $WindowStyle
    $lnk.Save()
}

function Get-ShortcutInfo {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [string]$ShortcutPath
    )
    if (-not (Test-Path -LiteralPath $ShortcutPath)) {
        return $null
    }
    $shell = New-Object -ComObject WScript.Shell
    $lnk = $shell.CreateShortcut($ShortcutPath)
    return [PSCustomObject]@{
        TargetPath       = $lnk.TargetPath
        Arguments        = $lnk.Arguments
        WorkingDirectory = $lnk.WorkingDirectory
        Description      = $lnk.Description
    }
}

function Test-IsProtectedStartupEntry {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [string]$Name,
        [AllowEmptyString()]
        [string]$Command = ''
    )
    $combined = "$Name $Command"
    foreach ($pattern in $script:ProtectedStartupPatterns) {
        if ($combined -match $pattern) {
            return $true
        }
    }
    return $false
}

function Get-AcerBatteryLimitStatus {
    [CmdletBinding()]
    param()
    $installed = $false
    $limitEnabled = $null
    $details = 'Not detected'

    $uninstallPaths = @(
        'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'
        'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
    )
    foreach ($p in $uninstallPaths) {
        $match = Get-ItemProperty -Path $p -ErrorAction SilentlyContinue |
            Where-Object { $_.PSObject.Properties['DisplayName'] -and $_.DisplayName -like '*Acer Care Center*' } |
            Select-Object -First 1
        if ($match) {
            $installed = $true
            $details = "Installed ($($match.DisplayName))"
            break
        }
    }

    if (-not $installed) {
        $svc = Get-Service -Name 'ACCStd', 'ACCService' -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($svc) {
            $installed = $true
            $details = "Installed (service $($svc.Name) is $($svc.Status))"
        }
    }

    if ($installed) {
        $oemKeys = @(
            'HKLM:\SOFTWARE\OEM\AcerCareCenter'
            'HKLM:\SOFTWARE\WOW6432Node\OEM\AcerCareCenter'
            'HKLM:\SOFTWARE\Acer\CareCenter'
        )
        foreach ($k in $oemKeys) {
            if (Test-Path -LiteralPath $k) {
                $props = Get-ItemProperty -LiteralPath $k -ErrorAction SilentlyContinue
                foreach ($cand in @('BatteryChargeLimit', 'ChargeLimit', 'BatteryCalibrationLimit')) {
                    if ($props -and $props.PSObject.Properties[$cand]) {
                        $limitEnabled = ([int]$props.$cand -ne 0)
                        $details = "$details; $cand=$($props.$cand)"
                    }
                }
            }
        }
    }

    return [PSCustomObject]@{
        Installed    = $installed
        LimitEnabled = $limitEnabled
        Details      = $details
    }
}
