package br.com.pmp.alerta.operator_app.services

import android.content.Context

object PatrolStateStore {
    private const val PREF_NAME = "patrol_background_state"
    private const val KEY_TRACKING_ENABLED = "tracking_enabled"
    private const val KEY_HIGH_FREQ_MS = "high_freq_ms"
    private const val KEY_LOW_FREQ_MS = "low_freq_ms"
    private const val KEY_STATIONARY_SPEED = "stationary_speed"

    fun setTrackingEnabled(
        context: Context,
        enabled: Boolean,
        highFrequencyMs: Long = 3000L,
        lowFrequencyMs: Long = 10000L,
        stationarySpeedMps: Float = 0.8f
    ) {
        val prefs = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putBoolean(KEY_TRACKING_ENABLED, enabled)
            .putLong(KEY_HIGH_FREQ_MS, highFrequencyMs)
            .putLong(KEY_LOW_FREQ_MS, lowFrequencyMs)
            .putFloat(KEY_STATIONARY_SPEED, stationarySpeedMps)
            .apply()
    }

    fun isTrackingEnabled(context: Context): Boolean {
        val prefs = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
        return prefs.getBoolean(KEY_TRACKING_ENABLED, false)
    }

    fun highFrequencyMs(context: Context): Long {
        val prefs = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
        return prefs.getLong(KEY_HIGH_FREQ_MS, 3000L)
    }

    fun lowFrequencyMs(context: Context): Long {
        val prefs = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
        return prefs.getLong(KEY_LOW_FREQ_MS, 10000L)
    }

    fun stationarySpeedMps(context: Context): Float {
        val prefs = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
        return prefs.getFloat(KEY_STATIONARY_SPEED, 0.8f)
    }
}
