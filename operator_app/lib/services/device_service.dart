import 'dart:io';
import 'package:flutter/foundation.dart';
import 'package:device_info_plus/device_info_plus.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:uuid/uuid.dart';
import 'supabase_service.dart';

/// Manages device registration via the `register_push_device` RPC,
/// matching the web app's pushNotificationService.ts behavior.
///
/// Since Firebase Messaging is not yet configured, a stable device-unique
/// token is generated and persisted in SharedPreferences.
/// When FCM is added later, replace [_getDeviceToken] with the real FCM token.
class DeviceService {
  static const _tokenKey = 'device_push_token';

  /// Register the current device after login.
  /// Calls the `register_push_device` RPC so the device appears in
  /// `push_device_tokens` and can receive notifications in the future.
  static Future<void> registerDevice() async {
    try {
      final token = await _getDeviceToken();
      if (token == null || token.isEmpty) return;

      final platform = _detectPlatform();
      final deviceName = await _getDeviceName();
      final userAgent = _getUserAgent();

      final result = await SupabaseService.client.rpc('register_push_device', params: {
        'p_fcm_token': token,
        'p_device_platform': platform,
        'p_device_name': deviceName,
        'p_user_agent': userAgent,
      });

      debugPrint('[DeviceService] Device registered: $result (platform=$platform, name=$deviceName)');
    } catch (e) {
      debugPrint('[DeviceService] registerDevice error (non-fatal): $e');
    }
  }

  /// Revoke the current device token on logout.
  /// Calls the `revoke_push_device` RPC to deactivate this device.
  static Future<void> revokeDevice() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final token = prefs.getString(_tokenKey);
      if (token == null || token.isEmpty) return;

      await SupabaseService.client.rpc('revoke_push_device', params: {
        'p_fcm_token': token,
      });

      debugPrint('[DeviceService] Device revoked');
    } catch (e) {
      debugPrint('[DeviceService] revokeDevice error (non-fatal): $e');
    }
  }

  /// Returns a stable device token.
  /// Currently generates a UUID stored in SharedPreferences.
  /// TODO: Replace with real FCM token when firebase_messaging is added.
  static Future<String?> _getDeviceToken() async {
    final prefs = await SharedPreferences.getInstance();
    var token = prefs.getString(_tokenKey);
    if (token != null && token.isNotEmpty) return token;

    // Generate a stable token for this device installation
    token = 'flutter_${_detectPlatform()}_${const Uuid().v4()}';
    await prefs.setString(_tokenKey, token);
    return token;
  }

  static String _detectPlatform() {
    if (kIsWeb) return 'web';
    if (Platform.isAndroid) return 'android';
    if (Platform.isIOS) return 'ios';
    return 'web';
  }

  static Future<String> _getDeviceName() async {
    try {
      final deviceInfo = DeviceInfoPlugin();
      if (Platform.isAndroid) {
        final info = await deviceInfo.androidInfo;
        return '${info.brand} ${info.model}';
      } else if (Platform.isIOS) {
        final info = await deviceInfo.iosInfo;
        return '${info.name} (${info.model})';
      }
    } catch (e) {
      debugPrint('[DeviceService] _getDeviceName error: $e');
    }
    return 'Flutter App';
  }

  static String _getUserAgent() {
    final os = Platform.operatingSystem;
    final osVersion = Platform.operatingSystemVersion;
    return 'FlutterOperatorApp/$os $osVersion';
  }
}
