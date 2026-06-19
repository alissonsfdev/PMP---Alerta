import 'dart:async';
import 'dart:math';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../models/assistida.dart';
import '../models/patrol.dart';
import '../models/posto_fixo.dart';
import '../services/patrol_flow_service.dart';
import '../services/location_service.dart';
import '../services/native_bridge.dart';
import '../services/permission_service.dart';
import '../services/realtime_service.dart';
import '../services/supabase_service.dart';
import '../services/log_service.dart';
import '../services/active_operation_service.dart';
import 'auth_store.dart';

enum PatrolPhase { idle, active, paused }

class PatrolState {
  final PatrolPhase phase;
  final Patrol? activePatrol;
  final List<PatrolFilaItem> filaItems;
  final String? currentTargetId;
  final String? currentTargetName;
  final int cycleNumber;
  final int visitedCount;
  final int totalCount;
  final bool isLoading;
  final String? error;
  final bool isDwelling;
  final int dwellRemainingSeconds;
  final int dwellTotalSeconds;
  final bool canEndPatrolNow;
  final String endPatrolRuleLabel;
  final String? locationChangedWarning;

  const PatrolState({
    this.phase = PatrolPhase.idle,
    this.activePatrol,
    this.filaItems = const [],
    this.currentTargetId,
    this.currentTargetName,
    this.cycleNumber = 0,
    this.visitedCount = 0,
    this.totalCount = 0,
    this.isLoading = false,
    this.error,
    this.isDwelling = false,
    this.dwellRemainingSeconds = 0,
    this.dwellTotalSeconds = 0,
    this.canEndPatrolNow = false,
    this.endPatrolRuleLabel = '',
    this.locationChangedWarning,
  });

  PatrolState copyWith({
    PatrolPhase? phase,
    Patrol? activePatrol,
    List<PatrolFilaItem>? filaItems,
    String? currentTargetId,
    String? currentTargetName,
    int? cycleNumber,
    int? visitedCount,
    int? totalCount,
    bool? isLoading,
    String? error,
    bool? isDwelling,
    int? dwellRemainingSeconds,
    int? dwellTotalSeconds,
    bool? canEndPatrolNow,
    String? endPatrolRuleLabel,
    Object? locationChangedWarning = _keep,
  }) {
    return PatrolState(
      phase: phase ?? this.phase,
      activePatrol: activePatrol ?? this.activePatrol,
      filaItems: filaItems ?? this.filaItems,
      currentTargetId: currentTargetId ?? this.currentTargetId,
      currentTargetName: currentTargetName ?? this.currentTargetName,
      cycleNumber: cycleNumber ?? this.cycleNumber,
      visitedCount: visitedCount ?? this.visitedCount,
      totalCount: totalCount ?? this.totalCount,
      isLoading: isLoading ?? this.isLoading,
      error: error,
      isDwelling: isDwelling ?? this.isDwelling,
      dwellRemainingSeconds:
          dwellRemainingSeconds ?? this.dwellRemainingSeconds,
      dwellTotalSeconds: dwellTotalSeconds ?? this.dwellTotalSeconds,
      canEndPatrolNow: canEndPatrolNow ?? this.canEndPatrolNow,
      endPatrolRuleLabel: endPatrolRuleLabel ?? this.endPatrolRuleLabel,
      locationChangedWarning: locationChangedWarning == _keep
          ? this.locationChangedWarning
          : locationChangedWarning as String?,
    );
  }

  static const Object _keep = Object();
}

class PatrolNotifier extends StateNotifier<PatrolState> {
  final Ref ref;
  StreamSubscription? _patrolSub;
  Timer? _locationWarningTimer;

  PatrolNotifier(this.ref) : super(const PatrolState());

  /// Check if there's already an active patrol for this operator
  Future<void> checkActivePatrol() async {
    final auth = ref.read(authProvider);
    if (auth.userId == null) return;

    _ensurePatrolRealtime(auth.userId!);

    try {
      final data = await SupabaseService.client
          .from('rotas_ronda')
          .select()
          .eq('admin_id', auth.userId!)
          .eq('status', 'ativa')
          .maybeSingle();

      if (data != null) {
        final patrol = Patrol.fromJson(data);
        await _resumePatrol(patrol);
        // Auto-resume execution if patrol was active but flow service stopped
        if (!PatrolFlowService.isActive && state.activePatrol != null) {
          debugPrint('[Patrol] Auto-resuming execution after restart');
          await startExecution();
        }
      } else if (state.activePatrol != null) {
        // Patrol ended externally (coordinator/system) — clear local state.
        handlePatrolEnd();
      }
    } catch (e) {
      debugPrint('Check active patrol error: $e');
    }
  }

  void _ensurePatrolRealtime(String adminId) {
    _patrolSub?.cancel();
    RealtimeService.subscribePatrol(adminId);
    _patrolSub = RealtimeService.patrolUpdates.listen((data) {
      final status = data['status'] as String?;
      final routeId = data['id'] as String?;

      if (routeId == null) return;
      if (state.activePatrol == null) {
        if (status == 'ativa') {
          checkActivePatrol();
        }
        return;
      }

      if (routeId != state.activePatrol!.id) return;

      if (status == 'finalizada') {
        debugPrint(
          '[Patrol] Rota finalizada em realtime, limpando estado local',
        );
        handlePatrolEnd();
      } else if (status == 'ativa') {
        _refreshFila();
      }
    });
  }

  Future<bool> startPatrol({
    required String mode,
    required List<Assistida> assistidas,
    required List<PostoFixo> postosFixos,
  }) async {
    final auth = ref.read(authProvider);
    if (auth.userId == null || auth.cidadeId == null) return false;
    if (state.activePatrol != null) return false;

    // Ensure permissions before starting
    final hasPermission = await PermissionService.requestPatrolPermissions();
    if (!hasPermission) {
      state = state.copyWith(
        error: 'Permissão de localização é necessária para patrulhar.',
      );
      return false;
    }

    state = state.copyWith(isLoading: true);

    try {
      final isPostoMode = mode == 'postos_fixos';
      final waypoints = <Map<String, dynamic>>[];
      final filaAssistidasIds = <String>[];
      final loc = LocationService.lastLocation;
      if (isPostoMode) {
        final postos = postosFixos.where((p) => p.hasLocation).toList();
        if (postos.isEmpty) {
          state = state.copyWith(
            isLoading: false,
            error: 'Nenhum posto fixo com localização válida.',
          );
          return false;
        }
        if (loc != null) {
          postos.sort((a, b) {
            final dA = _distanceM(
              loc.latitude,
              loc.longitude,
              a.latitude,
              a.longitude,
            );
            final dB = _distanceM(
              loc.latitude,
              loc.longitude,
              b.latitude,
              b.longitude,
            );
            return dA.compareTo(dB);
          });
        }
        for (final p in postos) {
          waypoints.add({
            'id': p.id,
            'nome': p.nome,
            'lat': p.latitude,
            'lng': p.longitude,
            'subtipo': 'POSTO',
            'tipo': 'PATRULHA',
            'origem_evento': 'patrulha_postos',
          });
        }
      } else {
        final candidates = assistidas
            .where(
              (a) =>
                  a.hasLocation &&
                  (a.medidaStatus == MedidaStatus.valida ||
                      a.medidaStatus == MedidaStatus.indeterminada),
            )
            .toList();

        if (candidates.isEmpty) {
          state = state.copyWith(
            isLoading: false,
            error: 'Nenhuma assistida válida com localização.',
          );
          return false;
        }

        if (loc != null) {
          candidates.sort((a, b) {
            final dA = _distanceM(
              loc.latitude,
              loc.longitude,
              a.effectiveLatitude!,
              a.effectiveLongitude!,
            );
            final dB = _distanceM(
              loc.latitude,
              loc.longitude,
              b.effectiveLatitude!,
              b.effectiveLongitude!,
            );
            return dA.compareTo(dB);
          });
        }

        for (final c in candidates) {
          filaAssistidasIds.add(c.id);
          waypoints.add({
            'id': c.id,
            'nome': c.nomeCompleto,
            'lat': c.effectiveLatitude,
            'lng': c.effectiveLongitude,
            'assistida_id': c.id,
            'subtipo': 'ASSISTIDA',
            'tipo': 'PATRULHA',
            'origem_evento': 'patrulha_assistidas',
          });
        }
      }

      final rotaPayload = <String, dynamic>{
        'admin_id': auth.userId,
        'cidade_id': auth.cidadeId,
        'assistidas_ids': filaAssistidasIds,
        'waypoints': waypoints,
        'modo': mode,
        'status': 'ativa',
        'iniciada_em': DateTime.now().toIso8601String(),
      };

      final rotaData = await SupabaseService.client
          .from('rotas_ronda')
          .insert(rotaPayload)
          .select()
          .single();

      final rotaId = rotaData['id'] as String;

      if (filaAssistidasIds.isNotEmpty) {
        final filaInserts = <Map<String, dynamic>>[];
        for (var i = 0; i < filaAssistidasIds.length; i++) {
          filaInserts.add({
            'rota_id': rotaId,
            'assistida_id': filaAssistidasIds[i],
            'admin_id': auth.userId,
            'ordem': i,
            'status': 'pendente',
          });
        }
        await SupabaseService.client.from('patrulha_fila').insert(filaInserts);
      } else if (isPostoMode) {
        // Populate fila with postos_fixos
        final postos = postosFixos.where((p) => p.hasLocation).toList();
        if (postos.isNotEmpty) {
          final filaInserts = <Map<String, dynamic>>[];
          for (var i = 0; i < postos.length; i++) {
            filaInserts.add({
              'rota_id': rotaId,
              'posto_id': postos[i].id,
              'admin_id': auth.userId,
              'ordem': i,
              'status': 'pendente',
            });
          }
          await SupabaseService.client
              .from('patrulha_fila')
              .insert(filaInserts);
        }
      }

      final patrol = Patrol.fromJson(rotaData);
      await _resumePatrol(patrol);

      state = state.copyWith(phase: PatrolPhase.idle, isLoading: false);

      LogService.log(
        'patrol_created',
        details: {
          'route_id': rotaId,
          'mode': mode,
          'points_count': waypoints.length,
        },
      );

      return true;
    } catch (e) {
      state = state.copyWith(
        isLoading: false,
        error: 'Erro ao iniciar patrulha: $e',
      );
      return false;
    }
  }

  static double _distanceM(double lat1, double lon1, double lat2, double lon2) {
    const r = 6371000.0;
    final dLat = (lat2 - lat1) * pi / 180;
    final dLon = (lon2 - lon1) * pi / 180;
    final a =
        sin(dLat / 2) * sin(dLat / 2) +
        cos(lat1 * pi / 180) *
            cos(lat2 * pi / 180) *
            sin(dLon / 2) *
            sin(dLon / 2);
    return r * 2 * atan2(sqrt(a), sqrt(1 - a));
  }

  String _currentPeriodo() {
    final hour = DateTime.now().hour;
    return hour < 12 ? 'manha' : 'tarde';
  }

  /// Start execution of an existing patrol (operator action)
  Future<void> startExecution() async {
    final auth = ref.read(authProvider);
    if (auth.userId == null || auth.cidadeId == null) return;
    if (state.activePatrol == null) return;

    // Ensure permissions before starting
    final hasPermission = await PermissionService.requestPatrolPermissions();
    if (!hasPermission) {
      state = state.copyWith(
        error: 'Permissão de localização é necessária para patrulhar.',
      );
      return;
    }

    state = state.copyWith(phase: PatrolPhase.active, isLoading: true);

    try {
      debugPrint('[Patrol] startExecution: iniciando tracking...');
      // Start location tracking (native foreground service)
      await LocationService.startTracking(auth.userId!, auth.cidadeId!);
      debugPrint('[Patrol] startExecution: tracking iniciado OK');

      // Start listening to backend events (subscriptions + config)
      debugPrint('[Patrol] startExecution: startListening...');
      await PatrolFlowService.startListening(auth.userId!, auth.cidadeId!);
      debugPrint('[Patrol] startExecution: startListening OK');

      // NOW load the route cycle (after tracking + subscriptions are ready)
      final routeId = state.activePatrol!.id;
      debugPrint('[Patrol] startExecution: loadRoute $routeId');
      await PatrolFlowService.loadRoute(routeId);
      debugPrint('[Patrol] startExecution: loadRoute OK');

      // Register progress callback to sync UI state
      PatrolFlowService.onProgressChanged = _syncFromFlowService;
      PatrolFlowService.onPatrolEnded = _onPatrolEndedByCoordinator;
      PatrolFlowService.onAssistidaLocationChanged = _onAssistidaLocationChanged;
      _syncFromFlowService();

      // Request battery optimization exemption
      NativeBridge.requestBatteryOptimizationExemption().catchError((e) {
        debugPrint('Battery opt error: $e');
      });

      state = state.copyWith(isLoading: false);

      // Persist active operation for resume after restart
      _saveActiveOperation();

      LogService.log(
        'patrol_execution_started',
        details: {'route_id': state.activePatrol!.id},
      );
    } catch (e) {
      state = state.copyWith(
        isLoading: false,
        error: 'Erro ao iniciar execução: $e',
      );
    }
  }

  /// Sync UI state from PatrolFlowService progress
  void _syncFromFlowService() {
    state = state.copyWith(
      cycleNumber: PatrolFlowService.cycleNumber,
      visitedCount: PatrolFlowService.visitedCount,
      totalCount: PatrolFlowService.totalCount,
      currentTargetId: PatrolFlowService.currentTargetId,
      currentTargetName: PatrolFlowService.currentTargetName,
      isDwelling: PatrolFlowService.isDwelling,
      dwellRemainingSeconds: PatrolFlowService.dwellRemainingSeconds,
      dwellTotalSeconds: PatrolFlowService.dwellTotalSeconds,
      canEndPatrolNow: PatrolFlowService.canEndPatrolNow,
      endPatrolRuleLabel: PatrolFlowService.endPatrolRuleLabel,
    );
    // Keep persisted active operation in sync with current target
    _saveActiveOperation();
  }

  void _saveActiveOperation() {
    final patrol = state.activePatrol;
    if (patrol == null) return;
    final lat = PatrolFlowService.currentTargetLat;
    final lng = PatrolFlowService.currentTargetLng;
    final name = PatrolFlowService.currentTargetName ?? 'Patrulha';
    if (lat == null || lng == null) return;
    ActiveOperationService.instance.save(ActiveOperation(
      type: ActiveOperationType.patrol,
      id: patrol.id,
      targetLat: lat,
      targetLng: lng,
      targetName: name,
      visited: PatrolFlowService.visitedCount,
      total: PatrolFlowService.totalCount,
      cycleNumber: PatrolFlowService.cycleNumber,
      visitedIds: PatrolFlowService.visitedIdsList,
    ));
  }

  /// Called by PatrolFlowService when the current navigation target
  /// changes location mid-route. Shows an 8-second warning banner.
  void _onAssistidaLocationChanged(String nome) {
    _locationWarningTimer?.cancel();
    state = state.copyWith(
      locationChangedWarning:
          'Localização de $nome foi atualizada. Rota recalculada.',
    );
    _locationWarningTimer = Timer(const Duration(seconds: 8), () {
      if (mounted) {
        state = state.copyWith(locationChangedWarning: null);
      }
    });
  }

  Future<bool> endPatrolByOperator() async {
    final patrol = state.activePatrol;
    final auth = ref.read(authProvider);
    if (patrol == null || auth.userId == null) return false;

    if (!PatrolFlowService.canEndPatrolNow) {
      state = state.copyWith(error: PatrolFlowService.endPatrolRuleLabel);
      return false;
    }

    try {
      final nowIso = DateTime.now().toIso8601String();

      await SupabaseService.client
          .from('rotas_ronda')
          .update({'status': 'finalizada', 'finalizada_em': nowIso})
          .eq('id', patrol.id);

      PatrolFlowService.stopListening();
      await LocationService.stopTracking();

      await SupabaseService.client
          .from('admin_locations')
          .update({
            'is_patrolling': false,
            'is_paused': false,
            'patrol_state': null,
            'current_target_assistida_id': null,
            'patrol_target_name': null,
          })
          .eq('admin_id', auth.userId!);

      state = const PatrolState();
      await ActiveOperationService.instance.clear();

      LogService.log(
        'patrol_ended_by_operator',
        details: {'route_id': patrol.id},
      );
      return true;
    } catch (e) {
      state = state.copyWith(error: 'Erro ao encerrar patrulha: $e');
      return false;
    }
  }

  /// Pause patrol (if allowed)
  Future<bool> pausePatrol(String motivo) async {
    if (state.phase != PatrolPhase.active) return false;
    final patrol = state.activePatrol;
    final auth = ref.read(authProvider);
    if (patrol == null || auth.userId == null) return false;

    try {
      final role = auth.tipo ?? '';
      final isUnlimitedPauseRole = role == 'master' || role == 'coordenador';
      final maxPausas = PatrolFlowService.config.maxPausasPorPeriodo;
      final periodo = _currentPeriodo();

      if (!isUnlimitedPauseRole) {
        if (maxPausas <= 0) {
          state = state.copyWith(
            error: 'Pausas desabilitadas pelo coordenador para esta cidade.',
          );
          return false;
        }

        final today = DateTime.now();
        final startOfDay = DateTime(
          today.year,
          today.month,
          today.day,
        ).toIso8601String();
        final pausesToday = await SupabaseService.client
            .from('patrulha_pausas')
            .select('id')
            .eq('admin_id', auth.userId!)
            .eq('periodo', periodo)
            .gte('pausado_em', startOfDay);

        final pausasRealizadas = (pausesToday as List).length;
        if (pausasRealizadas >= maxPausas) {
          final periodoLabel = periodo == 'manha' ? 'manhã' : 'tarde';
          state = state.copyWith(
            error:
                'Limite de pausas atingido na $periodoLabel ($pausasRealizadas/$maxPausas).',
          );
          return false;
        }
      }

      await SupabaseService.client.from('patrulha_pausas').insert({
        'rota_id': patrol.id,
        'admin_id': auth.userId,
        'pausado_em': DateTime.now().toIso8601String(),
        'motivo': motivo.isEmpty ? null : motivo,
        'periodo': periodo,
      });

      await SupabaseService.client
          .from('admin_locations')
          .update({'is_paused': true})
          .eq('admin_id', auth.userId!);

      PatrolFlowService.pauseFlow();
      await NativeBridge.stopOverlay();

      state = state.copyWith(phase: PatrolPhase.paused, error: null);

      NativeBridge.speak('Patrulha pausada. $motivo').catchError((e) {
        debugPrint('TTS error: $e');
      });

      LogService.log(
        'patrol_paused',
        details: {'route_id': patrol.id, 'motivo': motivo},
      );
      return true;
    } catch (e) {
      state = state.copyWith(error: 'Erro ao pausar patrulha: $e');
      return false;
    }
  }

  /// Resume from pause
  Future<void> resumePatrol() async {
    if (state.phase != PatrolPhase.paused) return;
    final patrol = state.activePatrol;
    final auth = ref.read(authProvider);
    if (patrol == null || auth.userId == null) return;

    try {
      // Close open pause
      final openPauses = await SupabaseService.client
          .from('patrulha_pausas')
          .select()
          .eq('rota_id', patrol.id)
          .eq('admin_id', auth.userId!)
          .isFilter('retomado_em', null);

      for (final pause in openPauses) {
        await SupabaseService.client
            .from('patrulha_pausas')
            .update({'retomado_em': DateTime.now().toIso8601String()})
            .eq('id', pause['id']);
      }

      await SupabaseService.client
          .from('admin_locations')
          .update({'is_paused': false, 'is_patrolling': true})
          .eq('admin_id', auth.userId!);

      PatrolFlowService.resumeFlow();
      state = state.copyWith(phase: PatrolPhase.active, error: null);

      NativeBridge.speak('Patrulha retomada.').catchError((e) {
        debugPrint('TTS error: $e');
      });

      // Navigate to current target again
      if (PatrolFlowService.currentRouteId != null) {
        await PatrolFlowService.navigateToNext(
          PatrolFlowService.currentRouteId!,
        );
      }

      LogService.log('patrol_resumed', details: {'route_id': patrol.id});
    } catch (e) {
      debugPrint('Resume error: $e');
    }
  }

  /// Perform check-in at current location
  Future<bool> performCheckIn() async {
    final auth = ref.read(authProvider);
    final loc = LocationService.lastLocation;
    final targetId = state.currentTargetId;

    if (auth.userId == null ||
        auth.cidadeId == null ||
        loc == null ||
        targetId == null) {
      return false;
    }

    final success = await PatrolFlowService.performCheckIn(
      assistidaId: targetId,
      adminId: auth.userId!,
      cidadeId: auth.cidadeId!,
      latitude: loc.latitude,
      longitude: loc.longitude,
    );

    if (success) {
      await _refreshFila();
    }

    return success;
  }

  Future<void> _resumePatrol(Patrol patrol) async {
    // Load fila with both assistida and posto names
    final filaData = await SupabaseService.client
        .from('patrulha_fila')
        .select('*, assistida:assistida_id(nome_completo), posto:posto_id(nome)')
        .eq('rota_id', patrol.id)
        .order('ordem');

    final fila = filaData.map((j) => PatrolFilaItem.fromJson(j)).toList();
    final visited = fila
        .where((f) => f.status == PatrolFilaStatus.visitada)
        .length;
    final current =
        fila
            .where((f) => f.status == PatrolFilaStatus.emAtendimento)
            .firstOrNull ??
        fila.where((f) => f.status == PatrolFilaStatus.pendente).firstOrNull;

    // Get name of current target
    String? currentName;
    if (current != null) {
      currentName = current.nome;
    }

    state = state.copyWith(
      activePatrol: patrol,
      filaItems: fila,
      currentTargetId: current?.targetId,
      currentTargetName: currentName,
      visitedCount: visited,
      totalCount: fila.length,
    );

    // Note: don't start PatrolFlowService here.
    // It will be started by startExecution() when user taps "Executar".
    // Starting here AND in startExecution causes a double-init race condition.
  }

  Future<void> _refreshFila() async {
    final patrol = state.activePatrol;
    if (patrol == null) return;

    final filaData = await SupabaseService.client
        .from('patrulha_fila')
        .select('*, assistida:assistida_id(nome_completo), posto:posto_id(nome)')
        .eq('rota_id', patrol.id)
        .order('ordem');

    final fila = filaData.map((j) => PatrolFilaItem.fromJson(j)).toList();
    final visited = fila
        .where((f) => f.status == PatrolFilaStatus.visitada)
        .length;
    final current = fila
        .where(
          (f) =>
              f.status == PatrolFilaStatus.pendente ||
              f.status == PatrolFilaStatus.emAtendimento,
        )
        .firstOrNull;

    state = state.copyWith(
      filaItems: fila,
      visitedCount: visited,
      currentTargetId: current?.targetId,
      currentTargetName: current?.nome,
    );
  }

  /// Called when the coordinator ends the patrol remotely
  void _onPatrolEndedByCoordinator() {
    debugPrint('[Patrol] Patrulha encerrada pelo coordenador — resetando UI');
    PatrolFlowService.onProgressChanged = null;
    PatrolFlowService.onPatrolEnded = null;
    // Stop tracking FIRST to prevent race condition with is_patrolling upsert
    PatrolFlowService.stopListening();
    LocationService.stopTracking();
    ActiveOperationService.instance.clear();
    final auth = ref.read(authProvider);
    if (auth.userId != null) {
      SupabaseService.client
          .from('admin_locations')
          .update({
            'is_patrolling': false,
            'is_paused': false,
            'patrol_state': null,
            'current_target_assistida_id': null,
            'patrol_target_name': null,
          })
          .eq('admin_id', auth.userId!)
          .then((_) {})
          .catchError((_) {});
    }
    state = const PatrolState();
  }

  /// Clean up when patrol ends (operator-initiated)
  void handlePatrolEnd() {
    final routeId = PatrolFlowService.currentRouteId;
    PatrolFlowService.onProgressChanged = null;
    PatrolFlowService.onPatrolEnded = null;
    PatrolFlowService.stopListening();
    LocationService.stopTracking();
    ActiveOperationService.instance.clear();
    final auth = ref.read(authProvider);
    if (auth.userId != null) {
      // Finalize rotas_ronda so web dashboard sees patrol ended
      if (routeId != null) {
        SupabaseService.client
            .from('rotas_ronda')
            .update({
              'status': 'finalizada',
              'finalizada_em': DateTime.now().toIso8601String(),
            })
            .eq('id', routeId)
            .eq('status', 'ativa')
            .then((_) {
              debugPrint('[Patrol] rotas_ronda finalizada: $routeId');
            })
            .catchError((_) {});
      }
      // Update admin_locations AFTER stopping tracking to avoid race
      SupabaseService.client
          .from('admin_locations')
          .update({
            'is_patrolling': false,
            'is_paused': false,
            'patrol_state': null,
            'current_target_assistida_id': null,
            'patrol_target_name': null,
          })
          .eq('admin_id', auth.userId!)
          .then((_) {})
          .catchError((_) {});
    }
    state = const PatrolState();
  }

  @override
  void dispose() {
    _patrolSub?.cancel();
    PatrolFlowService.onProgressChanged = null;
    PatrolFlowService.onPatrolEnded = null;
    PatrolFlowService.stopListening();
    super.dispose();
  }
}

final patrolProvider = StateNotifierProvider<PatrolNotifier, PatrolState>((
  ref,
) {
  return PatrolNotifier(ref);
});
