import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import '../models/planning_config.dart';
import 'supabase_service.dart';

class PlanningController {
  PlanningController._();

  static final PlanningController instance = PlanningController._();

  PlanningConfig _current = const PlanningConfig(
    raioCheckin: 30,
    raioSos: 100,
    tempoMinimoPadrao: 60,
    tempoPorTipo: {},
    prioridadePorTipo: {},
    autoStartPatrulha: false,
    atualizacaoLocalizacaoIntervalo: 3000,
    toleranciaGps: 1.5,
  );

  RealtimeChannel? _channel;
  final _ctrl = StreamController<PlanningConfig>.broadcast();
  String? _cidadeId;

  PlanningConfig get current => _current;
  Stream<PlanningConfig> get stream => _ctrl.stream;

  Future<void> start(String cidadeId) async {
    _cidadeId = cidadeId;
    await refresh();
    _channel?.unsubscribe();
    _channel = SupabaseService.client
        .channel('planning-config-$cidadeId')
        .onPostgresChanges(
          event: PostgresChangeEvent.all,
          schema: 'public',
          table: 'configuracao_rondas',
          filter: PostgresChangeFilter(
            type: PostgresChangeFilterType.eq,
            column: 'cidade_id',
            value: cidadeId,
          ),
          callback: (_) => refresh(),
        )
        .subscribe();
  }

  Future<void> refresh() async {
    final cidadeId = _cidadeId;
    if (cidadeId == null) return;
    try {
      final data = await SupabaseService.client
          .from('configuracao_rondas')
          .select('*')
          .eq('cidade_id', cidadeId)
          .maybeSingle();
      if (data == null) return;
      _current = PlanningConfig.fromJson(data);
      _ctrl.add(_current);
    } catch (e) {
      debugPrint('PlanningController refresh error: $e');
    }
  }

  void dispose() {
    _channel?.unsubscribe();
    _channel = null;
  }
}
