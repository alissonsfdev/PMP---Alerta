import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:connectivity_plus/connectivity_plus.dart';
import '../config/app_config.dart';
import '../services/auth_service.dart';
import '../services/device_service.dart';
import '../services/log_service.dart';
import '../services/sos_flow_service.dart';

class AuthState {
  final bool isLoading;
  final bool isAuthenticated;
  final String? userId;
  final String? nome;
  final String? email;
  final String? tipo;
  final String? cidadeId;
  final String? cidadeNome;
  final String? error;

  const AuthState({
    this.isLoading = false,
    this.isAuthenticated = false,
    this.userId,
    this.nome,
    this.email,
    this.tipo,
    this.cidadeId,
    this.cidadeNome,
    this.error,
  });

  AuthState copyWith({
    bool? isLoading,
    bool? isAuthenticated,
    String? userId,
    String? nome,
    String? email,
    String? tipo,
    String? cidadeId,
    String? cidadeNome,
    String? error,
  }) {
    return AuthState(
      isLoading: isLoading ?? this.isLoading,
      isAuthenticated: isAuthenticated ?? this.isAuthenticated,
      userId: userId ?? this.userId,
      nome: nome ?? this.nome,
      email: email ?? this.email,
      tipo: tipo ?? this.tipo,
      cidadeId: cidadeId ?? this.cidadeId,
      cidadeNome: cidadeNome ?? this.cidadeNome,
      error: error,
    );
  }

  bool get isMaster => tipo == 'master';
  bool get isCoordenador => tipo == 'coordenador';
  bool get isAdmin => tipo == 'admin';
  bool get isOperador => tipo == 'operador';
  bool get canPatrol => isAdmin || isOperador || isCoordenador || isMaster;
}

class AuthNotifier extends StateNotifier<AuthState> {
  StreamSubscription? _authSub;
  bool _isLoginInProgress = false;

  AuthNotifier() : super(const AuthState(isLoading: true)) {
    _init();
  }

  Future<void> _init() async {
    try {
      // Listen to auth state changes — but skip if a manual login is in progress
      _authSub = AuthService.onAuthStateChange.listen(
        (event) {
          if (_isLoginInProgress) return; // login() handles its own flow
          if (event.session != null && !state.isAuthenticated) {
            _loadProfile();
          } else if (event.session == null && state.isAuthenticated) {
            SosFlowService.instance.dispose();
            state = const AuthState();
          }
        },
        onError: (e) {
          debugPrint('🔑 Auth stream error: $e');
        },
      );

      // Check existing session with timeout
      if (AuthService.isAuthenticated) {
        try {
          await AuthService.refreshSession();
        } catch (e) {
          debugPrint('🔑 _init refreshSession failed: $e');
        }
        // If session is still valid after refresh attempt, load profile
        if (AuthService.isAuthenticated) {
          await _loadProfile().timeout(
            const Duration(seconds: 15),
            onTimeout: () {
              debugPrint('🔑 _init _loadProfile timeout');
              // Clear stale session so user gets clean login page
              try { AuthService.logout(); } catch (_) {}
              state = const AuthState();
            },
          );
        } else {
          state = const AuthState();
        }
      } else {
        state = const AuthState();
      }
    } catch (e) {
      debugPrint('🔑 _init error: $e');
      // Clear stale session on any init failure
      try { await AuthService.logout(); } catch (_) {}
      state = const AuthState();
    }
  }

  /// Check if the device has network connectivity
  Future<bool> _hasConnectivity() async {
    try {
      final result = await Connectivity().checkConnectivity().timeout(
        const Duration(seconds: 5),
      );
      return result.any((r) => r != ConnectivityResult.none);
    } catch (_) {
      return true; // Assume connected if check fails — let Supabase handle it
    }
  }

  Future<void> login(String email, String password) async {
    if (_isLoginInProgress) return; // prevent double-tap
    _isLoginInProgress = true;
    state = state.copyWith(isLoading: true, error: null);
    debugPrint('🔑 Login attempt: email=$email');
    debugPrint('🔑 Supabase URL: ${AppConfig.supabaseUrl}');

    try {
      // 1. Connectivity check
      final connected = await _hasConnectivity();
      if (!connected) {
        state = state.copyWith(
          isLoading: false,
          error: 'Sem conexão com a internet. Verifique sua rede.',
        );
        _isLoginInProgress = false;
        return;
      }

      // 2. Authenticate with timeout
      final response = await AuthService.login(email, password).timeout(
        const Duration(seconds: 15),
        onTimeout: () => throw TimeoutException('Login timeout'),
      );
      debugPrint('🔑 Login OK, user=${response.user?.id}');

      // 3. Load profile with timeout
      await _loadProfile(preferredUserId: response.user?.id).timeout(
        const Duration(seconds: 10),
        onTimeout: () => throw TimeoutException('Profile timeout'),
      );

      debugPrint('🔑 Login complete, authenticated=${state.isAuthenticated}');
    } on AuthException catch (e) {
      debugPrint('🔑 AuthException: ${e.message} (code: ${e.statusCode})');
      state = state.copyWith(isLoading: false, error: _mapAuthError(e));
    } on TimeoutException catch (_) {
      debugPrint('🔑 Timeout during login');
      state = state.copyWith(
        isLoading: false,
        error: 'Servidor demorou para responder. Tente novamente.',
      );
    } catch (e, st) {
      debugPrint('🔑 Login error: $e\n$st');
      final msg = _mapGenericError(e);
      state = state.copyWith(isLoading: false, error: msg);
    } finally {
      _isLoginInProgress = false;
    }
  }

  String _mapAuthError(AuthException e) {
    final m = e.message.toLowerCase();
    if (m.contains('invalid login credentials')) {
      return 'E-mail ou senha incorretos.';
    }
    if (m.contains('email not confirmed')) {
      return 'E-mail não confirmado. Verifique sua caixa de entrada.';
    }
    if (m.contains('too many requests') || m.contains('rate limit')) {
      return 'Muitas tentativas. Aguarde um momento.';
    }
    if (m.contains('user not found')) {
      return 'Usuário não encontrado.';
    }
    if (m.contains('network') ||
        m.contains('socket') ||
        m.contains('connection')) {
      return 'Erro de conexão. Verifique sua internet.';
    }
    return 'Erro de autenticação: ${e.message}';
  }

  String _mapGenericError(Object e) {
    final s = e.toString().toLowerCase();
    if (s.contains('socketexception') ||
        s.contains('handshakeexception') ||
        s.contains('connection refused') ||
        s.contains('network')) {
      return 'Sem conexão com o servidor. Verifique sua internet.';
    }
    if (s.contains('timeout')) {
      return 'Servidor demorou para responder. Tente novamente.';
    }
    if (s.contains('certificate') || s.contains('ssl') || s.contains('tls')) {
      return 'Erro de segurança na conexão. Verifique data/hora do dispositivo.';
    }
    return 'Erro inesperado. Tente novamente.';
  }

  Future<void> _loadProfile({String? preferredUserId}) async {
    try {
      final resolvedUserId =
          preferredUserId ?? await AuthService.resolveCurrentUserId();
      if (resolvedUserId == null) {
        state = const AuthState(
          error: 'Sessão inválida. Faça login novamente.',
        );
        return;
      }

      Map<String, dynamic>? profile;
      Object? lastError;
      for (var i = 0; i < 3; i++) {
        try {
          profile = await AuthService.fetchProfile(userId: resolvedUserId);
          if (profile != null) break;
        } catch (e) {
          lastError = e;
          debugPrint('🔑 fetchProfile attempt ${i + 1} failed: $e');
        }
        if (i == 0) {
          try { await AuthService.refreshSession(); } catch (_) {}
        }
        await Future<void>.delayed(Duration(milliseconds: 500 * (i + 1)));
      }
      if (profile == null) {
        // Auth succeeded but no profile row → sign out to avoid limbo state
        debugPrint('🔑 No profile found — signing out (lastError=$lastError)');
        try {
          await AuthService.logout();
        } catch (_) {}
        final isNetworkError = lastError != null &&
            lastError.toString().toLowerCase().contains('connection');
        state = AuthState(
          error: isNetworkError
              ? 'Erro de conexão com o servidor. Verifique sua internet e tente novamente.'
              : 'Perfil não encontrado. Contate o coordenador.',
        );
        return;
      }

      final isAtivo = profile['ativo'] as bool? ?? false;
      if (!isAtivo) {
        debugPrint('🔑 User is deactivated — signing out');
        try {
          await AuthService.logout();
        } catch (_) {}
        state = const AuthState(
          error: 'Conta desativada. Contate o coordenador.',
        );
        return;
      }

      final profileUserId = profile['id'] as String;
      final cidadeId = profile['cidade_id'] as String?;

      state = AuthState(
        isAuthenticated: true,
        userId: profileUserId,
        nome: profile['nome'] as String?,
        email: profile['email'] as String?,
        tipo: profile['tipo'] as String?,
        cidadeId: cidadeId,
        cidadeNome: profile['cidade_nome'] as String?,
      );

      SosFlowService.instance.start(
        userId: profileUserId,
        cidadeId: cidadeId,
        userName: profile['nome'] as String?,
      );
      SosFlowService.instance.updateAuth(
        userId: profileUserId,
        cidadeId: cidadeId,
        userName: profile['nome'] as String?,
      );

      // Configure log service
      if (cidadeId != null) {
        LogService.configure(adminId: profileUserId, cidadeId: cidadeId);
      }

      LogService.log(
        'login',
        details: {
          'email': profile['email'],
          'tipo': profile['tipo'],
          'entidade_tipo': 'usuarios',
          'entidade_id': profileUserId,
        },
      );

      // Register device for push notifications
      unawaited(DeviceService.registerDevice());
    } catch (e) {
      debugPrint('🔑 Load profile error: $e');
      state = const AuthState(
        error: 'Erro ao carregar perfil. Tente novamente.',
      );
    }
  }

  Future<void> logout() async {
    LogService.log(
      'logout',
      details: {'entidade_tipo': 'usuarios', 'entidade_id': state.userId},
    );
    // Revoke device token before signing out
    try {
      await DeviceService.revokeDevice().timeout(const Duration(seconds: 5));
    } catch (e) {
      debugPrint('🔑 Revoke device error (non-fatal): $e');
    }
    try {
      await AuthService.logout().timeout(const Duration(seconds: 5));
    } catch (e) {
      debugPrint('🔑 Logout error: $e');
    }
    SosFlowService.instance.dispose();
    state = const AuthState();
  }

  @override
  void dispose() {
    _authSub?.cancel();
    super.dispose();
  }
}

final authProvider = StateNotifierProvider<AuthNotifier, AuthState>((ref) {
  return AuthNotifier();
});
