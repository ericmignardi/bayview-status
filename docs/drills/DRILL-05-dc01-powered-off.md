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

> Not run yet. Fill this in after the drill (see [README](README.md#how-to-run-a-drill)), and
> uncomment the screenshot links once the images are in `img/`.

| Moment | Time |
|---|---|
| Broken | |
| Monitor DOWN (incident opened) | |
| Discord alert received | |
| Acknowledged | |
| Fixed | |
| Back to Monitoring | |
| Resolved | |

### Symptom

### Detection

### Alert

<!-- ![Discord alert](img/drill-05-discord.png) -->

### Triage

<!-- ![Check details](img/drill-05-check-details.png) -->

### Root cause

### Fix

### MTTA / MTTR

| MTTA | MTTR |
|---|---|
| | |

<!-- ![Resolved incident](img/drill-05-incident.png) -->

### Prevention
