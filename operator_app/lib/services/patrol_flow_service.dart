// ignore_for_file: unused_element_parameter
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'package:flutter/foundation.dart';
import '../models/assistida.dart';
import '../models/operation_point.dart';
import '../models/sos_alert.dart';
import '../config/app_config.dart';
import 'supabase_service.dart';
import 'native_bridge.dart';
import 'realtime_service.dart';
import 'log_service.dart';
import 'event_controller.dart';
import 'planning_controller.dart';
import 'background_runtime_service.dart';
import 'location_service.dart';

// ── Configuração dinâmica carregada do banco ────────────────────────────

class PatrolConfig {
  final int raioCheckinPatrulhaM;
  final int raioCheckinVisitaM;
  final int tempoPermanenciaBaixoS;
  final int tempoPermanenciaMedioS;
  final int tempoPermanenciaAltoS;
  final int tempoPermanenciaCriticoS;
  final int tempoPermanenciaVisitaS;
  final int maxPausasPorPeriodo;
  final bool relatorioFinalObrigatorio;
  final String horarioInicio;
  final String horarioFim;
  final String? almocoInicio;
  final String? almocoFim;
  final int assistidasPorRota;
  final int intervaloCicloHoras;
  final bool ativo;
  final int minutosAntesFimRelatorio;

  const PatrolConfig({
    this.raioCheckinPatrulhaM = 30,
    this.raioCheckinVisitaM = 30,
    this.tempoPermanenciaBaixoS = 60,
    this.tempoPermanenciaMedioS = 90,
    this.tempoPermanenciaAltoS = 120,
    this.tempoPermanenciaCriticoS = 120,
    this.tempoPermanenciaVisitaS = 300,
    this.maxPausasPorPeriodo = 1,
    this.horarioInicio = '08:00:00',
    this.horarioFim = '22:00:00',
    this.almocoInicio,
    this.almocoFim,
    this.assistidasPorRota = 5,
    this.intervaloCicloHoras = 24,
    this.ativo = true,
    this.minutosAntesFimRelatorio = 15,
    this.relatorioFinalObrigatorio = false,
  });

  factory PatrolConfig.fromJson(Map<String, dynamic> json) {
    final lunchStart =
        (json['almoco_inicio'] ?? json['almoço_inicio']) as String?;
    final lunchEnd = (json['almoco_fim'] ?? json['almoço_fim']) as String?;

    return PatrolConfig(
      raioCheckinPatrulhaM: json['raio_checkin_patrulha_m'] as int? ?? 30,
      raioCheckinVisitaM: json['raio_checkin_visita_m'] as int? ?? 30,
      tempoPermanenciaBaixoS: json['tempo_permanencia_baixo_s'] as int? ?? 60,
      tempoPermanenciaMedioS: json['tempo_permanencia_medio_s'] as int? ?? 90,
      tempoPermanenciaAltoS: json['tempo_permanencia_alto_s'] as int? ?? 120,
      tempoPermanenciaCriticoS:
          json['tempo_permanencia_critico_s'] as int? ?? 120,
      tempoPermanenciaVisitaS:
          json['tempo_permanencia_visita_s'] as int? ?? 300,
      maxPausasPorPeriodo: json['max_pausas_por_periodo'] as int? ?? 1,
      horarioInicio: json['horario_inicio'] as String? ?? '08:00:00',
      horarioFim: json['horario_fim'] as String? ?? '22:00:00',
      almocoInicio: lunchStart,
      almocoFim: lunchEnd,
      assistidasPorRota: json['assistidas_por_rota'] as int? ?? 5,
      intervaloCicloHoras: json['intervalo_ciclo_horas'] as int? ?? 24,
      ativo: json['ativo'] as bool? ?? true,
      minutosAntesFimRelatorio:
          json['minutos_antes_fim_relatorio'] as int? ?? 15,
      relatorioFinalObrigatorio:
          json['relatorio_final_obrigatorio'] as bool? ?? false,
    );
  }
}

// ── Proximity Entry (3-zone geofencing) ─────────────────────────────────

class _ProximityEntry {
  final String assistidaId;
  final int enteredAt;
  bool checkedIn;
  String? checkinId;
  bool approachTriggered;
  bool exitTriggered;
  int? checkoutAt;

  _ProximityEntry({
    required this.assistidaId,
    required this.enteredAt,
    this.approachTriggered = false,
  }) : checkedIn = false,
       exitTriggered = false,
       checkoutAt = null,
       checkinId = null;
}

// ── Assistida Target (internal) ─────────────────────────────────────────

class _AssistidaTarget {
  final String id;
  double lat;
  double lng;
  final String cidadeId;
  final String? nome;
  final OperationPointSubtype subtipo;
  final int prioridade;
  final int tempoMinimo;
  final String origemEvento;

  _AssistidaTarget({
    required this.id,
    required this.lat,
    required this.lng,
    required this.cidadeId,
    this.nome,
    required this.subtipo,
    required this.prioridade,
    required this.tempoMinimo,
    required this.origemEvento,
  });
}

// ── Constants ───────────────────────────────────────────────────────────

const int _maxCycleSize = 15;
const int _approachRadiusM = 120;
const int _exitRadiusM = 50;
const double _maxCheckinSpeedKmh = 10;
const int _coldFlowMinIntervalMs = 15000;
const double _coldFlowMinDistanceM = 60;

class _ScheduleStopWindow {
  final String tipo;
  final String mensagem;

  const _ScheduleStopWindow({required this.tipo, required this.mensagem});
}

/// Orchestrates automatic patrol flow — reacts to backend events
/// without requiring operator interaction.
class PatrolFlowService {
  static Timer? _debounceTimer;
  static String? _lastDestinationId;
  static StreamSubscription? _patrolSub;
  static StreamSubscription? _sosSub;
  static StreamSubscription? _geofenceSub;
  static StreamSubscription? _assistidaSub;
  static StreamSubscription? _locationSub;

  static String? _currentRouteId;
  static String? _currentTargetId;
  static bool _isActive = false;
  static bool _isPaused = false;
  static String? _adminId;
  static String? _cidadeId;
  static StreamSubscription? _planningSub;
  static OperationPointSubtype _activePatrolSubtype =
      OperationPointSubtype.assistida;

  // Dynamic config from DB
  static PatrolConfig _config = const PatrolConfig();

  // Proximity tracking (3-zone geofencing)
  static final Map<String, _ProximityEntry> _proximityMap = {};

  // Cycle management
  static List<_AssistidaTarget> _targetQueue = [];
  static List<_AssistidaTarget> _allTargets = [];
  static final Set<String> _visitedIds = {};
  static int _cycleNumber = 0;
  static String? _lastCycleLastTargetId;

  // Cold flow throttle
  static DateTime? _lastColdFlowUpload;
  static double? _lastColdFlowLat;
  static double? _lastColdFlowLng;

  // Anti-spoofing
  static double? _lastGpsSpeed;

  static bool get isActive => _isActive;
  static bool get isPaused => _isPaused;
  static String? get currentRouteId => _currentRouteId;
  static String? get currentTargetId => _currentTargetId;
  static PatrolConfig get config => _config;
  static int get cycleNumber => _cycleNumber;
  static int get visitedCount => _visitedIds.length;
  static int get totalCount => _allTargets.length;
  static String? get currentTargetName {
    if (_currentTargetId == null) return null;
    return _targetQueue
        .where((t) => t.id == _currentTargetId)
        .firstOrNull
        ?.nome;
  }

  /// Latitude of the current target point (null if no target)
  static double? get currentTargetLat {
    if (_currentTargetId == null) return null;
    return _targetQueue
        .where((t) => t.id == _currentTargetId)
        .firstOrNull
        ?.lat;
  }

  /// Longitude of the current target point (null if no target)
  static double? get currentTargetLng {
    if (_currentTargetId == null) return null;
    return _targetQueue
        .where((t) => t.id == _currentTargetId)
        .firstOrNull
        ?.lng;
  }

  /// Whether the operator is currently dwelling inside the check-in zone
  static bool get isDwelling {
    if (_currentTargetId == null) return false;
    final entry = _proximityMap[_currentTargetId];
    return entry != null && !entry.checkedIn;
  }

  /// Remaining seconds until automatic check-in (0 if not dwelling)
  static int get dwellRemainingSeconds {
    if (_currentTargetId == null) return 0;
    final entry = _proximityMap[_currentTargetId];
    if (entry == null || entry.checkedIn) return 0;
    final elapsed = DateTime.now().millisecondsSinceEpoch - entry.enteredAt;
    final remaining = getDwellTimeMs() - elapsed;
    return remaining > 0 ? (remaining / 1000).ceil() : 0;
  }

  /// Total dwell time required in seconds
  static int get dwellTotalSeconds => (getDwellTimeMs() / 1000).ceil();

  static DateTime? _scheduledEndToday() {
    return _scheduledTimeToday(_config.horarioFim);
  }

  static DateTime? _scheduledLunchStartToday() {
    return _scheduledTimeToday(_config.almocoInicio);
  }

  static DateTime? _scheduledTimeToday(String? hhmmss) {
    if (hhmmss == null || hhmmss.trim().isEmpty) return null;
    final parts = hhmmss.split(':');
    if (parts.length < 2) return null;
    final h = int.tryParse(parts[0]);
    final m = int.tryParse(parts[1]);
    if (h == null || m == null) return null;
    final now = DateTime.now();
    return DateTime(now.year, now.month, now.day, h, m);
  }

  static int get _scheduleLeadMinutes {
    final raw = _config.minutosAntesFimRelatorio;
    if (raw < 5) return 5;
    if (raw > 30) return 30;
    return raw;
  }

  static _ScheduleStopWindow? _getActiveScheduleStopWindow() {
    final now = DateTime.now();
    final lead = _scheduleLeadMinutes;

    final lunchStart = _scheduledLunchStartToday();
    if (lunchStart != null) {
      final lunchWindowStart = lunchStart.subtract(Duration(minutes: lead));
      debugPrint(
        '[PatrolFlow] Schedule check: now=$now, lunchStart=$lunchStart, lunchWindowStart=$lunchWindowStart',
      );
      // Somente janela pré-almoço (X minutos antes do início do almoço).
      if (!now.isBefore(lunchWindowStart) && now.isBefore(lunchStart)) {
        debugPrint('[PatrolFlow] ⏰ DENTRO da janela de almoço!');
        return const _ScheduleStopWindow(
          tipo: 'janela_almoco',
          mensagem: 'Janela de almoço iniciada.',
        );
      }
    }

    final end = _scheduledEndToday();
    if (end != null) {
      final endWindowStart = end.subtract(Duration(minutes: lead));
      debugPrint(
        '[PatrolFlow] Schedule check: now=$now, end=$end, endWindowStart=$endWindowStart',
      );
      if (!now.isBefore(endWindowStart)) {
        debugPrint('[PatrolFlow] ⏰ DENTRO da janela de encerramento!');
        return const _ScheduleStopWindow(
          tipo: 'janela_encerramento',
          mensagem: 'Janela de encerramento iniciada.',
        );
      }
    }

    return null;
  }

  static bool get canEndPatrolNow {
    return _getActiveScheduleStopWindow() != null;
  }

  static String get endPatrolRuleLabel {
    final activeWindow = _getActiveScheduleStopWindow();
    if (activeWindow != null) {
      return 'Encerramento liberado (${activeWindow.mensagem})';
    }

    final lead = _scheduleLeadMinutes;
    final now = DateTime.now();

    final lunchStart = _scheduledLunchStartToday();
    if (lunchStart != null &&
        now.isBefore(lunchStart.subtract(Duration(minutes: lead)))) {
      final lunchWindowStart = lunchStart.subtract(Duration(minutes: lead));
      final lh = lunchWindowStart.hour.toString().padLeft(2, '0');
      final lm = lunchWindowStart.minute.toString().padLeft(2, '0');
      return 'Encerrar só a partir de $lh:$lm (janela pré-almoço).';
    }

    final end = _scheduledEndToday();
    if (end != null) {
      final endWindowStart = end.subtract(Duration(minutes: lead));
      final eh = end.hour.toString().padLeft(2, '0');
      final em = end.minute.toString().padLeft(2, '0');
      if (!now.isBefore(endWindowStart)) {
        return 'Encerramento liberado (fim programado: $eh:$em).';
      }
      final sh = endWindowStart.hour.toString().padLeft(2, '0');
      final sm = endWindowStart.minute.toString().padLeft(2, '0');
      return 'Encerrar só a partir de $sh:$sm (fim programado: $eh:$em).';
    }

    return 'Encerramento permitido.';
  }

  /// Callback invoked when patrol progress changes (check-in, target change, etc.)
  static void Function()? onProgressChanged;

  /// Callback invoked when the coordinator ends the patrol remotely
  static void Function()? onPatrolEnded;

  /// Callback invoked when SOS requires operator decision.
  static void Function(SosAlert alert)? onSosInterventionRequested;

  /// Callback invoked when the current navigation target changes location
  /// mid-route. Provides the assistida name for the UI warning banner.
  static void Function(String nome)? onAssistidaLocationChanged;

  /// Load dynamic patrol config from configuracao_rondas table
  static Future<void> loadPatrolConfig(String cidadeId) async {
    await PlanningController.instance.start(cidadeId);
    final planning = PlanningController.instance.current;
    _config = PatrolConfig(
      raioCheckinPatrulhaM: planning.raioCheckin,
      raioCheckinVisitaM: planning.raioCheckin,
      tempoPermanenciaBaixoS: planning.tempoMinimoPadrao,
      tempoPermanenciaMedioS: planning.tempoMinimoPadrao,
      tempoPermanenciaAltoS: planning.tempoMinimoPadrao,
      tempoPermanenciaCriticoS: planning.tempoMinimoPadrao,
      tempoPermanenciaVisitaS: planning.tempoMinimoPadrao,
    );
  }

  /// Get dwell time in milliseconds (default from config)
  static int getDwellTimeMs() {
    return _dwellTimeMsForTarget();
  }

  static int _dwellTimeMsForTarget([_AssistidaTarget? target]) {
    final current =
        target ??
        _targetQueue.where((t) => t.id == _currentTargetId).firstOrNull;
    final seconds = current?.tempoMinimo ?? _config.tempoPermanenciaBaixoS;
    return seconds * 1000;
  }

  /// Get check-in radius in meters
  static int getCheckinRadiusM() {
    return _config.raioCheckinPatrulhaM;
  }

  /// Start listening to patrol events from backend.
  static Future<void> startListening(String adminId, String cidadeId) async {
    _isActive = true;
    _isPaused = false;
    _adminId = adminId;
    _cidadeId = cidadeId;

    // Load dynamic config
    await loadPatrolConfig(cidadeId);

    _planningSub?.cancel();
    _planningSub = PlanningController.instance.stream.listen((planning) {
      _config = PatrolConfig(
        raioCheckinPatrulhaM: planning.raioCheckin,
        raioCheckinVisitaM: planning.raioCheckin,
        tempoPermanenciaBaixoS: planning.tempoMinimoPadrao,
        tempoPermanenciaMedioS: planning.tempoMinimoPadrao,
        tempoPermanenciaAltoS: planning.tempoMinimoPadrao,
        tempoPermanenciaCriticoS: planning.tempoMinimoPadrao,
        tempoPermanenciaVisitaS: planning.tempoMinimoPadrao,
      );
      debugPrint('[PatrolFlow] Config atualizada em tempo real');
    });

    // Listen to patrol route changes
    RealtimeService.subscribePatrol(adminId);
    _patrolSub = RealtimeService.patrolUpdates.listen(_onPatrolUpdate);

    // Listen to SOS alerts (priority routing)
    RealtimeService.subscribeSos();
    _sosSub = RealtimeService.sosUpdates.listen(_onSosUpdate);

    // Listen to geofence enter events from native
    _geofenceSub = NativeBridge.geofenceEvents.listen(_onGeofenceEnter);

    // Listen to assistida location changes
    RealtimeService.subscribeAssistidas(cidadeId);
    _assistidaSub = RealtimeService.assistidaUpdates.listen(_onAssistidaUpdate);

    // Listen to GPS for proximity checks + cold flow throttle
    _locationSub = NativeBridge.locationUpdates.listen(_onLocationUpdate);

    BackgroundRuntimeService.start(
      intervalMs: PlanningController.instance.current.atualizacaoLocalizacaoIntervalo,
      onTick: () async {
        await _pollNativeLocationIfStale();
        await _processDwellCheckins();
        await _checkPatrolStillActive();
      },
    );

    debugPrint(
      '[PatrolFlow] startListening completo (admin=$adminId, cidade=$cidadeId)',
    );
  }

  /// Public: load an existing route's cycle and navigate to the first target.
  static Future<void> loadRoute(String routeId) async {
    _currentRouteId = routeId;
    debugPrint('[PatrolFlow] loadRoute chamado: routeId=$routeId');
    await _loadAndBuildCycle(routeId);
  }

  static void stopListening() {
    _isActive = false;
    _isPaused = false;
    _adminId = null;
    _cidadeId = null;
    _patrolSub?.cancel();
    _sosSub?.cancel();
    _geofenceSub?.cancel();
    _assistidaSub?.cancel();
    _locationSub?.cancel();
    _planningSub?.cancel();
    PlanningController.instance.dispose();
    BackgroundRuntimeService.stop();
    _debounceTimer?.cancel();
    _lastDestinationId = null;
    _proximityMap.clear();
    _targetQueue.clear();
    _allTargets.clear();
    _visitedIds.clear();
    _cycleNumber = 0;
    _currentTargetId = null;
    _lastColdFlowUpload = null;
    _lastColdFlowLat = null;
    _lastColdFlowLng = null;
    _lastPatrolCheckAt = null;
  }

  // --- Native location poll (bypasses EventChannel for background) ---

  static int _lastNativePollTs = 0;

  static Future<void> _pollNativeLocationIfStale() async {
    if (!_isActive || _isPaused) return;
    final lastTs = LocationService.lastLocation?.timestamp ?? 0;
    final nowMs = DateTime.now().millisecondsSinceEpoch;
    if (nowMs - lastTs < 5000) return;
    try {
      final loc = await NativeBridge.getLastLocation();
      if (loc == null) return;
      if (loc.timestamp <= _lastNativePollTs) return;
      _lastNativePollTs = loc.timestamp;
      LocationService.updateFromNativePoll(loc);
      _onLocationUpdate(loc);
      debugPrint(
        '[PatrolFlow] Native poll lat=${loc.latitude} lng=${loc.longitude}',
      );
    } catch (_) {}
  }

  // --- GPS Location Handler ---

  static void _onLocationUpdate(LocationEvent event) {
    if (!_isActive) return;
    _lastGpsSpeed = event.speed;

    // 3-zone proximity check
    if (!_isPaused && _currentTargetId != null) {
      _checkProximity(event.latitude, event.longitude);
    }

    // Cold flow throttle for DB position updates
    _coldFlowUpload(event.latitude, event.longitude);
  }

  /// Cold flow: throttle Supabase position updates (15s + 60m)
  static void _coldFlowUpload(double lat, double lng) {
    if (!_isActive) return;
    final now = DateTime.now();

    if (_lastColdFlowUpload != null) {
      final elapsed = now.difference(_lastColdFlowUpload!).inMilliseconds;
      if (elapsed < _coldFlowMinIntervalMs) return;
    }

    if (_lastColdFlowLat != null && _lastColdFlowLng != null) {
      final dist = _haversine(lat, lng, _lastColdFlowLat!, _lastColdFlowLng!);
      if (dist < _coldFlowMinDistanceM) return;
    }

    _lastColdFlowUpload = now;
    _lastColdFlowLat = lat;
    _lastColdFlowLng = lng;

    // Update position in DB (non-blocking)
    if (_adminId != null) {
      final currentTarget = _targetQueue
          .where((t) => t.id == _currentTargetId)
          .firstOrNull;
      SupabaseService.client
          .from('admin_locations')
          .upsert({
            'admin_id': _adminId,
            'cidade_id': _cidadeId,
            'latitude': lat,
            'longitude': lng,
            'is_patrolling': true,
            'last_updated_at': now.toIso8601String(),
            'patrol_visited': _visitedIds.length,
            'patrol_total': _allTargets.length,
            'patrol_cycle': _cycleNumber,
            'patrol_target_name': currentTarget?.nome,
            'current_target_assistida_id':
                currentTarget?.subtipo == OperationPointSubtype.assistida
                ? _currentTargetId
                : null,
          }, onConflict: 'admin_id')
          .then((_) {})
          .catchError((e) {
            debugPrint('[PatrolFlow] Cold flow upload error: $e');
          });
    }
  }

  // --- Event Handlers ---

  static void _onPatrolUpdate(Map<String, dynamic> data) {
    final status = data['status'] as String?;
    final routeId = data['id'] as String?;

    if (status == 'ativa' && routeId != null) {
      _currentRouteId = routeId;
      LogService.log('patrol_started', details: {'route_id': routeId});
      _loadAndBuildCycle(routeId);
    } else if (status == 'finalizada') {
      LogService.log('patrol_ended', details: {'route_id': routeId});
      _handlePatrolEnd();
    }
  }

  static void _onSosUpdate(SosAlert alert) {
    if (!_isActive) return;
    if (!alert.isActive) return;

    final lat = alert.effectiveLatitude;
    final lng = alert.effectiveLongitude;
    if (lat == null || lng == null) return;

    LogService.log(
      'sos_priority_alert',
      details: {'sos_id': alert.id, 'assistida_id': alert.assistidaId},
    );

    EventController.instance.onSos(alert);
    _isPaused = true;
    _navigateTo(
      id: 'sos:${alert.id}',
      latitude: lat,
      longitude: lng,
      force: true,
      immediate: true,
    );

    NativeBridge.speak(
      'Atenção! SOS acionado por ${alert.assistidaNome ?? 'assistida'}. '
      'Atendimento prioritário iniciado automaticamente.',
    ).catchError((e) {
      debugPrint('[PatrolFlow] TTS error: $e');
    });

    NativeBridge.startOverlay(
      mode: 'sos',
      title: 'SOS - ${alert.assistidaNome ?? "Emergência"}',
      status: 'Atendimento prioritário',
      nextAction: 'Navegação SOS ativa',
    ).catchError((e) {
      debugPrint('[PatrolFlow] Overlay error: $e');
    });

    onSosInterventionRequested?.call(alert);
  }

  static void _onGeofenceEnter(GeofenceEvent event) {
    if (!_isActive || _isPaused) return;

    LogService.log(
      'geofence_enter',
      details: {'target_id': event.targetId, 'distance': event.distanceMeters},
    );

    NativeBridge.speak('Chegou ao destino ${event.targetName}.').catchError((
      e,
    ) {
      debugPrint('[PatrolFlow] TTS error: $e');
    });

    if (event.targetId == _currentTargetId) {
      final target = _targetQueue
          .where((t) => t.id == event.targetId)
          .firstOrNull;
      if (target != null) {
        _startDwellTracking(target, trigger: 'geofence_enter');
      }
    }
  }

  static void _onAssistidaUpdate(Assistida assistida) {
    if (!_isActive) return;

    final cidadeMatch = _cidadeId != null && assistida.cidadeId == _cidadeId;

    // --- Dynamic inclusion: assistida not yet in patrol but should be ---
    if (cidadeMatch && assistida.hasLocation && assistida.ativa) {
      final alreadyInTargets = _allTargets.any(
        (t) =>
            t.subtipo == OperationPointSubtype.assistida &&
            t.id == assistida.id,
      );
      final medidaValid = assistida.medidaStatus == MedidaStatus.valida ||
          assistida.medidaStatus == MedidaStatus.indeterminada;

      if (!alreadyInTargets && medidaValid) {
        _addAssistidaDynamically(assistida);
        return;
      }
    }

    // --- Dynamic removal: assistida in patrol but medida expired/deactivated ---
    if (cidadeMatch) {
      final inTargets = _allTargets.any(
        (t) =>
            t.subtipo == OperationPointSubtype.assistida &&
            t.id == assistida.id,
      );
      if (inTargets) {
        final medidaValid = assistida.medidaStatus == MedidaStatus.valida ||
            assistida.medidaStatus == MedidaStatus.indeterminada;
        if (!medidaValid || !assistida.ativa) {
          _removeAssistidaDynamically(assistida);
          return;
        }
      }
    }

    if (!assistida.hasLocation) return;

    final newLat = assistida.effectiveLatitude!;
    final newLng = assistida.effectiveLongitude!;

    // Update coordinates in both _allTargets and _targetQueue
    bool updated = false;
    for (final t in _allTargets) {
      if (t.subtipo == OperationPointSubtype.assistida &&
          t.id == assistida.id &&
          (t.lat != newLat || t.lng != newLng)) {
        t.lat = newLat;
        t.lng = newLng;
        updated = true;
        break;
      }
    }
    for (final t in _targetQueue) {
      if (t.subtipo == OperationPointSubtype.assistida &&
          t.id == assistida.id &&
          (t.lat != newLat || t.lng != newLng)) {
        t.lat = newLat;
        t.lng = newLng;
        updated = true;
      }
    }

    if (!updated) return;

    debugPrint(
      '[PatrolFlow] Coordenadas atualizadas para ${assistida.nomeCompleto}: ($newLat, $newLng)',
    );
    LogService.log(
      'assistida_location_changed',
      details: {
        'assistida_id': assistida.id,
        'new_lat': newLat,
        'new_lng': newLng,
      },
    );

    // If this is the current navigation target, re-navigate and notify operator
    if (assistida.id == _currentTargetId) {
      final nome = assistida.nomeCompleto;
      NativeBridge.speakPriority(
        'Atenção: localização de $nome foi atualizada. Redirecionando rota.',
      ).catchError((e) {
        debugPrint('[PatrolFlow] TTS error: $e');
      });
      onAssistidaLocationChanged?.call(nome);
      _navigateTo(
        id: assistida.id,
        latitude: newLat,
        longitude: newLng,
        force: true,
      );
      // Also update native geofence
      final target = _targetQueue
          .where((t) => t.id == assistida.id)
          .firstOrNull;
      if (target != null) {
        NativeBridge.setCurrentTarget(
          id: target.id,
          name: target.nome ?? 'Assistida',
          latitude: newLat,
          longitude: newLng,
          radiusMeters: getCheckinRadiusM().toDouble(),
        ).catchError((e) {
          debugPrint('[PatrolFlow] setCurrentTarget error: $e');
        });
      }
    }
  }

  /// Dynamically add an assistida to the active patrol when her medida
  /// is renewed or she is newly assigned to this city during an active patrol.
  static void _addAssistidaDynamically(Assistida assistida) {
    try {
      // Double-check: not already in targets
      if (_allTargets.any((t) => t.id == assistida.id)) return;

      final newTarget = _AssistidaTarget(
        id: assistida.id,
        lat: assistida.effectiveLatitude!,
        lng: assistida.effectiveLongitude!,
        cidadeId: assistida.cidadeId,
        nome: assistida.nomeCompleto,
        subtipo: OperationPointSubtype.assistida,
        prioridade: 10,
        tempoMinimo: _config.tempoPermanenciaBaixoS,
        origemEvento: 'inclusao_dinamica',
      );

      _allTargets.add(newTarget);
      _targetQueue.add(newTarget);

      debugPrint(
        '[PatrolFlow] ➕ Assistida incluída dinamicamente: ${assistida.nomeCompleto} (${assistida.id})',
      );
      LogService.log(
        'assistida_dynamic_inclusion',
        details: {
          'assistida_id': assistida.id,
          'nome': assistida.nomeCompleto,
          'cycle': _cycleNumber,
        },
      );

      // Persist in DB (non-blocking)
      _persistDynamicInclusion(assistida);

      // Notify operator via voice
      NativeBridge.speakPriority(
        'Atenção: ${assistida.nomeCompleto} adicionada à patrulha.',
      ).catchError((e) {
        debugPrint('[PatrolFlow] TTS error: $e');
      });

      onProgressChanged?.call();
    } catch (e) {
      debugPrint('[PatrolFlow] Erro na inclusão dinâmica: $e');
    }
  }

  /// Persist dynamic inclusion in the database (patrulha_fila + rotas_ronda).
  static Future<void> _persistDynamicInclusion(Assistida assistida) async {
    if (_currentRouteId == null || _adminId == null) return;
    try {
      // Insert into patrulha_fila
      final maxOrdem = _allTargets.length - 1;
      await SupabaseService.client.from('patrulha_fila').insert({
        'rota_id': _currentRouteId,
        'assistida_id': assistida.id,
        'admin_id': _adminId,
        'ordem': maxOrdem,
        'status': 'pendente',
      });

      // Update rotas_ronda waypoints and assistidas_ids
      final rota = await SupabaseService.client
          .from('rotas_ronda')
          .select('waypoints, assistidas_ids')
          .eq('id', _currentRouteId!)
          .single();

      final waypoints = List<Map<String, dynamic>>.from(
        (rota['waypoints'] as List?) ?? [],
      );
      waypoints.add({
        'id': assistida.id,
        'nome': assistida.nomeCompleto,
        'lat': assistida.effectiveLatitude,
        'lng': assistida.effectiveLongitude,
        'assistida_id': assistida.id,
        'subtipo': 'ASSISTIDA',
        'tipo': 'PATRULHA',
        'origem_evento': 'inclusao_dinamica',
      });

      final assistidasIds = List<String>.from(
        (rota['assistidas_ids'] as List?) ?? [],
      );
      if (!assistidasIds.contains(assistida.id)) {
        assistidasIds.add(assistida.id);
      }

      await SupabaseService.client
          .from('rotas_ronda')
          .update({
            'waypoints': waypoints,
            'assistidas_ids': assistidasIds,
          })
          .eq('id', _currentRouteId!);
    } catch (e) {
      debugPrint('[PatrolFlow] Erro ao persistir inclusão dinâmica: $e');
    }
  }

  /// Remove an assistida from the patrol when her medida expires or she
  /// is deactivated during an active patrol.
  static void _removeAssistidaDynamically(Assistida assistida) {
    try {
      // Don't remove if it's the current target being attended
      if (assistida.id == _currentTargetId) {
        debugPrint(
          '[PatrolFlow] Assistida ${assistida.id} expirou mas é alvo atual — mantendo até check-in',
        );
        return;
      }

      _allTargets.removeWhere(
        (t) =>
            t.subtipo == OperationPointSubtype.assistida &&
            t.id == assistida.id,
      );
      _targetQueue.removeWhere(
        (t) =>
            t.subtipo == OperationPointSubtype.assistida &&
            t.id == assistida.id,
      );

      debugPrint(
        '[PatrolFlow] ➖ Assistida removida da patrulha: ${assistida.nomeCompleto} (${assistida.id})',
      );
      LogService.log(
        'assistida_dynamic_removal',
        details: {
          'assistida_id': assistida.id,
          'nome': assistida.nomeCompleto,
          'reason': !assistida.ativa ? 'desativada' : 'medida_expirada',
        },
      );

      // Update patrulha_fila status (non-blocking)
      if (_currentRouteId != null) {
        SupabaseService.client
            .from('patrulha_fila')
            .update({
              'status': 'cancelada',
              'atualizado_em': DateTime.now().toIso8601String(),
            })
            .eq('rota_id', _currentRouteId!)
            .eq('assistida_id', assistida.id)
            .eq('status', 'pendente')
            .then((_) {})
            .catchError((_) {});
      }

      NativeBridge.speakPriority(
        'Atenção: ${assistida.nomeCompleto} removida da patrulha.',
      ).catchError((e) {
        debugPrint('[PatrolFlow] TTS error: $e');
      });

      onProgressChanged?.call();
    } catch (e) {
      debugPrint('[PatrolFlow] Erro na remoção dinâmica: $e');
    }
  }

  // --- 3-Zone Geofencing ---

  static void _startDwellTracking(
    _AssistidaTarget target, {
    required String trigger,
    bool forceRestart = false,
  }) {
    final existing = _proximityMap[target.id];
    final shouldRestart = forceRestart || (existing?.checkedIn ?? false);
    if (existing != null && !shouldRestart) return;

    _proximityMap[target.id] = _ProximityEntry(
      assistidaId: target.id,
      enteredAt: DateTime.now().millisecondsSinceEpoch,
      approachTriggered: true,
    );

    final dwellRequired = _dwellTimeMsForTarget(target);
    NativeBridge.startOverlay(
      mode: 'patrulha',
      title: target.nome ?? 'Destino',
      remainingSeconds: (dwellRequired / 1000).ceil(),
      status: 'Aguardando permanência',
      nextAction: 'Permaneça no local',
    ).catchError((e) {
      debugPrint('[PatrolFlow] Overlay error: $e');
    });

    onProgressChanged?.call();
    debugPrint(
      '[PatrolFlow] Dwell iniciado ($trigger) para ${target.nome ?? target.id}',
    );
  }

  static void _checkProximity(double lat, double lng) {
    if (_currentTargetId == null) return;

    final target = _targetQueue
        .where((t) => t.id == _currentTargetId)
        .firstOrNull;
    if (target == null) return;
    if (_visitedIds.contains(target.id)) return;

    final dist = _haversine(lat, lng, target.lat, target.lng);
    final entry = _proximityMap[target.id];

    // ── APPROACH ZONE (120m) ──
    if (dist <= _approachRadiusM &&
        (entry == null || !entry.approachTriggered)) {
      if (entry != null) {
        entry.approachTriggered = true;
      }
      debugPrint(
        '[PatrolFlow] Zona de aproximação (${dist.toStringAsFixed(0)}m)',
      );
    }

    // ── CHECK-IN ZONE (configurable, default 30m) ──
    if (dist <= getCheckinRadiusM()) {
      _startDwellTracking(target, trigger: 'gps_${dist.toStringAsFixed(0)}m');
    } else if (dist > _exitRadiusM &&
        entry != null &&
        entry.checkedIn &&
        !entry.exitTriggered) {
      // ── EXIT ZONE (50m) — only after check-in ──
      entry.exitTriggered = true;
      entry.checkoutAt = DateTime.now().millisecondsSinceEpoch;

      // Record dwell time
      if (entry.checkinId != null) {
        final minutesSpent = ((entry.checkoutAt! - entry.enteredAt) / 60000)
            .round();
        SupabaseService.client
            .from('checkins_ronda')
            .update({'tempo_permanencia_minutos': minutesSpent})
            .eq('id', entry.checkinId!)
            .then((_) {})
            .catchError((Object e) {
              debugPrint('[PatrolFlow] Exit zone update error: $e');
              return null;
            });
      }

      debugPrint(
        '[PatrolFlow] Zona de saída (${dist.toStringAsFixed(0)}m): checkout registrado',
      );
      _proximityMap.remove(target.id);
    } else if (dist > getCheckinRadiusM() &&
        entry != null &&
        !entry.checkedIn) {
      // Outside check-in radius without completing — use 1.5x buffer to
      // tolerate GPS drift before clearing accumulated dwell progress.
      final bufferRadius = getCheckinRadiusM() * 1.5;
      if (dist <= bufferRadius) {
        // Within tolerance — keep the proximity entry (GPS noise)
        return;
      }
      final dwellRequired = _dwellTimeMsForTarget(target);
      final now = DateTime.now().millisecondsSinceEpoch;
      if (now - entry.enteredAt >= dwellRequired) {
        // Dwell met but GPS drift, keep entry for processDwellCheckins
        return;
      }
      debugPrint(
        '[PatrolFlow] GPS saiu da zona (${dist.toStringAsFixed(0)}m > ${bufferRadius.toStringAsFixed(0)}m buffer): limpando entrada',
      );
      _proximityMap.remove(target.id);
    }
  }

  // --- Auto Check-in after Dwell Time ---

  static Future<void> _processDwellCheckins() async {
    if (!_isActive || _isPaused || _adminId == null || _cidadeId == null) {
      return;
    }

    final now = DateTime.now().millisecondsSinceEpoch;
    final entriesToProcess = Map<String, _ProximityEntry>.from(_proximityMap);

    for (final entry in entriesToProcess.entries) {
      final proximityEntry = entry.value;
      if (proximityEntry.checkedIn) continue;

      final target = _targetQueue.where((t) => t.id == entry.key).firstOrNull;
      if (target == null || target.id != _currentTargetId) {
        _proximityMap.remove(entry.key);
        continue;
      }

      final dwellRequired = _dwellTimeMsForTarget(target);
      final dwellMet = now - proximityEntry.enteredAt >= dwellRequired;

      if (!dwellMet) {
        // Update overlay countdown and notify UI
        final remainingSec =
            ((dwellRequired - (now - proximityEntry.enteredAt)) / 1000).ceil();
        NativeBridge.updateOverlay(
          title: target.nome ?? 'Destino',
          remainingSeconds: remainingSec,
          status: 'Aguardando permanência',
          nextAction: 'Permaneça no local',
        ).catchError((e) {
          debugPrint('[PatrolFlow] Overlay update error: $e');
        });
        onProgressChanged?.call();
        continue;
      }

      // Anti-spoofing: speed check
      final speedKmh = (_lastGpsSpeed ?? 0) * 3.6;
      if (speedKmh >= _maxCheckinSpeedKmh) {
        debugPrint(
          '[PatrolFlow] Check-in bloqueado: velocidade ${speedKmh.toStringAsFixed(1)} km/h',
        );
        continue;
      }

      if (target.subtipo == OperationPointSubtype.assistida) {
        final locked = await _isAssistidaLocked(target.id, _adminId!);
        if (locked) {
          debugPrint(
            '[PatrolFlow] Check-in bloqueado: assistida ${target.id} com lock de outra viatura',
          );
          _proximityMap.remove(entry.key);
          continue;
        }
        final lockAcquired = await _acquireAssistidaLock(target.id, _adminId!);
        if (!lockAcquired) {
          debugPrint('[PatrolFlow] Falha ao adquirir lock para ${target.id}');
          continue;
        }
      }

      // Perform auto check-in
      proximityEntry.checkedIn = true;
      _visitedIds.add(target.id);

      NativeBridge.stopOverlay().catchError((e) {
        debugPrint('[PatrolFlow] Overlay stop error: $e');
      });

      try {
        final result = await SupabaseService.client
            .from('checkins_ronda')
            .insert({
              'assistida_id': target.subtipo == OperationPointSubtype.assistida
                  ? target.id
                  : null,
              'cidade_id': target.cidadeId,
              'admin_id': _adminId,
              'tipo': target.subtipo == OperationPointSubtype.assistida
                  ? 'automatico'
                  : 'posto_fixo',
              'latitude': _lastColdFlowLat ?? 0,
              'longitude': _lastColdFlowLng ?? 0,
              'data_hora': DateTime.now().toIso8601String(),
              'distancia_residencia': _haversine(
                _lastColdFlowLat ?? 0,
                _lastColdFlowLng ?? 0,
                target.lat,
                target.lng,
              ).round(),
            })
            .select('id')
            .single();

        proximityEntry.checkinId = result['id'] as String?;

        LogService.log(
          'checkin_performed',
          details: {
            'target_id': target.id,
            'target_nome': target.nome,
            'subtipo': target.subtipo.name,
            'tipo': 'automatico',
            'ciclo': _cycleNumber,
          },
        );

        debugPrint(
          '[PatrolFlow] ✅ Check-in automático: ${target.nome ?? target.id}',
        );
      } catch (e) {
        debugPrint('[PatrolFlow] Erro ao inserir check-in: $e');
        proximityEntry.checkinId = 'local-${target.id}-$now';
      }

      // Update fila status
      if (_currentRouteId != null &&
          target.subtipo == OperationPointSubtype.assistida) {
        await SupabaseService.client
            .from('patrulha_fila')
            .update({
              'status': 'visitada',
              'atualizado_em': DateTime.now().toIso8601String(),
            })
            .eq('rota_id', _currentRouteId!)
            .eq('assistida_id', target.id);
      } else if (_currentRouteId != null &&
          target.subtipo == OperationPointSubtype.posto) {
        await SupabaseService.client
            .from('patrulha_fila')
            .update({
              'status': 'visitada',
              'atualizado_em': DateTime.now().toIso8601String(),
            })
            .eq('rota_id', _currentRouteId!)
            .eq('posto_id', target.id);
      }

      // Release lock
      if (target.subtipo == OperationPointSubtype.assistida) {
        _releaseAssistidaLock(target.id, _adminId!);
      }

      // Clear current target from admin_locations
      SupabaseService.client
          .from('admin_locations')
          .update({'current_target_assistida_id': null})
          .eq('admin_id', _adminId!)
          .then((_) {})
          .catchError((_) {});

      _currentTargetId = null;

      // Advance to next target
      NativeBridge.speak(
        'Check-in realizado em ${target.nome ?? "destino"}.',
      );
      onProgressChanged?.call();
      await _advanceToNextTarget(afterCheckIn: true);
    }
  }

  // --- Multi-Operator Locking ---

  static Future<bool> _acquireAssistidaLock(
    String assistidaId,
    String adminId,
  ) async {
    try {
      final data = await SupabaseService.client.rpc(
        'acquire_assistida_lock',
        params: {
          'p_assistida_id': assistidaId,
          'p_viatura_id': adminId,
          'p_ttl_minutes': 10,
        },
      );
      return data == true;
    } catch (e) {
      debugPrint('[PatrolFlow] Erro ao adquirir lock: $e');
      return false;
    }
  }

  static Future<void> _releaseAssistidaLock(
    String assistidaId,
    String adminId,
  ) async {
    try {
      await SupabaseService.client.rpc(
        'release_assistida_lock',
        params: {'p_assistida_id': assistidaId, 'p_viatura_id': adminId},
      );
    } catch (e) {
      debugPrint('[PatrolFlow] Erro ao liberar lock: $e');
    }
  }

  static Future<bool> _isAssistidaLocked(
    String assistidaId,
    String excludeAdminId,
  ) async {
    try {
      final data = await SupabaseService.client
          .from('assistida_lock')
          .select('viatura_id')
          .eq('assistida_id', assistidaId)
          .gt('expira_em', DateTime.now().toIso8601String())
          .neq('viatura_id', excludeAdminId);
      return (data as List).isNotEmpty;
    } catch (e) {
      return false;
    }
  }

  /// Get IDs of assistidas currently occupied by other operators
  static Future<Set<String>> _getOccupiedAssistidaIds(
    String excludeAdminId,
  ) async {
    try {
      final data = await SupabaseService.client
          .from('assistida_lock')
          .select('assistida_id')
          .gt('expira_em', DateTime.now().toIso8601String())
          .neq('viatura_id', excludeAdminId);
      return (data as List).map((r) => r['assistida_id'] as String).toSet();
    } catch (e) {
      return {};
    }
  }

  // --- Navigation Logic ---

  /// Open Google Maps navigation. When [immediate] is true (e.g. after a
  /// check-in while in background), skip the debounce timer so the intent
  /// fires even if the Dart isolate is throttled.
  static Future<void> _navigateTo({
    required String id,
    required double latitude,
    required double longitude,
    bool force = false,
    bool immediate = false,
  }) async {
    if (!force && id == _lastDestinationId) return;

    _debounceTimer?.cancel();

    if (immediate) {
      // Fire right now — no timer (safe in background)
      await _doOpenNavigation(id, latitude, longitude);
    } else {
      _debounceTimer = Timer(
        Duration(milliseconds: force ? 500 : AppConfig.navigationDebounceMs),
        () => _doOpenNavigation(id, latitude, longitude),
      );
    }
  }

  static Future<void> _doOpenNavigation(
    String id,
    double latitude,
    double longitude,
  ) async {
    _lastDestinationId = id;

    debugPrint(
      '[PatrolFlow] 🗺️ Abrindo Google Maps: lat=$latitude, lng=$longitude',
    );
    try {
      await NativeBridge.openNavigation(
        latitude: latitude,
        longitude: longitude,
      );
      debugPrint('[PatrolFlow] 🗺️ Google Maps aberto com sucesso');
    } catch (e) {
      debugPrint('[PatrolFlow] 🗺️ Erro ao abrir Maps: $e');
    }

    LogService.log(
      'navigation_opened',
      details: {'target_id': id, 'lat': latitude, 'lng': longitude},
    );
  }

  // --- Cycle Management ---

  /// Build a patrol cycle (max 15 assistidas), first random, rest by proximity
  static Future<void> _loadAndBuildCycle(String routeId) async {
    debugPrint(
      '[PatrolFlow] _loadAndBuildCycle: iniciando para routeId=$routeId',
    );
    try {
      _allTargets = [];
      final rota = await SupabaseService.client
          .from('rotas_ronda')
          .select('waypoints')
          .eq('id', routeId)
          .maybeSingle();
      final waypoints = (rota?['waypoints'] as List?) ?? [];
      for (final raw in waypoints) {
        if (raw is! Map) continue;
        final point = Map<String, dynamic>.from(raw);
        final lat = (point['lat'] as num?)?.toDouble();
        final lng = (point['lng'] as num?)?.toDouble();
        if (lat == null || lng == null) continue;
        final subtipoRaw =
            (point['subtipo'] as String? ?? 'ASSISTIDA').toUpperCase();
        final subtipo = subtipoRaw == 'POSTO'
            ? OperationPointSubtype.posto
            : OperationPointSubtype.assistida;
        _allTargets.add(
          _AssistidaTarget(
            id:
                point['id'] as String? ??
                point['assistida_id'] as String? ??
                'pt-${_allTargets.length}',
            lat: lat,
            lng: lng,
            cidadeId: _cidadeId ?? '',
            nome: point['nome'] as String?,
            subtipo: subtipo,
            prioridade: (point['prioridade'] as num?)?.toInt() ?? 10,
            tempoMinimo:
                (point['tempo_minimo'] as num?)?.toInt() ??
                _config.tempoPermanenciaBaixoS,
            origemEvento: point['origem_evento'] as String? ?? 'rota',
          ),
        );
      }

      if (_allTargets.isEmpty) {
        final fila = await SupabaseService.client
            .from('patrulha_fila')
            .select(
              '*, assistida:assistida_id(nome_completo, latitude_residencia, longitude_residencia, temp_latitude, temp_longitude, temp_location_until)',
            )
            .eq('rota_id', routeId)
            .inFilter('status', ['pendente', 'em_atendimento'])
            .order('ordem');
        for (final item in fila) {
          final assistida = item['assistida'] as Map<String, dynamic>?;
          if (assistida == null) continue;
          final a = Assistida.fromJson({
            ...assistida,
            'id': item['assistida_id'],
            'cidade_id': _cidadeId ?? '',
          });
          if (!a.hasLocation) continue;
          _allTargets.add(
            _AssistidaTarget(
              id: a.id,
              lat: a.effectiveLatitude!,
              lng: a.effectiveLongitude!,
              cidadeId: _cidadeId ?? '',
              nome: a.nomeCompleto,
              subtipo: OperationPointSubtype.assistida,
              prioridade: 10,
              tempoMinimo: _config.tempoPermanenciaBaixoS,
              origemEvento: 'fila',
            ),
          );
        }
      }

      if (_allTargets.isNotEmpty) {
        _activePatrolSubtype = _allTargets.first.subtipo;
      }

      debugPrint(
        '[PatrolFlow] Alvos com localização válida: ${_allTargets.length}',
      );

      if (_allTargets.isEmpty) {
        debugPrint('[PatrolFlow] ⚠️ Nenhum alvo com localização válida!');
        return;
      }

      // Build first cycle
      // Restore visited state from DB (patrulha_fila) for resume support
      _visitedIds.clear();
      try {
        final visitedFila = await SupabaseService.client
            .from('patrulha_fila')
            .select('assistida_id, posto_id')
            .eq('rota_id', routeId)
            .eq('status', 'visitada');
        for (final item in visitedFila) {
          final aid = item['assistida_id'] as String?;
          final pid = item['posto_id'] as String?;
          if (aid != null) _visitedIds.add(aid);
          if (pid != null) _visitedIds.add(pid);
        }
        debugPrint(
          '[PatrolFlow] Restaurados ${_visitedIds.length} alvos visitados do banco',
        );
      } catch (e) {
        debugPrint('[PatrolFlow] Erro ao restaurar visitados: $e');
      }

      // Compute cycle number from visited count
      if (_visitedIds.isEmpty) {
        _cycleNumber = 1;
      } else {
        _cycleNumber = (_allTargets.isNotEmpty)
            ? (_visitedIds.length ~/ _allTargets.length) + 1
            : 1;
        if (_cycleNumber < 1) _cycleNumber = 1;
      }

      await _buildNextCycle(startNewCycle: false);

      // Navigate to first target
      if (_targetQueue.isNotEmpty) {
        debugPrint(
          '[PatrolFlow] ✅ Ciclo carregado: ${_targetQueue.length} alvos. Navegando para o primeiro...',
        );
        await _setCurrentTarget(_targetQueue.first);

        NativeBridge.speak(
          _activePatrolSubtype == OperationPointSubtype.posto
              ? 'Patrulha de postos iniciada. Ciclo $_cycleNumber com ${_targetQueue.length} postos.'
              : 'Patrulha iniciada. Ciclo $_cycleNumber com ${_targetQueue.length} assistidas.',
        ).catchError((e) {
          debugPrint('[PatrolFlow] TTS error: $e');
        });
      } else {
        debugPrint('[PatrolFlow] ⚠️ Nenhum alvo na fila após build do ciclo');
      }
    } catch (e) {
      debugPrint('[PatrolFlow] Error building cycle: $e');
    }
  }

  /// Build next cycle: max MAX_CYCLE_SIZE, first random, excluding visited
  static Future<void> _buildNextCycle({bool startNewCycle = true}) async {
    if (_adminId == null) return;

    if (startNewCycle) {
      _lastCycleLastTargetId = _currentTargetId;
      _cycleNumber = _cycleNumber <= 0 ? 1 : _cycleNumber + 1;
      debugPrint(
        '[PatrolFlow] 🔄 Iniciando ciclo $_cycleNumber (startNewCycle=true)',
      );
    }

    final occupied = _activePatrolSubtype == OperationPointSubtype.assistida
        ? await _getOccupiedAssistidaIds(_adminId!)
        : <String>{};
    final unvisited = _allTargets
        .where((t) => !_visitedIds.contains(t.id) && !occupied.contains(t.id))
        .toList();

    debugPrint(
      '[PatrolFlow] buildNextCycle: allTargets=${_allTargets.length}, '
      'visitedIds=${_visitedIds.length}, occupied=${occupied.length}, unvisited=${unvisited.length}',
    );

    if (unvisited.isEmpty) {
      // Todas visitadas no conjunto global: reinicia a lista para novo giro.
      _visitedIds.clear();
      final allAvailable = _allTargets
          .where((t) => !occupied.contains(t.id))
          .toList();
      debugPrint(
        '[PatrolFlow] Todas visitadas. Reiniciando visitedIds. allAvailable=${allAvailable.length}',
      );
      if (allAvailable.isEmpty) return;
      _targetQueue = _takeCycle(allAvailable);
    } else {
      _targetQueue = _takeCycle(unvisited);
    }
    debugPrint(
      '[PatrolFlow] Nova fila construída: ${_targetQueue.length} alvos',
    );
  }

  /// Take up to MAX_CYCLE_SIZE items, first random (shuffle), rest untouched
  static List<_AssistidaTarget> _takeCycle(List<_AssistidaTarget> available) {
    if (available.isEmpty) return [];

    // Shuffle for random first pick
    final shuffled = List<_AssistidaTarget>.from(available);
    shuffled.shuffle(Random());

    // Ensure the last target of the previous cycle is not first
    if (_lastCycleLastTargetId != null && shuffled.length > 1) {
      if (shuffled.first.id == _lastCycleLastTargetId) {
        final swapIdx = 1 + Random().nextInt(shuffled.length - 1);
        final tmp = shuffled[0];
        shuffled[0] = shuffled[swapIdx];
        shuffled[swapIdx] = tmp;
      }
    }

    // Take max cycle size
    return shuffled.take(_maxCycleSize).toList();
  }

  /// Advance to next target in the cycle (by proximity).
  /// When [afterCheckIn] is true, the Maps intent fires immediately (no timer).
  static Future<void> _advanceToNextTarget({bool afterCheckIn = false}) async {
    if (!_isActive || _isPaused || _adminId == null) return;

    final occupied = _activePatrolSubtype == OperationPointSubtype.assistida
        ? await _getOccupiedAssistidaIds(_adminId!)
        : <String>{};

    // Find unvisited, unlocked targets in current cycle
    final candidates = _targetQueue
        .where((t) => !_visitedIds.contains(t.id) && !occupied.contains(t.id))
        .toList();

    if (candidates.isEmpty) {
      // Cycle complete
      debugPrint(
        '[PatrolFlow] Ciclo $_cycleNumber completo. '
        'visitedIds=${_visitedIds.length}, allTargets=${_allTargets.length}, '
        'queueLen=${_targetQueue.length}, occupiedLen=${occupied.length}',
      );

      // Continuous patrol: always start next cycle while patrol is active.
      await _buildNextCycle(startNewCycle: true);

      if (_targetQueue.isEmpty) {
        // All targets occupied by other operators — retry in 15 seconds.
        debugPrint(
          '[PatrolFlow] ⚠️ Fila vazia após buildNextCycle (todas ocupadas?). Retentando em 15s...',
        );
        Future.delayed(const Duration(seconds: 15), () {
          if (_isActive) _advanceToNextTarget(afterCheckIn: afterCheckIn);
        });
        return;
      }

      NativeBridge.speak('Novo ciclo $_cycleNumber iniciado.').catchError((e) {
        debugPrint('[PatrolFlow] TTS error: $e');
      });
      await _advanceToNextTarget(afterCheckIn: afterCheckIn);
      return;
    }

    final visitedInThisCycle = _targetQueue
        .where((t) => _visitedIds.contains(t.id))
        .length;
    final isFirstTargetInCycle = visitedInThisCycle == 0;
    _AssistidaTarget? nextTarget;

    if (isFirstTargetInCycle) {
      nextTarget = candidates.firstWhere(
        (c) => c.id == _targetQueue.first.id,
        orElse: () => candidates.first,
      );
      debugPrint(
        '[PatrolFlow] Primeiro alvo do ciclo $_cycleNumber definido de forma aleatória: ${nextTarget.nome ?? nextTarget.id}',
      );
    }

    // From second target onward, pick nearest by ROUTE distance (OSRM)
    final curLat = _lastColdFlowLat;
    final curLng = _lastColdFlowLng;

    if (nextTarget == null && curLat != null && curLng != null) {
      nextTarget = await _getNearestByRoute(curLat, curLng, candidates);
    }

    nextTarget ??= candidates.first;

    await _setCurrentTarget(nextTarget, afterCheckIn: afterCheckIn);

    // TTS
    NativeBridge.speak(
      'Indo para ${nextTarget.nome ?? "próxima assistida"}.',
    ).catchError((e) {
      debugPrint('[PatrolFlow] TTS error: $e');
    });
  }

  /// Set current target: acquire lock, set geofence, navigate.
  /// When [afterCheckIn] is true, navigation fires immediately (no timer).
  static Future<void> _setCurrentTarget(
    _AssistidaTarget target, {
    bool afterCheckIn = false,
  }) async {
    _currentTargetId = target.id;
    _proximityMap.remove(target.id);

    if (_adminId != null && target.subtipo == OperationPointSubtype.assistida) {
      await _acquireAssistidaLock(target.id, _adminId!);
    }

    // Set native geofence
    await NativeBridge.setCurrentTarget(
      id: target.id,
      name: target.nome ?? 'Assistida',
      latitude: target.lat,
      longitude: target.lng,
      radiusMeters: getCheckinRadiusM().toDouble(),
      openNavigation: afterCheckIn,
    );

    // Navigate
    _navigateTo(
      id: target.id,
      latitude: target.lat,
      longitude: target.lng,
      force: true,
      immediate: afterCheckIn,
    );
    debugPrint(
      '[PatrolFlow] 🗺️ Navegação solicitada para ${target.nome} (${target.lat}, ${target.lng}) immediate=$afterCheckIn',
    );

    // Overlay
    try {
      await NativeBridge.startOverlay(
        mode: 'patrulha',
      title: target.nome ?? 'Destino',
        status: 'Em deslocamento',
      nextAction: 'Dirigir-se ao destino',
      );
    } catch (e) {
      debugPrint('[PatrolFlow] Overlay error: $e');
    }

    // Update admin_locations with current target + badge info
    if (_adminId != null) {
      SupabaseService.client
          .from('admin_locations')
          .update({
            'current_target_assistida_id': target.subtipo ==
                    OperationPointSubtype.assistida
                ? target.id
                : null,
            'patrol_target_name': target.nome,
            'patrol_cycle': _cycleNumber,
            'patrol_visited': _visitedIds.length,
            'patrol_total': _allTargets.length,
          })
          .eq('admin_id', _adminId!)
          .then((_) {})
          .catchError((_) {});
    }

    LogService.log(
      'target_set',
      details: {
        'target_id': target.id,
        'subtipo': target.subtipo.name,
        'nome': target.nome,
        'ciclo': _cycleNumber,
      },
    );

    final curLat = _lastColdFlowLat;
    final curLng = _lastColdFlowLng;
    if (curLat != null && curLng != null) {
      final dist = _haversine(curLat, curLng, target.lat, target.lng);
      if (dist <= getCheckinRadiusM()) {
        _startDwellTracking(
          target,
          trigger: 'target_set_${dist.toStringAsFixed(0)}m',
          forceRestart: true,
        );
      }
    }

    onProgressChanged?.call();
  }

  /// Navigate to the next pending assistida in the queue (public API)
  static Future<void> navigateToNext(String routeId) async {
    _currentRouteId = routeId;
    await _advanceToNextTarget();
  }

  static void pauseFlow() {
    if (!_isActive) return;
    _isPaused = true;
    _proximityMap.clear();
    onProgressChanged?.call();
  }

  static void resumeFlow() {
    if (!_isActive) return;
    _isPaused = false;
    onProgressChanged?.call();
  }

  // ── Periodic patrol validity check (detects external end) ──

  static DateTime? _lastPatrolCheckAt;

  static Future<void> _checkPatrolStillActive() async {
    if (!_isActive || _adminId == null) return;
    final now = DateTime.now();
    if (_lastPatrolCheckAt != null &&
        now.difference(_lastPatrolCheckAt!).inSeconds < 15) return;
    _lastPatrolCheckAt = now;
    try {
      if (_currentRouteId != null) {
        final route = await SupabaseService.client
            .from('rotas_ronda')
            .select('status')
            .eq('id', _currentRouteId!)
            .maybeSingle();
        if (route == null || route['status'] != 'ativa') {
          debugPrint('[PatrolFlow] Route no longer active — stopping patrol');
          _handlePatrolEnd();
          return;
        }
      }
      final loc = await SupabaseService.client
          .from('admin_locations')
          .select('is_patrolling')
          .eq('admin_id', _adminId!)
          .maybeSingle();
      if (loc != null && loc['is_patrolling'] != true) {
        debugPrint(
          '[PatrolFlow] admin_locations.is_patrolling=false — stopping patrol',
        );
        _handlePatrolEnd();
      }
    } catch (_) {}
  }

  /// Handle patrol end from coordinator
  static void _handlePatrolEnd() {
    debugPrint('[PatrolFlow] _handlePatrolEnd — stopping everything');
    _isActive = false;
    _isPaused = false;
    _currentRouteId = null;
    _currentTargetId = null;
    BackgroundRuntimeService.stop();
    LocationService.stopTracking();
    NativeBridge.clearCurrentTarget().catchError((e) {
      debugPrint('[PatrolFlow] Clear target error: $e');
    });
    NativeBridge.stopOverlay().catchError((e) {
      debugPrint('[PatrolFlow] Overlay stop error: $e');
    });
    NativeBridge.speak('Patrulha encerrada pelo coordenador.').catchError((e) {
      debugPrint('[PatrolFlow] TTS error: $e');
    });
    _lastDestinationId = null;
    _proximityMap.clear();
    _targetQueue.clear();
    _allTargets.clear();
    _visitedIds.clear();
    _cycleNumber = 0;
    _lastColdFlowUpload = null;
    _lastColdFlowLat = null;
    _lastColdFlowLng = null;
    // Notify UI that the patrol was ended by the coordinator
    onPatrolEnded?.call();
  }

  /// Perform manual check-in for current target
  /// Message explaining why the last check-in was blocked (null if not blocked)
  static String? lastCheckInBlockReason;

  static Future<bool> performCheckIn({
    required String assistidaId,
    required String adminId,
    required String cidadeId,
    required double latitude,
    required double longitude,
  }) async {
    lastCheckInBlockReason = null;
    try {
      if (_isPaused) {
        lastCheckInBlockReason =
            'Patrulha pausada. Retome para realizar check-in.';
        return false;
      }
      // Anti-spoofing: speed check
      final speedKmh = (_lastGpsSpeed ?? 0) * 3.6;
      if (speedKmh >= _maxCheckinSpeedKmh) {
        lastCheckInBlockReason =
            'Velocidade muito alta (${speedKmh.toStringAsFixed(0)} km/h). Pare o veículo.';
        debugPrint(
          '[PatrolFlow] Check-in manual bloqueado: velocidade ${speedKmh.toStringAsFixed(1)} km/h',
        );
        return false;
      }

      // Proximity check: must be within check-in radius
      // Use target from queue (effective coords) if available, otherwise fetch from DB
      double targetLat;
      double targetLng;
      final target = _targetQueue.where((t) => t.id == assistidaId).firstOrNull;
      final targetSubtype = target?.subtipo ?? OperationPointSubtype.assistida;
      if (target != null) {
        targetLat = target.lat;
        targetLng = target.lng;
      } else {
        final assistidaData = await SupabaseService.client
            .from('assistidas')
            .select(
              'latitude_residencia, longitude_residencia, temp_latitude, temp_longitude, temp_location_until',
            )
            .eq('id', assistidaId)
            .single();
        final a = Assistida.fromJson({
          ...assistidaData,
          'id': assistidaId,
          'cidade_id': cidadeId,
        });
        targetLat = a.effectiveLatitude ?? 0;
        targetLng = a.effectiveLongitude ?? 0;
      }

      final dist = _haversine(latitude, longitude, targetLat, targetLng);
      final maxRadius = getCheckinRadiusM();
      if (dist > maxRadius) {
        lastCheckInBlockReason =
            'Fora do raio de check-in (${dist.toStringAsFixed(0)}m, máximo ${maxRadius}m).';
        debugPrint(
          '[PatrolFlow] Check-in manual bloqueado: distância ${dist.toStringAsFixed(0)}m > ${maxRadius}m',
        );
        return false;
      }

      if (targetSubtype == OperationPointSubtype.assistida) {
        final locked = await _isAssistidaLocked(assistidaId, adminId);
        if (locked) {
          lastCheckInBlockReason = 'Assistida com lock de outra viatura.';
          debugPrint(
            '[PatrolFlow] Check-in bloqueado: assistida com lock de outra viatura',
          );
          return false;
        }
        await _acquireAssistidaLock(assistidaId, adminId);
      }

      double resLat = targetLat;
      double resLng = targetLng;
      String nome = target?.nome ?? '';
      if (targetSubtype == OperationPointSubtype.assistida) {
        final assistida = await SupabaseService.client
            .from('assistidas')
            .select('latitude_residencia, longitude_residencia, nome_completo')
            .eq('id', assistidaId)
            .single();
        resLat = (assistida['latitude_residencia'] as num?)?.toDouble() ?? 0;
        resLng = (assistida['longitude_residencia'] as num?)?.toDouble() ?? 0;
        nome = assistida['nome_completo'] as String? ?? nome;
      }

      // Insert check-in (matching web fields exactly)
      final result = await SupabaseService.client
          .from('checkins_ronda')
          .insert({
            'assistida_id': targetSubtype == OperationPointSubtype.assistida
                ? assistidaId
                : null,
            'admin_id': adminId,
            'cidade_id': cidadeId,
            'tipo': targetSubtype == OperationPointSubtype.assistida
                ? 'automatico'
                : 'posto_fixo',
            'latitude': latitude,
            'longitude': longitude,
            'data_hora': DateTime.now().toIso8601String(),
            'distancia_residencia': _haversine(
              latitude,
              longitude,
              resLat,
              resLng,
            ).round(),
          })
          .select('id')
          .single();

      final checkinId = result['id'] as String?;

      // Update fila status
      if (_currentRouteId != null &&
          targetSubtype == OperationPointSubtype.assistida) {
        await SupabaseService.client
            .from('patrulha_fila')
            .update({
              'status': 'visitada',
              'atualizado_em': DateTime.now().toIso8601String(),
            })
            .eq('rota_id', _currentRouteId!)
            .eq('assistida_id', assistidaId);
      } else if (_currentRouteId != null &&
          targetSubtype == OperationPointSubtype.posto) {
        await SupabaseService.client
            .from('patrulha_fila')
            .update({
              'status': 'visitada',
              'atualizado_em': DateTime.now().toIso8601String(),
            })
            .eq('rota_id', _currentRouteId!)
            .eq('posto_id', assistidaId);
      }

      // Mark visited
      _visitedIds.add(assistidaId);

      // Update proximity entry
      final entry = _proximityMap[assistidaId];
      if (entry != null) {
        entry.checkedIn = true;
        entry.checkinId = checkinId;
      }

      // Release lock
      if (targetSubtype == OperationPointSubtype.assistida) {
        _releaseAssistidaLock(assistidaId, adminId);
      }

      LogService.log(
        'checkin_performed',
        details: {
          'target_id': assistidaId,
          'target_nome': nome,
          'subtipo': targetSubtype.name,
          'tipo': 'automatico',
          'lat': latitude,
          'lng': longitude,
        },
      );

      NativeBridge.stopOverlay().catchError((e) {
        debugPrint('[PatrolFlow] Overlay stop error: $e');
      });

      _currentTargetId = null;

      // Navigate to next
      if (_currentRouteId != null) {
        await _advanceToNextTarget(afterCheckIn: true);
      }

      return true;
    } catch (e) {
      debugPrint('[PatrolFlow] Check-in error: $e');
      return false;
    }
  }

  /// Pick the nearest candidate by OSRM route distance.
  /// Falls back to haversine on any error.
  static Future<_AssistidaTarget> _getNearestByRoute(
    double originLat,
    double originLng,
    List<_AssistidaTarget> candidates,
  ) async {
    try {
      // Build coordinate string: origin first, then candidates
      final coords = StringBuffer('$originLng,$originLat');
      for (final c in candidates) {
        coords.write(';${c.lng},${c.lat}');
      }

      final uri = Uri.parse(
        'https://router.project-osrm.org/table/v1/driving/${coords.toString()}?sources=0&annotations=distance',
      );

      final client = HttpClient();
      client.connectionTimeout = const Duration(seconds: 3);
      final request = await client.getUrl(uri);
      final response = await request.close().timeout(const Duration(seconds: 5));
      final body = await response.transform(utf8.decoder).join();
      client.close(force: false);

      final json = jsonDecode(body) as Map<String, dynamic>;
      if (json['code'] != 'Ok') throw Exception('OSRM code: ${json['code']}');

      final distances = (json['distances'] as List).first as List;
      // distances[0] is origin→origin (0), distances[1..n] map to candidates[0..n-1]

      double bestDist = double.infinity;
      _AssistidaTarget? best;

      for (int i = 0; i < candidates.length; i++) {
        final d = (distances[i + 1] as num).toDouble();
        if (d < bestDist) {
          bestDist = d;
          best = candidates[i];
        }
      }

      if (best != null) {
        debugPrint(
          '[PatrolFlow] OSRM nearest: ${best.nome ?? best.id} @ ${bestDist.toStringAsFixed(0)}m',
        );
        return best;
      }
    } catch (e) {
      debugPrint('[PatrolFlow] OSRM fallback to haversine: $e');
    }

    // Fallback: haversine
    double nearestDist = double.infinity;
    _AssistidaTarget nearest = candidates.first;
    for (final c in candidates) {
      final d = _haversine(originLat, originLng, c.lat, c.lng);
      if (d < nearestDist) {
        nearestDist = d;
        nearest = c;
      }
    }
    return nearest;
  }

  static double _haversine(double lat1, double lon1, double lat2, double lon2) {
    const r = 6371000.0;
    final dLat = (lat2 - lat1) * (pi / 180);
    final dLon = (lon2 - lon1) * (pi / 180);
    final a =
        sin(dLat / 2) * sin(dLat / 2) +
        cos(lat1 * pi / 180) *
            cos(lat2 * pi / 180) *
            sin(dLon / 2) *
            sin(dLon / 2);
    final c = 2 * atan2(sqrt(a), sqrt(1 - a));
    return r * c;
  }
}
