import 'dart:async';
import 'package:flutter/foundation.dart';
import '../models/sos_alert.dart';
import 'event_controller.dart';
import 'realtime_service.dart';

class RealtimeSync {
  RealtimeSync._();

  static final RealtimeSync instance = RealtimeSync._();

  StreamSubscription<SosAlert>? _sosSub;

  void start({required String cidadeId}) {
    RealtimeService.subscribeSos();
    _sosSub?.cancel();
    _sosSub = RealtimeService.sosUpdates.listen((alert) {
      if (!alert.isActive) return;
      EventController.instance.onSos(alert);
      debugPrint(
        '[RealtimeSync] SOS recebido id=${alert.id} lat=${alert.effectiveLatitude} lng=${alert.effectiveLongitude}',
      );
    });
  }

  void stop() {
    _sosSub?.cancel();
    _sosSub = null;
  }
}
