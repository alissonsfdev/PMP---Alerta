import '../models/operation_point.dart';

class PriorityQueue {
  final List<OperationPoint> _items = [];

  List<OperationPoint> get items => List.unmodifiable(_items);

  void add(OperationPoint point) {
    final idx = _items.indexWhere((p) => p.id == point.id);
    if (idx >= 0) {
      _items[idx] = point;
    } else {
      _items.add(point);
    }
    _items.sort(_compare);
  }

  OperationPoint? pop() {
    if (_items.isEmpty) return null;
    return _items.removeAt(0);
  }

  void clear() {
    _items.clear();
  }

  bool get isEmpty => _items.isEmpty;

  static int _compare(OperationPoint a, OperationPoint b) {
    if (a.prioridade != b.prioridade) {
      return b.prioridade.compareTo(a.prioridade);
    }
    return a.timestamp.compareTo(b.timestamp);
  }
}
