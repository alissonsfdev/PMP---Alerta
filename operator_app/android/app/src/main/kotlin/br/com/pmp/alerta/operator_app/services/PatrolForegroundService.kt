package br.com.pmp.alerta.operator_app.services

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.PackageManager
import android.location.Location
import android.util.Log
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.google.android.gms.location.*
import br.com.pmp.alerta.operator_app.MainActivity
import kotlin.math.*

class PatrolForegroundService : Service() {

    companion object {
        const val CHANNEL_ID = "patrol_tracking_channel"
        const val NOTIFICATION_ID = 1001
        const val ACTION_START = "ACTION_START_TRACKING"
        const val ACTION_STOP = "ACTION_STOP_TRACKING"
        const val ACTION_SET_TARGET = "ACTION_SET_TARGET"
        const val ACTION_CLEAR_TARGET = "ACTION_CLEAR_TARGET"
        const val ACTION_OPEN_NAVIGATION = "ACTION_OPEN_NAVIGATION"
        const val ACTION_LOCATION_UPDATE = "br.com.pmp.alerta.LOCATION_UPDATE"
        const val ACTION_GEOFENCE_ENTER = "br.com.pmp.alerta.GEOFENCE_ENTER"
        private const val TAG = "PatrolNav"
    }

    private lateinit var fusedLocationClient: FusedLocationProviderClient
    private var locationCallback: LocationCallback? = null

    private var highFrequencyMs: Long = 3000
    private var lowFrequencyMs: Long = 10000
    private var stationarySpeedMps: Float = 0.8f
    private var isHighFrequency = true

    // Geofence target
    private var targetId: String? = null
    private var targetName: String? = null
    private var targetLat: Double = 0.0
    private var targetLng: Double = 0.0
    private var targetRadius: Double = 30.0
    private var insideGeofence = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        fusedLocationClient = LocationServices.getFusedLocationProviderClient(this)
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_START -> {
                highFrequencyMs = intent.getLongExtra("highFrequencyMs", 3000)
                lowFrequencyMs = intent.getLongExtra("lowFrequencyMs", 10000)
                stationarySpeedMps = intent.getFloatExtra("stationarySpeedMps", 0.8f)
                PatrolStateStore.setTrackingEnabled(
                    context = this,
                    enabled = true,
                    highFrequencyMs = highFrequencyMs,
                    lowFrequencyMs = lowFrequencyMs,
                    stationarySpeedMps = stationarySpeedMps
                )
                try {
                    startForegroundTracking()
                } catch (e: Exception) {
                    Log.e(TAG, "ACTION_START failed", e)
                    stopSelf()
                }
            }
            ACTION_STOP -> {
                PatrolStateStore.setTrackingEnabled(this, false)
                PatrolWorkScheduler.cancel(this)
                stopTracking()
                // Explicitly cancel the notification to guarantee removal
                val nm = getSystemService(NotificationManager::class.java)
                nm.cancel(NOTIFICATION_ID)
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
            }
            ACTION_SET_TARGET -> {
                targetId = intent.getStringExtra("targetId")
                targetName = intent.getStringExtra("targetName")
                targetLat = intent.getDoubleExtra("latitude", 0.0)
                targetLng = intent.getDoubleExtra("longitude", 0.0)
                targetRadius = intent.getDoubleExtra("radiusMeters", 30.0)
                insideGeofence = false

                val shouldOpenNavigation = intent.getBooleanExtra("openNavigation", false)
                val provider = intent.getStringExtra("provider") ?: "google"
                Log.d(TAG, "ACTION_SET_TARGET id=$targetId lat=$targetLat lng=$targetLng openNavigation=$shouldOpenNavigation")
                if (shouldOpenNavigation) {
                    openNavigationWithRetry(targetLat, targetLng, provider)
                }
            }
            ACTION_CLEAR_TARGET -> {
                targetId = null
                targetName = null
                insideGeofence = false
            }
            ACTION_OPEN_NAVIGATION -> {
                val lat = intent.getDoubleExtra("latitude", 0.0)
                val lng = intent.getDoubleExtra("longitude", 0.0)
                val provider = intent.getStringExtra("provider") ?: "google"
                Log.d(TAG, "ACTION_OPEN_NAVIGATION lat=$lat lng=$lng provider=$provider")
                openNavigationWithRetry(lat, lng, provider)
            }
        }
        return START_STICKY
    }

    private fun openNavigationWithRetry(lat: Double, lng: Double, provider: String) {
        openNavigation(lat, lng, provider)
        // Retry shortly after the first intent to force route refresh in Maps
        // when it is already in foreground navigation mode.
        Handler(Looper.getMainLooper()).postDelayed({
            openNavigation(lat, lng, provider)
        }, 1200)
    }

    private fun openNavigation(lat: Double, lng: Double, provider: String) {
        try {
            val uri = when (provider) {
                "waze" -> Uri.parse("https://waze.com/ul?ll=$lat,$lng&navigate=yes")
                else -> Uri.parse("google.navigation:q=$lat,$lng")
            }
            val intent = Intent(Intent.ACTION_VIEW, uri).apply {
                if (provider == "google") {
                    setPackage("com.google.android.apps.maps")
                }
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
                addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP)
            }
            Log.d(TAG, "openNavigation intent=$uri")
            startActivity(intent)
            Log.d(TAG, "openNavigation success")
        } catch (_: Exception) {
            try {
                val uri = Uri.parse("https://www.google.com/maps/dir/?api=1&destination=$lat,$lng&travelmode=driving")
                val intent = Intent(Intent.ACTION_VIEW, uri).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
                    addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP)
                }
                Log.w(TAG, "openNavigation primary failed, fallback=$uri")
                startActivity(intent)
                Log.d(TAG, "openNavigation fallback success")
            } catch (e: Exception) {
                Log.e(TAG, "openNavigation fallback failed", e)
            }
        }
    }

    private fun startForegroundTracking() {
        val notification = buildNotification("Patrulha em andamento...")
        startForeground(NOTIFICATION_ID, notification)
        requestLocationUpdates(highFrequencyMs)
    }

    @Suppress("MissingPermission")
    private fun requestLocationUpdates(intervalMs: Long) {
        stopTracking()

        val hasFineLocation = ContextCompat.checkSelfPermission(
            this,
            android.Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        if (!hasFineLocation) {
            Log.w(TAG, "requestLocationUpdates aborted: location permission not granted")
            return
        }

        val request = LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, intervalMs)
            .setMinUpdateIntervalMillis(intervalMs / 2)
            .setMaxUpdateDelayMillis(intervalMs * 2)
            .build()

        locationCallback = object : LocationCallback() {
            override fun onLocationResult(result: LocationResult) {
                result.lastLocation?.let { location ->
                    handleLocation(location)
                }
            }
        }

        try {
            fusedLocationClient.requestLocationUpdates(
                request,
                locationCallback!!,
                Looper.getMainLooper()
            )
        } catch (e: SecurityException) {
            Log.e(TAG, "requestLocationUpdates security error", e)
        } catch (e: Exception) {
            Log.e(TAG, "requestLocationUpdates unexpected error", e)
        }
    }

    private fun handleLocation(location: Location) {
        // Broadcast location to Flutter
        val intent = Intent(ACTION_LOCATION_UPDATE).apply {
            setPackage(packageName)
            putExtra("latitude", location.latitude)
            putExtra("longitude", location.longitude)
            putExtra("accuracy", location.accuracy)
            putExtra("speed", location.speed)
            putExtra("heading", location.bearing)
            putExtra("timestamp", location.time)
        }
        sendBroadcast(intent)

        // Adaptive frequency
        val isMoving = location.speed > stationarySpeedMps
        if (isMoving && !isHighFrequency) {
            isHighFrequency = true
            requestLocationUpdates(highFrequencyMs)
        } else if (!isMoving && isHighFrequency) {
            isHighFrequency = false
            requestLocationUpdates(lowFrequencyMs)
        }

        // Geofence check
        checkGeofence(location)
    }

    private fun checkGeofence(location: Location) {
        val tid = targetId ?: return

        val distance = haversineDistance(
            location.latitude, location.longitude,
            targetLat, targetLng
        )

        val entryRadius = targetRadius
        // Hysteresis: exit at 1.35x radius
        val exitRadius = targetRadius * 1.35

        if (!insideGeofence && distance <= entryRadius) {
            insideGeofence = true
            val geofenceIntent = Intent(ACTION_GEOFENCE_ENTER).apply {
                setPackage(packageName)
                putExtra("targetId", tid)
                putExtra("targetName", targetName ?: "")
                putExtra("distanceMeters", distance)
                putExtra("timestamp", System.currentTimeMillis())
            }
            sendBroadcast(geofenceIntent)
        } else if (insideGeofence && distance > exitRadius) {
            insideGeofence = false
        }
    }

    private fun haversineDistance(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Double {
        val r = 6371000.0 // Earth radius in meters
        val dLat = Math.toRadians(lat2 - lat1)
        val dLon = Math.toRadians(lon2 - lon1)
        val a = sin(dLat / 2).pow(2) +
                cos(Math.toRadians(lat1)) * cos(Math.toRadians(lat2)) *
                sin(dLon / 2).pow(2)
        val c = 2 * atan2(sqrt(a), sqrt(1 - a))
        return r * c
    }

    private fun stopTracking() {
        locationCallback?.let {
            fusedLocationClient.removeLocationUpdates(it)
            locationCallback = null
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Patrulha Ativa",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Rastreamento de localização durante patrulha"
                setShowBadge(false)
            }
            val nm = getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(channel)
        }
    }

    private fun buildNotification(text: String): Notification {
        val pendingIntent = PendingIntent.getActivity(
            this, 0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Patrulha Alerta - Operador")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setOngoing(true)
            .setContentIntent(pendingIntent)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
    }

    override fun onDestroy() {
        stopTracking()
        super.onDestroy()
    }
}
