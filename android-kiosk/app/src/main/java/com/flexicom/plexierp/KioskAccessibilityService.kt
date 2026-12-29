package com.flexicom.plexierp

import android.accessibilityservice.AccessibilityService
import android.content.Intent
import android.view.accessibility.AccessibilityEvent

class KioskAccessibilityService : AccessibilityService() {

    private val allowedPackages = setOf(
        "com.flexicom.plexierp",
        "com.android.printspooler",
        "com.google.android.permissioncontroller",
        "com.android.permissioncontroller"
    )

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event?.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
        if (!KioskPrefs.isKioskLocked(this)) return

        val pkg = event.packageName?.toString() ?: return
        if (pkg in allowedPackages) return

        // Pull Plexi ERP immediately back to foreground whenever another app or Settings opens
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
