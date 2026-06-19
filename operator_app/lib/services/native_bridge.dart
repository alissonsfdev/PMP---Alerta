import 'dart:async';
import 'package:flutter/services.dart';

/// Dart bridge to Kotlin native services via platform channels.
class NativeBridge {
  static const _method = MethodChannel('br.com.pmp.alerta/native');
  static const _locationEvents =
      EventChannel('br.com.pmp.alerta/location_events');
  static const _geofenceEvents =
      EventChannel('br.com.pmp.alerta/geofence_events');

  // --- Location Stream ---
  static Stream<LocationEvent>? _locationStream;

  static Stream<LocationEvent> get locationUpdates {
    _locationStream ??= _locationEvents
        .receiveBroadcastStream()
        .map((event) => LocationEvent.fromMap(Map<String, dynamic>.from(event)));
    return _locationStream!;
  }

  // --- Geofence Stream ---
  static Stream<GeofenceEvent>? _geofenceStream;

  static Stream<GeofenceEvent> get geofenceEvents {
    _geofenceStream ??= _geofenceEvents
        .receiveBroadcastStream()
        .map((event) =>
            GeofenceEvent.fromMap(Map<String, dynamic>.from(event)));
    return _geofenceStream!;
  }

  // --- Tracking ---
  static Future<void> startTracking({
    int highFrequencyMs = 3000,
    int lowFrequencyMs = 10000,
    double stationarySpeedMps = 0.8,
  }) async {
    await _method.invokeMethod('startTracking', {
      'highFrequencyMs': highFrequencyMs,
      'lowFrequencyMs': lowFrequencyMs,
      'stationarySpeedMps': stationarySpeedMps,
    });
  }

  static Future<void> stopTracking() async {
    await _method.invokeMethod('stopTracking');
  }

  // --- Geofence ---
  static Future<void> setCurrentTarget({
    required String id,
    required String name,
    required double latitude,
    required double longitude,
    double radiusMeters = 30.0,
    bool openNavigation = false,
  }) async {
    await _method.invokeMethod('setCurrentTarget', {
      'id': id,
      'name': name,
      'latitude': latitude,
      'longitude': longitude,
      'radiusMeters': radiusMeters,
      'openNavigation': openNavigation,
    });
  }

  static Future<void> clearCurrentTarget() async {
    await _method.invokeMethod('clearCurrentTarget');
  }

  // --- Navigation ---
  static Future<void> openNavigation({
    required double latitude,
    required double longitude,
    String provider = 'google',
  }) async {
    await _method.invokeMethod('openNavigation', {
      'latitude': latitude,
      'longitude': longitude,
      'provider': provider,
    });
  }

  // --- TTS ---
  static Future<void> speak(String text) async {
    await _method.invokeMethod('speak', {'text': text});
  }

  /// High-priority TTS: interrupts any current speech and speaks immediately.
  static Future<void> speakPriority(String text) async {
    if (text.trim().isEmpty) return;
    try {
      await stopTts();
    } catch (_) {
      // ignore stop errors and still try to speak
    }
    await speak(text);
  }

  static Future<void> stopTts() async {
    await _method.invokeMethod('stopTts');
  }

  static Future<void> playSosSirene() async {
    await _method.invokeMethod('playSosSirene');
  }

  // --- Overlay ---
  static Future<bool> canDrawOverlay() async {
    return await _method.invokeMethod<bool>('canDrawOverlay') ?? false;
  }

  static Future<void> openOverlayPermissionSettings() async {
    await _method.invokeMethod('openOverlayPermissionSettings');
  }

  static Future<void> startOverlay({
    required String mode,
    required String title,
    int remainingSeconds = 0,
    String status = '',
    String nextAction = '',
  }) async {
    await _method.invokeMethod('startOverlay', {
      'mode': mode,
      'title': title,
      'remainingSeconds': remainingSeconds,
      'status': status,
      'nextAction': nextAction,
    });
  }

  static Future<void> updateOverlay({
    required String title,
    int remainingSeconds = 0,
    String status = '',
    String nextAction = '',
  }) async {
    await _method.invokeMethod('updateOverlay', {
      'title': title,
      'remainingSeconds': remainingSeconds,
      'status': status,
      'nextAction': nextAction,
    });
  }

  static Future<void> stopOverlay() async {
    await _method.invokeMethod('stopOverlay');
  }

  // --- Direct location poll (bypasses EventChannel for background) ---
  static Future<LocationEvent?> getLastLocation() async {
    try {
      final result =
          await _method.invokeMethod<Map<dynamic, dynamic>>('getLastLocation');
      if (result == null) return null;
      return LocationEvent.fromMap(Map<String, dynamic>.from(result));
    } catch (_) {
      return null;
    }
  }

  // --- Battery ---
  static Future<void> requestBatteryOptimizationExemption() async {
    await _method.invokeMethod('requestBatteryOptimizationExemption');
  }
}

// --- Event models ---

class LocationEvent {
  final double latitude;
  final double longitude;
  final double accuracy;
  final double speed;
  final double heading;
  final int timestamp;

  LocationEvent({
    required this.latitude,
    required this.longitude,
    required this.accuracy,
    required this.speed,
    required this.heading,
    required this.timestamp,
  });

  factory LocationEvent.fromMap(Map<String, dynamic> map) {
    return LocationEvent(
      latitude: (map['latitude'] as num).toDouble(),
      longitude: (map['longitude'] as num).toDouble(),
      accuracy: (map['accuracy'] as num).toDouble(),
      speed: (map['speed'] as num).toDouble(),
      heading: (map['heading'] as num).toDouble(),
      timestamp: (map['timestamp'] as num).toInt(),
    );
  }
}

class GeofenceEvent {
  final String targetId;
  final String targetName;
  final double distanceMeters;
  final int timestamp;

  GeofenceEvent({
    required this.targetId,
    required this.targetName,
    required this.distanceMeters,
    required this.timestamp,
  });

  factory GeofenceEvent.fromMap(Map<String, dynamic> map) {
    return GeofenceEvent(
      targetId: map['targetId'] as String,
      targetName: map['targetName'] as String,
      distanceMeters: (map['distanceMeters'] as num).toDouble(),
      timestamp: (map['timestamp'] as num).toInt(),
    );
  }
}
