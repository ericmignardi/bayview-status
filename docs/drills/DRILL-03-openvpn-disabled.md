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

OpenVPN on FW01 uses **UDP 1194** (confirm it under **VPN → OpenVPN → Instances** (or **Servers**), the server's **Protocol** field), so:

- **Expected result: no check notices.** Ping FW01 WAN and the OPNsense web UI stay UP
  because the firewall is still running. Write that down as the result: the monitoring has a
  blind spot for the VPN service itself. Prevention ideas: a TCP listener for the VPN, or a
  scripted VPN client connection as a check (v2).
- Confirm the outage with a real client: try to connect with the OpenVPN client. The time it
  fails is the real start of the outage; the detection time is "never" unless someone reports it.
- (If OpenVPN turns out to use TCP and a TCP 1194 monitor exists, it goes DOWN instead,
  **Remote Access (VPN)** becomes an outage and Discord alerts.)

## Write-up

> **Not run in this build.** On 16 Dec 2026 three of the five planned drills were run
> (DRILL-01, DRILL-02 and DRILL-05); this one was left as a written procedure. The expected finding stands on its own: OpenVPN on FW01 uses UDP, which no check here
> can test, so disabling it would go unnoticed (see "Expected" above).
> Everything above is ready to run; to do it, follow the [README](README.md#how-to-run-a-drill)
> and fill in the sections below.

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

### Triage

### Root cause

### Fix

### MTTA / MTTR

| MTTA | MTTR |
|---|---|
| | |

### Prevention
