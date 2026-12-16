# DRILL-05: DC01 powered off (alert storm)

**Scenario:** DC01 loses power. It is the only domain controller and the only internal DNS
server, so several services fail at once.

**What it tests:** how Bayview Status behaves when one root cause breaks many things. Today
each failing service opens its own incident and its own Discord alert. This drill documents
that "alert storm" and makes the case for the first v2 feature: correlating failures into
one incident.

## Break it

In VMware Workstation: select DC01 → **VM → Power → Power Off** (a hard power-off, like a
power cut, not a clean shutdown). Note the time.

## Restore

**VM → Power → Start Up Guest**. Note the time it starts, and the time every check is UP again
(DC01 needs a few minutes to boot and start AD DS and DNS).

## Expected

- **DNS dc01.bayview.internal on DC01** and **LDAPS bind on DC01** go DOWN (timeouts).
- Two services fail (**Network & DNS** and **Sign-in & Accounts**), so **two incidents** open
  and Discord gets **two alerts** within a minute or so.
- Note in the write-up anything else that fails: anything that signs in through AD or looks
  names up on DC01.
- MTTR includes DC01's boot time.

## What to write about the alert storm

- How many alerts arrived, and how far apart.
- How long it took to see that they shared one cause (DC01), and what made that clear.
- What correlation would have changed: one incident, "DC01 is down", listing the affected
  services, one alert. See the v2 list in [`PRD.md` §6](../PRD.md).

## Write-up

> Run on 16 Dec 2026 in the lab, with Bayview Status running natively on Windows (60 s
> interval, DOWN after 2 failures, UP after 2 passes) and alerts going to Discord #it-alerts.

| Moment | Sign-in & Accounts | Network & DNS |
|---|---|---|
| Broken (DC01 hard power-off) | 07:49 | 07:49 |
| Monitor DOWN, incident opened | 07:50:34 | 07:50:50 |
| Discord alert received | 07:50 | 07:50 |
| Acknowledged | 07:53:26 | 07:53:27 |
| Public update naming the shared cause | 07:55 | 07:55 |
| Fixed (DC01 powered on) | 07:56 | 07:56 |
| Back to Monitoring (automatic) | before 08:00 | 07:58 |
| Resolved | 08:00:42 | 08:00:10 |

### Symptom

Staff can't sign in to anything that checks with the domain, and anything that looks up a
name on DC01 fails. To them it looks like "everything is broken", even though the help desk,
Snipe-IT and the VPN firewall are all still running.

### Detection

Both incidents opened within about **1.5 minutes** of the power-off, **16 seconds apart**
(07:50:34 and 07:50:50):

- **LDAPS bind on DC01:** `Timed out after 10000 ms`. Nothing answered at all, so the check ran
  until its own 10 s timeout.
- **DNS dc01.bayview.internal on DC01:** `DNS query timed out (ETIMEOUT)` after about 5 s.

Only DC01's two checks failed. Every other monitor stayed UP (osTicket, Snipe-IT, FW01's web UI
and WAN ping, and the self-checks), because none of them depend on DC01: they connect by IP.

![Dashboard: two incidents, one cause](img/drill-05-dashboard.png)

### Alert: the storm

Two separate **"Incident opened"** alerts arrived in the same minute, one per service. Each
read like an independent outage, and nothing in either alert said they were related.

![Two Discord alerts for one failure](img/drill-05-discord.png)

The public status page showed **Major outage** with two separate active incidents:

![Public status page with two incidents](img/drill-05-status-page.png)

Each incident then sent its own alert for every public update (Identified, Monitoring,
Resolved), so one failure ran as two parallel alert threads: about **8 alerts** in all. In a real domain with more checks on the domain controller
(Kerberos, Global Catalog, SYSVOL, DHCP), the count would multiply.

### Triage

What showed the two incidents shared one cause:

- **Same machine:** both failing monitors are named "… on DC01".
- **Same kind of failure:** both timed out. Nothing answered, not even a "connection
  refused". That points to the whole machine being unreachable, not to one service (compare
  DRILL-01, where LDAPS stayed up while DNS failed).
- **Same moment:** the incidents opened 16 seconds apart.
- **Everything not on DC01 was fine,** so it wasn't the network or the host.

Both incidents were acknowledged together (07:53), and by 07:55 each had a public update naming
the shared cause: "A server that handles sign-in and name lookups is down. We're restarting it.
Both issues have the same cause." The app couldn't link them; the technician had to post the
same update twice.

![A failed DNS check during the outage](img/drill-05-check-details.png)

### Root cause

DC01 lost power (the drill: a hard power-off in VMware). DNS and LDAPS both run on DC01, so two
services failed together and each opened its own incident.

### Fix

DC01 powered back on at 07:56. Within about 2 minutes, AD DS and DNS were answering again and
the checks passed twice in a row. **Network & DNS** reached Monitoring at 07:58 by itself, and
**Sign-in & Accounts** also recovered before both were resolved (08:00:10 and 08:00:42) with the
same root cause.

### MTTA / MTTR

| Incident | MTTA | MTTR |
|---|---|---|
| Sign-in & Accounts | 2 min 52 s | 10 min 8 s |
| Network & DNS | 2 min 37 s | 9 min 20 s |

Measured from each incident opening. MTTR includes DC01's boot time.

![Resolved Network & DNS incident](img/drill-05-incident.png)

### Prevention, and why correlation is v2 feature #1

**For the outage itself:**
- **A second domain controller** (with DNS) is the real fix. With one DC, any DC01 outage takes
  out sign-in and name lookups at once.
- **Power protection** for the host (a UPS), and VMware set to start DC01 automatically when the
  host starts.

**For the monitoring: the alert storm.** One root cause produced two incidents, eight Discord
alerts and two copies of every public update. A technician on call reads that as two problems
until they work out otherwise. Bayview Status has one incident per failing service by design
(the MVP rule). This drill is the evidence for the first v2 feature, **correlation**:

- When several services fail within a short window, and their monitors share a host (here,
  DC01), open **one** incident: "DC01 is down", listing the affected services.
- Send **one** alert, with the list of services, instead of one per service.
- Post public updates once, on the shared incident.

With correlation, this drill would have produced one incident and four alerts instead of two
and eight, and the cause would have been obvious from the first alert.
