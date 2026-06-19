import 'dart:async';
import 'package:flutter/foundation.dart';
import 'supabase_service.dart';
import 'native_bridge.dart';

/// Manages operator location updates to the backend.
class LocationService {
  static StreamSubscription? _locationSub;
  static Timer? _uploadTimer;
  static LocationEvent? _lastLocation;
  static DateTime? _lastUpload;
  static bool _isTracking = false;
  static String? _trackingAdminId;
  static String? _trackingCidadeId;

  static LocationEvent? get lastLocation => _lastLocation;
  static bool get isTracking => _isTracking;

  /// Start tracking and uploading position
  static Future<void> startTracking(String adminId, String cidadeId) async {
    if (_isTracking &&
        _trackingAdminId == adminId &&
        _trackingCidadeId == cidadeId) {
      return;
    }

    _uploadTimer?.cancel();
    await _locationSub?.cancel();

    // Start native foreground service
    await NativeBridge.startTracking();

    // Listen to location events
    _locationSub = NativeBridge.locationUpdates.listen((event) {
      _lastLocation = event;
    });

    // Upload position periodically (every 3 seconds)
    _uploadTimer = Timer.periodic(const Duration(seconds: 3), (_) {
      _uploadPosition(adminId, cidadeId);
    });
    _trackingAdminId = adminId;
    _trackingCidadeId = cidadeId;
    _isTracking = true;
  }

  static Future<void> stopTracking() async {
    _isTracking = false;
    _trackingAdminId = null;
    _trackingCidadeId = null;
    _uploadTimer?.cancel();
    _locationSub?.cancel();
    await NativeBridge.stopTracking();
    _lastLocation = null;
  }

  static Future<void> _uploadPosition(String adminId, String cidadeId) async {
    if (!_isTracking) return;
    final loc = _lastLocation;
    if (loc == null) return;

    // Throttle: don't upload more than once per 2 seconds
    final now = DateTime.now();
    if (_lastUpload != null && now.difference(_lastUpload!).inMilliseconds < 2000) {
      return;
    }
    _lastUpload = now;

    try {
      // Upsert to admin_locations (realtime broadcast)
      await SupabaseService.client.from('admin_locations').upsert({
        'admin_id': adminId,
        'cidade_id': cidadeId,
        'latitude': loc.latitude,
        'longitude': loc.longitude,
        'is_patrolling': true,
        'last_updated_at': now.toIso8601String(),
      }, onConflict: 'admin_id');

      // Upsert to viaturas_posicao_atual
      await SupabaseService.client.rpc('upsert_viatura_posicao', params: {
        'p_admin_id': adminId,
        'p_lat': loc.latitude,
        'p_lng': loc.longitude,
        'p_direcao': loc.heading,
        'p_velocidade': loc.speed * 3.6, // m/s -> km/h
        'p_status': 'em_patrulha',
      });
    } catch (e) {
      debugPrint('Position upload error: $e');
    }
  }

  /// Update from native poll (used by SosFlowService when EventChannel is stale)
  static void updateFromNativePoll(LocationEvent event) {
    final current = _lastLocation;
    if (current == null || event.timestamp > current.timestamp) {
      _lastLocation = event;
    }
  }

  /// One-time position update (e.g., when not patrolling)
  static Future<void> updatePositionOnce(String adminId, String cidadeId) async {
    final loc = _lastLocation;
    if (loc == null) return;

    try {
      await SupabaseService.client.from('admin_locations').upsert({
        'admin_id': adminId,
        'cidade_id': cidadeId,
        'latitude': loc.latitude,
        'longitude': loc.longitude,
        'is_patrolling': false,
        'last_updated_at': DateTime.now().toIso8601String(),
      }, onConflict: 'admin_id');
    } catch (e) {
      debugPrint('One-time position update error: $e');
    }
  }
}
