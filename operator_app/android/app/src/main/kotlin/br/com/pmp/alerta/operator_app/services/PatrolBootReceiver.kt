package br.com.pmp.alerta.operator_app.services

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat

class PatrolBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val receivedAction = intent?.action ?: return
        if (
            receivedAction != Intent.ACTION_BOOT_COMPLETED &&
            receivedAction != Intent.ACTION_MY_PACKAGE_REPLACED
        ) {
            return
        }
        if (!PatrolStateStore.isTrackingEnabled(context)) return
        PatrolWorkScheduler.schedule(context)
        val startIntent = Intent(context, PatrolForegroundService::class.java).apply {
            action = PatrolForegroundService.ACTION_START
            putExtra("highFrequencyMs", PatrolStateStore.highFrequencyMs(context))
            putExtra("lowFrequencyMs", PatrolStateStore.lowFrequencyMs(context))
            putExtra("stationarySpeedMps", PatrolStateStore.stationarySpeedMps(context))
        }
        ContextCompat.startForegroundService(context, startIntent)
    }
}
