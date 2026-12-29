package com.flexicom.plexierp

import android.content.Context
import java.util.UUID

object KioskPrefs {
    private const val PREFS_NAME = "plexi_kiosk_prefs"
    private const val KEY_DEVICE_TOKEN = "device_token"
    private const val KEY_KIOSK_LOCKED = "kiosk_locked"
    private const val KEY_SERVER_URL = "server_url"
    private const val KEY_PROMPTED_GUARD = "prompted_guard_once"

    const val DEFAULT_SERVER_URL = "https://plexi-erp-two.vercel.app"

    fun getOrCreateDeviceToken(context: Context): String {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val existing = prefs.getString(KEY_DEVICE_TOKEN, null)
        if (!existing.isNullOrBlank() && existing.length >= 12) {
            return existing
        }
        val generated = "and-${UUID.randomUUID()}"
        prefs.edit().putString(KEY_DEVICE_TOKEN, generated).apply()
        return generated
    }

    fun setDeviceToken(context: Context, token: String?) {
        if (token.isNullOrBlank() || token.length < 12) return
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_DEVICE_TOKEN, token.trim())
            .apply()
    }

    fun isKioskLocked(context: Context): Boolean {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getBoolean(KEY_KIOSK_LOCKED, false)
    }

    fun setKioskLocked(context: Context, locked: Boolean) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_KIOSK_LOCKED, locked)
            .apply()
    }

    fun getServerUrl(context: Context): String {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_SERVER_URL, DEFAULT_SERVER_URL) ?: DEFAULT_SERVER_URL
    }

    fun hasPromptedGuardSetup(context: Context): Boolean {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getBoolean(KEY_PROMPTED_GUARD, false)
    }

    fun markPromptedGuardSetup(context: Context, value: Boolean) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_PROMPTED_GUARD, value)
            .apply()
    }
}
