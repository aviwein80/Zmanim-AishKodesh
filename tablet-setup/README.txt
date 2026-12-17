====================================================================
  AISH KODESH ZMANIM BOARD - WINDOWS TABLET SETUP GUIDE
====================================================================

This tool cleans up your Windows 10 tablet and sets it up as a
dedicated, always-on, full-screen wall display for the Aish Kodesh
Zmanim Board:

    https://aviwein80.github.io/Zmanim-AishKodesh/

You do NOT need to type any commands. Everything runs by double-clicking
one file.


--------------------------------------------------------------------
STEP-BY-STEP INSTRUCTIONS
--------------------------------------------------------------------

1. DOWNLOAD
   Download tablet-setup.zip to your tablet (for example into your
   Downloads folder or Desktop).

2. UNZIP
   Right-click "tablet-setup.zip" and choose "Extract All...", then
   click "Extract".
   (Important: Do NOT run the file from inside the zip preview.
   Open the newly extracted folder first.)

3. DOUBLE-CLICK
   Inside the extracted folder, double-click:

       Start Tablet Setup.bat

   When Windows asks "Do you want to allow this app to make changes
   to your device?", click YES.

4. READ THE REPORT (PASS 1 - NO CHANGES YET)
   The tool first scans your tablet and makes NO changes.
   It saves a plain-English report on your Desktop named:

       Zmanim Tablet Setup Report <today's date>.txt

   Open that report on your Desktop to see:
   - Every setting it plans to change and why
   - Startup apps it found (and which hardware/security apps it keeps)
   - Preinstalled bloat apps it found from its safe allowlist
   - How much disk space it expects to free
   - Any large personal files in Downloads (> 100 MB), listed for
     your review (personal files are NEVER deleted)

5. TYPE Y TO APPLY (PASS 2)
   Go back to the setup window.
   - To apply the changes, type Y and press Enter.
   - To cancel without changing anything, type N (or just press Enter).

   Before changing anything, the tool creates a Windows System Restore
   point called "Before Zmanim Tablet Setup" and logs every change to:

       Desktop\Zmanim Tablet Setup Log <today's date>.txt

   If asked about Automatic Windows Sign-In, enter your Windows
   password (the letters stay hidden while you type) or press Enter
   to skip.

6. RESTART
   When setup says "SETUP COMPLETE!", restart the tablet.
   After restarting, Windows should sign in and open the Aish Kodesh
   Zmanim Board full screen by itself.


--------------------------------------------------------------------
BROWSER REQUIREMENT
--------------------------------------------------------------------
The board needs Google Chrome or the newer Microsoft Edge (Chromium).
If your tablet only has the very old Windows 10 Edge browser, the
tool will pause the kiosk part and show this download link:

    https://www.google.com/chrome/

Install Chrome first, then double-click "Start Tablet Setup.bat" again.


--------------------------------------------------------------------
PAUSE / RESUME KIOSK (WHEN YOU WANT TO CHANGE SETTINGS)
--------------------------------------------------------------------
A tiny background check (watchdog) checks once a minute and reopens
the Zmanim Board if it was closed.

To change Windows settings without the board reopening:
  1. Double-click "Pause Kiosk" on your Desktop.
  2. Close the board (Alt+F4) and do what you need in Windows.
  3. When finished, double-click "Resume Kiosk" on your Desktop.

Spotify side window:
  When you tap the Spotify button on the board, Spotify opens on the
  right side in the same dedicated browser profile (so your Spotify
  login stays signed in after restarts). The watchdog will NEVER
  close, move, minimize, or cover your Spotify window.


--------------------------------------------------------------------
HOW TO UNDO
--------------------------------------------------------------------
Double-click "Undo Tablet Setup.bat" (in this same unzipped folder)
and click YES on the Windows permission popup.

Undo restores all saved settings back to their previous values:
  - Services (Windows Search, SysMain)
  - Startup apps and OneDrive autostart
  - Power plan, sleep/screen timeouts, buttons, and Hibernate
  - Visual effects, notifications, tips, Cortana/search, Active Hours
  - Any removed Chrome/Edge pop-up blocking policy
  - Automatic sign-in settings
  - Removes the kiosk startup shortcut, watchdog task, and Desktop
    Pause/Resume shortcuts

IMPORTANT: Apps that were uninstalled during cleanup CANNOT be
brought back by Undo Tablet Setup.bat. If you ever want uninstalled
apps back, open Windows Start -> search "Create a restore point" ->
click "System Restore..." and pick "Before Zmanim Tablet Setup".


--------------------------------------------------------------------
GOOD TO KNOW (TRADEOFFS & HARDWARE NOTES)
--------------------------------------------------------------------
* Automatic Sign-In Tradeoff:
  Anyone who turns the tablet on gets into this Windows account
  without typing a password. Your password is stored encrypted inside
  Windows (LSA secret), never in plain text. If your account has no
  password, Windows 10 usually signs in automatically already; if it
  stops at a "Sign in" button, add a password in Settings -> Accounts
  -> Sign-in options and re-run setup.

* Why Balanced Power Plan (Not High Performance):
  Your Acer Aspire Switch 10 has a fanless Intel Atom x5-Z8300 CPU.
  "High performance" keeps the CPU speed high all the time, which
  adds heat and can cause thermal throttling with zero visible benefit
  for a mostly idle zmanim wall board. "Balanced" with sleep and
  screen-off disabled while plugged in runs cooler and smoother.
  On battery, the screen turns off after 5 minutes and sleeps after
  15 minutes so an unplugged tablet does not drain to zero.

* Battery Health (Always Plugged In):
  Keeping a tablet on the charger 24/7 ages the battery over time.
  The report checks whether Acer Care Center's battery charge limit
  is installed. The Acer Aspire Switch 10 SW3-016 has no known
  built-in charge-limit setting if Acer Care Center is not present;
  unplugging the tablet occasionally (for example, letting it run on
  battery for a couple of hours every week or two) helps battery life.

* Windows 10 Home Updates:
  Windows Defender, Firewall, and security updates are NEVER turned
  off. Active Hours are set to the widest window your Windows 10 build
  allows (typically 06:00 to midnight, 18 hours) so automatic restarts
  happen overnight. Windows 10 Home allows Active Hours (and pausing
  updates for a limited time on newer builds), but does not allow
  permanently disabling Windows Update.

* Optional Overnight Dimming (OFF by Default):
  Automatic overnight dimming is NOT turned on by default. If the
  screen is too bright at night, the board already switches to a dark
  night theme automatically after Tzeit. If you also want lower
  backlight brightness at night, you can either slide brightness down
  in Windows Action Center (swipe from right edge) or enable Windows
  Settings -> System -> Display -> Night light on a schedule.


--------------------------------------------------------------------
QUICK TEST CHECKLIST AFTER RESTART
--------------------------------------------------------------------
[ ] 1. Report check: Desktop has "Zmanim Tablet Setup Report <date>.txt"
       listing planned changes and any large Downloads (> 100 MB).
[ ] 2. Apply check: After typing Y, Desktop has "Zmanim Tablet Setup
       Log <date>.txt" and "Pause Kiosk" / "Resume Kiosk" shortcuts.
[ ] 3. Auto-open check: After restarting the tablet, does Windows sign
       in and open the Aish Kodesh Zmanim Board full screen by itself?
[ ] 4. Watchdog check: Press Alt+F4 to close the board. Wait up to
       1-2 minutes. Does the board reopen full screen automatically?
[ ] 5. Spotify side-window check: Tap the "Spotify" button on the
       board. Does Spotify open on the right with the slim board on
       the left? Tap "X Close Spotify" -- does the full board return?
[ ] 6. Spotify 2-minute check: Tap "Spotify" again and leave Spotify
       open for 2 full minutes. Does anything close, move, minimize,
       or cover Spotify? (Nothing should!)
[ ] 7. Pause & Resume check: Double-click "Pause Kiosk", close the
       board, wait 2 minutes (board stays closed). Double-click
       "Resume Kiosk" (board opens again).
[ ] 8. Undo check (only if you want to revert): Double-click
       "Undo Tablet Setup.bat" to restore all previous settings.
