import 'dart:io';
import 'package:flutter/foundation.dart';
import 'package:permission_handler/permission_handler.dart';
import 'native_bridge.dart';

/// Handles runtime permission requests for Android.
class PermissionService {
  /// Request all permissions needed for patrol operation.
  /// Returns true if all critical permissions (location) are granted.
  static Future<bool> requestPatrolPermissions() async {
    // 1. Location permission (critical)
    var locationStatus = await Permission.locationWhenInUse.status;
    if (!locationStatus.isGranted) {
      locationStatus = await Permission.locationWhenInUse.request();
      if (!locationStatus.isGranted) {
        debugPrint('[Permissions] Location permission denied');
        return false;
      }
    }

    // 2. Background location (needed for foreground service tracking)
    if (Platform.isAndroid) {
      var bgStatus = await Permission.locationAlways.status;
      if (!bgStatus.isGranted) {
        bgStatus = await Permission.locationAlways.request();
        // Not critical - foreground service can still work
        if (!bgStatus.isGranted) {
          debugPrint(
            '[Permissions] Background location not granted (non-critical)',
          );
        }
      }
    }

    // 3. Notification permission (Android 13+)
    if (Platform.isAndroid) {
      var notifStatus = await Permission.notification.status;
      if (!notifStatus.isGranted) {
        notifStatus = await Permission.notification.request();
        if (!notifStatus.isGranted) {
          debugPrint(
            '[Permissions] Notification permission denied (non-critical)',
          );
        }
      }
    }

    if (Platform.isAndroid) {
      await requestBatteryOptimizationExemption();
    }

    return true;
  }

  /// Check if location permission is already granted.
  static Future<bool> hasLocationPermission() async {
    return await Permission.locationWhenInUse.isGranted;
  }

  static Future<void> requestBatteryOptimizationExemption() async {
    try {
      await NativeBridge.requestBatteryOptimizationExemption();
    } catch (e) {
      debugPrint('[Permissions] Battery optimization request failed: $e');
    }
  }
}
