import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import '../models/assistida.dart';
import '../models/operador.dart';
import '../models/sos_alert.dart';
import 'sos_alarm_service.dart';
import 'supabase_service.dart';

/// Manages all Supabase Realtime subscriptions for the operator app.
class RealtimeService {
  static SupabaseClient get _client => SupabaseService.client;

  // Channels
  static RealtimeChannel? _fleetChannel;
  static RealtimeChannel? _sosChannel;
  static RealtimeChannel? _sosPostoChannel;
  static RealtimeChannel? _patrolChannel;
  static RealtimeChannel? _assistidaChannel;

  // Stream controllers
  static final _operadorUpdates = StreamController<Operador>.broadcast();
  static final _sosUpdates = StreamController<SosAlert>.broadcast();
  static final _patrolUpdates = StreamController<Map<String, dynamic>>.broadcast();
  static final _assistidaUpdates = StreamController<Assistida>.broadcast();

  // Public streams
  static Stream<Operador> get operadorUpdates => _operadorUpdates.stream;
  static Stream<SosAlert> get sosUpdates => _sosUpdates.stream;
  static Stream<Map<String, dynamic>> get patrolUpdates => _patrolUpdates.stream;
  static Stream<Assistida> get assistidaUpdates => _assistidaUpdates.stream;

  /// Subscribe to fleet positions for a city
  static void subscribeFleet(String cidadeId) {
    _fleetChannel?.unsubscribe();
    _fleetChannel = _client
        .channel('fleet-positions')
        .onPostgresChanges(
          event: PostgresChangeEvent.all,
          schema: 'public',
          table: 'admin_locations',
          filter: PostgresChangeFilter(
            type: PostgresChangeFilterType.eq,
            column: 'cidade_id',
            value: cidadeId,
          ),
          callback: (payload) {
            try {
              final data = payload.newRecord;
              if (data.isNotEmpty) {
                final op = Operador.fromAdminLocation(data);
                _operadorUpdates.add(op);
              }
            } catch (e) {
              debugPrint('Fleet realtime error: $e');
            }
          },
        )
        .subscribe();
  }

  /// Subscribe to SOS alerts (assistida + posto fixo)
  static void subscribeSos() {
    _sosChannel?.unsubscribe();
    _sosChannel = _client
        .channel('sos-alerts')
        .onPostgresChanges(
          event: PostgresChangeEvent.all,
          schema: 'public',
          table: 'alertas_sos',
          callback: (payload) {
            try {
              final data = payload.newRecord.isNotEmpty
                  ? payload.newRecord
                  : payload.oldRecord;
              if (data.isNotEmpty) {
                final effectiveData = Map<String, dynamic>.from(data);
                // If this came from delete, force inactive status so UI removes it.
                if (payload.newRecord.isEmpty) {
                  effectiveData['status'] = 'finalizado';
                }
                final alert = SosAlert.fromJson(effectiveData);
                _sosUpdates.add(alert);
                unawaited(SosAlarmService.onAlert(alert));
              }
            } catch (e) {
              debugPrint('SOS realtime error: $e');
            }
          },
        )
        .subscribe();

    // Subscribe to posto fixo SOS alerts
    _sosPostoChannel?.unsubscribe();
    _sosPostoChannel = _client
        .channel('sos-posto-alerts')
        .onPostgresChanges(
          event: PostgresChangeEvent.all,
          schema: 'public',
          table: 'alertas_sos_postos',
          callback: (payload) {
            try {
              final data = payload.newRecord.isNotEmpty
                  ? payload.newRecord
                  : payload.oldRecord;
              if (data.isNotEmpty) {
                final effectiveData = Map<String, dynamic>.from(data);
                if (payload.newRecord.isEmpty) {
                  effectiveData['status'] = 'finalizado';
                }
                final alert = SosAlert.fromPostoJson(effectiveData);
                _sosUpdates.add(alert);
                unawaited(SosAlarmService.onAlert(alert));
              }
            } catch (e) {
              debugPrint('SOS Posto realtime error: $e');
            }
          },
        )
        .subscribe();
  }

  /// Subscribe to patrol route changes
  static void subscribePatrol(String adminId) {
    _patrolChannel?.unsubscribe();
    _patrolChannel = _client
        .channel('patrol-updates')
        .onPostgresChanges(
          event: PostgresChangeEvent.all,
          schema: 'public',
          table: 'rotas_ronda',
          filter: PostgresChangeFilter(
            type: PostgresChangeFilterType.eq,
            column: 'admin_id',
            value: adminId,
          ),
          callback: (payload) {
            try {
              final data = payload.newRecord;
              if (data.isNotEmpty) {
                _patrolUpdates.add(data);
              }
            } catch (e) {
              debugPrint('Patrol realtime error: $e');
            }
          },
        )
        .subscribe();
  }

  /// Subscribe to assistida location changes (for dynamic marker updates)
  static void subscribeAssistidas(String cidadeId) {
    _assistidaChannel?.unsubscribe();
    _assistidaChannel = _client
        .channel('assistida-updates')
        .onPostgresChanges(
          event: PostgresChangeEvent.update,
          schema: 'public',
          table: 'assistidas',
          filter: PostgresChangeFilter(
            type: PostgresChangeFilterType.eq,
            column: 'cidade_id',
            value: cidadeId,
          ),
          callback: (payload) {
            try {
              final data = payload.newRecord;
              if (data.isNotEmpty) {
                final a = Assistida.fromJson(data);
                _assistidaUpdates.add(a);
              }
            } catch (e) {
              debugPrint('Assistida realtime error: $e');
            }
          },
        )
        .subscribe();
  }

  /// Unsubscribe all channels
  static void disposeAll() {
    _fleetChannel?.unsubscribe();
    _sosChannel?.unsubscribe();
    _sosPostoChannel?.unsubscribe();
    _patrolChannel?.unsubscribe();
    _assistidaChannel?.unsubscribe();
    _fleetChannel = null;
    _sosChannel = null;
    _sosPostoChannel = null;
    _patrolChannel = null;
    _assistidaChannel = null;
  }
}
