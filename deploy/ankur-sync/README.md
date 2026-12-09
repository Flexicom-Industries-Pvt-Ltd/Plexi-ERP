# ANKUR TimeWatch Biometric Outbound Sync Worker

Lightweight Windows PowerShell worker for **ANKUR (`192.168.0.124`)** that reads directly from `ANKUR\SQLEXPRESS` (`iDMS_TW`) with read-only `WITH (NOLOCK)` queries and pushes live device heartbeats + new punches over HTTPS into Plexi-ERP.

## Why This Replaces Cloud Polling (`:9002`)
- **Minimal load on ANKUR**: Tracks `update_time` in a local cursor file (`sync-cursor.json`) so each 2-minute run only fetches new punches (`TOP 200 WHERE update_time > @cursor`), bypassing `AttProcess`/`w3wp.exe` IIS overhead and skipping HTTP calls whenever no one punched.
- **Resilient to BSNL IP rotation & double-NAT**: Outbound HTTPS only (`117.241.171.233` changes don't break sync, and no inbound router ports or FortiGate exemptions are required).
- **Works on Vercel today & Hostinger VPS later**: Change only `erpBaseUrl` in `ankur-sync.config.json` on cutover day.

## 3-Step Setup on `ANKUR`

1. **Copy this folder** to e.g. `C:\plexi-sync` on `ANKUR` (all 4 files from `deploy/ankur-sync/`).
2. **Create `ankur-sync.config.json`**:
   - Copy `ankur-sync.config.example.json` to `ankur-sync.config.json`.
   - Set `sqlConnectionString` password (`sss` from your `Web.config`), `erpBaseUrl` (your live Vercel or VPS URL), and `webhookSecret` (matching `TIMEWATCH_WEBHOOK_SECRET` or `TIMEWATCH_API_KEY` on the server).
   - Update `deviceNameMap` labels to match where each serial number is mounted.
3. **Optional 1-time index for `< 1 ms` SQL seeks** (run once in SSMS on `iDMS_TW`):
   ```sql
   IF NOT EXISTS (
     SELECT 1 FROM iDMS_TW.sys.indexes
     WHERE name = 'IX_tbl_realtime_glog_update_time'
       AND object_id = OBJECT_ID('iDMS_TW.dbo.tbl_realtime_glog')
   )
   CREATE NONCLUSTERED INDEX IX_tbl_realtime_glog_update_time
   ON iDMS_TW.dbo.tbl_realtime_glog (update_time ASC, io_time ASC);
   ```
4. **Dry-run & install the 2-minute Scheduled Task** (PowerShell on `ANKUR`):
   ```powershell
   cd C:\plexi-sync
   powershell -ExecutionPolicy Bypass -File .\sync-timewatch.ps1 -DryRun -ForceDevices
   powershell -ExecutionPolicy Bypass -File .\install-task.ps1
   ```

## Useful Commands
- Backfill last 7 days (`168` hours):
  ```powershell
  powershell -ExecutionPolicy Bypass -File .\sync-timewatch.ps1 -BackfillHours 168 -ForceDevices
  ```
- Inspect log: `Get-Content C:\plexi-sync\ankur-sync.log -Tail 50`
