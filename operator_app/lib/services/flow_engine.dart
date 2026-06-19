import 'dart:async';
import '../models/operation_point.dart';
import 'priority_queue.dart';

class FlowEngineState {
  final OperationPoint? currentPoint;
  final List<OperationPoint> queue;

  const FlowEngineState({this.currentPoint, this.queue = const []});
}

class FlowEngine {
  FlowEngine._();

  static final FlowEngine instance = FlowEngine._();

  final PriorityQueue _queue = PriorityQueue();
  final _stateCtrl = StreamController<FlowEngineState>.broadcast();

  OperationPoint? _current;
  OperationPointSubtype? _patrolFilter;

  Stream<FlowEngineState> get stream => _stateCtrl.stream;

  FlowEngineState get state =>
      FlowEngineState(currentPoint: _current, queue: _queue.items);

  void setPatrolFilter(OperationPointSubtype? filter) {
    _patrolFilter = filter;
  }

  void enqueue(OperationPoint point) {
    if (point.tipo == OperationPointType.patrulha &&
        _patrolFilter != null &&
        point.subtipo != _patrolFilter) {
      return;
    }
    _queue.add(point);
    _emit();
  }

  OperationPoint? selectNext() {
    _current = _queue.pop();
    _emit();
    return _current;
  }

  void markCurrentCompleted() {
    _current = _current?.copyWith(status: OperationPointStatus.concluido);
    _emit();
    _current = null;
    _emit();
  }

  void interruptWithSos(OperationPoint point) {
    _queue.add(point);
    _current = _queue.pop();
    _emit();
  }

  void clear() {
    _queue.clear();
    _current = null;
    _emit();
  }

  void _emit() {
    _stateCtrl.add(
      FlowEngineState(currentPoint: _current, queue: _queue.items),
    );
  }
}
