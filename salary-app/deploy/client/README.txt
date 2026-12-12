HRMS - installing on this PC
============================

Everything it needs is in this folder. Nothing is downloaded while it
installs and nothing on this PC reaches the internet for updates: Node is
inside (node\node.exe), so any Node already on this PC is left alone.
Your data stays on this PC, in this office.


INSTALLING
----------

1. Extract this zip somewhere permanent, e.g.  C:\HRMS
   (not the Downloads folder - it runs from where you put it).

2. Right-click INSTALL.ps1 -> "Run with PowerShell".
   It asks for Administrator by itself.

3. At the end it prints an OFFICE PASSWORD. Write it down. It is the
   emergency key; day to day everybody signs in with their own login.

4. Open it on this PC:          http://localhost:3002
   From other PCs in the office: the address INSTALL.ps1 printed,
   e.g. http://OFFICE-PC:3002
   (If port 3002 was already taken it picks the next free one and says so.)

5. The first screen asks you to make the first admin login, then walks
   through the company, the working day and the first month.


THE LICENCE
-----------

A new install runs a 30-day trial with everything switched on.
Admin -> Licence shows the INSTALL CODE of this PC. Press
"Copy details for your supplier" and send that text to your supplier;
they send back a key, which you paste in the same screen.

When a licence runs out there are 15 days' grace, then the HRMS becomes
read-only until a new key is entered: everything can still be seen,
printed and exported, and punches from the attendance machines are still
collected, but nothing new can be saved. No data is ever deleted.


EVERY DAY
---------

It starts by itself when the PC starts (a scheduled task called HRMS).
  START.ps1   start it by hand
  STOP.ps1    stop it


UPDATES
-------

Your supplier sends a file named like HRMS-update-v2.63.0.zip.
Extract it anywhere and right-click UPDATE.ps1 -> "Run with PowerShell".
It copies the database first, keeps the previous version to roll back to,
and restarts. Your data is not touched.


A WEB ADDRESS (OPTIONAL)
------------------------

To open the HRMS from outside the office (phones, staff signing in from
home) it can be put on an address such as  https://hrms.yourcompany.com
through a Cloudflare tunnel. Nothing is opened on the office router.

1. In Cloudflare (the account that holds your domain):
   Zero Trust -> Networks -> Tunnels -> Create a tunnel -> Cloudflared.
   Add a Public Hostname:  hrms / your domain / HTTP / localhost:3002
   (use the port INSTALL.ps1 printed). Copy the token (starts eyJ).
2. Right-click DOMAIN.ps1 -> "Run with PowerShell". Type the address,
   paste the token. It starts its own tunnel and tells you when it is live.
   It needs the setup zip that carries tunnel\cloudflared.exe.
3. Once your own login works on the new address, run RETIRE-KEY.ps1.

The office address (http://OFFICE-PC:3002) keeps working as before.


YOUR DATA - BACK IT UP
----------------------

All of it is in the  data  folder inside this folder (salary.db plus the
uploaded documents and photos). The HRMS keeps its own copies in
data\backups, but those are on the same disk: copy the data folder to
another drive or a pen drive regularly.


IF SOMETHING IS WRONG
---------------------

  The log:        logs\  inside this folder
  Is it running:  Get-ScheduledTaskInfo -TaskName HRMS
  Settings:       app\backend\.env   (do not send this file to anybody -
                  it holds the office password)
