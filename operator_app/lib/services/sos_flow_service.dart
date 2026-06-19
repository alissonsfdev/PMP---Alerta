import 'dart:async';
import 'dart:math';
import 'package:flutter/foundation.dart';
import '../models/sos_alert.dart';
import '../models/operation_point.dart';
import 'supabase_service.dart';
import 'native_bridge.dart';
import 'realtime_service.dart';
import 'location_service.dart';
import 'planning_controller.dart';
import 'permission_service.dart';
import 'active_operation_service.dart';

/// Global SOS flow state exposed to the UI.
class SosFlowState {
  final List<SosAlert> alerts;
  final bool isLoading;
  final Map<String, int> dwellElapsedMs;
  final Map<String, double> currentDistance;
  final String? currentTargetAlertId;

  const SosFlowState({
    this.alerts = const [],
    this.isLoading = true,
    this.dwellElapsedMs = const {},
    this.currentDistance = const {},
    this.currentTargetAlertId,
  });

  SosFlowState copyWith({
    List<SosAlert>? alerts,
    bool? isLoading,
    Map<String, int>? dwellElapsedMs,
    Map<String, double>? currentDistance,
    String? currentTargetAlertId,
  }) {
    return SosFlowState(
      alerts: alerts ?? this.alerts,
      isLoading: isLoading ?? this.isLoading,
      dwellElapsedMs: dwellElapsedMs ?? this.dwellElapsedMs,
      currentDistance: currentDistance ?? this.currentDistance,
      currentTargetAlertId: currentTargetAlertId ?? this.currentTargetAlertId,
    );
  }
}

class _SosTargetPoint {
  final double latitude;
  final double longitude;

  const _SosTargetPoint({required this.latitude, required this.longitude});
}

/// Singleton service that orchestrates the entire SOS flow.
///
/// **Runs independently of any UI**. Survives page navigation, screen off,
/// and the operator opening Google Maps. The native foreground service
/// (PatrolForegroundService) keeps GPS alive; this service processes the
/// location events and drives the state machine.
class SosFlowService {
  SosFlowService._();
  static final SosFlowService instance = SosFlowService._();

  // ──────────────── State ────────────────
  List<SosAlert> _alerts = [];
  bool _isLoading = true;
  final Map<String, int> _insideRadiusSinceMs = {};
  final Map<String, int> _dwellElapsedMs = {};
  final Map<String, double> _currentDistance = {};
  final Set<String> _updatingAlertIds = {};
  final Map<String, _SosTargetPoint> _assistidaTargetCache = {};
  final Set<String> _loadingTargetAssistidaIds = {};
  bool _ensuringTracking = false;
  String? _currentTargetAlertId;
  int _lastBackendLocFetchMs = 0;
  LocationEvent? _latestLocation;

  // ──────────────── Coordinate-change tracking (Fase 3) ────────────────
  /// Last known effective coordinates per alert id, used to detect movement.
  final Map<String, _SosTargetPoint> _lastKnownSosCoords = {};
  /// Timestamp of last route-recalculation per alert, for 5-second debounce.
  final Map<String, int> _lastSosRecalcMs = {};

  // ──────────────── Auth context ────────────────
  String? _userId;
  String? _cidadeId;
  String? _userName;

  // ──────────────── Subscriptions ────────────────
  StreamSubscription? _sosSub;
  StreamSubscription<LocationEvent>? _locationSub;
  StreamSubscription<GeofenceEvent>? _geofenceSub;
  Timer? _automationTimer;
  bool _started = false;

  // ──────────────── Public stream ────────────────
  final _stateCtrl = StreamController<SosFlowState>.broadcast();
  Stream<SosFlowState> get stream => _stateCtrl.stream;

  SosFlowState get state => SosFlowState(
    alerts: List.unmodifiable(_alerts),
    isLoading: _isLoading,
    dwellElapsedMs: Map.unmodifiable(_dwellElapsedMs),
    currentDistance: Map.unmodifiable(_currentDistance),
    currentTargetAlertId: _currentTargetAlertId,
  );

  List<SosAlert> get alerts => List.unmodifiable(_alerts);

  // ──────────────── Lifecycle ────────────────

  /// Call once after login with auth info.
  void start({
    required String? userId,
    required String? cidadeId,
    String? userName,
  }) {
    _userId = userId;
    _cidadeId = cidadeId;
    _userName = userName;

    if (_started) return;
    _started = true;

    _sosSub = RealtimeService.sosUpdates.listen(_onSosUpdate);
    _locationSub = NativeBridge.locationUpdates.listen((event) {
      _latestLocation = event;
      _autoAdvanceSosFlow();
    });
    _geofenceSub = NativeBridge.geofenceEvents.listen(_onGeofenceEvent);
    _automationTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      _ensureTrackingForOwnedSos();
      unawaited(_refreshLocationFromNative());
      unawaited(_refreshLocationFromBackend());
      _autoAdvanceSosFlow();
    });

    unawaited(loadAlerts());
    RealtimeService.subscribeSos();
    debugPrint('[SosFlowService] Started');
  }

  void updateAuth({
    required String? userId,
    required String? cidadeId,
    String? userName,
  }) {
    _userId = userId;
    _cidadeId = cidadeId;
    _userName = userName;
  }

  void dispose() {
    _sosSub?.cancel();
    _locationSub?.cancel();
    _geofenceSub?.cancel();
    _automationTimer?.cancel();
    _started = false;
    debugPrint('[SosFlowService] Disposed');
  }

  void _emit() {
    _stateCtrl.add(state);
  }

  // ──────────────── Alert loading ────────────────

  Future<void> loadAlerts() async {
    if (_cidadeId == null) return;
    try {
      final activeStatuses = ['ativo', 'confirmado', 'em_deslocamento', 'no_local'];

      // Load assistida SOS alerts
      final data = await SupabaseService.client
          .from('alertas_sos')
          .select(
            '*, assistida:assistida_id(nome_completo, telefone, latitude_residencia, longitude_residencia, temp_latitude, temp_longitude), admin_responsavel:admin_responsavel_id(nome)',
          )
          .eq('cidade_id', _cidadeId!)
          .inFilter('status', activeStatuses)
          .order('created_at', ascending: false);

      final assistidaAlerts = data.map((j) => SosAlert.fromJson(j)).toList();

      // Load posto fixo SOS alerts
      List<SosAlert> postoAlerts = [];
      try {
        final postoData = await SupabaseService.client
            .from('alertas_sos_postos')
            .select(
              '*, posto_fixo:posto_fixo_id(nome, latitude, longitude), admin_responsavel:admin_responsavel_id(nome)',
            )
            .eq('cidade_id', _cidadeId!)
            .inFilter('status', activeStatuses)
            .order('created_at', ascending: false);

        postoAlerts = postoData.map((j) {
          final posto = j['posto_fixo'];
          double? lat;
          double? lng;
          String? nome;
          if (posto is Map<String, dynamic>) {
            lat = SosAlert.toDoubleStatic(posto['latitude']);
            lng = SosAlert.toDoubleStatic(posto['longitude']);
            nome = posto['nome'] as String?;
          } else if (posto is List && posto.isNotEmpty) {
            final first = posto.first;
            if (first is Map) {
              lat = SosAlert.toDoubleStatic(first['latitude']);
              lng = SosAlert.toDoubleStatic(first['longitude']);
              nome = first['nome'] as String?;
            }
          }
          return SosAlert.fromPostoJson(j, postoLat: lat, postoLng: lng, postoNome: nome);
        }).toList();
      } catch (e) {
        debugPrint('[SosFlowService] loadAlerts postos error: $e');
      }

      _alerts = [...assistidaAlerts, ...postoAlerts];
      _isLoading = false;
      _resolveAdminNames();
      _emit();
      _autoAdvanceSosFlow();
      _ensureTrackingForOwnedSos();
      _syncCurrentTarget();
    } catch (e) {
      _isLoading = false;
      _emit();
      debugPrint('[SosFlowService] loadAlerts error: $e');
    }
  }

  // ──────────────── Realtime handlers ────────────────

  void _onSosUpdate(SosAlert alert) {
    final idx = _alerts.indexWhere((a) => a.id == alert.id);
    final mergedAlert = idx >= 0
        ? SosAlert(
            id: alert.id,
            assistidaId: alert.assistidaId,
            cidadeId: alert.cidadeId,
            latitudeInicial: alert.latitudeInicial,
            longitudeInicial: alert.longitudeInicial,
            latitudeAtual: alert.latitudeAtual,
            longitudeAtual: alert.longitudeAtual,
            foraResidencia: alert.foraResidencia,
            status: alert.status,
            adminResponsavelId: alert.adminResponsavelId,
            confirmadoEm: alert.confirmadoEm,
            emDeslocamentoEm: alert.emDeslocamentoEm,
            chegouLocalEm: alert.chegouLocalEm,
            finalizadoEm: alert.finalizadoEm,
            relatorio: alert.relatorio ?? _alerts[idx].relatorio,
            createdAt: alert.createdAt,
            assistidaNome: alert.assistidaNome ?? _alerts[idx].assistidaNome,
            assistidaTelefone:
                alert.assistidaTelefone ?? _alerts[idx].assistidaTelefone,
            adminResponsavelNome:
                alert.adminResponsavelNome ?? _alerts[idx].adminResponsavelNome,
            assistidaLatitude:
                alert.assistidaLatitude ?? _alerts[idx].assistidaLatitude,
            assistidaLongitude:
                alert.assistidaLongitude ?? _alerts[idx].assistidaLongitude,
            isPostoSos: alert.isPostoSos || _alerts[idx].isPostoSos,
            postoFixoId: alert.postoFixoId ?? _alerts[idx].postoFixoId,
            postoNome: alert.postoNome ?? _alerts[idx].postoNome,
          )
        : alert;
    if (alert.isActive) {
      var resolved = mergedAlert;
      if (resolved.adminResponsavelNome == null &&
          resolved.adminResponsavelId != null &&
          resolved.adminResponsavelId == _userId &&
          _userName != null) {
        resolved = resolved.copyWith(adminResponsavelNome: _userName);
      }
      if (idx >= 0) {
        _alerts[idx] = resolved;
      } else {
        _alerts.insert(0, resolved);
      }
    } else {
      if (idx >= 0) {
        _alerts.removeAt(idx);
        _insideRadiusSinceMs.remove(alert.id);
        _dwellElapsedMs.remove(alert.id);
        _currentDistance.remove(alert.id);
        _lastKnownSosCoords.remove(alert.id);
        _lastSosRecalcMs.remove(alert.id);
      }
    }

    // ── Fase 3: detect coordinate changes for SOS in progress ──
    if (alert.isActive) {
      _checkSosCoordinateChange(alert);
    }

    _emit();
    _autoAdvanceSosFlow();
    _ensureTrackingForOwnedSos();
    _syncCurrentTarget();
  }

  // ──────────────── Coordinate-change detection (Fase 3) ────────────────

  /// Detects when an SOS alert's effective coordinates move by >40 m.
  /// When the operator is handling that SOS, recalculates the route,
  /// updates the geofence target, and announces via voice.
  void _checkSosCoordinateChange(SosAlert alert) {
    final newLat = alert.latitudeAtual;
    final newLng = alert.longitudeAtual;
    if (newLat == null || newLng == null) return;

    final prev = _lastKnownSosCoords[alert.id];
    _lastKnownSosCoords[alert.id] = _SosTargetPoint(
      latitude: newLat,
      longitude: newLng,
    );

    if (prev == null) return; // first time — just store

    final movedMeters = _distanceMeters(
      prev.latitude,
      prev.longitude,
      newLat,
      newLng,
    );
    if (movedMeters < 40) return;

    // Only act if this operator is responsible for the SOS
    if (!_canOperateInProgressSos(alert, _userId)) return;

    // 5-second debounce
    final nowMs = DateTime.now().millisecondsSinceEpoch;
    final lastRecalc = _lastSosRecalcMs[alert.id] ?? 0;
    if (nowMs - lastRecalc < 5000) return;
    _lastSosRecalcMs[alert.id] = nowMs;

    debugPrint(
      '[SosFlowService] SOS coordinate change detected: '
      'alert=${alert.id} moved=${movedMeters.toStringAsFixed(0)}m → recalculating',
    );

    // Update geofence target to new coords
    final planning = PlanningController.instance.current;
    NativeBridge.setCurrentTarget(
      id: alert.id,
      name: alert.displayName,
      latitude: newLat,
      longitude: newLng,
      radiusMeters: planning.raioSos.toDouble(),
      openNavigation: false,
    );

    // Open navigation to new position
    NativeBridge.openNavigation(latitude: newLat, longitude: newLng);

    // Voice announcement
    NativeBridge.speakPriority(
      alert.isPostoSos
          ? 'Localização do posto atualizada, recalculando rota.'
          : 'A assistida está em movimento, recalculando rota.',
    );

    // Reset dwell tracking since the target moved
    _insideRadiusSinceMs.remove(alert.id);
    _dwellElapsedMs.remove(alert.id);
  }

  // ──────────────── Geofence handler (from native) ────────────────

  void _onGeofenceEvent(GeofenceEvent event) {
    final myId = _userId;
    final alert = _alerts.firstWhere(
      (a) => a.id == event.targetId || a.assistidaId == event.targetId,
      orElse: () => SosAlert(
        id: '',
        assistidaId: '',
        cidadeId: '',
        status: SosStatus.finalizado,
        createdAt: DateTime.now(),
      ),
    );
    if (alert.id.isEmpty) return;
    if (!_canOperateInProgressSos(alert, myId)) return;
    if (_insideRadiusSinceMs[alert.id] != null) return;

    debugPrint('[SosFlowService] Geofence ENTER for alert=${alert.id}');

    final planning = PlanningController.instance.current;
    final dwellSeconds = planning.tempoMinimoPara(
      OperationPointType.sos,
      OperationPointSubtype.assistida,
    );
    final nowMs = DateTime.now().millisecondsSinceEpoch;
    _insideRadiusSinceMs[alert.id] = nowMs;
    _dwellElapsedMs[alert.id] = 0;

    NativeBridge.startOverlay(
      mode: 'sos',
      title: alert.displayName,
      remainingSeconds: dwellSeconds,
      status: 'Aguardando permanência',
      nextAction: 'Permaneça no local',
    );
    NativeBridge.speakPriority('Você chegou ao local.');

    _emit();
    _autoAdvanceSosFlow();
  }

  // ──────────────── Core automation engine ────────────────

  void _autoAdvanceSosFlow() {
    final myId = _userId;
    final loc = _latestLocation ?? LocationService.lastLocation;
    if (myId == null) return;

    final planning = PlanningController.instance.current;
    final raioSos = planning.raioSos.toDouble();
    final gpsMargin = loc == null
        ? planning.toleranciaGps
        : max(planning.toleranciaGps, min(loc.accuracy, raioSos * 0.7));
    final effectiveRadius = raioSos + gpsMargin;
    final dwellSeconds = planning.tempoMinimoPara(
      OperationPointType.sos,
      OperationPointSubtype.assistida,
    );
    final nowMs = DateTime.now().millisecondsSinceEpoch;
    var changed = false;

    for (final alert in _alerts) {
      final canOperate = _canOperateInProgressSos(alert, myId);
      if (loc == null) {
        if (!canOperate) continue;
        final started = _insideRadiusSinceMs[alert.id];
        if (started == null) continue;
        final elapsed = nowMs - started;
        if (_dwellElapsedMs[alert.id] != elapsed) {
          _dwellElapsedMs[alert.id] = elapsed;
          changed = true;
        }
        final remainingMs = dwellSeconds * 1000 - elapsed;
        final remainingSec = remainingMs > 0 ? (remainingMs / 1000).ceil() : 0;
        NativeBridge.updateOverlay(
          title: alert.displayName,
          remainingSeconds: remainingSec,
          status: 'Aguardando permanência',
          nextAction: 'Permaneça no local',
        );
        if (elapsed >= dwellSeconds * 1000 &&
            !_updatingAlertIds.contains(alert.id)) {
          NativeBridge.stopOverlay();
          unawaited(_updateStatus(alert, 'no_local'));
        }
        continue;
      }

      final targets = _targetsForAlert(alert);
      if (targets.isEmpty) {
        unawaited(_loadAssistidaTarget(alert));
        continue;
      }

      final distance = targets
          .map(
            (target) => _distanceMeters(
              loc.latitude,
              loc.longitude,
              target.latitude,
              target.longitude,
            ),
          )
          .reduce(min);

      if (_currentDistance[alert.id] != distance) {
        _currentDistance[alert.id] = distance;
        changed = true;
      }

      debugPrint(
        '[SosFlowService] alert=${alert.id} | dist=${distance.toStringAsFixed(1)}m | radius=${effectiveRadius.toStringAsFixed(1)}m | status=${alert.status.name}',
      );

      final insideRadius = distance <= effectiveRadius;

      // Auto-claim if nobody responsible yet
      final canAutoClaim =
          alert.adminResponsavelId == null &&
          (alert.status == SosStatus.confirmado ||
              alert.status == SosStatus.emDeslocamento);

      if (canAutoClaim &&
          insideRadius &&
          !_updatingAlertIds.contains(alert.id)) {
        unawaited(_claimSosResponsibility(alert));
      }

      if (!canOperate) continue;

      // Auto-transition confirmado → em_deslocamento
      if (alert.status == SosStatus.confirmado &&
          !insideRadius &&
          !_updatingAlertIds.contains(alert.id)) {
        final moving = loc.speed > 0.3;
        if (moving || distance > effectiveRadius * 1.2) {
          unawaited(_updateStatus(alert, 'em_deslocamento'));
        }
      }

      final canDwell =
          alert.status == SosStatus.confirmado ||
          alert.status == SosStatus.emDeslocamento;
      if (!canDwell) {
        if (_insideRadiusSinceMs.remove(alert.id) != null) changed = true;
        if (_dwellElapsedMs.remove(alert.id) != null) changed = true;
        continue;
      }

      if (insideRadius) {
        final started = _insideRadiusSinceMs[alert.id];
        if (started == null) {
          _insideRadiusSinceMs[alert.id] = nowMs;
          if (_dwellElapsedMs[alert.id] != 0) {
            _dwellElapsedMs[alert.id] = 0;
            changed = true;
          }
          NativeBridge.startOverlay(
            mode: 'sos',
            title: alert.displayName,
            remainingSeconds: dwellSeconds,
            status: 'Aguardando permanência',
            nextAction: 'Permaneça no local',
          );
          NativeBridge.speakPriority('Você chegou ao local.');
          debugPrint('[SosFlowService] ENTERED RADIUS for alert=${alert.id}');
          if (dwellSeconds <= 0 && !_updatingAlertIds.contains(alert.id)) {
            NativeBridge.stopOverlay();
            unawaited(_updateStatus(alert, 'no_local'));
          }
          continue;
        }
        final elapsed = nowMs - started;
        if (_dwellElapsedMs[alert.id] != elapsed) {
          _dwellElapsedMs[alert.id] = elapsed;
          changed = true;
        }
        final remainingMs = dwellSeconds * 1000 - elapsed;
        final remainingSec = remainingMs > 0 ? (remainingMs / 1000).ceil() : 0;
        NativeBridge.updateOverlay(
          title: alert.displayName,
          remainingSeconds: remainingSec,
          status: 'Aguardando permanência',
          nextAction: 'Permaneça no local',
        );
        if (elapsed >= dwellSeconds * 1000 &&
            !_updatingAlertIds.contains(alert.id)) {
          NativeBridge.stopOverlay();
          debugPrint(
            '[SosFlowService] DWELL COMPLETE → no_local for alert=${alert.id}',
          );
          unawaited(_updateStatus(alert, 'no_local'));
        }
      } else {
        if (_insideRadiusSinceMs[alert.id] != null) {
          final bufferRadius = effectiveRadius * 1.5;
          if (distance <= bufferRadius) {
            continue;
          }
        }
        if (_insideRadiusSinceMs.remove(alert.id) != null) {
          NativeBridge.stopOverlay();
          changed = true;
        }
        if (_dwellElapsedMs.remove(alert.id) != null) {
          changed = true;
        }
      }
    }

    if (changed) {
      _emit();
    }
  }

  // ──────────────── Public actions (called from UI) ────────────────

  Future<void> receiveSos(SosAlert alert) async {
    if (_userId == null) return;
    final ok = await PermissionService.requestPatrolPermissions();
    if (!ok) return;

    // Start tracking immediately
    if (_cidadeId != null) {
      await LocationService.startTracking(_userId!, _cidadeId!);
    }

    final receivePayload = <String, dynamic>{
      'status': 'confirmado',
      'confirmado_em': DateTime.now().toIso8601String(),
      'admin_responsavel_id': _userId,
    };
    final data = await SupabaseService.client
        .from(alert.tableName)
        .update(receivePayload)
        .eq('id', alert.id)
        .eq('status', 'ativo')
        .isFilter('admin_responsavel_id', null)
        .select('id');
    if (data.isEmpty) {
      await loadAlerts();
      return;
    }

    if (_cidadeId != null) {
      await SupabaseService.client.from('admin_locations').upsert({
        'admin_id': _userId,
        'cidade_id': _cidadeId,
        'nome': _userName,
        'is_patrolling': true,
        'is_paused': false,
        'last_updated_at': DateTime.now().toIso8601String(),
        'current_target_assistida_id': alert.isPostoSos ? null : alert.assistidaId,
        'patrol_target_name': alert.displayName,
        'patrol_state': {'mode': 'sos', 'sosId': alert.id, 'isPosto': alert.isPostoSos},
      }, onConflict: 'admin_id');
    }

    final target = _targetForAlert(alert);
    if (target != null) {
      final planning = PlanningController.instance.current;
      await NativeBridge.setCurrentTarget(
        id: alert.id,
        name: alert.displayName,
        latitude: target.latitude,
        longitude: target.longitude,
        radiusMeters: planning.raioSos.toDouble(),
        openNavigation: false,
      );
    }
    await loadAlerts();
    _autoAdvanceSosFlow();
    _syncCurrentTarget();
    _saveActiveOperationForCurrentSos();
  }

  /// Persist the current SOS target as the active operation for resume.
  void _saveActiveOperationForCurrentSos() {
    if (_userId == null) return;
    final myAlert = _alerts.where((a) =>
        a.isActive &&
        a.adminResponsavelId == _userId &&
        (a.status == SosStatus.confirmado ||
         a.status == SosStatus.emDeslocamento ||
         a.status == SosStatus.noLocal)
    ).firstOrNull;
    if (myAlert == null) return;
    final target = _targetForAlert(myAlert);
    final lat = target?.latitude ?? myAlert.effectiveLatitude;
    final lng = target?.longitude ?? myAlert.effectiveLongitude;
    if (lat == null || lng == null) return;
    ActiveOperationService.instance.save(ActiveOperation(
      type: ActiveOperationType.sos,
      id: myAlert.id,
      targetLat: lat,
      targetLng: lng,
      targetName: myAlert.displayName,
    ));
  }

  /// claim + em_deslocamento + open Google Maps directly.
  /// Returns false if another operator already claimed it.
  Future<bool> iniciarSos(SosAlert alert) async {
    if (_userId == null) return false;
    final ok = await PermissionService.requestPatrolPermissions();
    if (!ok) return false;

    if (_cidadeId != null) {
      await LocationService.startTracking(_userId!, _cidadeId!);
    }

    final now = DateTime.now().toIso8601String();
    final payload = <String, dynamic>{
      'status': 'em_deslocamento',
      'admin_responsavel_id': _userId,
      'confirmado_em': now,
      'em_deslocamento_em': now,
    };
    final data = await SupabaseService.client
        .from(alert.tableName)
        .update(payload)
        .eq('id', alert.id)
        .eq('status', 'ativo')
        .isFilter('admin_responsavel_id', null)
        .select('id');
    if (data.isEmpty) {
      await loadAlerts();
      return false;
    }

    if (_cidadeId != null) {
      await SupabaseService.client.from('admin_locations').upsert({
        'admin_id': _userId,
        'cidade_id': _cidadeId,
        'nome': _userName,
        'is_patrolling': true,
        'is_paused': false,
        'last_updated_at': DateTime.now().toIso8601String(),
        'current_target_assistida_id': alert.isPostoSos ? null : alert.assistidaId,
        'patrol_target_name': alert.displayName,
        'patrol_state': {'mode': 'sos', 'sosId': alert.id, 'isPosto': alert.isPostoSos},
      }, onConflict: 'admin_id');
    }

    final target = _targetForAlert(alert);
    if (target != null) {
      final planning = PlanningController.instance.current;
      await NativeBridge.setCurrentTarget(
        id: alert.id,
        name: alert.displayName,
        latitude: target.latitude,
        longitude: target.longitude,
        radiusMeters: planning.raioSos.toDouble(),
        openNavigation: false,
      );
    }

    final lat = alert.effectiveLatitude ?? target?.latitude;
    final lng = alert.effectiveLongitude ?? target?.longitude;
    if (lat != null && lng != null) {
      NativeBridge.openNavigation(latitude: lat, longitude: lng);
      NativeBridge.speak(
        alert.isPostoSos
            ? 'Alerta SOS do posto iniciado. Navegando para ${alert.displayName}.'
            : 'Alerta SOS iniciado. Navegando para ${alert.displayName}.',
      );
    }

    await loadAlerts();
    _autoAdvanceSosFlow();
    _syncCurrentTarget();
    _saveActiveOperationForCurrentSos();
    return true;
  }

  /// Cancel an active SOS alert
  Future<void> cancelSos(SosAlert alert) async {
    await _updateStatus(alert, 'cancelado');
    await loadAlerts();
  }

  Future<void> markArrivedManually(SosAlert alert) async {
    var selected = alert;
    if (selected.adminResponsavelId == null) {
      await _claimSosResponsibility(selected);
      for (final item in _alerts) {
        if (item.id == selected.id) {
          selected = item;
          break;
        }
      }
    }
    await _updateStatus(selected, 'no_local');
    await loadAlerts();
  }

  Future<String?> submitReport(SosAlert alert, String report) async {
    if (report.isEmpty) return null;
    final update = <String, dynamic>{
      'status': 'finalizado',
      'finalizado_em': DateTime.now().toIso8601String(),
      'relatorio': report,
    };
    try {
      await SupabaseService.client
          .from(alert.tableName)
          .update(update)
          .eq('id', alert.id);
    } catch (_) {
      final fallback = Map<String, dynamic>.from(update)..remove('relatorio');
      await SupabaseService.client
          .from(alert.tableName)
          .update(fallback)
          .eq('id', alert.id);
    }
    await _updateStatus(alert, 'finalizado');
    return null;
  }

  void openNavigation(SosAlert alert) {
    final target = _targetForAlert(alert);
    final lat = target?.latitude ?? alert.effectiveLatitude;
    final lng = target?.longitude ?? alert.effectiveLongitude;
    if (lat != null && lng != null) {
      NativeBridge.openNavigation(latitude: lat, longitude: lng);
    }
  }

  // ──────────────── Admin name resolution ────────────────

  void _resolveAdminNames() {
    final idsToResolve = <String>{};
    for (int i = 0; i < _alerts.length; i++) {
      final a = _alerts[i];
      if (a.adminResponsavelId != null && a.adminResponsavelNome == null) {
        if (a.adminResponsavelId == _userId && _userName != null) {
          _alerts[i] = a.copyWith(adminResponsavelNome: _userName);
        } else {
          idsToResolve.add(a.adminResponsavelId!);
        }
      }
    }
    if (idsToResolve.isNotEmpty) {
      unawaited(_resolveAdminNamesFromBackend(idsToResolve));
    }
  }

  Future<void> _resolveAdminNamesFromBackend(Set<String> ids) async {
    try {
      final rows = await SupabaseService.client
          .from('admin_locations')
          .select('admin_id, nome')
          .inFilter('admin_id', ids.toList());
      final nameMap = <String, String>{};
      for (final row in rows) {
        final id = row['admin_id'] as String?;
        final nome = row['nome'] as String?;
        if (id != null && nome != null) nameMap[id] = nome;
      }
      bool changed = false;
      for (int i = 0; i < _alerts.length; i++) {
        final a = _alerts[i];
        if (a.adminResponsavelNome == null && a.adminResponsavelId != null) {
          final name = nameMap[a.adminResponsavelId!];
          if (name != null) {
            _alerts[i] = a.copyWith(adminResponsavelNome: name);
            changed = true;
          }
        }
      }
      if (changed) _emit();
    } catch (_) {}
  }

  // ──────────────── Helper: dwell / distance text ────────────────

  String? dwellText(SosAlert alert) {
    final elapsedMs = _dwellElapsedMs[alert.id];
    if (elapsedMs == null) return null;
    final planning = PlanningController.instance.current;
    final dwellSeconds = planning.tempoMinimoPara(
      OperationPointType.sos,
      OperationPointSubtype.assistida,
    );
    final elapsedSec = (elapsedMs / 1000).floor();
    return 'Permanência no raio: ${elapsedSec}s / ${dwellSeconds}s';
  }

  String? distanceText(SosAlert alert) {
    final dist = _currentDistance[alert.id];
    if (dist == null) return null;
    return 'Distância atual: ${dist.toStringAsFixed(1)}m';
  }

  // ──────────────── Internal helpers ────────────────

  Future<void> _updateStatus(SosAlert alert, String newStatus) async {
    if (_updatingAlertIds.contains(alert.id)) return;
    _updatingAlertIds.add(alert.id);
    try {
      final updateData = <String, dynamic>{'status': newStatus};

      if (newStatus == 'confirmado') {
        updateData['confirmado_em'] = DateTime.now().toIso8601String();
        updateData['admin_responsavel_id'] = _userId;
      } else if (newStatus == 'em_deslocamento') {
        updateData['em_deslocamento_em'] = DateTime.now().toIso8601String();
      } else if (newStatus == 'no_local') {
        updateData['chegou_local_em'] = DateTime.now().toIso8601String();
      } else if (newStatus == 'finalizado') {
        updateData['finalizado_em'] = DateTime.now().toIso8601String();
      }

      try {
        await SupabaseService.client
            .from(alert.tableName)
            .update(updateData)
            .eq('id', alert.id);
      } catch (e) {
        if (newStatus == 'no_local') {
          final fallback = Map<String, dynamic>.from(updateData)
            ..remove('chegou_local_em');
          await SupabaseService.client
              .from(alert.tableName)
              .update(fallback)
              .eq('id', alert.id);
        } else {
          rethrow;
        }
      }

      if (_userId != null && _cidadeId != null) {
        if (newStatus == 'confirmado' || newStatus == 'em_deslocamento') {
          await SupabaseService.client.from('admin_locations').upsert({
            'admin_id': _userId,
            'cidade_id': _cidadeId,
            'nome': _userName,
            'is_patrolling': true,
            'is_paused': false,
            'last_updated_at': DateTime.now().toIso8601String(),
            'current_target_assistida_id': alert.isPostoSos ? null : alert.assistidaId,
            'patrol_target_name': alert.displayName,
            'patrol_state': {'mode': 'sos', 'sosId': alert.id, 'isPosto': alert.isPostoSos},
          }, onConflict: 'admin_id');
        }
        if (newStatus == 'finalizado' || newStatus == 'cancelado') {
          final payload = <String, dynamic>{
            'patrol_state': null,
            'current_target_assistida_id': null,
            'patrol_target_name': null,
          };
          payload['is_patrolling'] = false;
          await SupabaseService.client
              .from('admin_locations')
              .update(payload)
              .eq('admin_id', _userId!);
        }
      }

      if (newStatus == 'confirmado') {
        if (_userId != null && _cidadeId != null) {
          await LocationService.startTracking(_userId!, _cidadeId!);
        }
      }

      if (newStatus == 'em_deslocamento') {
        final lat = alert.effectiveLatitude;
        final lng = alert.effectiveLongitude;
        if (lat != null && lng != null) {
          NativeBridge.openNavigation(latitude: lat, longitude: lng);
          NativeBridge.speak(
            alert.isPostoSos
                ? 'Alerta SOS do posto confirmado. Navegando para ${alert.displayName}.'
                : 'Alerta SOS confirmado. Navegando para o local da assistida ${alert.displayName}.',
          );
        }
      }
      if (newStatus == 'no_local') {
        await NativeBridge.stopOverlay();
        await NativeBridge.speak('Viatura no local. Relatório disponível.');
      }
      if (newStatus == 'finalizado' || newStatus == 'cancelado') {
        await NativeBridge.clearCurrentTarget();
        await NativeBridge.stopOverlay();
        _currentTargetAlertId = null;
        _lastKnownSosCoords.remove(alert.id);
        _lastSosRecalcMs.remove(alert.id);
        await ActiveOperationService.instance.clear();
      }

      debugPrint(
        '[SosFlowService] Status updated: alert=${alert.id} → $newStatus',
      );
    } catch (e) {
      debugPrint('[SosFlowService] _updateStatus error: $e');
    } finally {
      _updatingAlertIds.remove(alert.id);
      _emit();
    }
  }

  Future<void> _claimSosResponsibility(SosAlert alert) async {
    if (_updatingAlertIds.contains(alert.id)) return;
    if (_userId == null || _cidadeId == null) return;
    _updatingAlertIds.add(alert.id);
    try {
      final payload = <String, dynamic>{'admin_responsavel_id': _userId};
      if (alert.confirmadoEm == null && alert.status == SosStatus.confirmado) {
        payload['confirmado_em'] = DateTime.now().toIso8601String();
      }
      final claimed = await SupabaseService.client
          .from(alert.tableName)
          .update(payload)
          .eq('id', alert.id)
          .isFilter('admin_responsavel_id', null)
          .select('id');
      if (claimed.isEmpty) return;

      await LocationService.startTracking(_userId!, _cidadeId!);
      await SupabaseService.client.from('admin_locations').upsert({
        'admin_id': _userId,
        'cidade_id': _cidadeId,
        'nome': _userName,
        'is_patrolling': true,
        'is_paused': false,
        'last_updated_at': DateTime.now().toIso8601String(),
        'current_target_assistida_id': alert.isPostoSos ? null : alert.assistidaId,
        'patrol_target_name': alert.displayName,
        'patrol_state': {'mode': 'sos', 'sosId': alert.id, 'isPosto': alert.isPostoSos},
      }, onConflict: 'admin_id');

      await loadAlerts();
      _autoAdvanceSosFlow();
    } finally {
      _updatingAlertIds.remove(alert.id);
    }
  }

  void _syncCurrentTarget() {
    final myId = _userId;
    final candidate = _alerts.firstWhere(
      (a) => _canOperateInProgressSos(a, myId),
      orElse: () => SosAlert(
        id: '',
        assistidaId: '',
        cidadeId: '',
        status: SosStatus.finalizado,
        createdAt: DateTime.now(),
      ),
    );
    if (candidate.id.isEmpty) {
      if (_currentTargetAlertId != null) {
        _currentTargetAlertId = null;
        NativeBridge.clearCurrentTarget();
        NativeBridge.stopOverlay();
        _emit();
      }
      return;
    }
    if (_currentTargetAlertId == candidate.id) return;
    final target = _targetForAlert(candidate);
    if (target == null) {
      unawaited(_loadAssistidaTarget(candidate));
      return;
    }
    _currentTargetAlertId = candidate.id;
    final planning = PlanningController.instance.current;
    NativeBridge.setCurrentTarget(
      id: candidate.id,
      name: candidate.displayName,
      latitude: target.latitude,
      longitude: target.longitude,
      radiusMeters: planning.raioSos.toDouble(),
      openNavigation: false,
    );
    _emit();
  }

  // ──────────────── Target resolution ────────────────

  List<_SosTargetPoint> _targetsForAlert(SosAlert alert) {
    final points = <_SosTargetPoint>[];
    final lat = alert.effectiveLatitude;
    final lng = alert.effectiveLongitude;
    if (lat != null && lng != null) {
      points.add(_SosTargetPoint(latitude: lat, longitude: lng));
    }
    if (alert.assistidaLatitude != null && alert.assistidaLongitude != null) {
      points.add(
        _SosTargetPoint(
          latitude: alert.assistidaLatitude!,
          longitude: alert.assistidaLongitude!,
        ),
      );
    }
    final cached = _assistidaTargetCache[alert.assistidaId];
    if (cached != null) points.add(cached);

    final unique = <String>{};
    return points
        .where((p) {
          final key =
              '${p.latitude.toStringAsFixed(6)}:${p.longitude.toStringAsFixed(6)}';
          return unique.add(key);
        })
        .toList(growable: false);
  }

  _SosTargetPoint? _targetForAlert(SosAlert alert) {
    final points = _targetsForAlert(alert);
    if (points.isEmpty) return null;
    final loc = _latestLocation ?? LocationService.lastLocation;
    if (loc == null) return points.first;
    return points.reduce((a, b) {
      final da = _distanceMeters(
        loc.latitude,
        loc.longitude,
        a.latitude,
        a.longitude,
      );
      final db = _distanceMeters(
        loc.latitude,
        loc.longitude,
        b.latitude,
        b.longitude,
      );
      return da <= db ? a : b;
    });
  }

  Future<void> _loadAssistidaTarget(SosAlert alert) async {
    if (_loadingTargetAssistidaIds.contains(alert.assistidaId)) return;
    _loadingTargetAssistidaIds.add(alert.assistidaId);
    try {
      double? lat;
      double? lng;

      if (alert.isPostoSos) {
        // Load posto fixo location
        final data = await SupabaseService.client
            .from('postos_fixos')
            .select('latitude, longitude')
            .eq('id', alert.assistidaId)
            .maybeSingle();
        if (data != null) {
          lat = (data['latitude'] as num?)?.toDouble();
          lng = (data['longitude'] as num?)?.toDouble();
        }
      } else {
        // Load assistida location
        final data = await SupabaseService.client
            .from('assistidas')
            .select(
              'latitude_residencia, longitude_residencia, temp_latitude, temp_longitude',
            )
            .eq('id', alert.assistidaId)
            .maybeSingle();
        if (data != null) {
          lat =
              (data['temp_latitude'] as num?)?.toDouble() ??
              (data['latitude_residencia'] as num?)?.toDouble();
          lng =
              (data['temp_longitude'] as num?)?.toDouble() ??
              (data['longitude_residencia'] as num?)?.toDouble();
        }
      }

      if (lat != null && lng != null) {
        _assistidaTargetCache[alert.assistidaId] = _SosTargetPoint(
          latitude: lat,
          longitude: lng,
        );
      }
    } finally {
      _loadingTargetAssistidaIds.remove(alert.assistidaId);
    }
  }

  // ──────────────── Background tracking assurance ────────────────

  Future<void> _ensureTrackingForOwnedSos() async {
    if (_ensuringTracking) return;
    if (_userId == null || _cidadeId == null) return;
    final hasTrackableSos = _alerts.any((a) {
      if (a.status == SosStatus.noLocal) return true;
      return _canOperateInProgressSos(a, _userId);
    });
    if (!hasTrackableSos) return;
    if (LocationService.isTracking) return;
    _ensuringTracking = true;
    try {
      await LocationService.startTracking(_userId!, _cidadeId!);
      debugPrint('[SosFlowService] Re-started tracking for SOS');
    } catch (e) {
      debugPrint('[SosFlowService] Tracking restart error: $e');
    } finally {
      _ensuringTracking = false;
    }
  }

  Future<void> _refreshLocationFromBackend() async {
    final nowMs = DateTime.now().millisecondsSinceEpoch;
    if (nowMs - _lastBackendLocFetchMs < 10000) return;
    if (_userId == null) return;
    final hasActiveSos = _alerts.any(
      (a) =>
          a.status == SosStatus.confirmado ||
          a.status == SosStatus.emDeslocamento ||
          a.status == SosStatus.noLocal,
    );
    if (!hasActiveSos) return;
    _lastBackendLocFetchMs = nowMs;
    try {
      final row = await SupabaseService.client
          .from('admin_locations')
          .select('latitude, longitude, last_updated_at')
          .eq('admin_id', _userId!)
          .maybeSingle();
      if (row == null) return;
      final lat = _toDouble(row['latitude']);
      final lng = _toDouble(row['longitude']);
      if (lat == null || lng == null) return;
      final ts = DateTime.tryParse(row['last_updated_at'] as String? ?? '');
      _latestLocation = LocationEvent(
        latitude: lat,
        longitude: lng,
        accuracy: PlanningController.instance.current.toleranciaGps.toDouble(),
        speed: 0,
        heading: 0,
        timestamp: (ts ?? DateTime.now()).millisecondsSinceEpoch,
      );
      debugPrint(
        '[SosFlowService] Backend location fallback lat=$lat lng=$lng',
      );
    } catch (_) {}
  }

  bool _pollingNativeLocation = false;

  Future<void> _refreshLocationFromNative() async {
    if (_pollingNativeLocation) return;
    final lastTs = _latestLocation?.timestamp ?? 0;
    final nowMs = DateTime.now().millisecondsSinceEpoch;
    if (nowMs - lastTs < 5000) return;
    final hasActiveSos = _alerts.any(
      (a) =>
          a.status == SosStatus.confirmado ||
          a.status == SosStatus.emDeslocamento ||
          a.status == SosStatus.noLocal,
    );
    if (!hasActiveSos) return;
    _pollingNativeLocation = true;
    try {
      final loc = await NativeBridge.getLastLocation();
      if (loc != null && loc.timestamp > lastTs) {
        _latestLocation = loc;
        LocationService.updateFromNativePoll(loc);
        debugPrint(
          '[SosFlowService] Native poll lat=${loc.latitude} lng=${loc.longitude}',
        );
      }
    } catch (_) {
    } finally {
      _pollingNativeLocation = false;
    }
  }

  // ──────────────── Utility ────────────────

  bool _canOperateInProgressSos(SosAlert alert, String? myId) {
    final inProgress =
        alert.status == SosStatus.confirmado ||
        alert.status == SosStatus.emDeslocamento;
    if (!inProgress) return false;
    if (myId != null &&
        (alert.adminResponsavelId == null ||
            alert.adminResponsavelId == myId)) {
      return true;
    }
    final activeCount = _alerts
        .where(
          (a) =>
              a.status == SosStatus.confirmado ||
              a.status == SosStatus.emDeslocamento,
        )
        .length;
    return activeCount == 1;
  }

  double? _toDouble(dynamic value) {
    if (value == null) return null;
    if (value is num) return value.toDouble();
    return double.tryParse(value.toString());
  }

  double _distanceMeters(double lat1, double lon1, double lat2, double lon2) {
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
}
