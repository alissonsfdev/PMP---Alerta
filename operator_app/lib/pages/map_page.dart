import 'dart:async';
import 'dart:math' as math;
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:latlong2/latlong.dart';
import '../models/assistida.dart';
import '../models/posto_fixo.dart';
import '../models/sos_alert.dart';
import '../stores/map_store.dart';
import '../stores/patrol_store.dart';
import '../services/native_bridge.dart';
import '../services/location_service.dart';
import '../services/permission_service.dart';
import '../services/patrol_flow_service.dart';
import '../services/sos_flow_service.dart';
import '../services/realtime_service.dart';
import '../widgets/assistida_marker.dart';
import '../widgets/operator_marker.dart';
import '../widgets/patrol_panel.dart';

class MapPage extends ConsumerStatefulWidget {
  const MapPage({super.key});

  @override
  ConsumerState<MapPage> createState() => _MapPageState();
}

class _MapPageState extends ConsumerState<MapPage> {
  final MapController _mapController = MapController();
  bool _followUser = true;
  String _mapMode = 'street';
  bool _didFitBounds = false;
  double _currentZoom = 14;
  bool _ignoreNextMapTap = false;
  StreamSubscription? _locationSub;
  StreamSubscription? _sosSub;
  Timer? _clearSelectionTimer;

  /// Track which SOS alert IDs already triggered the initial camera move.
  final Set<String> _seenSosIds = {};

  // Draggable legend position
  double _legendTop = 60;
  double _legendLeft = 8;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      ref.read(mapProvider.notifier).initialize();
      _applyFocusTarget();
    });

    _locationSub = NativeBridge.locationUpdates.listen((loc) {
      if (_followUser && mounted) {
        _mapController.move(
          LatLng(loc.latitude, loc.longitude),
          _mapController.camera.zoom,
        );
      }
    });

    _sosSub = RealtimeService.sosUpdates.listen((alert) {
      if (!alert.isActive) {
        _seenSosIds.remove(alert.id);
        return;
      }
      final lat = alert.effectiveLatitude;
      final lng = alert.effectiveLongitude;
      if (lat == null || lng == null) return;

      if (!_seenSosIds.contains(alert.id)) {
        // New SOS: zoom in only — Maps opens when operator taps "Iniciar"
        _seenSosIds.add(alert.id);
        _mapController.move(LatLng(lat, lng), 17);
      } else {
        // Existing SOS with updated coordinates: pan camera if this
        // operator is handling it (sos_flow_service handles nav/voice).
        final currentTarget = SosFlowService.instance.state.currentTargetAlertId;
        if (currentTarget == alert.id && mounted) {
          _mapController.move(
            LatLng(lat, lng),
            _mapController.camera.zoom,
          );
        }
      }
    });
  }

  void _applyFocusTarget() {
    final args = ModalRoute.of(context)?.settings.arguments;
    if (args is Map<String, dynamic>) {
      final lat = (args['focusLat'] as num?)?.toDouble();
      final lng = (args['focusLng'] as num?)?.toDouble();
      if (lat != null && lng != null) {
        _followUser = false;
        _mapController.move(LatLng(lat, lng), 17);
      }
    }
  }

  @override
  void dispose() {
    _clearSelectionTimer?.cancel();
    _locationSub?.cancel();
    _sosSub?.cancel();
    _mapController.dispose();
    super.dispose();
  }

  void _fitToMapData(
    Map<String, Assistida> assistidas,
    Map<String, PostoFixo> postos,
  ) {
    final points =
        assistidas.values
            .where((a) => a.hasLocation)
            .map((a) => LatLng(a.effectiveLatitude!, a.effectiveLongitude!))
            .toList()
          ..addAll(
            postos.values
                .where((p) => p.hasLocation)
                .map((p) => LatLng(p.latitude, p.longitude)),
          );
    if (points.isEmpty) return;
    if (points.length == 1) {
      _mapController.move(points.first, 16);
      return;
    }
    final bounds = LatLngBounds.fromPoints(points);
    _mapController.fitCamera(
      CameraFit.bounds(
        bounds: bounds,
        padding: const EdgeInsets.all(60),
        maxZoom: 17,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final mapState = ref.watch(mapProvider);
    final patrol = ref.watch(patrolProvider);
    final theme = Theme.of(context);

    // Auto-fit bounds when assistidas load for the first time
    if (!_didFitBounds && mapState.assistidas.isNotEmpty) {
      _didFitBounds = true;
      _followUser = false;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        _fitToMapData(mapState.assistidas, mapState.postosFixos);
      });
    }

    // Count by status for legend
    int validCount = 0, vencidaCount = 0, indeterminadaCount = 0;
    for (final a in mapState.assistidas.values) {
      switch (a.medidaStatus) {
        case MedidaStatus.valida:
          validCount++;
        case MedidaStatus.vencida:
          vencidaCount++;
        case MedidaStatus.indeterminada:
          indeterminadaCount++;
      }
    }

    return Scaffold(
      body: Stack(
        children: [
          // --- Map ---
          FlutterMap(
            mapController: _mapController,
            options: MapOptions(
              initialCenter: const LatLng(-15.7801, -47.9292),
              initialZoom: 14,
              onTap: (_, __) {
                if (_ignoreNextMapTap) {
                  _ignoreNextMapTap = false;
                  return;
                }
                _clearSelectionTimer?.cancel();
                _clearSelectionTimer = Timer(const Duration(milliseconds: 80), () {
                  ref.read(mapProvider.notifier).selectAssistida(null);
                  ref.read(mapProvider.notifier).selectPosto(null);
                  ref.read(mapProvider.notifier).selectOperador(null);
                });
              },
              onPositionChanged: (position, hasGesture) {
                if (hasGesture) _followUser = false;
                final z = position.zoom;
                if (mounted && (z - _currentZoom).abs() > 0.01) {
                  setState(() => _currentZoom = z);
                }
              },
            ),
            children: [
              TileLayer(
                urlTemplate: _mapMode == 'satellite'
                    ? 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}'
                    : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                userAgentPackageName: 'br.com.pmp.alerta.operator_app',
              ),
              MarkerLayer(markers: _buildRenderedMarkers(mapState)),
              MarkerLayer(
                markers: mapState.operadores.values.map((op) {
                  return Marker(
                    point: LatLng(op.latitude, op.longitude),
                    width: 48,
                    height: 60,
                    child: GestureDetector(
                      onTap: () => _onOperadorTap(op.id),
                      child: OperatorMarkerWidget(operador: op),
                    ),
                  );
                }).toList(),
              ),
            ],
          ),

          // --- Top Bar ---
          SafeArea(
            child: Padding(
              padding: const EdgeInsets.all(8),
              child: Row(
                children: [
                  Material(
                    elevation: 4,
                    shape: const CircleBorder(),
                    color: theme.colorScheme.primary,
                    child: IconButton(
                      icon: const Icon(Icons.arrow_back, color: Colors.white),
                      onPressed: () => Navigator.of(context).pop(),
                      tooltip: 'Voltar',
                    ),
                  ),
                  const Spacer(),
                  if (mapState.activeSosAlerts.isNotEmpty ||
                      mapState.activePostoSosIds.isNotEmpty)
                    _SosBadge(
                      count:
                          mapState.activeSosAlerts.length +
                          mapState.activePostoSosIds.length,
                    ),
                  const SizedBox(width: 8),
                  CircleAvatar(
                    backgroundColor: theme.colorScheme.surface,
                    child: IconButton(
                      icon: Icon(
                        _mapMode == 'satellite'
                            ? Icons.satellite_alt
                            : Icons.map,
                      ),
                      tooltip: _mapMode == 'satellite'
                          ? 'Mapa de rua'
                          : 'Mapa satélite',
                      onPressed: () {
                        setState(() {
                          _mapMode = _mapMode == 'satellite'
                              ? 'street'
                              : 'satellite';
                        });
                      },
                    ),
                  ),
                  const SizedBox(width: 8),
                  CircleAvatar(
                    backgroundColor: theme.colorScheme.surface,
                    child: IconButton(
                      icon: Icon(
                        _followUser
                            ? Icons.my_location
                            : Icons.location_searching,
                      ),
                      onPressed: () {
                        _followUser = true;
                        final loc = LocationService.lastLocation;
                        if (loc != null) {
                          _mapController.move(
                            LatLng(loc.latitude, loc.longitude),
                            18.0,
                          );
                        }
                      },
                    ),
                  ),
                ],
              ),
            ),
          ),

          // --- Draggable Legend Badge ---
          Positioned(
            top: _legendTop,
            left: _legendLeft,
            child: GestureDetector(
              onPanUpdate: (d) {
                setState(() {
                  _legendTop = (_legendTop + d.delta.dy).clamp(
                    0.0,
                    MediaQuery.of(context).size.height - 60,
                  );
                  _legendLeft = (_legendLeft + d.delta.dx).clamp(
                    0.0,
                    MediaQuery.of(context).size.width - 180,
                  );
                });
              },
              child: _FloatingLegendBadge(
                validCount: validCount,
                vencidaCount: vencidaCount,
                indeterminadaCount: indeterminadaCount,
                operadorCount: mapState.operadores.length,
                postoCount: mapState.postosFixos.length,
              ),
            ),
          ),

          // --- Patrol Control (bottom) ---
          if (patrol.activePatrol != null)
            Positioned(
              bottom: 0,
              left: 0,
              right: 0,
              child: PatrolPanel(
                patrol: patrol,
                onStartExecution: () =>
                    ref.read(patrolProvider.notifier).startExecution(),
                onPause: () => _showPauseDialog(),
                onResume: () =>
                    ref.read(patrolProvider.notifier).resumePatrol(),
                onCheckIn: () async {
                  final success = await ref
                      .read(patrolProvider.notifier)
                      .performCheckIn();
                  if (!success && context.mounted) {
                    final reason =
                        PatrolFlowService.lastCheckInBlockReason ??
                        'Não foi possível realizar o check-in.';
                    ScaffoldMessenger.of(context).showSnackBar(
                      SnackBar(
                        content: Text(reason),
                        backgroundColor: Colors.red.shade700,
                        duration: const Duration(seconds: 4),
                      ),
                    );
                  }
                },
              ),
            )
          else
            Positioned(
              bottom: 0,
              left: 0,
              right: 0,
              child: _StartPatrolBar(
                isLoading: patrol.isLoading,
                onStart: () => _choosePatrolModeAndStart(),
              ),
            ),

          // --- Selected Assistida Detail ---
          if (mapState.selectedAssistidaId != null)
            Positioned(
              bottom: patrol.activePatrol != null ? 180 : 90,
              left: 16,
              right: 16,
              child: _AssistidaDetailCard(
                assistida: mapState.assistidas[mapState.selectedAssistidaId!]!,
                onNavigate: () => _navigateToAssistida(
                  mapState.assistidas[mapState.selectedAssistidaId!]!,
                ),
                onClose: () =>
                    ref.read(mapProvider.notifier).selectAssistida(null),
              ),
            ),

          // --- Loading ---
          if (mapState.isLoading)
            const Center(child: CircularProgressIndicator()),
        ],
      ),
    );
  }

  void _onAssistidaTap(Assistida a) {
    _clearSelectionTimer?.cancel();
    _ignoreNextMapTap = true;
    ref.read(mapProvider.notifier).selectAssistida(a.id);
    _mapController.move(
      LatLng(a.effectiveLatitude!, a.effectiveLongitude!),
      _mapController.camera.zoom,
    );
  }

  void _onOperadorTap(String id) {
    _clearSelectionTimer?.cancel();
    _ignoreNextMapTap = true;
    ref.read(mapProvider.notifier).selectOperador(id);
    final op = ref.read(mapProvider).operadores[id];
    if (op == null) return;
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (_) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  CircleAvatar(
                    backgroundColor: const Color(0xFF16A34A),
                    child: Text(
                      op.nome.isNotEmpty ? op.nome[0].toUpperCase() : 'O',
                      style: const TextStyle(
                        color: Colors.white,
                        fontWeight: FontWeight.bold,
                      ),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          op.nome.isNotEmpty ? op.nome : 'Operador',
                          style: const TextStyle(
                            fontSize: 16,
                            fontWeight: FontWeight.bold,
                          ),
                        ),
                        Text(
                          _operadorStatusLabel(op.status),
                          style: TextStyle(
                            fontSize: 12,
                            color: Colors.grey[600],
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 16),
              SizedBox(
                width: double.infinity,
                child: FilledButton.icon(
                  icon: const Icon(Icons.navigation),
                  label: const Text('Ver Rota'),
                  onPressed: () {
                    Navigator.of(context).pop();
                    NativeBridge.openNavigation(
                      latitude: op.latitude,
                      longitude: op.longitude,
                    );
                  },
                ),
              ),
            ],
          ),
        ),
      ),
    ).whenComplete(() {
      ref.read(mapProvider.notifier).selectOperador(null);
    });
  }

  String _operadorStatusLabel(String? status) {
    return switch (status) {
      'em_patrulha' => 'Em patrulha',
      'em_sos' => 'Atendendo SOS',
      'pausado' => 'Pausado',
      _ => 'Disponível',
    };
  }

  void _onPostoTap(String id) {
    _clearSelectionTimer?.cancel();
    _ignoreNextMapTap = true;
    final posto = ref.read(mapProvider).postosFixos[id];
    if (posto == null) return;
    ref.read(mapProvider.notifier).selectPosto(id);
    _mapController.move(
      LatLng(posto.latitude, posto.longitude),
      _mapController.camera.zoom,
    );
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (ctx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: _PostoDetailCard(
            posto: posto,
            onNavigate: () {
              Navigator.of(ctx).pop();
              NativeBridge.openNavigation(
                latitude: posto.latitude,
                longitude: posto.longitude,
              );
            },
            onClose: () => Navigator.of(ctx).pop(),
          ),
        ),
      ),
    ).whenComplete(() {
      if (mounted) ref.read(mapProvider.notifier).selectPosto(null);
    });
  }

  List<Marker> _buildRenderedMarkers(MapState mapState) {
    final nodes = _buildNodes(mapState);
    final markers = <Marker>[];
    for (final n in nodes) {
      if (n.type == _NodeType.cluster) {
        markers.add(
          Marker(
            point: n.point,
            width: 48,
            height: 48,
            child: GestureDetector(
              onTap: () {
                final nextZoom = (_currentZoom + 2).clamp(10, 18).toDouble();
                _mapController.move(n.point, nextZoom);
              },
              child: _ClusterMarkerWidget(count: n.count),
            ),
          ),
        );
        continue;
      }

      if (n.assistida != null) {
        final primeiroNome = n.assistida!.nomeCompleto.trim().split(' ').first;
        markers.add(
          Marker(
            point: n.point,
            width: 130,
            height: 72,
            alignment: Alignment.center,
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: () => _onAssistidaTap(n.assistida!),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Container(
                    constraints: const BoxConstraints(maxWidth: 120),
                    padding: const EdgeInsets.symmetric(
                      horizontal: 8,
                      vertical: 3,
                    ),
                    decoration: BoxDecoration(
                      color: Colors.black.withValues(alpha: 0.72),
                      borderRadius: BorderRadius.circular(999),
                    ),
                    child: Text(
                      primeiroNome,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      textAlign: TextAlign.center,
                      style: const TextStyle(
                        color: Colors.white,
                        fontSize: 11,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                  const SizedBox(height: 4),
                  AssistidaMarkerWidget(
                    assistida: n.assistida!,
                    isSos: n.isSos,
                    isSelected: n.isSelected,
                  ),
                ],
              ),
            ),
          ),
        );
        continue;
      }

      if (n.posto != null) {
        markers.add(
          Marker(
            point: n.point,
            width: 130,
            height: 72,
            alignment: Alignment.center,
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: () => _onPostoTap(n.posto!.id),
              child: _PostoMarkerWidget(
                nome: n.posto!.nome,
                tipo: n.posto!.tipo,
                isSos: n.isSos,
                isSelected: n.isSelected,
              ),
            ),
          ),
        );
      }
    }
    return markers;
  }

  List<_RenderNode> _buildNodes(MapState mapState) {
    final base = <_RenderNode>[];
    for (final a in mapState.assistidas.values) {
      final sosAlert = mapState.activeSosAlerts.cast<SosAlert?>().firstWhere(
        (s) => s!.assistidaId == a.id && s.isActive,
        orElse: () => null,
      );
      final isSos = sosAlert != null;

      // Prefer SOS coordinates (real-time position) over static residence
      double lat = a.effectiveLatitude!;
      double lng = a.effectiveLongitude!;
      if (isSos) {
        lat = sosAlert.effectiveLatitude ?? lat;
        lng = sosAlert.effectiveLongitude ?? lng;
      }

      base.add(
        _RenderNode.single(
          type: _NodeType.assistida,
          point: LatLng(lat, lng),
          assistida: a,
          isSos: isSos,
          isSelected: a.id == mapState.selectedAssistidaId,
        ),
      );
    }
    for (final p in mapState.postosFixos.values) {
      base.add(
        _RenderNode.single(
          type: _NodeType.posto,
          point: LatLng(p.latitude, p.longitude),
          posto: p,
          isSos: mapState.activePostoSosIds.contains(p.id),
          isSelected: p.id == mapState.selectedPostoId,
        ),
      );
    }

    if (_currentZoom < 12) {
      return _clusterNodes(base);
    }
    return _spreadNodes(base);
  }

  List<_RenderNode> _clusterNodes(List<_RenderNode> nodes) {
    if (nodes.isEmpty) return const [];
    final cellMeters = _currentZoom < 10
        ? 450.0
        : _currentZoom < 12
        ? 300.0
        : 180.0;
    final groups = <String, List<_RenderNode>>{};
    for (final n in nodes) {
      final key = _gridKey(n.point, cellMeters);
      groups.putIfAbsent(key, () => []).add(n);
    }

    final clustered = <_RenderNode>[];
    for (final g in groups.values) {
      if (g.length == 1) {
        clustered.add(g.first);
        continue;
      }
      final lat =
          g.map((e) => e.point.latitude).reduce((a, b) => a + b) / g.length;
      final lng =
          g.map((e) => e.point.longitude).reduce((a, b) => a + b) / g.length;
      clustered.add(
        _RenderNode.cluster(point: LatLng(lat, lng), count: g.length),
      );
    }
    return clustered;
  }

  List<_RenderNode> _spreadNodes(List<_RenderNode> nodes) {
    if (nodes.isEmpty) return const [];
    final groups = <String, List<_RenderNode>>{};
    for (final n in nodes) {
      final key = _gridKey(n.point, 18);
      groups.putIfAbsent(key, () => []).add(n);
    }

    final result = <_RenderNode>[];
    for (final g in groups.values) {
      if (g.length == 1) {
        result.add(g.first);
        continue;
      }
      for (var i = 0; i < g.length; i++) {
        final node = g[i];
        final angle = (2 * math.pi * i) / g.length;
        final radius = g.length <= 4 ? 10.0 : 14.0;
        result.add(
          node.copyWith(point: _offsetLatLng(node.point, radius, angle)),
        );
      }
    }
    return result;
  }

  String _gridKey(LatLng p, double meters) {
    final latStep = meters / 111111.0;
    final cosLat = math.cos(p.latitude * math.pi / 180).abs().clamp(0.2, 1.0);
    final lngStep = meters / (111111.0 * cosLat);
    final gx = (p.latitude / latStep).floor();
    final gy = (p.longitude / lngStep).floor();
    return '$gx:$gy';
  }

  LatLng _offsetLatLng(LatLng origin, double meters, double angleRad) {
    final dx = math.cos(angleRad) * meters;
    final dy = math.sin(angleRad) * meters;
    final dLat = dy / 111111.0;
    final cosLat = math
        .cos(origin.latitude * math.pi / 180)
        .abs()
        .clamp(0.2, 1.0);
    final dLng = dx / (111111.0 * cosLat);
    return LatLng(origin.latitude + dLat, origin.longitude + dLng);
  }

  void _navigateToAssistida(Assistida a) {
    if (a.effectiveLatitude == null || a.effectiveLongitude == null) return;
    NativeBridge.openNavigation(
      latitude: a.effectiveLatitude!,
      longitude: a.effectiveLongitude!,
    );
  }

  Future<void> _choosePatrolModeAndStart() async {
    final mode = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (ctx) {
        return SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 16),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Text(
                  'Escolha o modo da patrulha',
                  style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 12),
                ListTile(
                  leading: const Icon(Icons.people_alt_outlined),
                  title: const Text('Patrulha de Assistidas'),
                  subtitle: const Text('Rota com check-ins automáticos'),
                  onTap: () => Navigator.of(ctx).pop('assistidas'),
                ),
                ListTile(
                  leading: const Icon(Icons.apartment),
                  title: const Text('Patrulha de Postos Fixos'),
                  subtitle: const Text(
                    'Navegação para postos sem misturar alvo',
                  ),
                  onTap: () => Navigator.of(ctx).pop('postos_fixos'),
                ),
              ],
            ),
          ),
        );
      },
    );

    if (mode == null) return;
    await _handleStartPatrol(mode);
  }

  Future<void> _handleStartPatrol(String mode) async {
    // Request permissions before starting patrol
    final hasPermission = await PermissionService.requestPatrolPermissions();
    if (!hasPermission) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text(
              'Permissão de localização é necessária para patrulhar.',
            ),
            duration: Duration(seconds: 4),
          ),
        );
      }
      return;
    }

    final mapState = ref.read(mapProvider);
    final assistidas = mapState.assistidas.values.toList();
    final postos = mapState.postosFixos.values.toList();
    final success = await ref
        .read(patrolProvider.notifier)
        .startPatrol(
          mode: mode,
          assistidas: assistidas,
          postosFixos: postos,
        );

    if (!success && mounted) {
      final error = ref.read(patrolProvider).error;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(error ?? 'Erro ao iniciar patrulha')),
      );
    }
  }

  void _showPauseDialog() {
    showDialog(
      context: context,
      builder: (ctx) {
        final controller = TextEditingController();
        return AlertDialog(
          title: const Text('Pausar Patrulha'),
          content: TextField(
            controller: controller,
            decoration: const InputDecoration(
              labelText: 'Motivo da pausa',
              border: OutlineInputBorder(),
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(),
              child: const Text('Cancelar'),
            ),
            FilledButton(
              onPressed: () async {
                final success = await ref
                    .read(patrolProvider.notifier)
                    .pausePatrol(controller.text.trim());
                if (!ctx.mounted) return;
                Navigator.of(ctx).pop();
                if (!success && mounted) {
                  final error =
                      ref.read(patrolProvider).error ??
                      'Não foi possível pausar a patrulha.';
                  ScaffoldMessenger.of(context).showSnackBar(
                    SnackBar(
                      content: Text(error),
                      backgroundColor: Colors.red.shade700,
                    ),
                  );
                }
              },
              child: const Text('Pausar'),
            ),
          ],
        );
      },
    );
  }
}

enum _NodeType { assistida, posto, cluster }

class _RenderNode {
  final _NodeType type;
  final LatLng point;
  final Assistida? assistida;
  final PostoFixo? posto;
  final bool isSos;
  final bool isSelected;
  final int count;

  const _RenderNode._({
    required this.type,
    required this.point,
    this.assistida,
    this.posto,
    this.isSos = false,
    this.isSelected = false,
    this.count = 1,
  });

  factory _RenderNode.single({
    required _NodeType type,
    required LatLng point,
    Assistida? assistida,
    PostoFixo? posto,
    bool isSos = false,
    bool isSelected = false,
  }) {
    return _RenderNode._(
      type: type,
      point: point,
      assistida: assistida,
      posto: posto,
      isSos: isSos,
      isSelected: isSelected,
      count: 1,
    );
  }

  factory _RenderNode.cluster({required LatLng point, required int count}) {
    return _RenderNode._(type: _NodeType.cluster, point: point, count: count);
  }

  _RenderNode copyWith({LatLng? point}) {
    return _RenderNode._(
      type: type,
      point: point ?? this.point,
      assistida: assistida,
      posto: posto,
      isSos: isSos,
      isSelected: isSelected,
      count: count,
    );
  }
}

// --- Subwidgets ---

class _ClusterMarkerWidget extends StatelessWidget {
  final int count;

  const _ClusterMarkerWidget({required this.count});

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        color: const Color(0xFF1E88E5),
        shape: BoxShape.circle,
        border: Border.all(color: Colors.white, width: 2),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.25),
            blurRadius: 8,
            spreadRadius: 1,
          ),
        ],
      ),
      alignment: Alignment.center,
      child: Text(
        '$count',
        style: const TextStyle(
          color: Colors.white,
          fontWeight: FontWeight.w800,
          fontSize: 14,
        ),
      ),
    );
  }
}

class _StartPatrolBar extends StatelessWidget {
  final bool isLoading;
  final VoidCallback onStart;

  const _StartPatrolBar({required this.isLoading, required this.onStart});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Container(
      decoration: BoxDecoration(
        color: theme.colorScheme.surface,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(16)),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.15),
            blurRadius: 8,
            offset: const Offset(0, -2),
          ),
        ],
      ),
      child: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              SizedBox(
                width: double.infinity,
                height: 48,
                child: FilledButton.icon(
                  onPressed: isLoading ? null : onStart,
                  icon: isLoading
                      ? const SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(
                            strokeWidth: 2,
                            color: Colors.white,
                          ),
                        )
                      : const Icon(Icons.play_arrow),
                  label: Text(
                    isLoading ? 'Gerando Rota...' : 'Iniciar Patrulha',
                  ),
                  style: FilledButton.styleFrom(
                    backgroundColor: const Color(0xFF1B5E20),
                  ),
                ),
              ),
              const SizedBox(height: 6),
              Text(
                'Ao iniciar, escolha: Assistidas ou Postos Fixos.',
                style: theme.textTheme.bodySmall,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _FloatingLegendBadge extends StatefulWidget {
  final int validCount;
  final int vencidaCount;
  final int indeterminadaCount;
  final int operadorCount;
  final int postoCount;

  const _FloatingLegendBadge({
    required this.validCount,
    required this.vencidaCount,
    required this.indeterminadaCount,
    required this.operadorCount,
    required this.postoCount,
  });

  @override
  State<_FloatingLegendBadge> createState() => _FloatingLegendBadgeState();
}

class _FloatingLegendBadgeState extends State<_FloatingLegendBadge> {
  bool _expanded = false;

  @override
  Widget build(BuildContext context) {
    final total =
        widget.validCount +
        widget.vencidaCount +
        widget.indeterminadaCount +
        widget.postoCount;
    return GestureDetector(
      onTap: () => setState(() => _expanded = !_expanded),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 200),
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
        decoration: BoxDecoration(
          color: Theme.of(context).colorScheme.surface.withValues(alpha: 0.95),
          borderRadius: BorderRadius.circular(14),
          boxShadow: [
            BoxShadow(
              color: Colors.black.withValues(alpha: 0.2),
              blurRadius: 8,
              offset: const Offset(0, 2),
            ),
          ],
        ),
        child: _expanded
            ? Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  _legendRow(
                    const Color(0xFF40C057),
                    '${widget.validCount} Válidas',
                  ),
                  const SizedBox(height: 4),
                  _legendRow(Colors.grey, '${widget.vencidaCount} Vencidas'),
                  const SizedBox(height: 4),
                  _legendRow(
                    const Color(0xFF7950F2),
                    '${widget.indeterminadaCount} Indet.',
                  ),
                  const SizedBox(height: 4),
                  _legendRow(
                    const Color(0xFF7C3AED),
                    '${widget.postoCount} Postos',
                  ),
                  const SizedBox(height: 4),
                  _legendRow(
                    Colors.green.shade800,
                    '${widget.operadorCount} Oper.',
                  ),
                ],
              )
            : Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  const Icon(Icons.map, size: 16),
                  const SizedBox(width: 6),
                  Text(
                    '$total assist.',
                    style: const TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  const SizedBox(width: 2),
                  const Icon(Icons.expand_more, size: 14),
                ],
              ),
      ),
    );
  }

  Widget _legendRow(Color color, String label) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        CircleAvatar(backgroundColor: color, radius: 5),
        const SizedBox(width: 6),
        Text(
          label,
          style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w600),
        ),
      ],
    );
  }
}

class _PostoMarkerWidget extends StatelessWidget {
  final String nome;
  final String tipo;
  final bool isSos;
  final bool isSelected;

  const _PostoMarkerWidget({
    required this.nome,
    required this.tipo,
    this.isSos = false,
    this.isSelected = false,
  });

  @override
  Widget build(BuildContext context) {
    final color = switch (tipo) {
      'escola' => const Color(0xFF2563EB),
      'hospital' => const Color(0xFFDC2626),
      'posto_saude' => const Color(0xFF16A34A),
      _ => const Color(0xFF7C3AED),
    };

    final displayName = nome.trim().isEmpty ? 'Posto Fixo' : nome.trim();

    return Column(
      mainAxisSize: MainAxisSize.min,
      mainAxisAlignment: MainAxisAlignment.end,
      children: [
        Container(
          constraints: const BoxConstraints(maxWidth: 120),
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
          decoration: BoxDecoration(
            color: Colors.black.withValues(alpha: 0.72),
            borderRadius: BorderRadius.circular(999),
            border: Border.all(
              color: Colors.white.withValues(alpha: 0.35),
            ),
          ),
          child: Text(
            displayName,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            textAlign: TextAlign.center,
            style: const TextStyle(
              color: Colors.white,
              fontSize: 11,
              fontWeight: FontWeight.w700,
            ),
          ),
        ),
        const SizedBox(height: 4),
        AnimatedContainer(
          duration: const Duration(milliseconds: 220),
          width: isSelected ? 42 : 36,
          height: isSelected ? 42 : 36,
          decoration: BoxDecoration(
            color: color,
            shape: BoxShape.circle,
            border: Border.all(
              color: isSelected ? Colors.amber : Colors.white,
              width: isSelected ? 3 : 2,
            ),
            boxShadow: [
              BoxShadow(
                color: (isSos ? Colors.red : color).withValues(alpha: 0.45),
                blurRadius: isSos ? 14 : 8,
                spreadRadius: isSos ? 4 : 1,
              ),
            ],
          ),
          child: CustomPaint(painter: _PostoGlyphPainter(tipo: tipo)),
        ),
      ],
    );
  }
}

class _PostoGlyphPainter extends CustomPainter {
  final String tipo;

  const _PostoGlyphPainter({required this.tipo});

  @override
  void paint(Canvas canvas, Size size) {
    final white = Paint()..color = Colors.white;
    final stroke = Paint()
      ..color = Colors.white
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.8;
    final cx = size.width / 2;
    final cy = size.height / 2;

    if (tipo == 'hospital') {
      canvas.drawRect(
        Rect.fromCenter(center: Offset(cx, cy), width: 6, height: 18),
        white,
      );
      canvas.drawRect(
        Rect.fromCenter(center: Offset(cx, cy), width: 18, height: 6),
        white,
      );
      return;
    }

    if (tipo == 'posto_saude') {
      canvas.drawRect(
        Rect.fromCenter(center: Offset(cx, cy), width: 6, height: 18),
        white,
      );
      canvas.drawRect(
        Rect.fromCenter(center: Offset(cx, cy), width: 18, height: 6),
        white,
      );
      canvas.drawCircle(Offset(cx, cy), 10.5, stroke);
      return;
    }

    if (tipo == 'escola') {
      final roof = ui.Path()
        ..moveTo(cx - 10, cy - 1)
        ..lineTo(cx, cy - 10)
        ..lineTo(cx + 10, cy - 1)
        ..close();
      canvas.drawPath(roof, white);
      canvas.drawRect(
        Rect.fromCenter(center: Offset(cx, cy + 5), width: 18, height: 10),
        white,
      );
      canvas.drawRect(
        Rect.fromCenter(center: Offset(cx, cy + 7), width: 4, height: 6),
        Paint()..color = const Color(0x00000000),
      );
      return;
    }

    canvas.drawRect(
      Rect.fromCenter(center: Offset(cx, cy - 5), width: 20, height: 3),
      white,
    );
    for (var i = -7; i <= 7; i += 5) {
      canvas.drawRect(
        Rect.fromCenter(center: Offset(cx + i, cy + 1), width: 2.6, height: 11),
        white,
      );
    }
    canvas.drawRect(
      Rect.fromCenter(center: Offset(cx, cy + 8), width: 22, height: 3),
      white,
    );
  }

  @override
  bool shouldRepaint(covariant _PostoGlyphPainter oldDelegate) {
    return oldDelegate.tipo != tipo;
  }
}

class _SosBadge extends StatelessWidget {
  final int count;
  const _SosBadge({required this.count});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
      decoration: BoxDecoration(
        color: Colors.red,
        borderRadius: BorderRadius.circular(20),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Icon(Icons.warning, color: Colors.white, size: 16),
          const SizedBox(width: 4),
          Text(
            'SOS: $count',
            style: const TextStyle(
              color: Colors.white,
              fontWeight: FontWeight.bold,
              fontSize: 12,
            ),
          ),
        ],
      ),
    );
  }
}

class _AssistidaDetailCard extends StatelessWidget {
  final Assistida assistida;
  final VoidCallback onNavigate;
  final VoidCallback onClose;

  const _AssistidaDetailCard({
    required this.assistida,
    required this.onNavigate,
    required this.onClose,
  });

  @override
  Widget build(BuildContext context) {
    final statusColor = switch (assistida.medidaStatus) {
      MedidaStatus.valida => Colors.blue,
      MedidaStatus.vencida => Colors.grey,
      MedidaStatus.indeterminada => Colors.purple,
    };

    return Card(
      elevation: 8,
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                CircleAvatar(backgroundColor: statusColor, radius: 6),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    assistida.nomeCompleto,
                    style: const TextStyle(
                      fontWeight: FontWeight.bold,
                      fontSize: 16,
                    ),
                  ),
                ),
                IconButton(
                  icon: const Icon(Icons.close, size: 18),
                  onPressed: onClose,
                ),
              ],
            ),
            if (assistida.email != null && assistida.email!.trim().isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(top: 2),
                child: Text(
                  assistida.email!,
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    color: Theme.of(context).colorScheme.onSurfaceVariant,
                  ),
                ),
              ),
            if (assistida.endereco != null)
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Text(
                  assistida.endereco!,
                  style: Theme.of(context).textTheme.bodySmall,
                ),
              ),
            const SizedBox(height: 12),
            Text(
              'Lat: ${assistida.effectiveLatitude?.toStringAsFixed(6) ?? 'N/A'}  Lng: ${assistida.effectiveLongitude?.toStringAsFixed(6) ?? 'N/A'}',
              style: Theme.of(context).textTheme.bodySmall,
            ),
            const SizedBox(height: 12),
            SizedBox(
              width: double.infinity,
              child: FilledButton.icon(
                onPressed: onNavigate,
                icon: const Icon(Icons.navigation),
                label: const Text('Navegar'),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _PostoDetailCard extends StatelessWidget {
  final PostoFixo posto;
  final VoidCallback onNavigate;
  final VoidCallback onClose;

  const _PostoDetailCard({
    required this.posto,
    required this.onNavigate,
    required this.onClose,
  });

  static const _tipoLabels = {
    'escola': 'Escola',
    'hospital': 'Hospital',
    'posto_saude': 'Posto de Saúde',
    'predio_publico': 'Prédio Público',
  };

  static const _tipoIcons = {
    'escola': Icons.school,
    'hospital': Icons.local_hospital,
    'posto_saude': Icons.favorite,
    'predio_publico': Icons.account_balance,
  };

  static const _tipoColors = {
    'escola': Colors.blue,
    'hospital': Colors.red,
    'posto_saude': Colors.green,
    'predio_publico': Colors.purple,
  };

  @override
  Widget build(BuildContext context) {
    final color = _tipoColors[posto.tipo] ?? Colors.grey;
    return Card(
      elevation: 8,
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                CircleAvatar(
                  backgroundColor: color,
                  radius: 16,
                  child: Icon(
                    _tipoIcons[posto.tipo] ?? Icons.location_on,
                    size: 18,
                    color: Colors.white,
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        posto.nome,
                        style: const TextStyle(
                          fontWeight: FontWeight.bold,
                          fontSize: 16,
                        ),
                      ),
                      Text(
                        _tipoLabels[posto.tipo] ?? posto.tipo,
                        style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          color: color,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ],
                  ),
                ),
                IconButton(
                  icon: const Icon(Icons.close, size: 18),
                  onPressed: onClose,
                ),
              ],
            ),
            const SizedBox(height: 12),
            SizedBox(
              width: double.infinity,
              child: FilledButton.icon(
                onPressed: onNavigate,
                icon: const Icon(Icons.navigation),
                label: const Text('Navegar'),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
