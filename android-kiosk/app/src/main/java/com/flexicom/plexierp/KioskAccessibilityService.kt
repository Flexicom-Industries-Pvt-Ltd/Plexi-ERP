package com.flexicom.plexierp

import android.accessibilityservice.AccessibilityService
import android.app.admin.DevicePolicyManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.view.accessibility.AccessibilityEvent
import android.view.inputmethod.InputMethodManager

class KioskAccessibilityService : AccessibilityService() {

    private val allowedPackages = setOf(
        "com.flexicom.plexierp",
        "android",
        "com.android.printspooler",
        "com.google.android.permissioncontroller",
        "com.android.permissioncontroller",
        "com.google.android.packageinstaller",
        "com.android.packageinstaller"
    )

    private var lastActionMs = 0L

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event?.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
        if (!KioskPrefs.isKioskLocked(this)) return

        // Device Owner uses kernel LockTask; no Accessibility intervention needed
        val dpm = getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
        if (dpm?.isDeviceOwnerApp(packageName) == true) return

        val pkg = event.packageName?.toString() ?: return
        if (pkg in allowedPackages) return

        // Never block active on-screen keyboards (Gboard, Samsung Keyboard, etc.)
        if (isKeyboardPackage(pkg)) return

        val cls = event.className?.toString()?.lowercase() ?: ""

        // Ignore lightweight system overlays (volume slider, toast, keyguard)
        if (pkg == "com.android.systemui") {
            val isRecentsOrShade = cls.contains("recent") ||
                cls.contains("overview") ||
                cls.contains("notificationshade") ||
                cls.contains("qs")

            if (!isRecentsOrShade) return

            val now = System.currentTimeMillis()
            if (now - lastActionMs < 700) return
            lastActionMs = now

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                performGlobalAction(GLOBAL_ACTION_DISMISS_NOTIFICATION_SHADE)
            }
            if (isDefaultHomeApp()) {
                performGlobalAction(GLOBAL_ACTION_HOME)
            } else {
                bringAppToFront()
            }
            return
        }

        val now = System.currentTimeMillis()
        if (now - lastActionMs < 700) return
        lastActionMs = now

        if (isDefaultHomeApp()) {
            performGlobalAction(GLOBAL_ACTION_HOME)
        } else {
            bringAppToFront()
        }
    }

    private fun isKeyboardPackage(pkg: String): Boolean {
        return try {
            val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
            imm?.enabledInputMethodList?.any { it.packageName == pkg } == true
        } catch (_: Exception) {
            false
        }
    }

    private fun isDefaultHomeApp(): Boolean {
        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
        val res = packageManager.resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY)
        return res?.activityInfo?.packageName == packageName
    }

    private fun bringAppToFront() {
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
