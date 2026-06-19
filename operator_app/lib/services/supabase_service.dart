import 'package:flutter/foundation.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import '../config/app_config.dart';

class SupabaseService {
  static bool _initialized = false;

  static SupabaseClient get client => Supabase.instance.client;

  static Future<void> initialize() async {
    if (_initialized) return;
    try {
      await Supabase.initialize(
        url: AppConfig.supabaseUrl,
        anonKey: AppConfig.supabaseAnonKey,
        authOptions: const FlutterAuthClientOptions(
          authFlowType: AuthFlowType.implicit,
        ),
        realtimeClientOptions: const RealtimeClientOptions(
          eventsPerSecond: 10,
        ),
      );
      _initialized = true;
      debugPrint('[Supabase] Initialized OK');
    } catch (e, st) {
      debugPrint('[Supabase] Init error: $e\n$st');
      rethrow;
    }
  }

  static RealtimeChannel channel(String name) {
    return client.channel(name);
  }

  static void removeChannel(RealtimeChannel channel) {
    client.removeChannel(channel);
  }
}
