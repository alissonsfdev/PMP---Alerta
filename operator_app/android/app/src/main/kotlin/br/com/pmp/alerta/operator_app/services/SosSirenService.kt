package br.com.pmp.alerta.operator_app.services

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicReference
import kotlin.math.PI
import kotlin.math.sin

object SosSirenService {
    private const val SAMPLE_RATE = 44100
    private const val DURATION_SECONDS = 3.0
    private const val AMPLITUDE = 0.3
    private val executor = Executors.newSingleThreadExecutor()
    private val currentTrack = AtomicReference<AudioTrack?>(null)

    fun play() {
        executor.execute {
            stop()
            val totalSamples = (SAMPLE_RATE * DURATION_SECONDS).toInt()
            val pcm = ByteArray(totalSamples * 2)
            for (i in 0 until totalSamples) {
                val t = i.toDouble() / SAMPLE_RATE
                val freq = 600.0 + 600.0 * sin(2.0 * PI * 1.5 * t)
                val sample = (AMPLITUDE * sin(2.0 * PI * freq * t) * Short.MAX_VALUE).toInt().toShort()
                pcm[i * 2] = (sample.toInt() and 0xFF).toByte()
                pcm[i * 2 + 1] = ((sample.toInt() shr 8) and 0xFF).toByte()
            }

            val track = AudioTrack(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build(),
                AudioFormat.Builder()
                    .setSampleRate(SAMPLE_RATE)
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .build(),
                pcm.size,
                AudioTrack.MODE_STATIC,
                AudioManager.AUDIO_SESSION_ID_GENERATE
            )
            currentTrack.set(track)
            track.write(pcm, 0, pcm.size)
            track.play()
        }
    }

    fun stop() {
        val existing = currentTrack.getAndSet(null) ?: return
        try {
            existing.stop()
        } catch (_: Exception) {
        }
        existing.release()
    }
}
