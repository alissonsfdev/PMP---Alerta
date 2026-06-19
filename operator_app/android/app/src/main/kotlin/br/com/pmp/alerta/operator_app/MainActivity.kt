package br.com.pmp.alerta.operator_app

import android.os.Bundle
import android.view.WindowManager
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import br.com.pmp.alerta.operator_app.channels.NativeChannel

class MainActivity : FlutterActivity() {

    private lateinit var nativeChannel: NativeChannel

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        nativeChannel = NativeChannel(this, flutterEngine)
        nativeChannel.register()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    override fun onDestroy() {
        nativeChannel.dispose()
        super.onDestroy()
    }
}
