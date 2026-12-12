# Selling the HRMS — installing and updating a client (your side)

This is for you, not the client. Do not put it in a client's zip.

## What you keep, and where

| Thing | Where | Never |
|---|---|---|
| Licence private key (`HRMS-licence-PRIVATE-key.pem`) | Your own computer, plus one backup copy (pen drive) | on a client PC, in email to anybody, in the repository |
| `Licence-Maker.html` | Your own computer | on a client PC |
| The client register | Inside Licence-Maker, in that browser | trusted as the only copy: press **Backup** after every key |

If the private key is lost, no new key can be made for any client. If it leaks, anybody can make keys.

## 1. Build the client setup zip (once per version)

```
bash deploy/make-bundle.sh --client      -> dist/HRMS-setup-v<version>.zip
```

It carries no BOOKNFLY data (the build refuses to ship `backend/data`), no tunnel, domain or eSSL scripts, and a README with nobody's name in it. BOOKNFLY's own bundle is unchanged: `bash deploy/make-bundle.sh` → `BNFHRMS.zip`.

## 2. Install at the client (over AnyDesk)

1. Copy the zip to their PC and extract it to e.g. `C:\HRMS`.
2. Right-click `INSTALL.ps1` → *Run with PowerShell*. It asks for Administrator itself.
3. Write down the **office password** it prints. That is the client's emergency key. Give it to the owner, not to the staff.
4. Open `http://localhost:3002`. Make the first admin login **in the owner's name**, then walk through the setup screen with them: brand and logo, companies, weekly off, the first month and PT.
5. Admin → **Privacy notice**: fill in the person staff should contact about their data, and how long records are kept after somebody leaves. The rest of the notice writes itself from what the install does.
6. Other PCs in the office open the address INSTALL printed (`http://<PC name>:3002`). The firewall is opened for the office network only, never public Wi-Fi.

The install starts on a **30-day trial**, with everything switched on.

### A web address for a client

`bash deploy/make-bundle.sh --client --domain` -> `dist/HRMS-setup-v<version>-domain.zip`. It is the same zip with `tunnel\cloudflared.exe` inside (~76 MB instead of ~20 MB). After installing:
1. In the Cloudflare account that holds **their** domain, create a tunnel. Give it a Public Hostname `hrms / their domain / HTTP / localhost:<port INSTALL printed>`, then copy the token (`eyJ...`).
2. On their PC, right-click `DOMAIN.ps1` -> *Run with PowerShell*. Type the address and paste the token. It then:
   - makes a task `HRMS-Tunnel`;
   - writes `PUBLIC_URL`;
   - restarts the HRMS;
   - tests the address.
3. Once the owner's own login works on the address, run `RETIRE-KEY.ps1`.

The office's `http://PC:port` keeps working. The sign-in cookie is marked Secure only on https requests, so `SECURE_COOKIES` stays off.

## 3. Give them a licence

1. On their PC go to Admin → Licence → **Copy details for your supplier**. They can also do this themselves and WhatsApp it to you.
2. Open `Licence-Maker.html` on your computer and load the private key.
3. Paste their text into **Paste details from the client**. The name and the install code fill themselves in.
4. Set *valid until* and the *staff limit*, then press **Make key**. The client register remembers the client.
5. Send the key back. They paste it into Admin → Licence → *Enter a new key*.

A key works only on the PC whose install code it names. If they move to a new PC, it has a new code and needs a new key.

## 4. Renew

The register sorts by days left. **Renew** fills the form from the client's last key; change the date and press Make key.

The client sees warnings from 30 days before the end. They then get 15 days' grace. After that the HRMS is read-only:
- nothing is lost;
- punches are still collected;
- nothing new can be saved until a key is entered.

## 5. Send an update

```
bash deploy/make-update.sh --server --client   -> dist/HRMS-update-v<version>.zip
```

One zip serves every client. Send it, or copy it over AnyDesk. On their PC: extract it anywhere and run `UPDATE.ps1`. It then:
- finds the install from its scheduled task;
- **copies the database first**;
- keeps the old version to roll back to;
- restarts.

It refuses a zip older than what is installed.

Afterwards ask them to copy the details again (or open Admin → Licence yourself), and paste them into the register. That records the version they are on.

## 6. Their data

It is in `C:\HRMS\data`. Tell the owner to copy that folder to another drive regularly. The HRMS's own backups are on the same disk, so they do not survive a dead disk.

## 7. The paperwork

Sign the **HRMS Licence, Support and Data Processing Agreement** with every client before you install: https://claude.ai/artifact/7tCJJeXjW6JY9eP79dBjJu (export it to Word or PDF from there). Fill the blanks, put the client's "Copy details for your supplier" lines into Schedule A, and both sign Schedule C, the handover checklist, on installation day. Have a lawyer read it once before the first client signs.

The client is the employer and decides what happens to its staff's data; you only touch it when they ask you to install, update or fix something. Do not take a copy of their database off their PC unless they ask, and delete it when the fault is fixed (clause 8.3).
