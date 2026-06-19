import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../models/assistida.dart';
import '../models/operador.dart';
import '../models/posto_fixo.dart';
import '../models/sos_alert.dart';
import '../services/realtime_service.dart';
import '../services/realtime_sync.dart';
import '../services/supabase_service.dart';
import 'auth_store.dart';

class MapState {
  final Map<String, Assistida> assistidas;
  final Map<String, Operador> operadores;
  final Map<String, PostoFixo> postosFixos;
  final List<SosAlert> activeSosAlerts;
  final Set<String> activePostoSosIds;
  final String? selectedAssistidaId;
  final String? selectedPostoId;
  final String? selectedOperadorId;
  final bool isLoading;

  const MapState({
    this.assistidas = const {},
    this.operadores = const {},
    this.postosFixos = const {},
    this.activeSosAlerts = const [],
    this.activePostoSosIds = const {},
    this.selectedAssistidaId,
    this.selectedPostoId,
    this.selectedOperadorId,
    this.isLoading = false,
  });

  MapState copyWith({
    Map<String, Assistida>? assistidas,
    Map<String, Operador>? operadores,
    Map<String, PostoFixo>? postosFixos,
    List<SosAlert>? activeSosAlerts,
    Set<String>? activePostoSosIds,
    Object? selectedAssistidaId = _sentinel,
    Object? selectedPostoId = _sentinel,
    Object? selectedOperadorId = _sentinel,
    bool? isLoading,
  }) {
    return MapState(
      assistidas: assistidas ?? this.assistidas,
      operadores: operadores ?? this.operadores,
      postosFixos: postosFixos ?? this.postosFixos,
      activeSosAlerts: activeSosAlerts ?? this.activeSosAlerts,
      activePostoSosIds: activePostoSosIds ?? this.activePostoSosIds,
      selectedAssistidaId: selectedAssistidaId == _sentinel
          ? this.selectedAssistidaId
          : selectedAssistidaId as String?,
      selectedPostoId: selectedPostoId == _sentinel
          ? this.selectedPostoId
          : selectedPostoId as String?,
      selectedOperadorId: selectedOperadorId == _sentinel
          ? this.selectedOperadorId
          : selectedOperadorId as String?,
      isLoading: isLoading ?? this.isLoading,
    );
  }
}

const _sentinel = Object();

class MapNotifier extends StateNotifier<MapState> {
  final Ref ref;
  StreamSubscription? _operadorSub;
  StreamSubscription? _sosSub;
  StreamSubscription? _assistidaSub;
  Timer? _staleCleanupTimer;

  MapNotifier(this.ref) : super(const MapState());

  Future<void> initialize() async {
    final auth = ref.read(authProvider);
    if (auth.cidadeId == null) return;

    state = state.copyWith(isLoading: true);

    await Future.wait([
      _loadAssistidas(auth.cidadeId!),
      _loadPostosFixos(auth.cidadeId!),
      _loadOperadores(auth.cidadeId!),
      _loadActiveSos(auth.cidadeId!),
      _loadActivePostoSos(auth.cidadeId!),
    ]);

    state = state.copyWith(isLoading: false);

    // Inject assistidas without coordinates that have active SOS with location
    _injectSosOnlyAssistidas();

    // Activate Supabase realtime channels for this city
    RealtimeService.subscribeFleet(auth.cidadeId!);
    RealtimeService.subscribeSos();
    RealtimeService.subscribeAssistidas(auth.cidadeId!);
    RealtimeSync.instance.start(cidadeId: auth.cidadeId!);

    // Subscribe to realtime updates (incremental, no reload)
    _operadorSub = RealtimeService.operadorUpdates.listen(_onOperadorUpdate);
    _sosSub = RealtimeService.sosUpdates.listen(_onSosUpdate);
    _assistidaSub = RealtimeService.assistidaUpdates.listen(_onAssistidaUpdate);

    // Clean stale operators every 30s
    _staleCleanupTimer = Timer.periodic(
      const Duration(seconds: 30),
      (_) => _cleanStaleOperadores(),
    );
  }

  Future<void> _loadAssistidas(String cidadeId) async {
    try {
      final data = await SupabaseService.client
          .from('assistidas')
          .select()
          .eq('cidade_id', cidadeId)
          .eq('ativa', true);

      final usuarioIds = data
          .map((j) => j['usuario_id'] as String?)
          .whereType<String>()
          .toSet()
          .toList();
      final emailsByUsuarioId = <String, String>{};
      if (usuarioIds.isNotEmpty) {
        try {
          final usuarios = await SupabaseService.client
              .from('usuarios')
              .select('id, email')
              .inFilter('id', usuarioIds);
          for (final u in usuarios) {
            final id = u['id'] as String?;
            final email = u['email'] as String?;
            if (id != null && email != null && email.trim().isNotEmpty) {
              emailsByUsuarioId[id] = email.trim();
            }
          }
        } catch (_) {}
      }

      if (emailsByUsuarioId.isEmpty && usuarioIds.isNotEmpty) {
        try {
          final assistidasWithJoin = await SupabaseService.client
              .from('assistidas')
              .select('id, usuario_id, usuario:usuario_id(email)')
              .eq('cidade_id', cidadeId)
              .eq('ativa', true);
          for (final item in assistidasWithJoin) {
            final usuarioId = item['usuario_id'] as String?;
            final usuario = item['usuario'];
            String? email;
            if (usuario is Map) {
              email = usuario['email'] as String?;
            } else if (usuario is List && usuario.isNotEmpty) {
              final first = usuario.first;
              if (first is Map) email = first['email'] as String?;
            }
            if (usuarioId != null && email != null && email.trim().isNotEmpty) {
              emailsByUsuarioId[usuarioId] = email.trim();
            }
          }
        } catch (_) {}
      }

      final map = <String, Assistida>{};
      for (final json in data) {
        final payload = Map<String, dynamic>.from(json);
        final usuarioId = payload['usuario_id'] as String?;
        final email = usuarioId != null ? emailsByUsuarioId[usuarioId] : null;
        if (email != null) {
          payload['email'] = email;
        }
        final a = Assistida.fromJson(payload);
        if (a.hasLocation) {
          map[a.id] = a;
        }
      }
      state = state.copyWith(assistidas: map);
    } catch (e) {
      debugPrint('Load assistidas error: $e');
    }
  }

  Future<void> _loadOperadores(String cidadeId) async {
    try {
      final data = await SupabaseService.client
          .from('admin_locations')
          .select('*, usuarios!inner(tipo)')
          .eq('cidade_id', cidadeId);

      final map = <String, Operador>{};
      for (final json in data) {
        // Filter out coordenador positions
        final tipo = (json['usuarios'] as Map?)?['tipo'] as String?;
        if (tipo == 'coordenador') continue;

        final op = Operador.fromAdminLocation(json);
        if (!op.isStale) {
          map[op.id] = op;
        }
      }
      state = state.copyWith(operadores: map);
    } catch (e) {
      debugPrint('Load operadores error: $e');
    }
  }

  Future<void> _loadPostosFixos(String cidadeId) async {
    try {
      final data = await SupabaseService.client
          .from('postos_fixos')
          .select('id, nome, tipo, latitude, longitude')
          .eq('cidade_id', cidadeId)
          .eq('ativo', true);

      final map = <String, PostoFixo>{};
      for (final json in data) {
        final p = PostoFixo.fromJson(json);
        if (p.hasLocation) {
          map[p.id] = p;
        }
      }
      state = state.copyWith(postosFixos: map);
    } catch (e) {
      debugPrint('Load postos fixos error: $e');
    }
  }

  Future<void> _loadActiveSos(String cidadeId) async {
    try {
      final data = await SupabaseService.client
          .from('alertas_sos')
          .select('*, assistida:assistida_id(nome_completo)')
          .eq('cidade_id', cidadeId)
          .inFilter('status', ['ativo', 'confirmado', 'em_deslocamento', 'no_local']);

      final alerts = data.map((j) => SosAlert.fromJson(j)).toList();
      state = state.copyWith(activeSosAlerts: alerts);
    } catch (e) {
      debugPrint('Load SOS error: $e');
    }
  }

  Future<void> _loadActivePostoSos(String cidadeId) async {
    try {
      final data = await SupabaseService.client
          .from('alertas_sos_postos')
          .select('*, posto_fixo:posto_fixo_id(nome, latitude, longitude), admin_responsavel:admin_responsavel_id(nome)')
          .eq('cidade_id', cidadeId)
          .inFilter('status', ['ativo', 'confirmado', 'em_deslocamento', 'no_local']);

      final ids = <String>{};
      final postoAlerts = <SosAlert>[];
      for (final item in data) {
        final postoFixoId = item['posto_fixo_id'] as String?;
        if (postoFixoId != null) ids.add(postoFixoId);

        final posto = item['posto_fixo'];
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
        postoAlerts.add(SosAlert.fromPostoJson(item, postoLat: lat, postoLng: lng, postoNome: nome));
      }

      // Merge posto SOS alerts into activeSosAlerts
      final merged = List<SosAlert>.from(state.activeSosAlerts)
        ..removeWhere((a) => a.isPostoSos);
      merged.addAll(postoAlerts);

      state = state.copyWith(activePostoSosIds: ids, activeSosAlerts: merged);
    } catch (e) {
      debugPrint('Load SOS postos error: $e');
    }
  }

  // --- Incremental updates (no map rebuild) ---

  void _onOperadorUpdate(Operador op) {
    final updated = Map<String, Operador>.from(state.operadores);
    updated[op.id] = op;
    state = state.copyWith(operadores: updated);
  }

  void _onSosUpdate(SosAlert alert) {
    final updated = List<SosAlert>.from(state.activeSosAlerts);
    final idx = updated.indexWhere((s) => s.id == alert.id);
    if (alert.isActive) {
      if (idx >= 0) {
        updated[idx] = alert;
      } else {
        updated.add(alert);
      }
    } else {
      if (idx >= 0) updated.removeAt(idx);
    }

    // Keep activePostoSosIds in sync
    Set<String>? postoIds;
    if (alert.isPostoSos && alert.postoFixoId != null) {
      postoIds = Set<String>.from(state.activePostoSosIds);
      if (alert.isActive) {
        postoIds.add(alert.postoFixoId!);
      } else {
        postoIds.remove(alert.postoFixoId!);
      }
    }

    state = state.copyWith(
      activeSosAlerts: updated,
      activePostoSosIds: postoIds,
    );

    // Inject assistida if it's missing from map but SOS has coordinates
    _injectSosOnlyAssistidas();
  }

  void _onAssistidaUpdate(Assistida a) {
    final updated = Map<String, Assistida>.from(state.assistidas);
    final previous = updated[a.id];
    final merged = Assistida(
      id: a.id,
      usuarioId: a.usuarioId,
      cidadeId: a.cidadeId,
      nomeCompleto: a.nomeCompleto,
      cpf: a.cpf,
      telefone: a.telefone,
      email: a.email ?? previous?.email,
      fotoUrl: a.fotoUrl,
      endereco: a.endereco,
      latitudeResidencia: a.latitudeResidencia,
      longitudeResidencia: a.longitudeResidencia,
      medidaInicio: a.medidaInicio,
      medidaFim: a.medidaFim,
      medidaIndeterminada: a.medidaIndeterminada,
      observacoes: a.observacoes,
      ativa: a.ativa,
      tempLatitude: a.tempLatitude,
      tempLongitude: a.tempLongitude,
      tempLocationUntil: a.tempLocationUntil,
    );
    if (a.ativa && a.hasLocation) {
      updated[a.id] = merged;
    } else {
      updated.remove(a.id);
    }
    state = state.copyWith(assistidas: updated);
  }

  void _cleanStaleOperadores() {
    final cleaned = Map<String, Operador>.from(state.operadores)
      ..removeWhere((_, op) => op.isStale);
    if (cleaned.length != state.operadores.length) {
      state = state.copyWith(operadores: cleaned);
    }
  }

  void selectAssistida(String? id) {
    state = state.copyWith(selectedAssistidaId: id, selectedPostoId: null);
  }

  void selectPosto(String? id) {
    state = state.copyWith(selectedPostoId: id, selectedAssistidaId: null);
  }

  void selectOperador(String? id) {
    state = state.copyWith(selectedOperadorId: id);
  }

  /// For SOS alerts where the assistida has no coordinates (no latitude_residencia),
  /// inject a synthetic assistida entry using SOS coordinates so it appears on the map.
  void _injectSosOnlyAssistidas() {
    final assistidas = Map<String, Assistida>.from(state.assistidas);
    bool changed = false;

    for (final sos in state.activeSosAlerts) {
      if (sos.isPostoSos || !sos.isActive) continue;
      if (assistidas.containsKey(sos.assistidaId)) continue;

      // Assistida not in map — use SOS coordinates
      final lat = sos.effectiveLatitude;
      final lng = sos.effectiveLongitude;
      if (lat == null || lng == null) continue;

      assistidas[sos.assistidaId] = Assistida(
        id: sos.assistidaId,
        cidadeId: sos.cidadeId,
        nomeCompleto: sos.assistidaNome ?? 'Assistida (SOS)',
        latitudeResidencia: lat,
        longitudeResidencia: lng,
        ativa: true,
      );
      changed = true;
    }

    if (changed) {
      state = state.copyWith(assistidas: assistidas);
    }
  }

  @override
  void dispose() {
    _operadorSub?.cancel();
    _sosSub?.cancel();
    _assistidaSub?.cancel();
    _staleCleanupTimer?.cancel();
    RealtimeSync.instance.stop();
    super.dispose();
  }
}

final mapProvider = StateNotifierProvider<MapNotifier, MapState>((ref) {
  return MapNotifier(ref);
});
