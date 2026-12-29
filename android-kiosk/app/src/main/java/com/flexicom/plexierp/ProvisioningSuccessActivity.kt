package com.flexicom.plexierp

import android.app.Activity
import android.content.Intent
import android.os.Bundle

/**
 * Launched by Android Setup Wizard after provisioning finishes cleanly. Safe point to apply
 * persistent Home launcher defaults and open the full-screen Plexi ERP shell.
 */
class ProvisioningSuccessActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        KioskAdminReceiver.applyInitialDeviceOwnerDefaults(this)
        val launch = Intent(this, MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }
        startActivity(launch)
        finish()
    }
}
