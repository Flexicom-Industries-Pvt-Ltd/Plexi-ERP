<#
.SYNOPSIS
  Lightweight outbound watermark sync worker for ANKUR -> Plexi-ERP HR Biometric Webhooks.
  Reads TimeWatch iDMS SQL Server (iDMS_TW) using read-only WITH (NOLOCK) incremental queries
  and pushes device heartbeats + new punches over HTTPS to /api/hr/devices and /api/hr/webhook/punch.
#>
[CmdletBinding()]
param(
  [string]$ConfigPath = "",
  [int]$BackfillHours = 0,
  [int]$WatchSeconds = 0,
  [switch]$ForceDevices,
  [switch]$ForceUsers,
  [switch]$DryRun
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

# Enforce TLS 1.2+ for outbound HTTPS calls on Windows PowerShell 5.1
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$ScriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
if (-not $ScriptDir) { $ScriptDir = (Get-Location).Path }
if (-not $ConfigPath) { $ConfigPath = Join-Path $ScriptDir "ankur-sync.config.json" }

$LogPath = Join-Path $ScriptDir "ankur-sync.log"
$CursorPath = Join-Path $ScriptDir "sync-cursor.json"

function Write-SyncLog {
  param([string]$Level, [string]$Message)
  $ts = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
  $line = "[$ts] [$Level] $Message"
  Write-Host $line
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
  $cfgUsersInterval = [int](Get-CfgValue $cfg "userSyncMinutes" 30)
  $userSyncIntervalMin = if ($cfgUsersInterval -gt 0) { $cfgUsersInterval } else { 30 }
  $tzOffset = [string](Get-CfgValue $cfg "istOffset" "+05:30")
  $localTwUrl = ([string](Get-CfgValue $cfg "localTimewatchApiUrl" "http://192.168.0.124:9002/TimeWatchAPI")).TrimEnd("/")
  $twApiKey = [string](Get-CfgValue $cfg "timewatchApiKey" "T!meW@tch#123@")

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

  if (-not $cursorState -or -not ($cursorState.PSObject.Properties["lastUpdateTime"])) {
    $startCursor = (Get-Date).AddHours(-1 * $initialHours)
    $cursorState = [PSCustomObject]@{
      lastUpdateTime       = $startCursor.ToString("yyyy-MM-ddTHH:mm:ss.fff")
      lastDeviceSyncUtc    = $null
      lastUserSyncUtc      = $null
      lastBatchCount       = 0
    }
    Write-SyncLog "INFO" "Initialized watermark cursor to $($cursorState.lastUpdateTime) (${initialHours}h lookback)."
  } elseif (-not ($cursorState.PSObject.Properties["lastUserSyncUtc"])) {
    $cursorState | Add-Member -NotePropertyName "lastUserSyncUtc" -NotePropertyValue $null
  }

  $script:lastUpdateDt = [DateTime]::Parse([string]$cursorState.lastUpdateTime)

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
    param(
      [string]$Path,
      [object]$PayloadObject = $null,
      [string]$Method = "Post"
    )
    $url = "$baseUrl$Path"
    $headers = @{
      "x-webhook-secret" = $webhookSecretVal
    }
    if ($Method -eq "Get") {
      if ($DryRun) {
        Write-SyncLog "DRYRUN" "Would GET $url"
        return [PSCustomObject]@{ data = [PSCustomObject]@{ commands = @() } }
      }
      return Invoke-RestMethod -Uri $url -Method Get -Headers $headers -TimeoutSec 20
    }

    $jsonBody = if ($PayloadObject -is [System.Collections.ICollection] -and $PayloadObject.Count -eq 1) {
      "[" + ($PayloadObject[0] | ConvertTo-Json -Depth 6 -Compress) + "]"
    } else {
      $PayloadObject | ConvertTo-Json -Depth 6 -Compress
    }

    if ($DryRun) {
      Write-SyncLog "DRYRUN" "Would POST $($jsonBody.Length) bytes to $url"
      return [PSCustomObject]@{ dryRun = $true; count = 0 }
    }

    $headers["Content-Type"] = "application/json; charset=utf-8"
    return Invoke-RestMethod -Uri $url -Method Post -Headers $headers -Body ([System.Text.Encoding]::UTF8.GetBytes($jsonBody)) -TimeoutSec 25
  }

  function Invoke-LocalTimeWatchPost {
    param([string]$Action, [object]$BodyObj)
    $twUrl = "$localTwUrl/$Action"
    $jsonBody = $BodyObj | ConvertTo-Json -Depth 6 -Compress
    $httpRes = Invoke-RawHttpRequest -Url $twUrl -Method "POST" -JsonBody $jsonBody
    $text = if ($httpRes.Bytes.Length -gt 0) { [System.Text.Encoding]::UTF8.GetString($httpRes.Bytes).Trim() } else { "" }
    if ($text) {
      try {
        return ($text | ConvertFrom-Json)
      } catch {
        return [PSCustomObject]@{ Success = ($httpRes.StatusCode -ge 200 -and $httpRes.StatusCode -lt 300); Message = $text; Data = $null }
      }
    }
    return [PSCustomObject]@{ Success = $false; Message = "HTTP $($httpRes.StatusCode) empty response from TimeWatchAPI/$Action"; Data = $null }
  }

  function ConvertTo-DataUrlFromBytes {
    param([byte[]]$Bytes, [string]$ContentType = "")
    if ($null -eq $Bytes -or $Bytes.Length -lt 4) { return $null }
    $mime = $null
    if ($ContentType -and $ContentType -like "image/*") {
      $mime = ($ContentType -split ";")[0].Trim()
    } elseif ($Bytes[0] -eq 0xFF -and $Bytes[1] -eq 0xD8) {
      $mime = "image/jpeg"
    } elseif ($Bytes[0] -eq 0x89 -and $Bytes[1] -eq 0x50 -and $Bytes[2] -eq 0x4E -and $Bytes[3] -eq 0x47) {
      $mime = "image/png"
    } elseif ($Bytes[0] -eq 0x42 -and $Bytes[1] -eq 0x4D) {
      $mime = "image/bmp"
    } elseif ($Bytes[0] -eq 0x47 -and $Bytes[1] -eq 0x49 -and $Bytes[2] -eq 0x46) {
      $mime = "image/gif"
    }
    if (-not $mime) { return $null }
    return "data:$mime;base64," + [Convert]::ToBase64String($Bytes)
  }

  function ConvertTo-DataUrlFromBase64 {
    param([string]$RawStr)
    if (-not $RawStr) { return $null }
    $trimmed = $RawStr.Trim()
    if ($trimmed -like "data:image/*") { return $trimmed }
    try {
      $decoded = [Convert]::FromBase64String($trimmed)
      $url = ConvertTo-DataUrlFromBytes -Bytes $decoded
      if ($url) { return $url }
      return "data:image/jpeg;base64,$trimmed"
    } catch {
      return $null
    }
  }

  function Invoke-RawHttpRequest {
    param(
      [string]$Url,
      [string]$Method = "GET",
      [string]$JsonBody = $null
    )
    $req = [System.Net.HttpWebRequest]::Create($Url)
    $req.Method = $Method
    $req.Timeout = 15000
    $req.ReadWriteTimeout = 15000
    $req.Headers.Add("X-Api-Key", $twApiKey)
    $req.Accept = "image/*, application/json, */*"
    # Always send Content-Type: application/json so ASP.NET Web API 2 never rejects with 415 Unsupported Media Type
    $req.ContentType = "application/json; charset=utf-8"

    if ($Method -eq "POST") {
      $bodyBytes = [System.Text.Encoding]::UTF8.GetBytes($(if ($JsonBody) { $JsonBody } else { "{}" }))
      $req.ContentLength = $bodyBytes.Length
      $reqStream = $req.GetRequestStream()
      try { $reqStream.Write($bodyBytes, 0, $bodyBytes.Length) } finally { $reqStream.Dispose() }
    }

    $resp = $null
    $statusCode = 0
    $respContentType = ""
    $respBytes = New-Object byte[] 0
    try {
      $resp = [System.Net.HttpWebResponse]$req.GetResponse()
      $statusCode = [int]$resp.StatusCode
      $respContentType = [string]$resp.ContentType
    } catch [System.Net.WebException] {
      if ($null -eq $_.Exception.Response) { throw }
      $resp = [System.Net.HttpWebResponse]$_.Exception.Response
      $statusCode = [int]$resp.StatusCode
      $respContentType = [string]$resp.ContentType
    }

    if ($null -ne $resp) {
      try {
        $stream = $resp.GetResponseStream()
        if ($null -ne $stream) {
          $ms = New-Object System.IO.MemoryStream
          try {
            $stream.CopyTo($ms)
            $respBytes = $ms.ToArray()
          } finally {
            $ms.Dispose()
            $stream.Dispose()
          }
        }
      } finally {
        $resp.Dispose()
      }
    }

    return [PSCustomObject]@{
      StatusCode  = $statusCode
      ContentType = $respContentType
      Bytes       = $respBytes
    }
  }

  function Resolve-ImagePayloadFromHttp {
    param([object]$HttpRes)
    $bytes = [byte[]]$HttpRes.Bytes
    $ctype = [string]$HttpRes.ContentType

    $directDataUrl = ConvertTo-DataUrlFromBytes -Bytes $bytes -ContentType $ctype
    if ($directDataUrl) {
      return [PSCustomObject]@{
        Success = $true
        Message = "User image retrieved."
        Data    = [PSCustomObject]@{ imageDataUrl = $directDataUrl }
      }
    }

    $text = if ($bytes.Length -gt 0) { [System.Text.Encoding]::UTF8.GetString($bytes).Trim() } else { "" }
    if (-not $text) {
      return [PSCustomObject]@{
        Success = $false
        Message = "HTTP $($HttpRes.StatusCode) with empty image response."
        Data    = $null
      }
    }

    # Try JSON response shapes: { Success, Message, Data } or plain base64 string
    try {
      $parsed = $text | ConvertFrom-Json
      if ($parsed -is [string]) {
        $url = ConvertTo-DataUrlFromBase64 -RawStr $parsed
        if ($url) {
          return [PSCustomObject]@{ Success = $true; Message = "User image retrieved."; Data = [PSCustomObject]@{ imageDataUrl = $url } }
        }
      }
      if ($null -ne $parsed) {
        $isOk = ($parsed.PSObject.Properties["Success"] -and $parsed.Success)
        $msg = if ($parsed.PSObject.Properties["Message"] -and $parsed.Message) { [string]$parsed.Message } else { "HTTP $($HttpRes.StatusCode)" }
        $dataVal = if ($parsed.PSObject.Properties["Data"]) { $parsed.Data } else { $null }

        $b64Candidate = $null
        if ($dataVal -is [string]) {
          $b64Candidate = $dataVal
        } elseif ($null -ne $dataVal) {
          foreach ($k in @("imageDataUrl", "Image", "Base64", "Photo", "photoData", "ImageData", "UserImage")) {
            if ($dataVal.PSObject.Properties[$k] -and $dataVal.$k) {
              $b64Candidate = [string]$dataVal.$k
              break
            }
          }
        }
        if ($b64Candidate) {
          $url = ConvertTo-DataUrlFromBase64 -RawStr $b64Candidate
          if ($url) {
            return [PSCustomObject]@{ Success = $true; Message = $(if ($msg) { $msg } else { "User image retrieved." }); Data = [PSCustomObject]@{ imageDataUrl = $url } }
          }
        }

        return [PSCustomObject]@{ Success = [bool]$isOk; Message = $msg; Data = $dataVal }
      }
    } catch {
      $rawB64Url = ConvertTo-DataUrlFromBase64 -RawStr $text
      if ($rawB64Url) {
        return [PSCustomObject]@{ Success = $true; Message = "User image retrieved."; Data = [PSCustomObject]@{ imageDataUrl = $rawB64Url } }
      }
    }

    return [PSCustomObject]@{
      Success = $false
      Message = "HTTP $($HttpRes.StatusCode): $($text.Substring(0, [Math]::Min(250, $text.Length)))"
      Data    = $null
    }
  }

  function Invoke-LocalTimeWatchImage {
    param([string]$DeviceId, [string]$UserId)
    # 1. Primary path: read real enrolled JPEG/PNG directly from iDMS_TW dbo.tbl_realtime_userinfo (sub-5ms, avoids empty TimeWatchAPI folder)
    try {
      $sqlImgQuery = @"
SELECT TOP 1
  LTRIM(RTRIM(CAST(user_id AS varchar(64)))) AS user_id,
  LTRIM(RTRIM(COALESCE(Device_ID, ''))) AS dev_id,
  COALESCE(
    CASE WHEN DATALENGTH(photo) > 100 THEN photo END,
    CASE WHEN DATALENGTH(Face) > 100 THEN Face END
  ) AS img_bytes
FROM dbo.tbl_realtime_userinfo WITH (NOLOCK)
WHERE LTRIM(RTRIM(CAST(user_id AS varchar(64)))) = @uid
  AND (DATALENGTH(photo) > 100 OR DATALENGTH(Face) > 100)
ORDER BY
  CASE WHEN LTRIM(RTRIM(COALESCE(Device_ID, ''))) = @devId THEN 0 ELSE 1 END,
  DATALENGTH(photo) DESC,
  DATALENGTH(Face) DESC
"@
      $imgTable = Invoke-SqlQuery -Connection $sqlConn -Query $sqlImgQuery -Params @{
        uid   = $UserId.Trim()
        devId = $DeviceId.Trim()
      }
      if ($imgTable.Rows.Count -gt 0 -and $imgTable.Rows[0]["img_bytes"] -ne [DBNull]::Value) {
        $rawBytes = [byte[]]$imgTable.Rows[0]["img_bytes"]
        $sqlDataUrl = ConvertTo-DataUrlFromBytes -Bytes $rawBytes
        if ($sqlDataUrl) {
          $foundDev = ([string]$imgTable.Rows[0]["dev_id"]).Trim()
          if (-not $foundDev) { $foundDev = $DeviceId }
          return [PSCustomObject]@{
            Success = $true
            Message = "User image retrieved from iDMS_TW SQL ($foundDev)."
            Data    = [PSCustomObject]@{ imageDataUrl = $sqlDataUrl }
          }
        }
      }
    } catch {
      # Non-fatal SQL lookup fallback -> proceed to TimeWatchAPI HTTP probe
    }

    # 2. HTTP fallback across enrolled devices via TimeWatchAPI/GetUserImage
    $candidateDevices = New-Object System.Collections.ArrayList
    if ($DeviceId) { [void]$candidateDevices.Add($DeviceId) }
    foreach ($dp in $devicePayloads) {
      $s = [string]$dp.SerialNumber
      if ($s -and -not $candidateDevices.Contains($s)) {
        [void]$candidateDevices.Add($s)
      }
    }

    $lastResult = [PSCustomObject]@{ Success = $false; Message = "No Image Found"; Data = $null }
    foreach ($targetSerial in $candidateDevices) {
      $jsonBody = ([PSCustomObject]@{ DeviceID = $targetSerial; UserID = $UserId } | ConvertTo-Json -Compress)
      $postRes = Invoke-RawHttpRequest -Url "$localTwUrl/GetUserImage" -Method "POST" -JsonBody $jsonBody
      $parsedPost = Resolve-ImagePayloadFromHttp -HttpRes $postRes
      if ($parsedPost.Success) {
        return $parsedPost
      }
      $lastResult = $parsedPost

      # Also try GET query string with Content-Type: application/json in case TimeWatchAPI binds query params
      if ($postRes.StatusCode -in @(200, 400, 404, 405, 415)) {
        $getUrl = "$localTwUrl/GetUserImage?DeviceID=$([uri]::EscapeDataString($targetSerial))&UserID=$([uri]::EscapeDataString($UserId))"
        $getRes = Invoke-RawHttpRequest -Url $getUrl -Method "GET"
        $parsedGet = Resolve-ImagePayloadFromHttp -HttpRes $getRes
        if ($parsedGet.Success) {
          return $parsedGet
        }
        $lastResult = $parsedGet
      }
    }
    return $lastResult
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
    $devSrvInfo = if ($DryRun) { "dry-run skipped HTTP" } elseif ($devResp -and $devResp.PSObject.Properties["count"]) { "ERP recorded: $($devResp.count)" } else { "HTTP 200 OK" }
    Write-SyncLog "INFO" "Synced $($devicePayloads.Count) biometric device(s) to ERP ($devSrvInfo)."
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

  # 1b. Command worker helper (returns count of executed commands)
  function Invoke-PendingCommandCycle {
    $executedCount = 0
    try {
      $pendingResp = Invoke-ErpWebhook -Path "/api/hr/biometric-commands/pending?limit=20" -Method "Get"
      $pendingList = @()
      if ($pendingResp -and $pendingResp.PSObject.Properties["commands"] -and $pendingResp.commands) {
        $pendingList = @($pendingResp.commands)
      } elseif ($pendingResp -and $pendingResp.PSObject.Properties["data"] -and $pendingResp.data -and $pendingResp.data.PSObject.Properties["commands"]) {
        $pendingList = @($pendingResp.data.commands)
      }

      foreach ($cmd in $pendingList) {
        $executedCount++
        $cmdId = [string]$cmd.id
        $cmdType = [string]$cmd.commandType
        $cmdPayload = $cmd.payload
        $ackStatus = "FAILED"
        $ackMessage = ""
        $ackResult = $null

        try {
          switch ($cmdType) {
            "ADD_USER" {
              $res = Invoke-LocalTimeWatchPost -Action "AddUser" -BodyObj $cmdPayload
              $ackStatus = if ($res.Success) { "COMPLETED" } else { "FAILED" }
              $ackMessage = [string]($res.Message)
              $ackResult = $res
            }
            "DELETE_USER" {
              $res = Invoke-LocalTimeWatchPost -Action "DeleteUser" -BodyObj $cmdPayload
              $ackStatus = if ($res.Success) { "COMPLETED" } else { "FAILED" }
              $ackMessage = [string]($res.Message)
              $ackResult = $res
            }
            "SYNC_TIME" {
              $res = Invoke-LocalTimeWatchPost -Action "SyncTime" -BodyObj $cmdPayload
              $ackStatus = if ($res.Success) { "COMPLETED" } else { "FAILED" }
              $ackMessage = [string]($res.Message)
              $ackResult = $res
            }
            "PULL_LOGS" {
              $res = Invoke-LocalTimeWatchPost -Action "PullLogs" -BodyObj $cmdPayload
              $ackStatus = if ($res.Success) { "COMPLETED" } else { "FAILED" }
              $ackMessage = [string]($res.Message)
              $ackResult = $res
              if ($res.Success -and $cmdPayload.PSObject.Properties["FromDate"] -and $cmdPayload.FromDate) {
                try {
                  $pullFromDt = [DateTime]::Parse([string]$cmdPayload.FromDate).AddMinutes(-5)
                  if ($pullFromDt -lt $script:lastUpdateDt) {
                    $script:lastUpdateDt = $pullFromDt
                  }
                } catch { }
              }
            }
            "GET_USER_DETAILS" {
              $res = Invoke-LocalTimeWatchPost -Action "GetUserDetails" -BodyObj $cmdPayload
              $ackStatus = if ($res.Success) { "COMPLETED" } else { "FAILED" }
              $ackMessage = [string]($res.Message)
              $ackResult = $res.Data
              # SQL fallback if iDMS endpoint returns empty due to tblMachine=0
              if ((-not $res.Success) -or (-not $res.Data) -or (@($res.Data).Count -eq 0)) {
                $qUid = if ($cmdPayload.PSObject.Properties["UserID"]) { [string]$cmdPayload.UserID } else { "" }
                $qDev = if ($cmdPayload.PSObject.Properties["DeviceID"]) { [string]$cmdPayload.DeviceID } else { "" }
                $sqlFallback = "SELECT TOP 200 u.user_id AS UserID, COALESCE(u.user_name, u.user_id) AS Name, COALESCE(NULLIF(@devId, ''), 'ALL') AS DeviceID FROM dbo.tbl_realtime_userinfo u WITH (NOLOCK) WHERE (@uid = '' OR u.user_id = @uid)"
                $fbRows = Invoke-SqlQuery -Connection $sqlConn -Query $sqlFallback -Params @{ uid = $qUid; devId = $qDev }
                if ($fbRows.Rows.Count -gt 0) {
                  $fbList = @()
                  foreach ($r in $fbRows.Rows) {
                    $fbList += [PSCustomObject]@{ UserID = [string]$r["UserID"]; Name = [string]$r["Name"]; DeviceID = [string]$r["DeviceID"] }
                  }
                  $ackStatus = "COMPLETED"
                  $ackMessage = "Fetched $($fbList.Count) user record(s) from iDMS_TW SQL directory."
                  $ackResult = $fbList
                }
              }
            }
            "GET_USER_IMAGE" {
              $res = Invoke-LocalTimeWatchImage -DeviceId ([string]$cmdPayload.DeviceID) -UserId ([string]$cmdPayload.UserID)
              $ackStatus = if ($res.Success) { "COMPLETED" } else { "FAILED" }
              $ackMessage = [string]($res.Message)
              $ackResult = $res.Data
            }
            "GET_COMMANDS" {
              $res = Invoke-LocalTimeWatchPost -Action "GetCommands" -BodyObj $cmdPayload
              $ackStatus = if ($res.Success) { "COMPLETED" } else { "FAILED" }
              $ackMessage = [string]($res.Message)
              $ackResult = $res.Data
              if ($res.Success -and (@($res.Data).Count -eq 0)) {
                $fkRows = Invoke-SqlQuery -Connection $sqlConn -Query "SELECT TOP 25 * FROM dbo.tbl_fkcmd_trans WITH (NOLOCK) ORDER BY 1 DESC"
                if ($fkRows.Rows.Count -gt 0) {
                  $fkList = @()
                  foreach ($fr in $fkRows.Rows) {
                    $item = [ordered]@{}
                    foreach ($col in $fkRows.Columns) {
                      $v = $fr[$col.ColumnName]
                      $item[$col.ColumnName] = if ($v -eq [DBNull]::Value) { $null } elseif ($v -is [DateTime]) { $v.ToString("s") } else { [string]$v }
                    }
                    $fkList += [PSCustomObject]$item
                  }
                  $ackResult = $fkList
                  $ackMessage = "Fetched $($fkList.Count) raw FK command transaction(s)."
                }
              }
            }
            default {
              $ackMessage = "Unsupported commandType: $cmdType"
            }
          }
        } catch {
          $ackStatus = "FAILED"
          $ackMessage = $_.Exception.Message
        }

        if (-not $DryRun) {
          try {
            [void](Invoke-ErpWebhook -Path "/api/hr/biometric-commands/ack" -PayloadObject ([PSCustomObject]@{
              id              = $cmdId
              status          = $ackStatus
              responseMessage = $ackMessage
              resultPayload   = $ackResult
            }))
            Write-SyncLog "INFO" "Executed command $cmdId ($cmdType) -> $ackStatus : $ackMessage"
          } catch {
            Write-SyncLog "ERROR" "Failed to ACK command $cmdId : $($_.Exception.Message)"
          }
        }
      }
    } catch {
      Write-SyncLog "WARN" "Command queue poll failed: $($_.Exception.Message)"
    }
    return $executedCount
  }

  $initialExecuted = Invoke-PendingCommandCycle

  # 1c. Periodic directory sync of enrolled users from iDMS_TW (every userSyncMinutes)
  $shouldSyncUsers = $ForceUsers.IsPresent -or (-not $cursorState.lastUserSyncUtc)
  if (-not $shouldSyncUsers -and $cursorState.lastUserSyncUtc) {
    try {
      $lastUsrSync = [DateTime]::Parse([string]$cursorState.lastUserSyncUtc).ToUniversalTime()
      if (((Get-Date).ToUniversalTime() - $lastUsrSync).TotalMinutes -ge $userSyncIntervalMin) {
        $shouldSyncUsers = $true
      }
    } catch { $shouldSyncUsers = $true }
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

  function Invoke-SqlPunchSyncCycle {
    param([switch]$QuietWhenEmpty)
    $totalPushed = 0
    $totalSkippedOld = 0
    $httpBatchesSent = 0
    $maxHttpBatches = 25
    $maxSqlPages = 2000
    $minValidIoDt = (Get-Date).AddDays(-30)

    for ($page = 1; $page -le $maxSqlPages -and $httpBatchesSent -lt $maxHttpBatches; $page++) {
      $punchTable = Invoke-SqlQuery -Connection $sqlConn -Query $punchSql -Params @{
        batchLimit = $batchSize
        cursorDt   = $script:lastUpdateDt
      }

      if ($punchTable.Rows.Count -eq 0) {
        break
      }

      $empMap = Get-EmployeeNameMap
      $punchPayloads = New-Object System.Collections.ArrayList
      $highestUpdateDt = $script:lastUpdateDt
      $pageSkippedOld = 0

      foreach ($row in $punchTable.Rows) {
        $updDt = [DateTime]$row["update_time"]
        if ($updDt -gt $highestUpdateDt) {
          $highestUpdateDt = $updDt
        }

        $userId = ([string]$row["user_id"]).Trim()
        if (-not $userId) { continue }

        $ioDt = [DateTime]$row["io_time"]
        if ($ioDt -lt $minValidIoDt) {
          $pageSkippedOld++
          continue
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

      if ($highestUpdateDt -le $script:lastUpdateDt) {
        $highestUpdateDt = $script:lastUpdateDt.AddMilliseconds(1)
      }

      $totalSkippedOld += $pageSkippedOld

      if ($punchPayloads.Count -gt 0) {
        $httpBatchesSent++
        $resp = Invoke-ErpWebhook -Path "/api/hr/webhook/punch" -PayloadObject $punchPayloads
        $totalPushed += $punchPayloads.Count

        $script:lastUpdateDt = $highestUpdateDt
        $cursorState.lastUpdateTime = $script:lastUpdateDt.ToString("yyyy-MM-ddTHH:mm:ss.fff")
        $cursorState.lastBatchCount = $punchPayloads.Count
        if (-not $DryRun) {
          ($cursorState | ConvertTo-Json -Depth 4) | Set-Content -Path $CursorPath -Encoding UTF8
        }
        $srvInfo = if ($DryRun) { "dry-run skipped HTTP" } elseif ($resp -and $resp.PSObject.Properties["count"]) { "ERP recorded: $($resp.count)" } else { "HTTP 200 OK" }
        Write-SyncLog "INFO" "Batch $httpBatchesSent pushed $($punchPayloads.Count) punch(es) ($srvInfo). Cursor -> $($cursorState.lastUpdateTime)"
      } else {
        $script:lastUpdateDt = $highestUpdateDt
        $cursorState.lastUpdateTime = $script:lastUpdateDt.ToString("yyyy-MM-ddTHH:mm:ss.fff")
        if (-not $DryRun -and ($page % 25 -eq 0 -or $punchTable.Rows.Count -lt $batchSize)) {
          ($cursorState | ConvertTo-Json -Depth 4) | Set-Content -Path $CursorPath -Encoding UTF8
        }
      }

      if ($punchTable.Rows.Count -lt $batchSize) {
        break
      }
    }

    if ($totalSkippedOld -gt 0) {
      if (-not $DryRun) {
        ($cursorState | ConvertTo-Json -Depth 4) | Set-Content -Path $CursorPath -Encoding UTF8
      }
      Write-SyncLog "INFO" "Fast-skipped $totalSkippedOld historical row(s) older than 30 days. Cursor -> $($cursorState.lastUpdateTime)"
    }

    if (-not $QuietWhenEmpty -or $totalPushed -gt 0) {
      if ($totalPushed -eq 0) {
        Write-SyncLog "INFO" "No new punches since $($cursorState.lastUpdateTime)."
      } else {
        Write-SyncLog "INFO" "Sync completed cleanly. Total punches pushed: $totalPushed."
      }
    }
  }

  Invoke-SqlPunchSyncCycle

  if ($shouldSyncUsers -and $devicePayloads.Count -gt 0) {
    try {
      $empDirectory = Get-EmployeeNameMap
      $primarySerial = [string]$devicePayloads[0].SerialNumber
      $mergedUsers = @{}
      $seenUids = @{}

      try {
        $uiSql = @"
SELECT
  LTRIM(RTRIM(CAST(user_id AS varchar(64)))) AS uid,
  LTRIM(RTRIM(COALESCE(user_name, ''))) AS uname,
  LTRIM(RTRIM(COALESCE(card, ''))) AS ucard,
  LTRIM(RTRIM(COALESCE(Device_ID, ''))) AS udev,
  CASE WHEN DATALENGTH(photo) > 100 OR DATALENGTH(Face) > 100 THEN 1 ELSE 0 END AS has_face
FROM dbo.tbl_realtime_userinfo WITH (NOLOCK)
WHERE user_id IS NOT NULL AND LTRIM(RTRIM(CAST(user_id AS varchar(64)))) <> ''
"@
        $uiTable = Invoke-SqlQuery -Connection $sqlConn -Query $uiSql
        foreach ($ur in $uiTable.Rows) {
          $uid = ([string]$ur["uid"]).Trim()
          if (-not $uid) { continue }
          $seenUids[$uid] = $true
          $rawName = ([string]$ur["uname"]).Trim()
          $uName = if ($rawName) { $rawName } elseif ($empDirectory.ContainsKey($uid)) { $empDirectory[$uid] } else { $uid }
          $uCard = ([string]$ur["ucard"]).Trim()
          $uDev = ([string]$ur["udev"]).Trim()
          if (-not $uDev) { $uDev = $primarySerial }
          $hasFace = ([int]$ur["has_face"] -eq 1)

          $k = "$uid|$uDev"
          $entry = [PSCustomObject]@{
            userId          = $uid
            name            = $uName
            deviceSerial    = $uDev
            hasFaceTemplate = $hasFace
          }
          if ($uCard) {
            $entry | Add-Member -NotePropertyName "cardNumber" -NotePropertyValue $uCard
          }
          if ($mergedUsers.ContainsKey($k)) {
            $prev = $mergedUsers[$k]
            if (-not $entry.hasFaceTemplate -and $prev.hasFaceTemplate) { $entry.hasFaceTemplate = $true }
            if (-not ($entry.PSObject.Properties["cardNumber"]) -and ($prev.PSObject.Properties["cardNumber"])) {
              $entry | Add-Member -NotePropertyName "cardNumber" -NotePropertyValue $prev.cardNumber
            }
          }
          $mergedUsers[$k] = $entry
        }
      } catch {
        # Fallback cleanly to Get-EmployeeNameMap below if tbl_realtime_userinfo schema differs
      }

      foreach ($kv in $empDirectory.GetEnumerator()) {
        $uid = [string]$kv.Key
        if (-not $seenUids.ContainsKey($uid)) {
          $k = "$uid|$primarySerial"
          $mergedUsers[$k] = [PSCustomObject]@{
            userId          = $uid
            name            = [string]$kv.Value
            deviceSerial    = $primarySerial
            hasFaceTemplate = $false
          }
        }
      }

      $dirPayloads = New-Object System.Collections.ArrayList
      $syncedUsersCount = 0
      foreach ($uObj in $mergedUsers.Values) {
        [void]$dirPayloads.Add($uObj)
        $syncedUsersCount++
        if ($dirPayloads.Count -ge 250) {
          [void](Invoke-ErpWebhook -Path "/api/hr/biometric-users/sync" -PayloadObject $dirPayloads)
          $dirPayloads.Clear()
        }
      }
      if ($dirPayloads.Count -gt 0) {
        [void](Invoke-ErpWebhook -Path "/api/hr/biometric-users/sync" -PayloadObject $dirPayloads)
      }
      $cursorState.lastUserSyncUtc = (Get-Date).ToUniversalTime().ToString("o")
      Write-SyncLog "INFO" "Synced $syncedUsersCount enrolled user directory entries to ERP."
    } catch {
      Write-SyncLog "WARN" "User directory sync skipped: $($_.Exception.Message)"
    }
  }

  if (-not $DryRun -and ($shouldSyncDevices -or $shouldSyncUsers)) {
    ($cursorState | ConvertTo-Json -Depth 4) | Set-Content -Path $CursorPath -Encoding UTF8
  }

  # 3. Continuous adaptive watch loop (6s idle / 2s burst after command / 20s SQL delta)
  if ($WatchSeconds -gt 0 -and -not $DryRun) {
    $watchSw = [System.Diagnostics.Stopwatch]::StartNew()
    $lastSqlCheckSec = 0
    $burstUntilSec = if ($initialExecuted -gt 0) { 30 } else { 0 }

    while ($watchSw.Elapsed.TotalSeconds -lt $WatchSeconds) {
      $sleepSec = if ($watchSw.Elapsed.TotalSeconds -lt $burstUntilSec) { 2 } else { 6 }
      $remaining = [int][Math]::Floor($WatchSeconds - $watchSw.Elapsed.TotalSeconds)
      if ($remaining -lt 2) { break }
      if ($sleepSec -gt $remaining) { $sleepSec = $remaining }
      Start-Sleep -Seconds $sleepSec

      $cmdCount = Invoke-PendingCommandCycle
      if ($cmdCount -gt 0) {
        $burstUntilSec = $watchSw.Elapsed.TotalSeconds + 30
      }

      if (($watchSw.Elapsed.TotalSeconds - $lastSqlCheckSec) -ge 20) {
        $lastSqlCheckSec = $watchSw.Elapsed.TotalSeconds
        Invoke-SqlPunchSyncCycle -QuietWhenEmpty
      }
    }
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
