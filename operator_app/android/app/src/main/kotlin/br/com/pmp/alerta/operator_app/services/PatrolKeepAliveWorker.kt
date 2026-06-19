package br.com.pmp.alerta.operator_app.services

import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters

class PatrolKeepAliveWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        if (!PatrolStateStore.isTrackingEnabled(applicationContext)) {
            return Result.success()
        }
        val intent = Intent(applicationContext, PatrolForegroundService::class.java).apply {
            action = PatrolForegroundService.ACTION_START
            putExtra("highFrequencyMs", PatrolStateStore.highFrequencyMs(applicationContext))
            putExtra("lowFrequencyMs", PatrolStateStore.lowFrequencyMs(applicationContext))
            putExtra("stationarySpeedMps", PatrolStateStore.stationarySpeedMps(applicationContext))
        }
        ContextCompat.startForegroundService(applicationContext, intent)
        return Result.success()
    }
}
