package com.flexicom.plexierp

import android.app.Activity
import android.app.admin.DevicePolicyManager
import android.content.Intent
import android.os.Build
import android.os.Bundle

class ProvisioningActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val action = intent?.action ?: ""
        when (action) {
            "android.app.action.GET_PROVISIONING_MODE" -> {
                val res = Intent()
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    res.putExtra(
                        DevicePolicyManager.EXTRA_PROVISIONING_MODE,
                        DevicePolicyManager.PROVISIONING_MODE_FULLY_MANAGED_DEVICE
                    )
                }
                setResult(RESULT_OK, res)
                finish()
                return
            }
            "android.app.action.ADMIN_POLICY_COMPLIANCE" -> {
                KioskAdminReceiver.applyInitialDeviceOwnerDefaults(this)
                setResult(RESULT_OK)
                finish()
                return
            }
            else -> {
                KioskAdminReceiver.applyInitialDeviceOwnerDefaults(this)
                val launch = Intent(this, MainActivity::class.java).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                }
                startActivity(launch)
                finish()
            }
        }
    }
}
