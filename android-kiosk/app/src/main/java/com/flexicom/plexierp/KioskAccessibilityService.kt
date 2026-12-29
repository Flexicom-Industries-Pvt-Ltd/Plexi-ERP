package com.flexicom.plexierp

import android.accessibilityservice.AccessibilityService
import android.content.Intent
import android.os.Build
import android.view.accessibility.AccessibilityEvent

class KioskAccessibilityService : AccessibilityService() {

    private val allowedPackages = setOf(
        "com.flexicom.plexierp",
        "com.android.printspooler",
        "com.google.android.permissioncontroller",
        "com.android.permissioncontroller"
    )

    private var lastBringFrontMs = 0L

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        val type = event?.eventType ?: return
        if (type != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED &&
            type != AccessibilityEvent.TYPE_WINDOWS_CHANGED
        ) return

        if (!KioskPrefs.isKioskLocked(this)) return

        val pkg = event.packageName?.toString() ?: return
        if (pkg in allowedPackages) return

        val cls = event.className?.toString()?.lowercase() ?: ""

        if (pkg == "com.android.systemui") {
            val isRecentsOrShade = cls.contains("recent") ||
                cls.contains("overview") ||
                cls.contains("shade") ||
                cls.contains("notification") ||
                cls.contains("statusbar") ||
                cls.contains("qs") ||
                cls.contains("globalactions")

            if (!isRecentsOrShade) {
                return
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                performGlobalAction(GLOBAL_ACTION_DISMISS_NOTIFICATION_SHADE)
            }
            performGlobalAction(GLOBAL_ACTION_BACK)
            bringAppToFront()
            return
        }

        // Any other launcher, Settings, Chrome, YouTube, Play Store, etc.
        bringAppToFront()
    }

    private fun bringAppToFront() {
        val now = System.currentTimeMillis()
        if (now - lastBringFrontMs < 180) return
        lastBringFrontMs = now

        val intent = Intent(this, MainActivity::class.java).apply {
            addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or
                    Intent.FLAG_ACTIVITY_SINGLE_TOP
            )
        }
        startActivity(intent)
    }

    override fun onInterrupt() {}
}
