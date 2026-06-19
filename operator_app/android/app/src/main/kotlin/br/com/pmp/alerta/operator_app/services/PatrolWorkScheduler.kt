package br.com.pmp.alerta.operator_app.services

import android.content.Context
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import java.util.concurrent.TimeUnit

object PatrolWorkScheduler {
    private const val UNIQUE_PERIODIC_NAME = "patrol_keep_alive_periodic"
    private const val UNIQUE_IMMEDIATE_NAME = "patrol_keep_alive_now"

    fun schedule(context: Context) {
        val constraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.NOT_REQUIRED)
            .build()

        val periodic = PeriodicWorkRequestBuilder<PatrolKeepAliveWorker>(
            15,
            TimeUnit.MINUTES
        )
            .setConstraints(constraints)
            .build()

        val immediate = OneTimeWorkRequestBuilder<PatrolKeepAliveWorker>()
            .setConstraints(constraints)
            .build()

        val wm = WorkManager.getInstance(context)
        wm.enqueueUniquePeriodicWork(
            UNIQUE_PERIODIC_NAME,
            ExistingPeriodicWorkPolicy.UPDATE,
            periodic
        )
        wm.enqueueUniqueWork(
            UNIQUE_IMMEDIATE_NAME,
            ExistingWorkPolicy.REPLACE,
            immediate
        )
    }

    fun cancel(context: Context) {
        val wm = WorkManager.getInstance(context)
        wm.cancelUniqueWork(UNIQUE_PERIODIC_NAME)
        wm.cancelUniqueWork(UNIQUE_IMMEDIATE_NAME)
    }
}
