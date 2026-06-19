import 'package:flutter/foundation.dart';
import '../models/sos_alert.dart';
import 'native_bridge.dart';

class SosAlarmService {
  static final Set<String> _activeIds = <String>{};

  static Future<void> onAlert(SosAlert alert) async {
    if (alert.isActive) {
      final isNew = !_activeIds.contains(alert.id);
      _activeIds.add(alert.id);
      if (isNew) {
        try {
          await NativeBridge.playSosSirene();
        } catch (e) {
          debugPrint('SOS alarm error: $e');
        }
      }
      return;
    }
    _activeIds.remove(alert.id);
  }
}
