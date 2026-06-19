import 'dart:async';
import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/foundation.dart';
import 'active_operation_service.dart';
import 'supabase_service.dart';
import 'location_service.dart';
import 'patrol_flow_service.dart';

/// Orchestrates automatic resumption of active operations (patrol, SOS, visit)
/// after app restart, re-login, or connectivity restoration.
class ResumeService {
  ResumeService._();
  static final ResumeService instance = ResumeService._();

  StreamSubscription? _connectivitySub;
  List<ConnectivityResult> _lastConnectivity = [];
  bool _checking = false;

  String? _userId;
  String? _cidadeId;

  /// Start monitoring connectivity changes and attempt initial resume.
  void start({required String? userId, required String? cidadeId}) {
    _userId = userId;
    _cidadeId = cidadeId;

    _connectivitySub?.cancel();
    _connectivitySub = Connectivity().onConnectivityChanged.listen(
      _onConnectivityChanged,
    );

    // Attempt resume immediately on start (after login)
    unawaited(check());
  }

  void dispose() {
    _connectivitySub?.cancel();
    _connectivitySub = null;
  }

  void _onConnectivityChanged(List<ConnectivityResult> results) {
    final wasOffline = _lastConnectivity.isEmpty ||
        _lastConnectivity.every((r) => r == ConnectivityResult.none);
    final isOnline = results.any((r) => r != ConnectivityResult.none);

    _lastConnectivity = results;

    if (wasOffline && isOnline) {
      debugPrint('[ResumeService] Connectivity restored — checking resume');
      unawaited(check());
    }
  }

  /// Check for active operations and resume them.
  /// Called on login, app resume, and connectivity restoration.
  Future<void> check() async {
    if (_checking) return;
    if (_userId == null || _cidadeId == null) return;
    _checking = true;

    try {
      final activeOp = ActiveOperationService.instance.current;
      if (activeOp == null) {
        // No persisted operation — check backend anyway for patrol
        await _checkPatrolFromBackend();
        return;
      }

      debugPrint('[ResumeService] Found saved op: ${activeOp.type.name} → ${activeOp.targetName}');

      switch (activeOp.type) {
        case ActiveOperationType.patrol:
          await _resumePatrol();
        case ActiveOperationType.sos:
          // SOS is already fully restored by SosFlowService.start()
          // Just validate the SOS still exists
          await _validateSos(activeOp.id);
        case ActiveOperationType.visit:
          await _resumeVisit(activeOp.id);
      }
    } catch (e) {
      debugPrint('[ResumeService] check error: $e');
    } finally {
      _checking = false;
    }
  }

  Future<void> _checkPatrolFromBackend() async {
    try {
      final data = await SupabaseService.client
          .from('rotas_ronda')
          .select('id')
          .eq('admin_id', _userId!)
          .eq('status', 'ativa')
          .maybeSingle();

      if (data != null) {
        debugPrint('[ResumeService] Found active patrol on backend, resuming');
        await _resumePatrol();
      }
    } catch (e) {
      debugPrint('[ResumeService] _checkPatrolFromBackend error: $e');
    }
  }

  Future<void> _resumePatrol() async {
    // PatrolFlowService.isActive tells us if execution is already running
    if (PatrolFlowService.isActive) {
      debugPrint('[ResumeService] Patrol already executing, skipping');
      return;
    }

    try {
      final data = await SupabaseService.client
          .from('rotas_ronda')
          .select()
          .eq('admin_id', _userId!)
          .eq('status', 'ativa')
          .maybeSingle();

      if (data == null) {
        debugPrint('[ResumeService] Patrol no longer active, clearing');
        await ActiveOperationService.instance.clear();
        return;
      }

      // Start location tracking
      if (!LocationService.isTracking) {
        await LocationService.startTracking(_userId!, _cidadeId!);
      }

      // Start patrol flow service
      await PatrolFlowService.startListening(_userId!, _cidadeId!);
      await PatrolFlowService.loadRoute(data['id'] as String);

      debugPrint('[ResumeService] Patrol resumed: ${data['id']}');
    } catch (e) {
      debugPrint('[ResumeService] _resumePatrol error: $e');
    }
  }

  Future<void> _validateSos(String sosId) async {
    try {
      // Check both tables
      var data = await SupabaseService.client
          .from('alertas_sos')
          .select('id, status')
          .eq('id', sosId)
          .maybeSingle();

      data ??= await SupabaseService.client
          .from('alertas_sos_postos')
          .select('id, status')
          .eq('id', sosId)
          .maybeSingle();

      if (data == null) {
        debugPrint('[ResumeService] SOS $sosId not found, clearing');
        await ActiveOperationService.instance.clear();
        return;
      }

      final status = data['status'] as String?;
      final activeStatuses = ['ativo', 'confirmado', 'em_deslocamento', 'no_local'];
      if (status == null || !activeStatuses.contains(status)) {
        debugPrint('[ResumeService] SOS $sosId status=$status, clearing');
        await ActiveOperationService.instance.clear();
      }
    } catch (e) {
      debugPrint('[ResumeService] _validateSos error: $e');
    }
  }

  Future<void> _resumeVisit(String visitId) async {
    try {
      final data = await SupabaseService.client
          .from('visitas_agendadas')
          .select('id, status')
          .eq('id', visitId)
          .maybeSingle();

      if (data == null) {
        debugPrint('[ResumeService] Visit $visitId not found, clearing');
        await ActiveOperationService.instance.clear();
        return;
      }

      final status = data['status'] as String?;
      if (status != 'em_rota') {
        debugPrint('[ResumeService] Visit $visitId status=$status, clearing');
        await ActiveOperationService.instance.clear();
        return;
      }

      // Ensure tracking is active for the visit
      if (!LocationService.isTracking) {
        await LocationService.startTracking(_userId!, _cidadeId!);
      }

      debugPrint('[ResumeService] Visit $visitId still em_rota, tracking active');
    } catch (e) {
      debugPrint('[ResumeService] _resumeVisit error: $e');
    }
  }
}
