package com.flexicom.plexierp

import android.accessibilityservice.AccessibilityService
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.view.accessibility.AccessibilityEvent

class KioskAccessibilityService : AccessibilityService() {

    private val allowedPackages = setOf(
        "com.flexicom.plexierp",
        "com.android.printspooler",
        "com.google.android.permissioncontroller",
        "com.android.permissioncontroller"
    )

    private var lastActionMs = 0L

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        val type = event?.eventType ?: return
        if (type != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED &&
            type != AccessibilityEvent.TYPE_WINDOWS_CHANGED
        ) return

        if (!KioskPrefs.isKioskLocked(this)) return

        val pkg = event.packageName?.toString()
            ?: rootInActiveWindow?.packageName?.toString()
            ?: return

        if (pkg in allowedPackages) return

        val cls = event.className?.toString()?.lowercase() ?: ""

        if (pkg == "com.android.systemui") {
            val isSystemOverlayOrRecents = cls.contains("recent") ||
                cls.contains("overview") ||
                cls.contains("shade") ||
                cls.contains("notification") ||
                cls.contains("statusbar") ||
                cls.contains("qs") ||
                cls.contains("globalactions") ||
                cls.contains("split")

            if (!isSystemOverlayOrRecents) {
                return
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                performGlobalAction(GLOBAL_ACTION_DISMISS_NOTIFICATION_SHADE)
            }
            if (isDefaultHomeApp()) {
                performGlobalAction(GLOBAL_ACTION_HOME)
            } else {
                performGlobalAction(GLOBAL_ACTION_BACK)
            }
            bringAppToFront()
            return
        }

        // Any other app (Samsung/Xiaomi/Stock Launcher, Chrome, YouTube, Settings, Play Store, Files)
        if (isDefaultHomeApp()) {
            performGlobalAction(GLOBAL_ACTION_HOME)
        }
        bringAppToFront()
    }

    private fun isDefaultHomeApp(): Boolean {
        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
        val res = packageManager.resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY)
        return res?.activityInfo?.packageName == packageName
    }

    private fun bringAppToFront() {
        val now = System.currentTimeMillis()
        if (now - lastActionMs < 60) return
        lastActionMs = now

        val intent = Intent(this, MainActivity::class.java).apply {
            addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or
                    Intent.FLAG_ACTIVITY_SINGLE_TOP
            )
        }
        try {
            startActivity(intent)
        } catch (_: Exception) {
        }
    }

    override fun onInterrupt() {}
}
