import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'services/supabase_service.dart';
import 'services/sos_flow_service.dart';
import 'app.dart';

void main() async {
  runZonedGuarded(
    () async {
      WidgetsFlutterBinding.ensureInitialized();

      FlutterError.onError = (details) {
        FlutterError.presentError(details);
        debugPrint('[FlutterError] ${details.exceptionAsString()}');
      };

      PlatformDispatcher.instance.onError = (error, stack) {
        debugPrint('[PlatformError] $error\n$stack');
        return true;
      };

      await SupabaseService.initialize();
      SosFlowService.instance;
      runApp(const ProviderScope(child: OperatorApp()));
    },
    (error, stack) {
      debugPrint('[UncaughtError] $error\n$stack');
    },
  );
}
