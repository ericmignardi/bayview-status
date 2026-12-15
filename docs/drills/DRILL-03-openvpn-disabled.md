# DRILL-03: OpenVPN server disabled on FW01

**Scenario:** remote staff can't connect to the VPN because the OpenVPN server on FW01 is
disabled (a config change, a failed firmware update). The firewall itself is fine.

**What it tests:** what the checks can and can't see on a firewall. This drill may show a
gap, and if it does, that's the finding.

## Break it

In the OPNsense web UI (`https://10.10.10.3`): **VPN → OpenVPN → Instances** (or **Servers**
on older versions) → edit the server → untick **Enabled** → **Save** and **Apply**. Note the time.

## Restore

Tick **Enabled** again, **Save**, **Apply**. Note the time.

## Expected

- **If OpenVPN uses TCP 1194** and the **OpenVPN TCP 1194 on FW01** monitor exists: it goes
  DOWN (connection refused), **Remote Access (VPN)** becomes an outage and Discord alerts.
- **If OpenVPN uses UDP:** no check notices. Ping FW01 WAN and the OPNsense web UI stay UP
  because the firewall is still running. Write that down as the result: the monitoring has a
  blind spot for the VPN service itself. Prevention ideas: a TCP listener for the VPN, or a
  scripted VPN client connection as a check (v2).
- Either way, confirm with a real client: try to connect with the OpenVPN client.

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

<!-- ![Discord alert](img/drill-03-discord.png) -->

### Triage

<!-- ![Check details](img/drill-03-check-details.png) -->

### Root cause

### Fix

### MTTA / MTTR

| MTTA | MTTR |
|---|---|
| | |

<!-- ![Resolved incident](img/drill-03-incident.png) -->

### Prevention
