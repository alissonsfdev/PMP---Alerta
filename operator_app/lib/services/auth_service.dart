import 'package:flutter/foundation.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'supabase_service.dart';

class AuthService {
  static SupabaseClient get _client => SupabaseService.client;

  static User? get currentUser => _client.auth.currentUser;
  static Session? get currentSession => _client.auth.currentSession;
  static bool get isAuthenticated => currentSession != null;

  static Stream<AuthState> get onAuthStateChange =>
      _client.auth.onAuthStateChange;

  static Future<AuthResponse> login(String email, String password) async {
    final response = await _client.auth.signInWithPassword(
      email: email,
      password: password,
    );
    debugPrint('[Auth] signInWithPassword OK, user=${response.user?.id}');
    return response;
  }

  static Future<void> logout() async {
    try {
      await _client.auth.signOut();
    } catch (e) {
      debugPrint('[Auth] signOut error (ignored): $e');
    }
  }

  static Future<Map<String, dynamic>?> fetchProfile({String? userId}) async {
    final resolvedUserId = userId ?? currentUser?.id;
    if (resolvedUserId == null) {
      debugPrint('[Auth] fetchProfile — no userId/currentUser');
      return null;
    }

    final response = await _client
        .from('usuarios')
        .select('id, nome, email, tipo, cidade_id, ativo')
        .eq('id', resolvedUserId)
        .maybeSingle();

    if (response == null) {
      debugPrint('[Auth] fetchProfile — no row in usuarios for $resolvedUserId');
      return null;
    }

    // Fetch city name
    final cidadeId = response['cidade_id'];
    if (cidadeId != null) {
      try {
        final cidade = await _client
            .from('cidades')
            .select('nome')
            .eq('id', cidadeId)
            .maybeSingle();
        if (cidade != null) {
          response['cidade_nome'] = cidade['nome'];
        }
      } catch (e) {
        debugPrint('[Auth] cidade fetch error (non-fatal): $e');
        // Non-fatal: proceed without city name
      }
    }

    return response;
  }

  /// Check if the current user has operator-level access
  static Future<bool> isOperator() async {
    final profile = await fetchProfile();
    if (profile == null) return false;
    final tipo = profile['tipo'] as String?;
    return tipo == 'admin' || tipo == 'operador' || tipo == 'coordenador' || tipo == 'master';
  }

  static Future<void> refreshSession() async {
    try {
      await _client.auth.refreshSession();
    } catch (e) {
      debugPrint('[Auth] refreshSession error: $e');
    }
  }

  static Future<String?> resolveCurrentUserId() async {
    final fromMemory = currentUser?.id;
    if (fromMemory != null) return fromMemory;
    try {
      final session = _client.auth.currentSession;
      if (session != null) return session.user.id;
      return null;
    } catch (e) {
      debugPrint('[Auth] resolveCurrentUserId error: $e');
      return null;
    }
  }
}
