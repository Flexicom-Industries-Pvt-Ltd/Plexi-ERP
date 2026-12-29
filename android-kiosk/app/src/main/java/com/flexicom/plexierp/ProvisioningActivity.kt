package com.flexicom.plexierp

import android.app.Activity
import android.app.admin.DevicePolicyManager
import android.content.Intent
import android.os.Build
import android.os.Bundle

/**
 * Handles Android 10-15 ManagedProvisioning setup wizard callbacks synchronously without
 * interrupting Setup Wizard with MainActivity or LockTask mode before OOBE completes.
 */
class ProvisioningActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        when (intent?.action) {
            "android.app.action.GET_PROVISIONING_MODE" -> {
                val res = Intent()
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val allowedModes =
                        intent?.getIntegerArrayListExtra("android.app.extra.PROVISIONING_ALLOWED_PROVISIONING_MODES")
                    val selectedMode = when {
                        allowedModes.isNullOrEmpty() ->
                            DevicePolicyManager.PROVISIONING_MODE_FULLY_MANAGED_DEVICE
                        allowedModes.contains(DevicePolicyManager.PROVISIONING_MODE_FULLY_MANAGED_DEVICE) ->
                            DevicePolicyManager.PROVISIONING_MODE_FULLY_MANAGED_DEVICE
                        else -> allowedModes[0]
                    }
                    res.putExtra(DevicePolicyManager.EXTRA_PROVISIONING_MODE, selectedMode)
                }
                setResult(RESULT_OK, res)
                finish()
                return
            }

            "android.app.action.ADMIN_POLICY_COMPLIANCE" -> {
                KioskAdminReceiver.applySafeProvisioningPolicies(this)
                setResult(RESULT_OK, Intent())
                finish()
                return
            }

            else -> {
                setResult(RESULT_CANCELED)
                finish()
            }
        }
    }
}
