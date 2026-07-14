import 'dart:async';
import 'dart:math';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import '../stores/auth_store.dart';
import '../stores/patrol_store.dart';
import '../services/native_bridge.dart';
import '../services/patrol_flow_service.dart';
import '../services/realtime_service.dart';
import '../services/supabase_service.dart';
import '../services/location_service.dart';
import '../services/permission_service.dart';
import '../services/active_operation_service.dart';

class DashboardPage extends ConsumerStatefulWidget {
  const DashboardPage({super.key});

  @override
  ConsumerState<DashboardPage> createState() => _DashboardPageState();
}

class _DashboardPageState extends ConsumerState<DashboardPage> {
  int _sosCount = 0;
  int _assistidasCount = 0;
  int _checkinsToday = 0;
  int _rondasToday = 0;
  bool _isLoading = true;
  List<Map<String, dynamic>> _visitsToday = [];
  RealtimeChannel? _dashboardChannel;
  Timer? _statsDebounce;
  bool _hasStatsSnapshot = false;
  int _lastSosCount = 0;
  Map<String, String> _lastVisitStatusById = {};
  bool _hasPatrolSnapshot = false;
  int _visitRadiusMeters = 30;
  int _visitDwellSeconds = 300;
  StreamSubscription<LocationEvent>? _visitLocationSub;
  Timer? _visitTickTimer;
  bool _visitTrackingStartedHere = false;
  final Map<String, double> _visitDistanceMetersById = {};
  final Map<String, int> _visitDwellStartMsById = {};
  final Set<String> _visitCheckinDoneIds = {};
  final Set<String> _visitReportUnlockedIds = {};
  final Set<String> _visitCheckinInProgressIds = {};
  LocationEvent? _latestVisitLocation;
  StreamSubscription? _activeOpSub;
  ActiveOperation? _activeOp;

  @override
  void initState() {
    super.initState();
    _activeOp = ActiveOperationService.instance.current;
    _activeOpSub = ActiveOperationService.instance.stream.listen((op) {
      if (mounted) setState(() => _activeOp = op);
    });
    _loadStats();
    _loadVisitFlowConfig();
    _subscribeRealtime();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      ref.read(patrolProvider.notifier).checkActivePatrol();
    });
  }

  void _subscribeRealtime() {
    final auth = ref.read(authProvider);
    if (auth.cidadeId != null) {
      RealtimeService.subscribeFleet(auth.cidadeId!);
      RealtimeService.subscribeSos();

      _dashboardChannel?.unsubscribe();
      _dashboardChannel = SupabaseService.client
          .channel('operator-dashboard-live-${auth.userId ?? 'unknown'}')
          .onPostgresChanges(
            event: PostgresChangeEvent.all,
            schema: 'public',
            table: 'alertas_sos',
            filter: PostgresChangeFilter(
              type: PostgresChangeFilterType.eq,
              column: 'cidade_id',
              value: auth.cidadeId!,
            ),
            callback: (_) => _scheduleStatsReload(),
          )
          .onPostgresChanges(
            event: PostgresChangeEvent.all,
            schema: 'public',
            table: 'checkins_ronda',
            filter: PostgresChangeFilter(
              type: PostgresChangeFilterType.eq,
              column: 'cidade_id',
              value: auth.cidadeId!,
            ),
            callback: (_) => _scheduleStatsReload(),
          )
          .onPostgresChanges(
            event: PostgresChangeEvent.all,
            schema: 'public',
            table: 'rotas_ronda',
            filter: PostgresChangeFilter(
              type: PostgresChangeFilterType.eq,
              column: 'cidade_id',
              value: auth.cidadeId!,
            ),
            callback: (_) {
              _scheduleStatsReload();
              ref.read(patrolProvider.notifier).checkActivePatrol();
            },
          )
          .onPostgresChanges(
            event: PostgresChangeEvent.all,
            schema: 'public',
            table: 'visitas_agendadas',
            filter: PostgresChangeFilter(
              type: PostgresChangeFilterType.eq,
              column: 'cidade_id',
              value: auth.cidadeId!,
            ),
            callback: (_) => _scheduleStatsReload(),
          )
          .subscribe();
    }
  }

  void _scheduleStatsReload() {
    _statsDebounce?.cancel();
    _statsDebounce = Timer(const Duration(milliseconds: 700), () {
      if (mounted) {
        _loadStats();
      }
    });
  }

  Future<void> _loadStats() async {
    final auth = ref.read(authProvider);
    if (auth.cidadeId == null) return;

    try {
      final supabase = SupabaseService.client;
      final todayStart = DateTime(
        DateTime.now().year,
        DateTime.now().month,
        DateTime.now().day,
      );
      final todayStr = todayStart.toIso8601String().split('T')[0];

      final results = await Future.wait([
        // 0: SOS ativos
        supabase
            .from('alertas_sos')
            .select('id')
            .eq('cidade_id', auth.cidadeId!)
            .inFilter('status', ['ativo', 'confirmado', 'em_deslocamento']),
        // 1: Assistidas ativas
        supabase
            .from('assistidas')
            .select('id')
            .eq('cidade_id', auth.cidadeId!)
            .eq('ativa', true),
        // 2: Check-ins hoje
        supabase
            .from('checkins_ronda')
            .select('id')
            .eq('cidade_id', auth.cidadeId!)
            .gte('data_hora', todayStart.toIso8601String()),
        // 3: Rondas hoje
        supabase
            .from('rotas_ronda')
            .select('id')
            .eq('cidade_id', auth.cidadeId!)
            .gte('created_at', todayStart.toIso8601String()),
        // 4: Visitas agendadas de hoje
        supabase
            .from('visitas_agendadas')
            .select(
              '*, assistida:assistida_id(nome_completo, latitude_residencia, longitude_residencia), admin:admin_id(nome)',
            )
            .eq('cidade_id', auth.cidadeId!)
            .eq('data_programada', todayStr),
      ]);

      final nextSosCount = (results[0] as List).length;
      final nextAssistidasCount = (results[1] as List).length;
      final nextCheckinsToday = (results[2] as List).length;
      final nextRondasToday = (results[3] as List).length;
      final nextVisitsToday = (results[4] as List).cast<Map<String, dynamic>>();

      _announceStatsChanges(
        sosCount: nextSosCount,
        visitsToday: nextVisitsToday,
      );

      if (mounted) {
        setState(() {
          _sosCount = nextSosCount;
          _assistidasCount = nextAssistidasCount;
          _checkinsToday = nextCheckinsToday;
          _rondasToday = nextRondasToday;
          _visitsToday = nextVisitsToday;
          _isLoading = false;
        });
      }
      await _syncVisitFlowState();
    } catch (e) {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  @override
  void dispose() {
    _statsDebounce?.cancel();
    _dashboardChannel?.unsubscribe();
    _visitLocationSub?.cancel();
    _visitTickTimer?.cancel();
    _activeOpSub?.cancel();
    super.dispose();
  }

  Future<void> _loadVisitFlowConfig() async {
    final auth = ref.read(authProvider);
    if (auth.cidadeId == null) return;
    await PatrolFlowService.loadPatrolConfig(auth.cidadeId!);
    final cfg = PatrolFlowService.config;
    if (!mounted) return;
    setState(() {
      _visitRadiusMeters = max(10, cfg.raioCheckinVisitaM);
      _visitDwellSeconds = max(60, cfg.tempoPermanenciaVisitaS);
    });
  }

  DateTime? _visitScheduledAt(Map<String, dynamic> visit) {
    final datePart = _visitDatePart(visit);
    if (datePart == null) return null;
    final dp = datePart.split('-');
    if (dp.length < 3) return null;
    final y = int.tryParse(dp[0]);
    final mo = int.tryParse(dp[1]);
    final d = int.tryParse(dp[2]);
    if (y == null || mo == null || d == null) return null;

    final timePart = _visitTimePart(visit);
    if (timePart == null) {
      return DateTime(y, mo, d, 0, 0);
    }
    final tp = timePart.split(':');
    final h = int.tryParse(tp.elementAtOrNull(0) ?? '');
    final m = int.tryParse(tp.elementAtOrNull(1) ?? '');
    if (h == null || m == null) return DateTime(y, mo, d, 0, 0);
    return DateTime(y, mo, d, h, m);
  }

  String? _visitDatePart(Map<String, dynamic> visit) {
    final raw = (visit['data_programada'] as String?)?.trim();
    if (raw == null || raw.isEmpty) return null;
    if (raw.contains('T')) return raw.split('T').first;
    if (raw.contains(' ')) return raw.split(' ').first;
    return raw;
  }

  String? _visitTimePart(Map<String, dynamic> visit) {
    final byColumn = (visit['hora_programada'] as String?)?.trim();
    if (byColumn != null && byColumn.isNotEmpty) return byColumn;
    final raw = (visit['data_programada'] as String?)?.trim();
    if (raw == null || raw.isEmpty || !raw.contains('T')) return null;
    final timeRaw = raw.split('T').elementAtOrNull(1) ?? '';
    if (timeRaw.isEmpty) return null;
    return timeRaw.split(RegExp(r'[+-Z]')).first;
  }

  String _visitTimeLabel(Map<String, dynamic> visit) {
    final at = _visitScheduledAt(visit);
    if (at == null) return '--:--';
    final hh = at.hour.toString().padLeft(2, '0');
    final mm = at.minute.toString().padLeft(2, '0');
    return '$hh:$mm';
  }

  bool _isVisitAssignedToMe(Map<String, dynamic> visit) {
    final auth = ref.read(authProvider);
    final myId = auth.userId;
    final myName = _normalizeName(auth.nome ?? '');
    final assigned = visit['admin_id'] as String?;
    if (myId != null && assigned != null && myId == assigned) return true;
    final admin = _asSingleMap(visit['admin']);
    final assignedName = _normalizeName(admin?['nome'] as String? ?? '');
    if (myName.isEmpty || assignedName.isEmpty) return false;
    if (myName == assignedName) return true;
    if (myName.contains(assignedName) || assignedName.contains(myName)) {
      return true;
    }
    final myFirst = myName.split(' ').firstOrNull ?? '';
    final assignedFirst = assignedName.split(' ').firstOrNull ?? '';
    return myFirst.isNotEmpty &&
        assignedFirst.isNotEmpty &&
        myFirst == assignedFirst;
  }

  String _normalizeName(String value) {
    var v = value.trim().toLowerCase();
    const from = 'áàâãäéèêëíìîïóòôõöúùûüç';
    const to = 'aaaaaeeeeiiiiooooouuuuc';
    for (var i = 0; i < from.length; i++) {
      v = v.replaceAll(from[i], to[i]);
    }
    return v.replaceAll(RegExp(r'\s+'), ' ');
  }

  Map<String, dynamic>? _asSingleMap(dynamic value) {
    if (value is Map<String, dynamic>) return value;
    if (value is Map) return Map<String, dynamic>.from(value);
    if (value is List && value.isNotEmpty) {
      final first = value.first;
      if (first is Map<String, dynamic>) return first;
      if (first is Map) return Map<String, dynamic>.from(first);
    }
    return null;
  }

  bool _isVisitScheduledToday(Map<String, dynamic> visit) {
    final datePart = _visitDatePart(visit);
    if (datePart == null) return false;
    final now = DateTime.now();
    final today =
        '${now.year.toString().padLeft(4, '0')}-'
        '${now.month.toString().padLeft(2, '0')}-'
        '${now.day.toString().padLeft(2, '0')}';
    return datePart == today;
  }

  bool _isVisitWithinStartWindow(Map<String, dynamic> visit) {
    final timePart = _visitTimePart(visit);
    if (timePart == null || timePart.isEmpty) return true;
    final scheduledAt = _visitScheduledAt(visit);
    if (scheduledAt == null) return true;
    final now = DateTime.now();
    final startWindow = scheduledAt.subtract(const Duration(minutes: 30));
    return !now.isBefore(startWindow);
  }

  bool _canStartVisit(Map<String, dynamic> visit) {
    final status = visit['status'] as String? ?? 'pendente';
    if (status != 'pendente') return false;
    if (!_isVisitAssignedToMe(visit)) return false;
    if (!_isVisitScheduledToday(visit)) return false;
    return _isVisitWithinStartWindow(visit);
  }

  String _pendingVisitCtaLabel(Map<String, dynamic> visit) {
    if (!_isVisitScheduledToday(visit)) return 'Disponível na data da visita';
    if (!_isVisitWithinStartWindow(visit)) return 'Disponível 30 min antes';
    return 'Iniciar Visita';
  }

  List<Map<String, dynamic>> _myRouteVisits() {
    return _visitsToday.where((v) {
      final status = v['status'] as String? ?? 'pendente';
      final assistida = _asSingleMap(v['assistida']);
      final lat = (assistida?['latitude_residencia'] as num?)?.toDouble();
      final lng = (assistida?['longitude_residencia'] as num?)?.toDouble();
      return status == 'em_rota' &&
          _isVisitAssignedToMe(v) &&
          lat != null &&
          lng != null;
    }).toList();
  }

  Future<void> _syncVisitFlowState() async {
    final routeVisits = _myRouteVisits();
    final activeIds = routeVisits.map((v) => v['id'] as String).toSet();

    _visitDistanceMetersById.removeWhere((k, _) => !activeIds.contains(k));
    _visitDwellStartMsById.removeWhere((k, _) => !activeIds.contains(k));
    _visitCheckinInProgressIds.removeWhere((k) => !activeIds.contains(k));
    _visitCheckinDoneIds.removeWhere((k) => !activeIds.contains(k));
    _visitReportUnlockedIds.removeWhere((k) => !activeIds.contains(k));

    for (final v in routeVisits) {
      final visitId = v['id'] as String;
      final observacao = (v['observacao'] as String?)?.trim() ?? '';
      final status = v['status'] as String? ?? 'pendente';
      if (observacao.isNotEmpty ||
          status == 'aguardando_avaliacao' ||
          status == 'concluida') {
        _visitReportUnlockedIds.add(visitId);
      }
    }

    if (routeVisits.isEmpty) {
      await _stopVisitTrackingIfIdle();
      if (mounted) setState(() {});
      return;
    }

    await _ensureVisitTracking();
    await _primeExistingVisitCheckins(routeVisits);
    if (mounted) setState(() {});
  }

  Future<void> _primeExistingVisitCheckins(
    List<Map<String, dynamic>> visits,
  ) async {
    final auth = ref.read(authProvider);
    if (auth.userId == null) return;

    for (final v in visits) {
      final visitId = v['id'] as String;
      if (_visitCheckinDoneIds.contains(visitId)) continue;
      final assistidaId = v['assistida_id'] as String?;
      if (assistidaId == null) continue;
      final startedAt =
          (v['iniciada_em'] as String?) ??
          DateTime.now().subtract(const Duration(hours: 12)).toIso8601String();

      final existing = await SupabaseService.client
          .from('checkins_ronda')
          .select('id')
          .eq('assistida_id', assistidaId)
          .eq('admin_id', auth.userId!)
          .gte('data_hora', startedAt)
          .order('data_hora', ascending: false)
          .limit(1)
          .maybeSingle();

      if (existing != null) {
        _visitCheckinDoneIds.add(visitId);
        _visitReportUnlockedIds.add(visitId);
      }
    }
  }

  Future<void> _ensureVisitTracking() async {
    if (_visitLocationSub != null) return;

    final hasPermission = await PermissionService.requestPatrolPermissions();
    if (!hasPermission) {
      _notifyRealtime(
        message: 'Permissão de localização necessária para visitas em rota.',
        speak: 'Permissão de localização necessária para continuar.',
      );
      return;
    }

    final patrol = ref.read(patrolProvider);
    if (patrol.phase != PatrolPhase.active) {
      try {
        await NativeBridge.startTracking();
      } catch (_) {
        _notifyRealtime(
          message: 'Falha ao iniciar rastreamento da visita em rota.',
          speak: 'Falha ao iniciar rastreamento.',
        );
        return;
      }
      _visitTrackingStartedHere = true;
    }

    _visitLocationSub = NativeBridge.locationUpdates.listen(_onVisitLocation);
    _visitTickTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted) return;
      setState(() {});
      _maybeRunVisitCheckin();
    });
  }

  Future<void> _stopVisitTrackingIfIdle() async {
    final hasRouteVisit = _myRouteVisits().isNotEmpty;
    if (hasRouteVisit) return;
    _visitLocationSub?.cancel();
    _visitLocationSub = null;
    _visitTickTimer?.cancel();
    _visitTickTimer = null;

    final patrol = ref.read(patrolProvider);
    if (_visitTrackingStartedHere && patrol.phase != PatrolPhase.active) {
      await NativeBridge.stopTracking();
    }
    _visitTrackingStartedHere = false;
  }

  void _onVisitLocation(LocationEvent event) {
    _latestVisitLocation = event;
    final routeVisits = _myRouteVisits();
    if (routeVisits.isEmpty) return;

    final nowMs = DateTime.now().millisecondsSinceEpoch;
    final nextDistances = <String, double>{};

    for (final v in routeVisits) {
      final visitId = v['id'] as String;
      final assistida = _asSingleMap(v['assistida']);
      final lat = (assistida?['latitude_residencia'] as num?)?.toDouble();
      final lng = (assistida?['longitude_residencia'] as num?)?.toDouble();
      if (lat == null || lng == null) continue;

      final d = _haversine(event.latitude, event.longitude, lat, lng);
      nextDistances[visitId] = d;

      if (_visitCheckinDoneIds.contains(visitId)) continue;

      if (d <= _visitRadiusMeters) {
        final startedAt = _visitDwellStartMsById[visitId];
        if (startedAt == null) {
          _visitDwellStartMsById[visitId] = nowMs;
          NativeBridge.speak(
            'Você entrou no raio da visita. Aguarde o tempo mínimo para liberar o relatório.',
          ).catchError((_) {});
        }
      } else {
        _visitDwellStartMsById.remove(visitId);
      }
    }

    _visitDistanceMetersById
      ..clear()
      ..addAll(nextDistances);

    if (mounted) setState(() {});
    _maybeRunVisitCheckin();
  }

  Future<void> _maybeRunVisitCheckin() async {
    final loc = _latestVisitLocation;
    final auth = ref.read(authProvider);
    if (loc == null || auth.userId == null || auth.cidadeId == null) return;

    final nowMs = DateTime.now().millisecondsSinceEpoch;
    final routeVisits = _myRouteVisits();

    for (final v in routeVisits) {
      final visitId = v['id'] as String;
      if (_visitCheckinDoneIds.contains(visitId)) continue;
      if (_visitCheckinInProgressIds.contains(visitId)) continue;

      final startedAt = _visitDwellStartMsById[visitId];
      final distance = _visitDistanceMetersById[visitId];
      if (startedAt == null ||
          distance == null ||
          distance > _visitRadiusMeters) {
        continue;
      }

      final elapsedMs = nowMs - startedAt;
      if (elapsedMs < (_visitDwellSeconds * 1000)) continue;

      _visitCheckinInProgressIds.add(visitId);
      if (mounted) setState(() {});
      try {
        await _registerVisitCheckin(
          visit: v,
          latitude: loc.latitude,
          longitude: loc.longitude,
        );
      } finally {
        _visitCheckinInProgressIds.remove(visitId);
        if (mounted) setState(() {});
      }
    }
  }

  Future<void> _registerVisitCheckin({
    required Map<String, dynamic> visit,
    required double latitude,
    required double longitude,
  }) async {
    final auth = ref.read(authProvider);
    if (auth.userId == null || auth.cidadeId == null) return;

    final visitId = visit['id'] as String;
    final assistidaId = visit['assistida_id'] as String?;
    if (assistidaId == null) return;

    final startedAt =
        (visit['iniciada_em'] as String?) ??
        DateTime.now().subtract(const Duration(hours: 12)).toIso8601String();

    final existing = await SupabaseService.client
        .from('checkins_ronda')
        .select('id')
        .eq('assistida_id', assistidaId)
        .eq('admin_id', auth.userId!)
        .gte('data_hora', startedAt)
        .order('data_hora', ascending: false)
        .limit(1)
        .maybeSingle();

    if (existing == null) {
      final assistida = _asSingleMap(visit['assistida']);
      final resLat = (assistida?['latitude_residencia'] as num?)?.toDouble();
      final resLng = (assistida?['longitude_residencia'] as num?)?.toDouble();
      final distRes = (resLat != null && resLng != null)
          ? _haversine(latitude, longitude, resLat, resLng).round()
          : null;

      await SupabaseService.client
          .from('checkins_ronda')
          .insert({
            'assistida_id': assistidaId,
            'admin_id': auth.userId,
            'cidade_id': auth.cidadeId,
            'tipo': 'automatico',
            'latitude': latitude,
            'longitude': longitude,
            'data_hora': DateTime.now().toIso8601String(),
            'distancia_residencia': distRes,
          })
          .select('id')
          .single();
    }

    _visitCheckinDoneIds.add(visitId);
    _visitReportUnlockedIds.add(visitId);
    _visitDwellStartMsById.remove(visitId);
    if (!mounted) return;
    setState(() {});
    _notifyRealtime(
      message: 'Check-in da visita confirmado. Relatório liberado.',
      speak: 'Check-in concluído. Relatório liberado.',
    );
  }

  double _haversine(double lat1, double lon1, double lat2, double lon2) {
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

  Future<void> _startVisit(Map<String, dynamic> visit) async {
    final auth = ref.read(authProvider);
    if (auth.userId == null || auth.cidadeId == null) return;
    final hasPermission = await PermissionService.requestPatrolPermissions();
    if (!hasPermission) {
      _notifyRealtime(
        message: 'Permissão de localização é necessária para iniciar visita.',
        speak: 'Permissão de localização é necessária.',
      );
      return;
    }
    final visitId = visit['id'] as String;
    final payload = {
      'status': 'em_rota',
      'iniciada_em': DateTime.now().toIso8601String(),
    };

    var data = await SupabaseService.client
        .from('visitas_agendadas')
        .update(payload)
        .eq('id', visitId)
        .eq('admin_id', auth.userId!)
        .eq('status', 'pendente')
        .select('id')
        .maybeSingle();

    if (data == null && _isVisitAssignedToMe(visit)) {
      data = await SupabaseService.client
          .from('visitas_agendadas')
          .update({...payload, 'admin_id': auth.userId})
          .eq('id', visitId)
          .eq('status', 'pendente')
          .select('id')
          .maybeSingle();
    }

    if (data == null) {
      _notifyRealtime(
        message: 'Não foi possível iniciar esta visita.',
        speak: 'Não foi possível iniciar a visita.',
      );
      await _loadStats();
      return;
    }

    final assistida = _asSingleMap(visit['assistida']);
    final assistidaId = visit['assistida_id'] as String?;
    try {
      await LocationService.startTracking(auth.userId!, auth.cidadeId!);
    } catch (_) {
      _notifyRealtime(
        message: 'Não foi possível iniciar o rastreamento da visita.',
        speak: 'Falha ao iniciar rastreamento.',
      );
      return;
    }
    await SupabaseService.client.from('admin_locations').upsert({
      'admin_id': auth.userId,
      'cidade_id': auth.cidadeId,
      'nome': auth.nome,
      'is_patrolling': true,
      'is_paused': false,
      'last_updated_at': DateTime.now().toIso8601String(),
      'current_target_assistida_id': assistidaId,
      'patrol_target_name': assistida?['nome_completo'],
      'patrol_state': {'mode': 'visita', 'scheduledVisitId': visitId},
    }, onConflict: 'admin_id');

    await _loadStats();
    await _syncVisitFlowState();
    final lat = (assistida?['latitude_residencia'] as num?)?.toDouble();
    final lng = (assistida?['longitude_residencia'] as num?)?.toDouble();
    if (lat != null && lng != null) {
      // Persist active operation for resume after restart
      ActiveOperationService.instance.save(
        ActiveOperation(
          type: ActiveOperationType.visit,
          id: visitId,
          targetLat: lat,
          targetLng: lng,
          targetName: assistida?['nome_completo'] as String? ?? 'Visita',
        ),
      );
      await NativeBridge.openNavigation(latitude: lat, longitude: lng);
    }
    _notifyRealtime(
      message: 'Visita iniciada. Navegação aberta.',
      speak: 'Visita iniciada. Navegação aberta.',
    );
  }

  Future<void> _openVisitNavigation(Map<String, dynamic> visit) async {
    final assistida = _asSingleMap(visit['assistida']);
    final lat = (assistida?['latitude_residencia'] as num?)?.toDouble();
    final lng = (assistida?['longitude_residencia'] as num?)?.toDouble();
    if (lat == null || lng == null) {
      _notifyRealtime(
        message: 'Esta assistida não possui localização válida.',
        speak: 'Localização da assistida indisponível.',
      );
      return;
    }
    await NativeBridge.openNavigation(latitude: lat, longitude: lng);
  }

  bool _isVisitReportUnlocked(Map<String, dynamic> visit) {
    final visitId = visit['id'] as String;
    final status = visit['status'] as String? ?? 'pendente';
    if (status == 'aguardando_avaliacao' || status == 'concluida') return true;
    return _visitReportUnlockedIds.contains(visitId);
  }

  int _visitDwellRemaining(Map<String, dynamic> visit) {
    final visitId = visit['id'] as String;
    final startedAt = _visitDwellStartMsById[visitId];
    if (startedAt == null) return _visitDwellSeconds;
    final elapsed = DateTime.now().millisecondsSinceEpoch - startedAt;
    final remainingMs = (_visitDwellSeconds * 1000) - elapsed;
    if (remainingMs <= 0) return 0;
    return (remainingMs / 1000).ceil();
  }

  Future<void> _openVisitReportDialog(Map<String, dynamic> visit) async {
    final controller = TextEditingController(
      text: (visit['observacao'] as String?) ?? '',
    );

    final submitted = await showDialog<bool>(
      context: context,
      builder: (ctx) {
        var isSaving = false;
        return StatefulBuilder(
          builder: (ctx, setLocal) {
            return AlertDialog(
              title: const Text('Relatório da Visita'),
              content: TextField(
                controller: controller,
                minLines: 4,
                maxLines: 8,
                decoration: const InputDecoration(
                  labelText: 'Relatório',
                  border: OutlineInputBorder(),
                ),
              ),
              actions: [
                TextButton(
                  onPressed: isSaving
                      ? null
                      : () => Navigator.of(ctx).pop(false),
                  child: const Text('Cancelar'),
                ),
                FilledButton(
                  onPressed: isSaving
                      ? null
                      : () async {
                          final text = controller.text.trim();
                          if (text.isEmpty) return;
                          setLocal(() => isSaving = true);
                          final auth = ref.read(authProvider);
                          final visitId = visit['id'] as String;
                          final status =
                              visit['status'] as String? ?? 'pendente';
                          final payload = <String, dynamic>{'observacao': text};
                          if (status != 'concluida') {
                            payload['status'] = 'aguardando_avaliacao';
                          }
                          await SupabaseService.client
                              .from('visitas_agendadas')
                              .update(payload)
                              .eq('id', visitId)
                              .eq('admin_id', auth.userId!);
                          if (payload['status'] == 'aguardando_avaliacao') {
                            await ActiveOperationService.instance.clear();
                          }
                          if (!ctx.mounted) return;
                          Navigator.of(ctx).pop(true);
                        },
                  child: isSaving
                      ? const SizedBox(
                          width: 16,
                          height: 16,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Text('Salvar'),
                ),
              ],
            );
          },
        );
      },
    );
    if (submitted == true && mounted) {
      _notifyRealtime(
        message: 'Relatório salvo com sucesso.',
        speak: 'Relatório gravado.',
      );
      setState(() {});
    }
  }

  Future<void> _completeVisit(Map<String, dynamic> visit) async {
    final auth = ref.read(authProvider);
    if (auth.userId == null) return;
    final visitId = visit['id'] as String;

    await SupabaseService.client
        .from('visitas_agendadas')
        .update({
          'status': 'concluida',
          'concluida_em': DateTime.now().toIso8601String(),
        })
        .eq('id', visitId)
        .eq('admin_id', auth.userId!);

    await ActiveOperationService.instance.clear();

    await _loadStats();
    await _syncVisitFlowState();
    _notifyRealtime(
      message: 'Visita concluída com sucesso.',
      speak: 'Visita concluída com sucesso.',
    );
  }

  void _onResumeOperation(ActiveOperation op) {
    // Navigate to the map page with focus on the target
    Navigator.of(context).pushNamed(
      '/map',
      arguments: {'focusLat': op.targetLat, 'focusLng': op.targetLng},
    );
  }

  void _onNavigateExternal(ActiveOperation op) {
    NativeBridge.openNavigation(
      latitude: op.targetLat,
      longitude: op.targetLng,
    );
  }

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authProvider);
    final patrol = ref.watch(patrolProvider);
    final theme = Theme.of(context);

    ref.listen<PatrolState>(patrolProvider, (prev, next) {
      if (!_hasPatrolSnapshot) {
        _hasPatrolSnapshot = true;
        return;
      }

      if (prev?.activePatrol != null && next.activePatrol == null) {
        _notifyRealtime(
          message: 'Patrulha encerrada.',
          speak: 'Atenção. Patrulha encerrada.',
        );
      }

      if (prev?.phase != PatrolPhase.paused &&
          next.phase == PatrolPhase.paused) {
        _notifyRealtime(
          message: 'Patrulha pausada.',
          speak: 'Patrulha pausada.',
        );
      }

      if (prev?.phase != PatrolPhase.active &&
          next.phase == PatrolPhase.active) {
        _notifyRealtime(
          message: 'Patrulha em execução.',
          speak: 'Patrulha em execução.',
        );
      }
    });

    return Scaffold(
      appBar: AppBar(
        title: const Text('Patrulha Alerta - Operador'),
        actions: [
          IconButton(
            icon: const Icon(Icons.logout),
            onPressed: () async {
              await ref.read(authProvider.notifier).logout();
              if (context.mounted) {
                Navigator.of(context).pushReplacementNamed('/login');
              }
            },
          ),
        ],
      ),
      body: SafeArea(
        child: RefreshIndicator(
          onRefresh: _loadStats,
          child: SingleChildScrollView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: EdgeInsets.fromLTRB(
              16,
              16,
              16,
              24 + MediaQuery.of(context).padding.bottom,
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                // Greeting
                Text(
                  'Olá, ${auth.nome ?? "Operador"}',
                  style: theme.textTheme.headlineSmall,
                ),
                Text(
                  auth.cidadeNome ?? '',
                  style: theme.textTheme.bodyMedium?.copyWith(
                    color: theme.colorScheme.onSurfaceVariant,
                  ),
                ),
                const SizedBox(height: 20),

                // ─── Retomar Operação card ───
                if (_activeOp != null) ...[
                  _ResumeOperationCard(
                    operation: _activeOp!,
                    onResume: () => _onResumeOperation(_activeOp!),
                    onNavigate: () => _onNavigateExternal(_activeOp!),
                  ),
                  const SizedBox(height: 16),
                ],

                // Active Patrol Banner
                if (patrol.activePatrol != null) ...[
                  Card(
                    color: patrol.phase == PatrolPhase.active
                        ? const Color(0xFF1B5E20)
                        : theme.colorScheme.surfaceContainerHighest,
                    child: ListTile(
                      leading: Icon(
                        patrol.phase == PatrolPhase.active
                            ? Icons.directions_car
                            : Icons.pause_circle,
                        color: patrol.phase == PatrolPhase.active
                            ? Colors.white
                            : null,
                        size: 32,
                      ),
                      title: Text(
                        patrol.phase == PatrolPhase.active
                            ? 'Patrulha em andamento'
                            : patrol.phase == PatrolPhase.paused
                            ? 'Patrulha pausada'
                            : 'Patrulha disponível',
                        style: TextStyle(
                          color: patrol.phase == PatrolPhase.active
                              ? Colors.white
                              : null,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                      subtitle: Text(
                        '${patrol.visitedCount}/${patrol.totalCount} ${patrol.activePatrol?.isPostoMode == true ? 'postos visitados' : 'assistidas visitadas'}',
                        style: TextStyle(
                          color: patrol.phase == PatrolPhase.active
                              ? Colors.white70
                              : null,
                        ),
                      ),
                      trailing: FilledButton(
                        onPressed: () =>
                            Navigator.of(context).pushNamed('/map'),
                        child: const Text('Abrir Mapa'),
                      ),
                    ),
                  ),
                  const SizedBox(height: 16),
                ],

                // Stats Grid
                if (_isLoading)
                  const Center(child: CircularProgressIndicator())
                else ...[
                  Row(
                    children: [
                      Expanded(
                        child: _StatCard(
                          icon: Icons.warning_amber,
                          label: 'SOS Ativos',
                          value: '$_sosCount',
                          color: _sosCount > 0 ? Colors.red : Colors.grey,
                          onTap: () => Navigator.of(context).pushNamed('/sos'),
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: _StatCard(
                          icon: Icons.people,
                          label: 'Assistidas',
                          value: '$_assistidasCount',
                          color: const Color(0xFF1565C0),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      Expanded(
                        child: _StatCard(
                          icon: Icons.check_circle,
                          label: 'Check-ins Hoje',
                          value: '$_checkinsToday',
                          color: const Color(0xFF2E7D32),
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: _StatCard(
                          icon: Icons.route,
                          label: 'Rondas Hoje',
                          value: '$_rondasToday',
                          color: const Color(0xFF6A1B9A),
                        ),
                      ),
                    ],
                  ),
                ],

                const SizedBox(height: 24),

                // Visitas de Hoje
                _buildVisitsTodaySection(theme),

                const SizedBox(height: 24),

                Text('Ações Rápidas', style: theme.textTheme.titleMedium),
                const SizedBox(height: 12),

                Card(
                  child: Column(
                    children: [
                      ListTile(
                        leading: const Icon(
                          Icons.map,
                          color: Color(0xFF1B5E20),
                        ),
                        title: const Text('Abrir Mapa Operacional'),
                        subtitle: const Text('Ver assistidas e operadores'),
                        trailing: const Icon(Icons.arrow_forward_ios, size: 16),
                        onTap: () => Navigator.of(context).pushNamed('/map'),
                      ),
                      const Divider(height: 1),
                      ListTile(
                        leading: Icon(
                          Icons.warning,
                          color: _sosCount > 0 ? Colors.red : Colors.grey,
                        ),
                        title: const Text('Alertas SOS'),
                        subtitle: Text('$_sosCount alerta(s) ativo(s)'),
                        trailing: const Icon(Icons.arrow_forward_ios, size: 16),
                        onTap: () => Navigator.of(context).pushNamed('/sos'),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 12),
              ],
            ),
          ),
        ),
      ),
    );
  }

  void _announceStatsChanges({
    required int sosCount,
    required List<Map<String, dynamic>> visitsToday,
  }) {
    final nextVisitStatusById = <String, String>{
      for (final v in visitsToday)
        (v['id'] as String?) ?? '': (v['status'] as String?) ?? 'pendente',
    }..remove('');

    if (!_hasStatsSnapshot) {
      _hasStatsSnapshot = true;
      _lastSosCount = sosCount;
      _lastVisitStatusById = nextVisitStatusById;
      return;
    }

    if (sosCount > _lastSosCount) {
      _notifyRealtime(
        message: 'Novo alerta SOS recebido.',
        speak: 'Atenção! Novo alerta SOS recebido.',
        priority: true,
      );
    } else if (_lastSosCount > 0 && sosCount < _lastSosCount) {
      _notifyRealtime(
        message: 'Um alerta SOS foi encerrado.',
        speak: 'Alerta SOS encerrado.',
        priority: true,
      );
    }

    for (final entry in nextVisitStatusById.entries) {
      final prevStatus = _lastVisitStatusById[entry.key];
      final nextStatus = entry.value;
      if (prevStatus == null && nextStatus == 'em_rota') {
        _notifyRealtime(
          message: 'Uma visita entrou em rota.',
          speak: 'Visita em rota.',
        );
      }
      if (prevStatus != null &&
          prevStatus != 'concluida' &&
          nextStatus == 'concluida') {
        _notifyRealtime(
          message: 'Uma visita foi concluída.',
          speak: 'Visita concluída.',
        );
      }
    }

    _lastSosCount = sosCount;
    _lastVisitStatusById = nextVisitStatusById;
  }

  void _notifyRealtime({
    required String message,
    required String speak,
    bool priority = false,
  }) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(message), duration: const Duration(seconds: 3)),
    );
    final f = priority
        ? NativeBridge.speakPriority(speak)
        : NativeBridge.speak(speak);
    f.catchError((_) {});
  }

  Widget _buildVisitsTodaySection(ThemeData theme) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                const Icon(Icons.calendar_today, size: 20),
                const SizedBox(width: 8),
                Text('Visitas de Hoje', style: theme.textTheme.titleMedium),
                const Spacer(),
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 2,
                  ),
                  decoration: BoxDecoration(
                    color: theme.colorScheme.primaryContainer,
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Text(
                    '${_visitsToday.length}',
                    style: TextStyle(
                      color: theme.colorScheme.onPrimaryContainer,
                      fontWeight: FontWeight.bold,
                      fontSize: 12,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            if (_visitsToday.isEmpty)
              Center(
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 16),
                  child: Column(
                    children: [
                      Icon(
                        Icons.event_available,
                        size: 40,
                        color: theme.colorScheme.onSurfaceVariant.withValues(
                          alpha: 0.5,
                        ),
                      ),
                      const SizedBox(height: 8),
                      Text(
                        'Nenhuma visita agendada para hoje.',
                        style: theme.textTheme.bodySmall?.copyWith(
                          color: theme.colorScheme.onSurfaceVariant,
                        ),
                      ),
                    ],
                  ),
                ),
              )
            else
              ...List.generate(_visitsToday.length, (i) {
                final v = _visitsToday[i];
                final assistida = v['assistida'] as Map<String, dynamic>?;
                final admin = v['admin'] as Map<String, dynamic>?;
                final status = v['status'] as String? ?? 'pendente';
                final nome = assistida?['nome_completo'] as String? ?? 'N/A';
                final responsavel = admin?['nome'] as String? ?? 'N/A';

                return Padding(
                  padding: EdgeInsets.only(top: i > 0 ? 8.0 : 0),
                  child: Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: theme.colorScheme.surfaceContainerHighest,
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    nome,
                                    style: const TextStyle(
                                      fontWeight: FontWeight.w600,
                                      fontSize: 14,
                                    ),
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                  Text(
                                    'Responsável: $responsavel',
                                    style: theme.textTheme.bodySmall,
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                  Text(
                                    'Horário: ${_visitTimeLabel(v)}',
                                    style: theme.textTheme.bodySmall,
                                  ),
                                ],
                              ),
                            ),
                            const SizedBox(width: 8),
                            _VisitStatusBadge(status: status),
                          ],
                        ),
                        // Actions
                        const SizedBox(height: 12),
                        Row(
                          mainAxisAlignment: MainAxisAlignment.end,
                          children: [
                            if (_canStartVisit(v))
                              FilledButton(
                                onPressed: () => _startVisit(v),
                                child: Text(_pendingVisitCtaLabel(v)),
                              )
                            else if (status == 'em_rota') ...[
                              Expanded(
                                child: FilledButton.tonal(
                                  onPressed: () => _openVisitNavigation(v),
                                  child: const Text('Navegar'),
                                ),
                              ),
                              const SizedBox(width: 8),
                              if (_isVisitReportUnlocked(v))
                                Expanded(
                                  child: FilledButton(
                                    onPressed: () => _openVisitReportDialog(v),
                                    child: const Text('Relatório'),
                                  ),
                                )
                              else
                                Expanded(
                                  child: FilledButton.tonal(
                                    onPressed: null,
                                    child: Text('${_visitDwellRemaining(v)}s'),
                                  ),
                                ),
                            ] else if (status == 'aguardando_avaliacao') ...[
                              Expanded(
                                child: FilledButton.tonal(
                                  onPressed: () => _openVisitReportDialog(v),
                                  child: const Text('Relatório'),
                                ),
                              ),
                              const SizedBox(width: 8),
                              Expanded(
                                child: FilledButton(
                                  onPressed: () => _completeVisit(v),
                                  child: const Text('Concluir'),
                                ),
                              ),
                            ] else if (status == 'concluida') ...[
                              Expanded(
                                child: FilledButton.tonal(
                                  onPressed: () => _openVisitReportDialog(v),
                                  child: const Text('Ver Relatório'),
                                ),
                              ),
                            ],
                          ],
                        ),
                      ],
                    ),
                  ),
                );
              }),
          ],
        ),
      ),
    );
  }
}

class _VisitStatusBadge extends StatelessWidget {
  final String status;
  const _VisitStatusBadge({required this.status});

  @override
  Widget build(BuildContext context) {
    final (label, bgColor, textColor) = switch (status) {
      'concluida' => ('OK', const Color(0xFF2E7D32), Colors.white),
      'em_rota' => ('EM ROTA', const Color(0xFF1565C0), Colors.white),
      'aguardando_avaliacao' => ('AVALIAÇÃO', Colors.orange, Colors.white),
      _ => ('PENDENTE', Colors.grey.shade700, Colors.white),
    };

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(
        color: bgColor,
        borderRadius: BorderRadius.circular(6),
      ),
      child: Text(
        label,
        style: TextStyle(
          color: textColor,
          fontSize: 10,
          fontWeight: FontWeight.bold,
        ),
      ),
    );
  }
}

class _StatCard extends StatelessWidget {
  final IconData icon;
  final String label;
  final String value;
  final Color color;
  final VoidCallback? onTap;

  const _StatCard({
    required this.icon,
    required this.label,
    required this.value,
    required this.color,
    this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 16, horizontal: 12),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(icon, size: 24, color: color),
              const SizedBox(height: 6),
              Text(
                value,
                style: TextStyle(
                  fontSize: 22,
                  fontWeight: FontWeight.bold,
                  color: color,
                ),
              ),
              const SizedBox(height: 2),
              Text(
                label,
                style: Theme.of(context).textTheme.bodySmall,
                textAlign: TextAlign.center,
                overflow: TextOverflow.ellipsis,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _ResumeOperationCard extends StatelessWidget {
  final ActiveOperation operation;
  final VoidCallback onResume;
  final VoidCallback onNavigate;

  const _ResumeOperationCard({
    required this.operation,
    required this.onResume,
    required this.onNavigate,
  });

  @override
  Widget build(BuildContext context) {
    final (color, icon, label) = switch (operation.type) {
      ActiveOperationType.patrol => (
        const Color(0xFF1565C0),
        Icons.directions_car,
        'Patrulha em andamento',
      ),
      ActiveOperationType.sos => (
        Colors.red.shade700,
        Icons.warning_amber,
        'SOS Ativo',
      ),
      ActiveOperationType.visit => (
        Colors.orange.shade700,
        Icons.calendar_today,
        'Visita em Rota',
      ),
    };

    final subtitle =
        operation.type == ActiveOperationType.patrol &&
            operation.visited != null &&
            operation.total != null
        ? '${operation.visited}/${operation.total} visitadas • ${operation.targetName}'
        : operation.targetName;

    return Card(
      color: color,
      elevation: 4,
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(icon, color: Colors.white, size: 28),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        label,
                        style: const TextStyle(
                          color: Colors.white,
                          fontWeight: FontWeight.bold,
                          fontSize: 16,
                        ),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        subtitle,
                        style: const TextStyle(
                          color: Colors.white70,
                          fontSize: 13,
                        ),
                        overflow: TextOverflow.ellipsis,
                      ),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            LayoutBuilder(
              builder: (context, constraints) {
                final stacked = constraints.maxWidth < 340;
                final resumeButton = FilledButton.icon(
                  onPressed: onResume,
                  icon: const Icon(Icons.play_arrow),
                  label: const Text('Retomar'),
                  style: FilledButton.styleFrom(
                    backgroundColor: Colors.white,
                    foregroundColor: color,
                  ),
                );
                final navigateButton = FilledButton.tonalIcon(
                  onPressed: onNavigate,
                  icon: const Icon(Icons.navigation),
                  label: const Text('Navegar'),
                  style: FilledButton.styleFrom(
                    backgroundColor: Colors.white24,
                    foregroundColor: Colors.white,
                  ),
                );

                if (stacked) {
                  return Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      resumeButton,
                      const SizedBox(height: 8),
                      navigateButton,
                    ],
                  );
                }

                return Row(
                  children: [
                    Expanded(child: resumeButton),
                    const SizedBox(width: 12),
                    navigateButton,
                  ],
                );
              },
            ),
          ],
        ),
      ),
    );
  }
}
