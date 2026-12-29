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
        applyInitialDeviceOwnerDefaults(context)
    }

    override fun onProfileProvisioningComplete(context: Context, intent: Intent) {
        super.onProfileProvisioningComplete(context, intent)
        applyInitialDeviceOwnerDefaults(context)
        val launch = Intent(context, MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }
        context.startActivity(launch)
    }

    companion object {
        fun applyInitialDeviceOwnerDefaults(context: Context) {
            val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager ?: return
            if (!dpm.isDeviceOwnerApp(context.packageName)) return

            val comp = ComponentName(context, KioskAdminReceiver::class.java)
            try {
                // Set Plexi ERP as the persistent Home activity automatically
                val filter = IntentFilter(Intent.ACTION_MAIN).apply {
                    addCategory(Intent.CATEGORY_HOME)
                    addCategory(Intent.CATEGORY_DEFAULT)
                }
                dpm.addPersistentPreferredActivity(
                    comp,
                    filter,
                    ComponentName(context, MainActivity::class.java)
                )
                dpm.setLockTaskPackages(comp, arrayOf(context.packageName))
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    dpm.setPermissionGrantState(
                        comp,
                        context.packageName,
                        android.Manifest.permission.CAMERA,
                        DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED
                    )
                }
                // Default floor-provisioned devices to locked kiosk out of the box
                KioskPrefs.setKioskLocked(context, true)
            } catch (_: Exception) {
            }
        }
    }
}
