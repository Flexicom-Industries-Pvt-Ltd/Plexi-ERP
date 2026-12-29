package com.flexicom.plexierp

import android.app.admin.DeviceAdminReceiver
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build

class KioskAdminReceiver : DeviceAdminReceiver() {
    override fun onEnabled(context: Context, intent: Intent) {
        super.onEnabled(context, intent)
        applySafeProvisioningPolicies(context)
    }

    override fun onProfileProvisioningComplete(context: Context, intent: Intent) {
        super.onProfileProvisioningComplete(context, intent)
        // Do NOT start MainActivity here — interrupting Setup Wizard / ManagedProvisioning
        // mid-handoff causes "Something went wrong" on Android 10-15 QR setups.
        applySafeProvisioningPolicies(context)
    }

    companion object {
        /**
         * Minimal policy setup safe during ManagedProvisioning / ADMIN_POLICY_COMPLIANCE.
         */
        fun applySafeProvisioningPolicies(context: Context) {
            val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager ?: return
            if (!dpm.isDeviceOwnerApp(context.packageName)) return

            val comp = ComponentName(context, KioskAdminReceiver::class.java)
            try {
                dpm.setLockTaskPackages(comp, arrayOf(context.packageName))
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    dpm.setPermissionGrantState(
                        comp,
                        context.packageName,
                        android.Manifest.permission.CAMERA,
                        DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED
                    )
                }
                KioskPrefs.setKioskLocked(context, true)
            } catch (_: Exception) {
            }
        }

        /**
         * Full Device Owner setup invoked once device provisioning has completed.
         */
        fun applyInitialDeviceOwnerDefaults(context: Context) {
            applySafeProvisioningPolicies(context)
            val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager ?: return
            if (!dpm.isDeviceOwnerApp(context.packageName)) return

            val comp = ComponentName(context, KioskAdminReceiver::class.java)
            try {
                val filter = IntentFilter(Intent.ACTION_MAIN).apply {
                    addCategory(Intent.CATEGORY_HOME)
                    addCategory(Intent.CATEGORY_DEFAULT)
                }
                dpm.addPersistentPreferredActivity(
                    comp,
                    filter,
                    ComponentName(context, MainActivity::class.java)
                )
            } catch (_: Exception) {
            }
        }
    }
}
