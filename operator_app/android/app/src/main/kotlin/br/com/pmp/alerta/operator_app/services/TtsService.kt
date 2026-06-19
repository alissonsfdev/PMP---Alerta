package br.com.pmp.alerta.operator_app.services

import android.content.Context
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import java.util.*
import java.util.concurrent.ConcurrentLinkedQueue

object TtsService {

    private var tts: TextToSpeech? = null
    private var isReady = false
    private val queue = ConcurrentLinkedQueue<String>()
    private var isSpeaking = false
    private var utteranceId = 0

    fun speak(context: Context, text: String) {
        if (text.isBlank()) return
        queue.add(text)
        ensureInitialized(context)
        processQueue()
    }

    fun stop() {
        queue.clear()
        isSpeaking = false
        tts?.stop()
    }

    fun shutdown() {
        stop()
        tts?.shutdown()
        tts = null
        isReady = false
    }

    private fun ensureInitialized(context: Context) {
        if (tts != null) return

        tts = TextToSpeech(context.applicationContext) { status ->
            if (status == TextToSpeech.SUCCESS) {
                val result = tts?.setLanguage(Locale("pt", "BR"))
                if (result == TextToSpeech.LANG_MISSING_DATA || result == TextToSpeech.LANG_NOT_SUPPORTED) {
                    // Fallback to Portuguese (any)
                    tts?.setLanguage(Locale("pt"))
                }
                tts?.setSpeechRate(1.0f)
                tts?.setPitch(1.0f)

                tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(utteranceId: String?) {}
                    override fun onDone(utteranceId: String?) {
                        isSpeaking = false
                        processQueue()
                    }
                    @Deprecated("Deprecated")
                    override fun onError(utteranceId: String?) {
                        isSpeaking = false
                        processQueue()
                    }
                })

                isReady = true
                processQueue()
            }
        }
    }

    private fun processQueue() {
        if (!isReady || isSpeaking) return
        val text = queue.poll() ?: return

        isSpeaking = true
        utteranceId++
        tts?.speak(text, TextToSpeech.QUEUE_FLUSH, null, "utt_$utteranceId")
    }
}
