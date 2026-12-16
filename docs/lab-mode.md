# Lab mode: monitoring the real Bayview lab

How to point Bayview Status at the VMware lab (PLAN Phase 6). Lab mode runs **natively on Windows**, not in Docker, so the worker uses the host's own route into the VMware NAT network (`10.10.10.0/24`).

> **Confirmed 16 Dec 2026:** the AD domain is `bayview.internal`, and OpenVPN listens on **UDP 1194** (to double-check: **VPN → OpenVPN → Instances** (or **Servers**), the server's **Protocol** field). So there is no TCP 1194 monitor; see the table below.

## Lab addresses

| Machine | Address | Notes |
|---|---|---|
| DC01 (AD DS, DNS, AD CS) | `10.10.10.10` | Domain `bayview.internal` |
| FW01 (OPNsense) | LAN `10.10.10.3`, WAN `192.0.2.10` | VPN endpoint and web UI |
| osTicket | `http://10.10.10.1:8080` | Docker on the host; `10.10.10.1` is the host's VMnet8 adapter |
| Snipe-IT | `http://10.10.10.1:8081` | Docker on the host |

## 1. Before you start

1. Power on DC01 and FW01, and start the osTicket and Snipe-IT containers.
2. Re-run the reachability spike and paste both tables into `docs/notes/phase-0.md` (the Phase 0 run was done with the lab off):
   ```powershell
   npm run spike
   npm run spike:docker
   ```
   Every row of `npm run spike` should pass. `spike:docker` only tells you whether demo containers *could* reach the lab; lab mode doesn't depend on it.
3. Start the app on the development database, **not** in demo mode (`DEMO_MODE=false` in `.env`):
   ```powershell
   npm run db:up
   npm run db:migrate
   npm run db:seed      # admin from ADMIN_EMAIL / ADMIN_PASSWORD, plus the Bayview services
   npm run dev          # or: npm run build, then npm start
   ```
4. If you ran `npm run db:seed:checks` in Phase 2, pause or delete those self-check monitors (**Internal → Bayview Status (self-checks)**). "Closed port (always DOWN)" and "Test target" would otherwise keep an incident open and send Discord alerts.

## 2. Read-only service account for LDAPS (`svc-status`)

Create a **new** account; don't reuse `svc-opnsense`. In PowerShell on DC01 (put it in the same OU as `svc-opnsense` if you have a service-accounts OU):

```powershell
New-ADUser -Name "svc-status" -SamAccountName "svc-status" `
  -UserPrincipalName "svc-status@bayview.internal" `
  -Description "Read-only bind for the Bayview Status LDAPS check" `
  -AccountPassword (Read-Host -AsSecureString "Password for svc-status") `
  -Enabled $true -CannotChangePassword $true -PasswordNeverExpires $true
```

- Don't add it to any group: membership of Domain Users is enough to bind and read the directory.
- Note its DN (`Get-ADUser svc-status | Select DistinguishedName`), e.g. `CN=svc-status,CN=Users,DC=bayview,DC=internal`.

## 3. The lab root CA (for LDAPS)

DC01's LDAPS certificate is issued by the lab's own AD CS root CA, so the check needs that CA. On DC01:

```powershell
New-Item -ItemType Directory -Force C:\Temp | Out-Null
certutil "-ca.cert" C:\Temp\bayview-root-ca.cer
certutil -encode C:\Temp\bayview-root-ca.cer C:\Temp\bayview-root-ca.pem
Get-Content C:\Temp\bayview-root-ca.pem
```

Keep the quotes around `"-ca.cert"`: without them PowerShell splits it into `-ca` and `.cert`, and certutil answers "Too many arguments".

Open the `.pem` file and paste its contents (`-----BEGIN CERTIFICATE-----` … `-----END CERTIFICATE-----`) into the monitor's **CA certificate** field. It's a public certificate, not a secret.

## 4. Discord

1. Create a free Discord server (e.g. "Bayview IT") with a text channel **#it-alerts**.
2. Channel settings → **Integrations → Webhooks → New Webhook**, name it "Bayview Status", **Copy Webhook URL**.
3. In the app: **Admin → Notifications → Add channel**, paste the URL, save, then **Send test message**. The message should appear in #it-alerts, and the delivery log should show it as sent.

The webhook URL is encrypted at rest and never shown again. Treat it like a password: anyone with it can post to the channel.

## 5. The monitors

Add each one in **Admin → Monitors → Add monitor**. Use **Test now** before saving: it runs the check once from the server and shows the result without storing anything. Keep the defaults unless noted (interval 60 s, timeout 10 s, thresholds 2/2).

| Service | Monitor name | Type | Settings |
|---|---|---|---|
| Network & DNS | DNS dc01.bayview.internal on DC01 | DNS | Record name `dc01.bayview.internal`, type `A`, DNS server `10.10.10.10`, expected value `10.10.10.10` |
| Sign-in & Accounts | LDAPS bind on DC01 | LDAP | Server URL `ldaps://10.10.10.10:636`; bind DN from step 2; bind password; search base `DC=bayview,DC=internal`; search filter `(sAMAccountName=svc-status)`; TLS servername override `dc01.bayview.internal`; CA certificate from step 3 |
| Help Desk | osTicket login page | HTTP | URL `http://10.10.10.1:8080/scp/login.php`, method GET, keyword `osTicket` |
| Asset Management | Snipe-IT login page | HTTP | URL `http://10.10.10.1:8081/login`, method GET, keyword `Bayview Assets` (the site name: this Snipe-IT is branded and never shows the word "Snipe-IT") |
| Remote Access (VPN) | Ping FW01 WAN | Ping | Host `192.0.2.10`. Needs a WAN rule in OPNsense first (see below) |
| Remote Access (VPN) | OPNsense web UI on FW01 | HTTP | URL `https://10.10.10.3/`, keyword `OPNsense`, **verify TLS off** (see below) |
| Remote Access (VPN) | ~~OpenVPN TCP 1194 on FW01~~ | — | **Not added:** OpenVPN here uses UDP, which a TCP check can't test. The ping and web UI checks cover FW01; DRILL-03 documents the gap. If OpenVPN turns out to use TCP, add a TCP check on host `192.0.2.10`, port `1194`. |

Why these settings:
- **LDAPS by IP with a servername override:** Windows on the host doesn't use DC01 for DNS, so `dc01.bayview.internal` may not resolve there. Connecting to the IP and sending `dc01.bayview.internal` as the TLS servername still checks the certificate's name properly. The certificate's expiry date appears on the monitor page.
- **Keyword checks on the login pages:** a container can answer HTTP 200 with an error page. The keyword proves the real app is responding. Redirects aren't followed, so use the login page's own URL. If **Test now** says the keyword is missing, open the URL in a browser, view the page source, and pick a word that's really there.
- **Ping on FW01 WAN:** OPNsense blocks everything inbound on WAN by default, ping included. Add **Firewall → Rules → WAN**: pass, protocol ICMP, type Echo request, source single host `192.0.2.1` (the host's VMnet3 adapter), destination WAN address, then **Apply**. If it still times out, check that **Block bogon networks** is off on WAN: `192.0.2.0/24` is a reserved test range. The check stays on the WAN address because that is the path VPN users take.
- **OPNsense with verify TLS off:** its web UI uses a self-signed certificate issued to the firewall's hostname, not to `10.10.10.3`, so verification would always fail. The check still records the certificate's expiry date.

## 6. Done when

- Every lab monitor shows **UP** on the dashboard with the VMs running, and every service on the status page shows **Operational**.
- The Discord test message arrived.

Then tick the lab items in `docs/PLAN.md` (Phase 6). The outage drills in Phase 7 (`docs/drills/`) start from this setup.
