# DRILL-04: LDAPS check fails (bind vs TLS)

**Scenario:** the LDAPS check against DC01 fails, but not because DC01 is down. Two causes,
run one after the other:

- **A. Bind failure:** the `svc-status` password was changed (or expired), so the bind is refused.
- **B. TLS failure:** the check no longer trusts DC01's certificate (wrong or missing root CA).

**What it tests:** the check details tell the two apart. The LDAP driver records the stage
that failed: `tls` (the TLS handshake failed, nothing was sent to LDAP) or `bind` (TLS worked,
the directory refused the credentials, LDAP result 49 / invalid credentials).

## A. Break the bind

On DC01:

```powershell
Get-Date -Format HH:mm:ss
Set-ADAccountPassword -Identity svc-status -Reset -NewPassword (Read-Host -AsSecureString "New password")
```

Restore: **Admin → Monitors → LDAPS bind on DC01 → Edit**, enter the new password, save.
(Or reset the account back to the saved password.)

## B. Break the TLS

**Edit** the LDAPS monitor and clear the **CA certificate** field (keep a copy of the PEM),
save, and note the time. The worker picks up the change within 10 s.

Restore: paste the lab root CA PEM back, save.

## Expected

| | A: password changed | B: CA removed |
|---|---|---|
| Stage in check details | `bind` | `tls` |
| Message | `Bind failed: … (LDAP result 49)` (invalid credentials) | A certificate error (the chain can't be verified) |
| TLS certificate in the details | Present (the handshake worked) | Missing |
| Fix | Update the saved password | Upload the right root CA |

Both open an AUTO incident on **Sign-in & Accounts**. For the write-up, screenshot the
details of one failed check from each part side by side.

## Write-up

> **Not run in this build.** On 16 Dec 2026 three of the five planned drills were run
> (DRILL-01, DRILL-02 and DRILL-05); this one was left as a written procedure. The lab setup already showed the working half: the LDAPS check passes with stage
> `search`, the certificate (issuer Bayview-Root-CA) is listed, and the driver reports the
> failing stage (`tls` or `bind`), which is covered by unit tests.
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
