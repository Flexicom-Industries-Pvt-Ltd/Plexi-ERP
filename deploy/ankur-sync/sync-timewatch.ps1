<#
.SYNOPSIS
  Lightweight outbound watermark sync worker for ANKUR -> Plexi-ERP HR Biometric Webhooks.
  Reads TimeWatch iDMS SQL Server (iDMS_TW) using read-only WITH (NOLOCK) incremental queries
  and pushes device heartbeats + new punches over HTTPS to /api/hr/devices and /api/hr/webhook/punch.
#>
[CmdletBinding()]
param(
  [string]$ConfigPath = (Join-Path $PSScriptRoot "ankur-sync.config.json"),
  [int]$BackfillHours = 0,
  [switch]$ForceDevices,
  [switch]$DryRun
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

# Enforce TLS 1.2+ for outbound HTTPS calls on Windows PowerShell 5.1
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$LogPath = Join-Path $PSScriptRoot "ankur-sync.log"
$CursorPath = Join-Path $PSScriptRoot "sync-cursor.json"

function Write-SyncLog {
  param([string]$Level, [string]$Message)
  $ts = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
  $line = "[$ts] [$Level] $Message"
  Write-Output $line
  try {
    if (Test-Path $LogPath) {
      $len = (Get-Item $LogPath).Length
      if ($len -gt 1048576) {
        $tail = Get-Content $LogPath -Tail 500
        Set-Content -Path $LogPath -Value $tail -Encoding UTF8
      }
    }
    Add-Content -Path $LogPath -Value $line -Encoding UTF8
  } catch {
    # Ignore non-fatal log write contention
  }
}

# Single-instance mutex to prevent overlapping scheduled task runs
$mutexCreated = $false
$mutex = New-Object System.Threading.Mutex($true, "Global\PlexiERP_AnkurBiometricSync", [ref]$mutexCreated)
if (-not $mutexCreated) {
  Write-SyncLog "INFO" "Another sync instance is already running; skipping."
  exit 0
}

$sqlConn = $null
try {
  if (-not (Test-Path $ConfigPath)) {
    throw "Config file not found at '$ConfigPath'. Copy ankur-sync.config.example.json to ankur-sync.config.json first."
  }

  $cfg = Get-Content -Path $ConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json
  function Get-CfgValue {
    param([object]$Obj, [string]$Name, $Default = $null)
    $prop = $Obj.PSObject.Properties[$Name]
    if ($null -ne $prop -and $null -ne $prop.Value -and "$($prop.Value)" -ne "") {
      return $prop.Value
    }
    return $Default
  }

  $sqlConnStr = [string](Get-CfgValue $cfg "sqlConnectionString" "")
  $erpBaseVal = [string](Get-CfgValue $cfg "erpBaseUrl" "")
  $webhookSecretVal = [string](Get-CfgValue $cfg "webhookSecret" "")
  if (-not $sqlConnStr) { throw "Missing 'sqlConnectionString' in config." }
  if (-not $erpBaseVal) { throw "Missing 'erpBaseUrl' in config." }
  if (-not $webhookSecretVal) { throw "Missing 'webhookSecret' in config." }

  $baseUrl = $erpBaseVal.TrimEnd("/")
  $cfgBatchSize = [int](Get-CfgValue $cfg "batchSize" 200)
  $batchSize = if ($cfgBatchSize -gt 0 -and $cfgBatchSize -le 500) { $cfgBatchSize } else { 200 }
  $cfgLookback = [int](Get-CfgValue $cfg "initialLookbackHours" 48)
  $initialHours = if ($BackfillHours -gt 0) { $BackfillHours } elseif ($cfgLookback -gt 0) { $cfgLookback } else { 48 }
  $cfgHeartbeat = [int](Get-CfgValue $cfg "deviceHeartbeatMinutes" 5)
  $heartbeatIntervalMin = if ($cfgHeartbeat -gt 0) { $cfgHeartbeat } else { 5 }
  $tzOffset = [string](Get-CfgValue $cfg "istOffset" "+05:30")

  # Optional friendly device names map in config: { "C26388980325172F": "Main Gate" }
  $deviceNameOverrides = @{}
  $cfgNameMap = Get-CfgValue $cfg "deviceNameMap" $null
  if ($null -ne $cfgNameMap) {
    foreach ($prop in $cfgNameMap.PSObject.Properties) {
      $deviceNameOverrides[$prop.Name] = [string]$prop.Value
    }
  }

  # Load or initialize local watermark cursor
  $cursorState = $null
  if ((Test-Path $CursorPath) -and ($BackfillHours -le 0)) {
    $cursorState = Get-Content -Path $CursorPath -Raw -Encoding UTF8 | ConvertFrom-Json
  }

  if (-not $cursorState -or -not $cursorState.lastUpdateTime) {
    $startCursor = (Get-Date).AddHours(-1 * $initialHours)
    $cursorState = [PSCustomObject]@{
      lastUpdateTime       = $startCursor.ToString("yyyy-MM-ddTHH:mm:ss.fff")
      lastDeviceSyncUtc    = $null
      lastBatchCount       = 0
    }
    Write-SyncLog "INFO" "Initialized watermark cursor to $($cursorState.lastUpdateTime) (${initialHours}h lookback)."
  }

  $lastUpdateDt = [DateTime]::Parse([string]$cursorState.lastUpdateTime)

  $sqlConn = New-Object System.Data.SqlClient.SqlConnection($sqlConnStr)
  $sqlConn.Open()

  # Helper to run parameterized SQL query returning DataTable
  function Invoke-SqlQuery {
    param(
      [System.Data.SqlClient.SqlConnection]$Connection,
      [string]$Query,
      [hashtable]$Params = @{}
    )
    $cmd = $Connection.CreateCommand()
    $cmd.CommandTimeout = 15
    $cmd.CommandText = $Query
    foreach ($k in $Params.Keys) {
      $p = $cmd.Parameters.Add("@$k", [System.Data.SqlDbType]::NVarChar, -1)
      if ($k -like "*Dt*" -and ($Params[$k] -is [DateTime])) {
        $cmd.Parameters.Remove($p) | Out-Null
        $dp = $cmd.Parameters.Add("@$k", [System.Data.SqlDbType]::DateTime2)
        $dp.Value = $Params[$k]
      } elseif ($Params[$k] -is [int]) {
        $cmd.Parameters.Remove($p) | Out-Null
        $ip = $cmd.Parameters.Add("@$k", [System.Data.SqlDbType]::Int)
        $ip.Value = $Params[$k]
      } else {
        $p.Value = if ($null -eq $Params[$k]) { [DBNull]::Value } else { $Params[$k] }
      }
    }
    $adapter = New-Object System.Data.SqlClient.SqlDataAdapter($cmd)
    $table = New-Object System.Data.DataTable
    [void]$adapter.Fill($table)
    return ,$table
  }

  function Invoke-ErpWebhook {
    param([string]$Path, [object]$PayloadObject)
    $url = "$baseUrl$Path"
    $jsonBody = if ($PayloadObject -is [System.Collections.ICollection] -and $PayloadObject.Count -eq 1) {
      # Preserve JSON array shape even for single-item collections in PS 5.1
      "[" + ($PayloadObject[0] | ConvertTo-Json -Depth 6 -Compress) + "]"
    } else {
      $PayloadObject | ConvertTo-Json -Depth 6 -Compress
    }

    if ($DryRun) {
      Write-SyncLog "DRYRUN" "Would POST $($jsonBody.Length) bytes to $url"
      return @{ ok = $true }
    }

    $headers = @{
      "Content-Type"     = "application/json; charset=utf-8"
      "x-webhook-secret" = $webhookSecretVal
    }
    $resp = Invoke-RestMethod -Uri $url -Method Post -Headers $headers -Body ([System.Text.Encoding]::UTF8.GetBytes($jsonBody)) -TimeoutSec 20
    return $resp
  }

  # 1. Read live device statuses (5 tiny rows) and build device label map
  $deviceSql = @"
SELECT
  device_id,
  device_name,
  connected,
  last_update_time,
  last_update_fk_time,
  device_info,
  user_count,
  fp_count,
  face_count
FROM dbo.tbl_fkdevice_status WITH (NOLOCK)
"@
  $devTable = Invoke-SqlQuery -Connection $sqlConn -Query $deviceSql
  $deviceNameLookup = @{}
  $devicePayloads = New-Object System.Collections.ArrayList

  foreach ($row in $devTable.Rows) {
    $serial = ([string]$row["device_id"]).Trim()
    if (-not $serial) { continue }

    $rawName = ([string]$row["device_name"]).Trim()
    $friendlyName = if ($deviceNameOverrides.ContainsKey($serial)) {
      $deviceNameOverrides[$serial]
    } elseif ($rawName -and $rawName -ne "fk_device") {
      $rawName
    } else {
      "TimeWatch $serial"
    }
    $deviceNameLookup[$serial] = $friendlyName

    $userCount = if ($row["user_count"] -ne [DBNull]::Value) { [int]$row["user_count"] } else { 0 }
    $fpCount = if ($row["fp_count"] -ne [DBNull]::Value) { [int]$row["fp_count"] } else { 0 }
    $faceCount = if ($row["face_count"] -ne [DBNull]::Value) { [int]$row["face_count"] } else { 0 }
    $devIp = $null

    $infoRaw = if ($row["device_info"] -ne [DBNull]::Value) { [string]$row["device_info"] } else { "" }
    if ($infoRaw -and $infoRaw.Trim().StartsWith("{")) {
      try {
        $infoObj = $infoRaw | ConvertFrom-Json
        if ($fpCount -eq 0 -and $infoObj.PSObject.Properties.Name -contains "fp_count" -and $null -ne $infoObj.fp_count) {
          $fpCount = [int]$infoObj.fp_count
        }
        if ($faceCount -eq 0 -and $infoObj.PSObject.Properties.Name -contains "face_count" -and $null -ne $infoObj.face_count) {
          $faceCount = [int]$infoObj.face_count
        }
        foreach ($ipKey in @("ip", "device_ip", "ip_address", "DeviceIP")) {
          if ($infoObj.PSObject.Properties.Name -contains $ipKey -and $infoObj.$ipKey) {
            $devIp = [string]$infoObj.$ipKey
            break
          }
        }
      } catch { }
    }

    $isConnected = ($row["connected"] -ne [DBNull]::Value -and [int]$row["connected"] -eq 1)
    $lastConnStr = if ($row["last_update_time"] -ne [DBNull]::Value) {
      ([DateTime]$row["last_update_time"]).ToString("yyyy-MM-ddTHH:mm:ss") + $tzOffset
    } else { $null }
    $lastLogStr = if ($row["last_update_fk_time"] -ne [DBNull]::Value) {
      ([DateTime]$row["last_update_fk_time"]).ToString("yyyy-MM-ddTHH:mm:ss") + $tzOffset
    } else { $null }

    [void]$devicePayloads.Add([PSCustomObject]@{
      SerialNumber  = $serial
      DeviceName    = $friendlyName
      DeviceIP      = $devIp
      Status        = if ($isConnected) { "Online" } else { "Offline" }
      UserCount     = $userCount
      FaceCount     = $faceCount
      FingerCount   = $fpCount
      LastConnected = $lastConnStr
      LastLog       = $lastLogStr
    })
  }

  $shouldSyncDevices = $ForceDevices.IsPresent -or (-not $cursorState.lastDeviceSyncUtc)
  if (-not $shouldSyncDevices -and $cursorState.lastDeviceSyncUtc) {
    try {
      $lastDevSync = [DateTime]::Parse([string]$cursorState.lastDeviceSyncUtc).ToUniversalTime()
      if (((Get-Date).ToUniversalTime() - $lastDevSync).TotalMinutes -ge $heartbeatIntervalMin) {
        $shouldSyncDevices = $true
      }
    } catch {
      $shouldSyncDevices = $true
    }
  }

  if ($shouldSyncDevices -and $devicePayloads.Count -gt 0) {
    $devResp = Invoke-ErpWebhook -Path "/api/hr/devices" -PayloadObject $devicePayloads
    $cursorState.lastDeviceSyncUtc = (Get-Date).ToUniversalTime().ToString("o")
    Write-SyncLog "INFO" "Synced $($devicePayloads.Count) biometric device(s) to ERP."
  }

  # Helper: dynamically resolve Employee Name map only when there are new punches
  $employeeMapCache = $null
  function Get-EmployeeNameMap {
    if ($null -ne $script:employeeMapCache) { return $script:employeeMapCache }
    $map = @{}
    $candidates = @(
      @{ Table = "tblemployee"; CodeCols = @("EmployeeCode", "EmpCode", "UserID", "user_id", "PayCode", "CardNo", "ID"); NameCols = @("EmpName", "EmployeeName", "Name", "user_name", "FullName") },
      @{ Table = "tbl_realtime_userinfo"; CodeCols = @("user_id", "UserID", "EmployeeCode"); NameCols = @("user_name", "UserName", "Name", "EmpName") }
    )
    foreach ($c in $candidates) {
      try {
        $colTable = Invoke-SqlQuery -Connection $sqlConn -Query "SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WITH (NOLOCK) WHERE TABLE_SCHEMA='dbo' AND TABLE_NAME=@tbl" -Params @{ tbl = $c.Table }
        $existingCols = @{}
        foreach ($r in $colTable.Rows) { $existingCols[([string]$r["COLUMN_NAME"]).ToLowerInvariant()] = [string]$r["COLUMN_NAME"] }

        $codeCol = $null
        foreach ($cc in $c.CodeCols) { if ($existingCols.ContainsKey($cc.ToLowerInvariant())) { $codeCol = $existingCols[$cc.ToLowerInvariant()]; break } }
        $nameCol = $null
        foreach ($nc in $c.NameCols) { if ($existingCols.ContainsKey($nc.ToLowerInvariant())) { $nameCol = $existingCols[$nc.ToLowerInvariant()]; break } }

        if ($codeCol -and $nameCol) {
          $rows = Invoke-SqlQuery -Connection $sqlConn -Query "SELECT [$codeCol] AS emp_code, [$nameCol] AS emp_name FROM dbo.[$($c.Table)] WITH (NOLOCK) WHERE [$codeCol] IS NOT NULL AND [$nameCol] IS NOT NULL"
          foreach ($er in $rows.Rows) {
            $ec = ([string]$er["emp_code"]).Trim()
            $en = ([string]$er["emp_name"]).Trim()
            if ($ec -and $en -and -not $map.ContainsKey($ec)) {
              $map[$ec] = $en
            }
          }
        }
      } catch {
        # Ignore optional employee lookup failure; fallback to ERP Operator/Supervisor mapping
      }
    }
    $script:employeeMapCache = $map
    return $map
  }

  # 2. Incrementally pull and push new punches using update_time watermark (handles offline catch-up)
  $punchSql = @"
SELECT TOP (@batchLimit)
  device_id,
  user_id,
  verify_mode,
  io_mode,
  io_time,
  update_time
FROM dbo.tbl_realtime_glog WITH (NOLOCK)
WHERE update_time > @cursorDt
ORDER BY update_time ASC, io_time ASC
"@

  $totalPushed = 0
  $maxBatches = 25

  for ($b = 1; $b -le $maxBatches; $b++) {
    $punchTable = Invoke-SqlQuery -Connection $sqlConn -Query $punchSql -Params @{
      batchLimit = $batchSize
      cursorDt   = $lastUpdateDt
    }

    if ($punchTable.Rows.Count -eq 0) {
      break
    }

    $empMap = Get-EmployeeNameMap
    $punchPayloads = New-Object System.Collections.ArrayList
    $highestUpdateDt = $lastUpdateDt

    foreach ($row in $punchTable.Rows) {
      $userId = ([string]$row["user_id"]).Trim()
      if (-not $userId) { continue }

      $ioDt = [DateTime]$row["io_time"]
      $updDt = [DateTime]$row["update_time"]
      if ($updDt -gt $highestUpdateDt) {
        $highestUpdateDt = $updDt
      }

      $devSerial = ([string]$row["device_id"]).Trim()
      $devName = if ($deviceNameLookup.ContainsKey($devSerial)) { $deviceNameLookup[$devSerial] } elseif ($devSerial) { "TimeWatch $devSerial" } else { "IKOLAHA FACTORY" }
      $verifyMode = if ($row["verify_mode"] -ne [DBNull]::Value) { ([string]$row["verify_mode"]).Trim() } else { "FP" }
      $rawIoMode = if ($row["io_mode"] -ne [DBNull]::Value) { ([string]$row["io_mode"]).Trim() } else { "" }

      $dirToken = "AUTO"
      if ($rawIoMode -eq "0" -or $rawIoMode -match "^(?i)IN$") { $dirToken = "IN" }
      elseif ($rawIoMode -eq "1" -or $rawIoMode -match "^(?i)OUT$") { $dirToken = "OUT" }

      $empName = if ($empMap.ContainsKey($userId)) { $empMap[$userId] } else { $null }

      $obj = [ordered]@{
        UserID     = $userId
        PunchTime  = $ioDt.ToString("yyyy-MM-ddTHH:mm:ss") + $tzOffset
        DeviceID   = $devSerial
        DeviceName = $devName
        InOutMode  = $dirToken
        VerifyMode = $verifyMode
        RawIoMode  = $rawIoMode
      }
      if ($empName) { $obj["Name"] = $empName }

      [void]$punchPayloads.Add([PSCustomObject]$obj)
    }

    if ($punchPayloads.Count -gt 0) {
      $resp = Invoke-ErpWebhook -Path "/api/hr/webhook/punch" -PayloadObject $punchPayloads
      $totalPushed += $punchPayloads.Count

      # Subtract 1ms only if multiple rows could share exact millisecond? No: cursor advances ONLY after 200 OK
      # If an exact-ms tie hits the batch boundary, server 45s dedup keeps idempotency safe if re-read.
      $lastUpdateDt = $highestUpdateDt
      $cursorState.lastUpdateTime = $lastUpdateDt.ToString("yyyy-MM-ddTHH:mm:ss.fff")
      $cursorState.lastBatchCount = $punchPayloads.Count
      if (-not $DryRun) {
        ($cursorState | ConvertTo-Json -Depth 4) | Set-Content -Path $CursorPath -Encoding UTF8
      }
      Write-SyncLog "INFO" "Batch $b pushed $($punchPayloads.Count) punch(es). Cursor -> $($cursorState.lastUpdateTime)"
    }

    if ($punchTable.Rows.Count -lt $batchSize) {
      break
    }
  }

  if (-not $DryRun -and $shouldSyncDevices) {
    ($cursorState | ConvertTo-Json -Depth 4) | Set-Content -Path $CursorPath -Encoding UTF8
  }

  if ($totalPushed -eq 0) {
    Write-SyncLog "INFO" "No new punches since $($cursorState.lastUpdateTime)."
  } else {
    Write-SyncLog "INFO" "Sync completed cleanly. Total punches pushed: $totalPushed."
  }
} catch {
  Write-SyncLog "ERROR" $_.Exception.Message
  exit 1
} finally {
  if ($null -ne $sqlConn) {
    try { $sqlConn.Close(); $sqlConn.Dispose() } catch { }
  }
  try { $mutex.ReleaseMutex(); $mutex.Dispose() } catch { }
}
