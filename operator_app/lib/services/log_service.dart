import 'package:flutter/foundation.dart';
import 'supabase_service.dart';

/// Simple logging service that stores operational logs in audit_logs.
class LogService {
  static String? _adminId;
  static String? _cidadeId;

  static void configure({required String adminId, required String cidadeId}) {
    _adminId = adminId;
    _cidadeId = cidadeId;
  }

  static Future<void> log(
    String action, {
    Map<String, dynamic>? details,
  }) async {
    // Always print locally
    debugPrint('[LOG] $action ${details ?? ''}');

    if (_adminId == null || _cidadeId == null) return;

    try {
      await SupabaseService.client.from('audit_logs').insert({
        'usuario_id': _adminId,
        'cidade_id': _cidadeId,
        'acao': action,
        'entidade_tipo': 'operator_app',
        'detalhes': details,
      });
    } catch (e) {
      // Fail silently - logging should never break the app
      debugPrint('[LOG ERROR] $e');
    }
  }
}
