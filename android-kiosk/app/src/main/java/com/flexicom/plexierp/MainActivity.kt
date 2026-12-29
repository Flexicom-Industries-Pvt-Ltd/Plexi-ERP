package com.flexicom.plexierp

import android.Manifest
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.UserManager
import android.provider.Settings
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private var fileUploadCallback: ValueCallback<Array<Uri>>? = null
    private var policyScheduler: ScheduledExecutorService? = null

    private val fileChooserLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val uris = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
            fileUploadCallback?.onReceiveValue(uris)
            fileUploadCallback = null
        }

    private val cameraPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { _ -> }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        webView = WebView(this)
        setContentView(webView)

        val settings = webView.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.allowFileAccess = true
        settings.mediaPlaybackRequiresUserGesture = false
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        settings.userAgentString = "${settings.userAgentString} PlexiERP-Android/1.0"

        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)

        webView.addJavascriptInterface(PlexiAndroidBridge(), "PlexiAndroid")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val url = request?.url ?: return false
                val host = url.host?.lowercase() ?: ""
                val allowed = host == "plexi-erp-two.vercel.app" ||
                    host == "plexi-erp-plascom.vercel.app" ||
                    host == "plexi-erp.flexicom.in" ||
                    (host.endsWith(".vercel.app") && host.startsWith("plexi-erp")) ||
                    host == "localhost" ||
                    host == "127.0.0.1"

                if (allowed) return false

                if (KioskPrefs.isKioskLocked(this@MainActivity)) {
                    return true
                }

                startActivity(Intent(Intent.ACTION_VIEW, url))
                return true
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                fileUploadCallback?.onReceiveValue(null)
                fileUploadCallback = filePathCallback
                return try {
                    val intent = fileChooserParams?.createIntent()
                    if (intent != null) {
                        fileChooserLauncher.launch(intent)
                        true
                    } else false
                } catch (_: Exception) {
                    fileUploadCallback = null
                    false
                }
            }

            override fun onPermissionRequest(request: PermissionRequest?) {
                runOnUiThread {
                    if (ContextCompat.checkSelfPermission(
                            this@MainActivity,
                            Manifest.permission.CAMERA
                        ) != PackageManager.PERMISSION_GRANTED
                    ) {
                        cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                    }
                    request?.grant(request.resources)
                }
            }
        }

        webView.setDownloadListener { url, userAgent, contentDisposition, mimetype, _ ->
            try {
                if (url.startsWith("http://") || url.startsWith("https://")) {
                    val req = DownloadManager.Request(Uri.parse(url))
                    req.setMimeType(mimetype)
                    val cookies = CookieManager.getInstance().getCookie(url)
                    req.addRequestHeader("cookie", cookies)
                    req.addRequestHeader("User-Agent", userAgent)
                    req.setTitle(URLUtil.guessFileName(url, contentDisposition, mimetype))
                    req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    req.setDestinationInExternalPublicDir(
                        Environment.DIRECTORY_DOWNLOADS,
                        URLUtil.guessFileName(url, contentDisposition, mimetype)
                    )
                    val dm = getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
                    dm.enqueue(req)
                }
            } catch (_: Exception) {
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else if (!KioskPrefs.isKioskLocked(this@MainActivity)) {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })

        val token = KioskPrefs.getOrCreateDeviceToken(this)
        val headers = mapOf("X-Device-Token" to token)
        webView.loadUrl(KioskPrefs.getServerUrl(this), headers)

        applyKioskState(KioskPrefs.isKioskLocked(this))
        startPolicyPolling()
    }

    override fun onResume() {
        super.onResume()
        applyKioskState(KioskPrefs.isKioskLocked(this))
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus && KioskPrefs.isKioskLocked(this)) {
            enableImmersiveFullscreen()
        }
    }

    override fun onDestroy() {
        policyScheduler?.shutdownNow()
        super.onDestroy()
    }

    private fun startPolicyPolling() {
        policyScheduler = Executors.newSingleThreadScheduledExecutor()
        policyScheduler?.scheduleAtFixedRate({
            try {
                val token = KioskPrefs.getOrCreateDeviceToken(this)
                val endpoint = "${KioskPrefs.getServerUrl(this)}/api/devices/policy?token=$token"
                val conn = (URL(endpoint).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 5000
                    readTimeout = 5000
                    requestMethod = "GET"
                }
                if (conn.responseCode == 200) {
                    val body = conn.inputStream.bufferedReader().readText()
                    val json = JSONObject(body)
                    val found = json.optBoolean("found", false)
                    if (found) {
                        val locked = json.optBoolean("kioskLocked", false)
                        if (locked != KioskPrefs.isKioskLocked(this)) {
                            KioskPrefs.setKioskLocked(this, locked)
                            runOnUiThread { applyKioskState(locked) }
                        }
                    }
                }
                conn.disconnect()
            } catch (_: Exception) {
            }
        }, 5, 15, TimeUnit.SECONDS)
    }

    private fun enableImmersiveFullscreen() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.hide(WindowInsetsCompat.Type.systemBars())
        controller.systemBarsBehavior =
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
    }

    private fun disableImmersiveFullscreen() {
        WindowCompat.setDecorFitsSystemWindows(window, true)
        WindowInsetsControllerCompat(window, window.decorView)
            .show(WindowInsetsCompat.Type.systemBars())
    }

    private fun isDeviceProvisionedComplete(): Boolean {
        return try {
            val deviceProvisioned =
                Settings.Global.getInt(contentResolver, Settings.Global.DEVICE_PROVISIONED, 1) == 1
            val userSetupComplete =
                Settings.Secure.getInt(contentResolver, "user_setup_complete", 1) == 1
            deviceProvisioned && userSetupComplete
        } catch (_: Exception) {
            true
        }
    }

    private fun applyKioskState(locked: Boolean) {
        val dpm = getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
        val isDeviceOwner = dpm.isDeviceOwnerApp(packageName)

        if (locked) {
            if (!isDeviceProvisionedComplete()) {
                return
            }
            enableImmersiveFullscreen()
            if (isDeviceOwner) {
                try {
                    KioskAdminReceiver.applyInitialDeviceOwnerDefaults(this)
                    val comp = ComponentName(this, KioskAdminReceiver::class.java)
                    dpm.setLockTaskPackages(comp, arrayOf(packageName))
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        dpm.setStatusBarDisabled(comp, true)
                    }
                    dpm.addUserRestriction(comp, UserManager.DISALLOW_SAFE_BOOT)
                    dpm.setUninstallBlocked(comp, packageName, true)
                    startLockTask()
                } catch (_: Exception) {}
            }
        } else {
            disableImmersiveFullscreen()
            if (isDeviceOwner) {
                try {
                    val comp = ComponentName(this, KioskAdminReceiver::class.java)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        dpm.setStatusBarDisabled(comp, false)
                    }
                    dpm.clearUserRestriction(comp, UserManager.DISALLOW_SAFE_BOOT)
                    dpm.setUninstallBlocked(comp, packageName, false)
                } catch (_: Exception) {}
            }
            try {
                stopLockTask()
            } catch (_: Exception) {}
        }
    }

    inner class PlexiAndroidBridge {
        @JavascriptInterface
        fun isNativeApp(): Boolean = true

        @JavascriptInterface
        fun getDeviceId(): String = KioskPrefs.getOrCreateDeviceToken(this@MainActivity)

        @JavascriptInterface
        fun getDeviceModel(): String = "${Build.MANUFACTURER} ${Build.MODEL}".trim()

        @JavascriptInterface
        fun getAppVersion(): String = "1.0.5"

        @JavascriptInterface
        fun isKioskLocked(): Boolean = KioskPrefs.isKioskLocked(this@MainActivity)

        @JavascriptInterface
        fun setKioskLock(locked: Boolean, deviceToken: String?) {
            KioskPrefs.setDeviceToken(this@MainActivity, deviceToken)
            val prev = KioskPrefs.isKioskLocked(this@MainActivity)
            KioskPrefs.setKioskLocked(this@MainActivity, locked)
            if (prev != locked) {
                runOnUiThread { applyKioskState(locked) }
            }
        }
    }
}
