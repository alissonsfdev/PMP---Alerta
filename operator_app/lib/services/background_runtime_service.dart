import 'dart:async';
import 'dart:isolate';

class BackgroundRuntimeService {
  static Isolate? _isolate;
  static ReceivePort? _receivePort;
  static StreamSubscription? _subscription;

  static Future<void> start({
    required int intervalMs,
    required Future<void> Function() onTick,
  }) async {
    await stop();
    final receivePort = ReceivePort();
    _receivePort = receivePort;
    _subscription = receivePort.listen((_) {
      onTick();
    });
    _isolate = await Isolate.spawn<_BackgroundRuntimeConfig>(
      _isolateEntry,
      _BackgroundRuntimeConfig(
        sendPort: receivePort.sendPort,
        intervalMs: intervalMs,
      ),
    );
  }

  static Future<void> stop() async {
    await _subscription?.cancel();
    _subscription = null;
    _receivePort?.close();
    _receivePort = null;
    _isolate?.kill(priority: Isolate.immediate);
    _isolate = null;
  }

  static void _isolateEntry(_BackgroundRuntimeConfig config) {
    Timer.periodic(Duration(milliseconds: config.intervalMs), (_) {
      config.sendPort.send(DateTime.now().millisecondsSinceEpoch);
    });
  }
}

class _BackgroundRuntimeConfig {
  final SendPort sendPort;
  final int intervalMs;

  const _BackgroundRuntimeConfig({
    required this.sendPort,
    required this.intervalMs,
  });
}
