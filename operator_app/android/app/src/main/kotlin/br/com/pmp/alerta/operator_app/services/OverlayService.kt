package br.com.pmp.alerta.operator_app.services

import android.annotation.SuppressLint
import android.app.Service
import android.content.Intent
import android.graphics.PixelFormat
import android.os.Build
import android.os.CountDownTimer
import android.os.IBinder
import android.view.Gravity
import android.view.LayoutInflater
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import br.com.pmp.alerta.operator_app.MainActivity

class OverlayService : Service() {

    companion object {
        const val ACTION_START = "OVERLAY_START"
        const val ACTION_UPDATE = "OVERLAY_UPDATE"
        const val ACTION_STOP = "OVERLAY_STOP"
    }

    private var windowManager: WindowManager? = null
    private var overlayView: View? = null
    private var countdownTimer: CountDownTimer? = null

    // View references
    private var tvTitle: TextView? = null
    private var tvStatus: TextView? = null
    private var tvTime: TextView? = null
    private var tvNextAction: TextView? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_START -> {
                val mode = intent.getStringExtra("mode") ?: "patrulha"
                val title = intent.getStringExtra("title") ?: ""
                val remainingSeconds = intent.getIntExtra("remainingSeconds", 0)
                val status = intent.getStringExtra("status") ?: ""
                val nextAction = intent.getStringExtra("nextAction") ?: ""
                showOverlay(mode, title, remainingSeconds, status, nextAction)
            }
            ACTION_UPDATE -> {
                val title = intent.getStringExtra("title") ?: ""
                val remainingSeconds = intent.getIntExtra("remainingSeconds", 0)
                val status = intent.getStringExtra("status") ?: ""
                val nextAction = intent.getStringExtra("nextAction") ?: ""
                updateContent(title, remainingSeconds, status, nextAction)
            }
            ACTION_STOP -> {
                removeOverlay()
                stopSelf()
            }
        }
        return START_NOT_STICKY
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun showOverlay(mode: String, title: String, remainingSeconds: Int, status: String, nextAction: String) {
        if (overlayView != null) {
            updateContent(title, remainingSeconds, status, nextAction)
            return
        }

        windowManager = getSystemService(WINDOW_SERVICE) as WindowManager

        // Build UI programmatically
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(24, 16, 24, 16)

            val bgColor = when (mode) {
                "sos" -> 0xE6D32F2F.toInt()       // Red
                "visita" -> 0xE61565C0.toInt()     // Blue
                else -> 0xE62E7D32.toInt()         // Green
            }
            setBackgroundColor(bgColor)
        }

        tvTitle = TextView(this).apply {
            text = title
            textSize = 14f
            setTextColor(0xFFFFFFFF.toInt())
            typeface = android.graphics.Typeface.DEFAULT_BOLD
        }

        tvStatus = TextView(this).apply {
            text = status
            textSize = 12f
            setTextColor(0xCCFFFFFF.toInt())
        }

        tvTime = TextView(this).apply {
            text = formatTime(remainingSeconds)
            textSize = 18f
            setTextColor(0xFFFFFFFF.toInt())
            typeface = android.graphics.Typeface.DEFAULT_BOLD
        }

        tvNextAction = TextView(this).apply {
            text = nextAction
            textSize = 11f
            setTextColor(0xAAFFFFFF.toInt())
        }

        layout.addView(tvTitle)
        layout.addView(tvStatus)
        layout.addView(tvTime)
        layout.addView(tvNextAction)

        overlayView = layout

        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            else
                @Suppress("DEPRECATION")
                WindowManager.LayoutParams.TYPE_PHONE,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.END
            x = 16
            y = 120
        }

        // Drag support
        var initialX = 0
        var initialY = 0
        var initialTouchX = 0f
        var initialTouchY = 0f

        layout.setOnTouchListener { _, event ->
            when (event.action) {
                MotionEvent.ACTION_DOWN -> {
                    initialX = params.x
                    initialY = params.y
                    initialTouchX = event.rawX
                    initialTouchY = event.rawY
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    params.x = initialX - (event.rawX - initialTouchX).toInt()
                    params.y = initialY + (event.rawY - initialTouchY).toInt()
                    windowManager?.updateViewLayout(overlayView, params)
                    true
                }
                MotionEvent.ACTION_UP -> {
                    val dx = Math.abs(event.rawX - initialTouchX)
                    val dy = Math.abs(event.rawY - initialTouchY)
                    if (dx < 10 && dy < 10) {
                        // Tap - bring app to front
                        val launchIntent = Intent(this, MainActivity::class.java).apply {
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
                        }
                        startActivity(launchIntent)
                    }
                    true
                }
                else -> false
            }
        }

        windowManager?.addView(overlayView, params)

        if (remainingSeconds > 0) {
            startCountdown(remainingSeconds)
        }
    }

    private fun updateContent(title: String, remainingSeconds: Int, status: String, nextAction: String) {
        tvTitle?.text = title
        tvStatus?.text = status
        tvNextAction?.text = nextAction

        if (remainingSeconds > 0) {
            startCountdown(remainingSeconds)
        } else {
            tvTime?.text = ""
        }
    }

    private fun startCountdown(seconds: Int) {
        countdownTimer?.cancel()
        countdownTimer = object : CountDownTimer(seconds * 1000L, 1000) {
            override fun onTick(millisUntilFinished: Long) {
                tvTime?.text = formatTime((millisUntilFinished / 1000).toInt())
            }
            override fun onFinish() {
                tvTime?.text = "00:00"
            }
        }.start()
    }

    private fun formatTime(totalSeconds: Int): String {
        val minutes = totalSeconds / 60
        val seconds = totalSeconds % 60
        return String.format("%02d:%02d", minutes, seconds)
    }

    private fun removeOverlay() {
        countdownTimer?.cancel()
        countdownTimer = null
        overlayView?.let {
            windowManager?.removeView(it)
            overlayView = null
        }
    }

    override fun onDestroy() {
        removeOverlay()
        super.onDestroy()
    }
}
