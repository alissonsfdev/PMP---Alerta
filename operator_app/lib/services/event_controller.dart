import '../models/operation_point.dart';
import '../models/sos_alert.dart';
import 'flow_engine.dart';
import 'planning_controller.dart';

class EventController {
  EventController._();

  static final EventController instance = EventController._();

  final FlowEngine _engine = FlowEngine.instance;

  void onPatrolPoint(OperationPoint point) {
    _engine.enqueue(point);
  }

  void onVisitPoint(OperationPoint point) {
    _engine.enqueue(point);
  }

  void onSos(SosAlert alert) {
    final lat = alert.effectiveLatitude;
    final lng = alert.effectiveLongitude;
    if (lat == null || lng == null) return;
    final planning = PlanningController.instance.current;
    final point = OperationPoint(
      id: 'sos:${alert.id}',
      tipo: OperationPointType.sos,
      subtipo: OperationPointSubtype.assistida,
      latitude: lat,
      longitude: lng,
      nome: alert.assistidaNome ?? 'SOS',
      prioridade: planning.prioridadePara(
        OperationPointType.sos,
        OperationPointSubtype.assistida,
      ),
      tempoMinimo: planning.tempoMinimoPara(
        OperationPointType.sos,
        OperationPointSubtype.assistida,
      ),
      status: OperationPointStatus.emDeslocamento,
      origemEvento: 'realtime_sos',
      timestamp: DateTime.now(),
    );
    _engine.interruptWithSos(point);
  }
}
