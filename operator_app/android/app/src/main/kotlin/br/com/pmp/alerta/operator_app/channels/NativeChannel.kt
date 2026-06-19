package br.com.pmp.alerta.operator_app.channels

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.ContextCompat
import com.google.android.gms.location.LocationServices
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import br.com.pmp.alerta.operator_app.services.PatrolForegroundService
import br.com.pmp.alerta.operator_app.services.TtsService
import br.com.pmp.alerta.operator_app.services.OverlayService
import br.com.pmp.alerta.operator_app.services.PatrolStateStore
import br.com.pmp.alerta.operator_app.services.PatrolWorkScheduler
import br.com.pmp.alerta.operator_app.services.SosSirenService

class NativeChannel(
    private val activity: Activity,
    private val flutterEngine: FlutterEngine
) : MethodChannel.MethodCallHandler {

    companion object {
        const val METHOD_CHANNEL = "br.com.pmp.alerta/native"
        const val LOCATION_EVENT_CHANNEL = "br.com.pmp.alerta/location_events"
        const val GEOFENCE_EVENT_CHANNEL = "br.com.pmp.alerta/geofence_events"
    }

    private lateinit var methodChannel: MethodChannel
    private lateinit var locationEventChannel: EventChannel
    private lateinit var geofenceEventChannel: EventChannel

    private var locationSink: EventChannel.EventSink? = null
    private var geofenceSink: EventChannel.EventSink? = null

    private val locationReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            intent?.let {
                val data = mapOf(
                    "latitude" to it.getDoubleExtra("latitude", 0.0),
                    "longitude" to it.getDoubleExtra("longitude", 0.0),
                    "accuracy" to it.getFloatExtra("accuracy", 0f).toDouble(),
                    "speed" to it.getFloatExtra("speed", 0f).toDouble(),
                    "heading" to it.getFloatExtra("heading", 0f).toDouble(),
                    "timestamp" to it.getLongExtra("timestamp", 0L)
                )
                activity.runOnUiThread {
                    locationSink?.success(data)
                }
            }
        }
    }

    private val geofenceReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            intent?.let {
                val data = mapOf(
                    "targetId" to (it.getStringExtra("targetId") ?: ""),
                    "targetName" to (it.getStringExtra("targetName") ?: ""),
                    "distanceMeters" to it.getDoubleExtra("distanceMeters", 0.0),
                    "timestamp" to it.getLongExtra("timestamp", 0L)
                )
                activity.runOnUiThread {
                    geofenceSink?.success(data)
                }
            }
        }
    }

    fun register() {
        methodChannel = MethodChannel(
            flutterEngine.dartExecutor.binaryMessenger,
            METHOD_CHANNEL
        )
        methodChannel.setMethodCallHandler(this)

        locationEventChannel = EventChannel(
            flutterEngine.dartExecutor.binaryMessenger,
            LOCATION_EVENT_CHANNEL
        )
        locationEventChannel.setStreamHandler(object : EventChannel.StreamHandler {
            override fun onListen(arguments: Any?, events: EventChannel.EventSink?) {
                locationSink = events
            }
            override fun onCancel(arguments: Any?) {
                locationSink = null
            }
        })

        geofenceEventChannel = EventChannel(
            flutterEngine.dartExecutor.binaryMessenger,
            GEOFENCE_EVENT_CHANNEL
        )
        geofenceEventChannel.setStreamHandler(object : EventChannel.StreamHandler {
            override fun onListen(arguments: Any?, events: EventChannel.EventSink?) {
                geofenceSink = events
            }
            override fun onCancel(arguments: Any?) {
                geofenceSink = null
            }
        })

        val locationFilter = IntentFilter(PatrolForegroundService.ACTION_LOCATION_UPDATE)
        val geofenceFilter = IntentFilter(PatrolForegroundService.ACTION_GEOFENCE_ENTER)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            activity.registerReceiver(locationReceiver, locationFilter, Context.RECEIVER_NOT_EXPORTED)
            activity.registerReceiver(geofenceReceiver, geofenceFilter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            activity.registerReceiver(locationReceiver, locationFilter)
            activity.registerReceiver(geofenceReceiver, geofenceFilter)
        }
    }

    fun dispose() {
        try {
            activity.unregisterReceiver(locationReceiver)
            activity.unregisterReceiver(geofenceReceiver)
        } catch (_: Exception) {}
    }

    override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            // --- Tracking ---
            "startTracking" -> {
                try {
                    val highFreq = call.argument<Int>("highFrequencyMs") ?: 3000
                    val lowFreq = call.argument<Int>("lowFrequencyMs") ?: 10000
                    val stationarySpeed = call.argument<Double>("stationarySpeedMps") ?: 0.8
                    PatrolStateStore.setTrackingEnabled(
                        context = activity,
                        enabled = true,
                        highFrequencyMs = highFreq.toLong(),
                        lowFrequencyMs = lowFreq.toLong(),
                        stationarySpeedMps = stationarySpeed.toFloat()
                    )
                    PatrolWorkScheduler.schedule(activity)
                    val intent = Intent(activity, PatrolForegroundService::class.java).apply {
                        action = PatrolForegroundService.ACTION_START
                        putExtra("highFrequencyMs", highFreq.toLong())
                        putExtra("lowFrequencyMs", lowFreq.toLong())
                        putExtra("stationarySpeedMps", stationarySpeed.toFloat())
                    }
                    ContextCompat.startForegroundService(activity, intent)
                    result.success(true)
                } catch (e: Exception) {
                    result.error("START_TRACKING_FAILED", e.message, null)
                }
            }
            "stopTracking" -> {
                PatrolStateStore.setTrackingEnabled(activity, false)
                PatrolWorkScheduler.cancel(activity)
                val intent = Intent(activity, PatrolForegroundService::class.java).apply {
                    action = PatrolForegroundService.ACTION_STOP
                }
                try {
                    activity.startService(intent)
                } catch (_: Exception) {}
                // Fallback: stop the service directly to guarantee notification removal
                try {
                    activity.stopService(Intent(activity, PatrolForegroundService::class.java))
                } catch (_: Exception) {}
                result.success(true)
            }

            // --- Geofence ---
            "setCurrentTarget" -> {
                val shouldOpenNavigation = call.argument<Boolean>("openNavigation") ?: false
                val intent = Intent(activity, PatrolForegroundService::class.java).apply {
                    action = PatrolForegroundService.ACTION_SET_TARGET
                    putExtra("targetId", call.argument<String>("id") ?: "")
                    putExtra("targetName", call.argument<String>("name") ?: "")
                    putExtra("latitude", call.argument<Double>("latitude") ?: 0.0)
                    putExtra("longitude", call.argument<Double>("longitude") ?: 0.0)
                    putExtra("radiusMeters", call.argument<Double>("radiusMeters") ?: 30.0)
                    putExtra("openNavigation", shouldOpenNavigation)
                    putExtra("provider", "google")
                }
                activity.startService(intent)
                result.success(true)
            }
            "clearCurrentTarget" -> {
                val intent = Intent(activity, PatrolForegroundService::class.java).apply {
                    action = PatrolForegroundService.ACTION_CLEAR_TARGET
                }
                activity.startService(intent)
                result.success(true)
            }

            // --- Navigation ---
            "openNavigation" -> {
                val lat = call.argument<Double>("latitude") ?: 0.0
                val lng = call.argument<Double>("longitude") ?: 0.0
                val provider = call.argument<String>("provider") ?: "google"
                val intent = Intent(activity, PatrolForegroundService::class.java).apply {
                    action = PatrolForegroundService.ACTION_OPEN_NAVIGATION
                    putExtra("latitude", lat)
                    putExtra("longitude", lng)
                    putExtra("provider", provider)
                }
                activity.startService(intent)
                result.success(true)
            }

            // --- TTS ---
            "speak" -> {
                val text = call.argument<String>("text") ?: ""
                TtsService.speak(activity, text)
                result.success(true)
            }
            "stopTts" -> {
                TtsService.stop()
                result.success(true)
            }
            "playSosSirene" -> {
                SosSirenService.play()
                result.success(true)
            }

            // --- Overlay ---
            "canDrawOverlay" -> {
                result.success(Settings.canDrawOverlays(activity))
            }
            "openOverlayPermissionSettings" -> {
                val intent = Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:${activity.packageName}")
                )
                activity.startActivity(intent)
                result.success(true)
            }
            "startOverlay" -> {
                if (!Settings.canDrawOverlays(activity)) {
                    result.error("NO_PERMISSION", "Overlay permission not granted", null)
                    return
                }
                val intent = Intent(activity, OverlayService::class.java).apply {
                    action = OverlayService.ACTION_START
                    putExtra("mode", call.argument<String>("mode") ?: "patrulha")
                    putExtra("title", call.argument<String>("title") ?: "")
                    putExtra("remainingSeconds", call.argument<Int>("remainingSeconds") ?: 0)
                    putExtra("status", call.argument<String>("status") ?: "")
                    putExtra("nextAction", call.argument<String>("nextAction") ?: "")
                }
                activity.startService(intent)
                result.success(true)
            }
            "updateOverlay" -> {
                val intent = Intent(activity, OverlayService::class.java).apply {
                    action = OverlayService.ACTION_UPDATE
                    putExtra("title", call.argument<String>("title") ?: "")
                    putExtra("remainingSeconds", call.argument<Int>("remainingSeconds") ?: 0)
                    putExtra("status", call.argument<String>("status") ?: "")
                    putExtra("nextAction", call.argument<String>("nextAction") ?: "")
                }
                activity.startService(intent)
                result.success(true)
            }
            "stopOverlay" -> {
                val intent = Intent(activity, OverlayService::class.java).apply {
                    action = OverlayService.ACTION_STOP
                }
                activity.startService(intent)
                result.success(true)
            }

            // --- Direct location poll (bypasses EventChannel for background use) ---
            "getLastLocation" -> {
                val hasFineLocation = ContextCompat.checkSelfPermission(
                    activity,
                    android.Manifest.permission.ACCESS_FINE_LOCATION
                ) == PackageManager.PERMISSION_GRANTED
                if (!hasFineLocation) {
                    result.success(null)
                    return
                }
                val fused = LocationServices.getFusedLocationProviderClient(activity)
                fused.lastLocation.addOnSuccessListener { location ->
                    if (location != null) {
                        result.success(mapOf(
                            "latitude" to location.latitude,
                            "longitude" to location.longitude,
                            "accuracy" to location.accuracy.toDouble(),
                            "speed" to location.speed.toDouble(),
                            "heading" to location.bearing.toDouble(),
                            "timestamp" to location.time
                        ))
                    } else {
                        result.success(null)
                    }
                }.addOnFailureListener {
                    result.success(null)
                }
            }

            // --- Battery ---
            "requestBatteryOptimizationExemption" -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    val pm = activity.getSystemService(Context.POWER_SERVICE) as android.os.PowerManager
                    if (!pm.isIgnoringBatteryOptimizations(activity.packageName)) {
                        val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                            data = Uri.parse("package:${activity.packageName}")
                        }
                        activity.startActivity(intent)
                    }
                }
                result.success(true)
            }

            else -> result.notImplemented()
        }
    }

}
