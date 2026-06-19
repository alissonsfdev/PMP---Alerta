import 'dart:async';
import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

enum ActiveOperationType { patrol, sos, visit }

class ActiveOperation {
  final ActiveOperationType type;
  final String id;
  final double targetLat;
  final double targetLng;
  final String targetName;
  final int? visited;
  final int? total;
  final int? cycleNumber;
  final List<String>? visitedIds;

  const ActiveOperation({
    required this.type,
    required this.id,
    required this.targetLat,
    required this.targetLng,
    required this.targetName,
    this.visited,
    this.total,
    this.cycleNumber,
    this.visitedIds,
  });

  Map<String, dynamic> toJson() => {
    'type': type.name,
    'id': id,
    'targetLat': targetLat,
    'targetLng': targetLng,
    'targetName': targetName,
    if (visited != null) 'visited': visited,
    if (total != null) 'total': total,
    if (cycleNumber != null) 'cycleNumber': cycleNumber,
    if (visitedIds != null) 'visitedIds': visitedIds,
  };

  factory ActiveOperation.fromJson(Map<String, dynamic> json) {
    return ActiveOperation(
      type: ActiveOperationType.values.firstWhere(
        (e) => e.name == json['type'],
        orElse: () => ActiveOperationType.patrol,
      ),
      id: json['id'] as String,
      targetLat: (json['targetLat'] as num).toDouble(),
      targetLng: (json['targetLng'] as num).toDouble(),
      targetName: json['targetName'] as String,
      visited: json['visited'] as int?,
      total: json['total'] as int?,
      cycleNumber: json['cycleNumber'] as int?,
      visitedIds: (json['visitedIds'] as List?)?.cast<String>(),
    );
  }
}

/// Singleton service that persists the currently active operation
/// (patrol, SOS, or visit) in SharedPreferences for fast restoration
/// after app restart, logout/login, or connectivity loss.
class ActiveOperationService {
  ActiveOperationService._();
  static final ActiveOperationService instance = ActiveOperationService._();

  static const _key = 'active_operation';

  ActiveOperation? _current;
  final _controller = StreamController<ActiveOperation?>.broadcast();

  ActiveOperation? get current => _current;
  Stream<ActiveOperation?> get stream => _controller.stream;

  /// Load persisted operation from SharedPreferences.
  /// Call once at startup before any UI renders.
  Future<void> load() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString(_key);
      if (raw != null) {
        _current = ActiveOperation.fromJson(
          json.decode(raw) as Map<String, dynamic>,
        );
        _controller.add(_current);
        debugPrint(
          '[ActiveOp] Loaded: ${_current!.type.name} → ${_current!.targetName}',
        );
      }
    } catch (e) {
      debugPrint('[ActiveOp] Load error: $e');
    }
  }

  /// Persist an active operation. Overwrites any previous one.
  Future<void> save(ActiveOperation op) async {
    _current = op;
    _controller.add(op);
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_key, json.encode(op.toJson()));
      debugPrint('[ActiveOp] Saved: ${op.type.name} → ${op.targetName}');
    } catch (e) {
      debugPrint('[ActiveOp] Save error: $e');
    }
  }

  /// Clear the persisted operation (operation ended/cancelled).
  Future<void> clear() async {
    _current = null;
    _controller.add(null);
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.remove(_key);
      debugPrint('[ActiveOp] Cleared');
    } catch (e) {
      debugPrint('[ActiveOp] Clear error: $e');
    }
  }
}
