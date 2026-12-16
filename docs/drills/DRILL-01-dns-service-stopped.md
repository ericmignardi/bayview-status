# DRILL-01: DNS Server service stopped on DC01

**Scenario:** the DNS Server service on DC01 stops (a bad update, someone stopping the wrong
service). DC01 itself stays up, so a ping would still pass.

**What it tests:** the DNS check asks DC01 a real question (`dc01.bayview.internal` A record),
so it catches a dead service on a live server.

## Break it

On DC01, in an elevated PowerShell:

```powershell
Get-Date -Format HH:mm:ss
Stop-Service -Name DNS
```

## Restore

```powershell
Start-Service -Name DNS
Get-Date -Format HH:mm:ss
```

## Expected

- **DNS dc01.bayview.internal on DC01** goes DOWN after 2 failed checks (the query times out or
  is refused). **Network & DNS** becomes an outage and an AUTO incident opens with a Discord alert.
- The LDAPS check stays UP: it connects by IP, so it doesn't need DNS.
- After `Start-Service`, 2 passing checks move the incident to Monitoring by itself.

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

<!-- ![Discord alert](img/drill-01-discord.png) -->

### Triage

<!-- ![Check details](img/drill-01-check-details.png) -->

### Root cause

### Fix

### MTTA / MTTR

| MTTA | MTTR |
|---|---|
| | |

<!-- ![Resolved incident](img/drill-01-incident.png) -->

### Prevention
