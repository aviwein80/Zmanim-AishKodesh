#requires -Version 5.1
<#
.SYNOPSIS
    Pauses or resumes the Zmanim Board kiosk watchdog from a Desktop shortcut.
    Does not require Administrator privileges and never closes Spotify or the board.
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('Pause', 'Resume')]
    [string]$Action,
    [switch]$Silent
)

Set-StrictMode -Version Latest

$localDir = Join-Path -Path $env:LOCALAPPDATA -ChildPath 'ZmanimBoard'
$pauseFlag = Join-Path -Path $localDir -ChildPath 'kiosk-paused.flag'
$watchdogScript = Join-Path -Path (Join-Path -Path $env:ProgramData -ChildPath 'ZmanimBoard') -ChildPath 'ZmanimWatchdog.ps1'

if (-not (Test-Path -LiteralPath $localDir)) {
    New-Item -Path $localDir -ItemType Directory -Force | Out-Null
}

function Show-StatusBox {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [string]$Title,
        [Parameter(Mandatory = $true)]
        [string]$Message,
        [switch]$SuppressPopup
    )
    if ($SuppressPopup) {
        return
    }
    try {
        $wshell = New-Object -ComObject WScript.Shell
        $null = $wshell.Popup($Message, 6, $Title, 64)
    }
    catch {
        Write-Information -MessageData "$Title - $Message" -InformationAction Continue
    }
}

if ($Action -eq 'Pause') {
    Set-Content -LiteralPath $pauseFlag -Value ("Paused at " + (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')) -Encoding UTF8
    Show-StatusBox `
        -Title 'Zmanim Kiosk Paused' `
        -Message "Automatic board reopen is PAUSED.`r`nYou can now close the board to change Windows settings.`r`n`r`nDouble-click 'Resume Kiosk' on the Desktop when you are done." `
        -SuppressPopup:$Silent
}
else {
    if (Test-Path -LiteralPath $pauseFlag) {
        Remove-Item -LiteralPath $pauseFlag -Force -ErrorAction SilentlyContinue
    }
    if (Test-Path -LiteralPath $watchdogScript) {
        & $watchdogScript
    }
    Show-StatusBox `
        -Title 'Zmanim Kiosk Resumed' `
        -Message "Automatic board reopen is ACTIVE again.`r`nIf the board was closed, it will open now." `
        -SuppressPopup:$Silent
}
