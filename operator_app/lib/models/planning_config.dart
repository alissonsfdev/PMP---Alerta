import 'operation_point.dart';

class PlanningConfig {
  final int raioCheckin;
  final int raioSos;
  final int tempoMinimoPadrao;
  final Map<String, int> tempoPorTipo;
  final Map<String, int> prioridadePorTipo;
  final bool autoStartPatrulha;
  final int atualizacaoLocalizacaoIntervalo;
  final double toleranciaGps;

  const PlanningConfig({
    required this.raioCheckin,
    required this.raioSos,
    required this.tempoMinimoPadrao,
    required this.tempoPorTipo,
    required this.prioridadePorTipo,
    required this.autoStartPatrulha,
    required this.atualizacaoLocalizacaoIntervalo,
    required this.toleranciaGps,
  });

  factory PlanningConfig.fromJson(Map<String, dynamic> json) {
    final dynamicTempo = json['tempo_por_tipo'];
    final dynamicPrioridade = json['prioridade_por_tipo'];
    final tempoPorTipo = <String, int>{};
    final prioridadePorTipo = <String, int>{};

    if (dynamicTempo is Map) {
      for (final entry in dynamicTempo.entries) {
        final v = entry.value;
        if (v is num) {
          tempoPorTipo[entry.key.toString()] = v.toInt();
        }
      }
    }

    if (dynamicPrioridade is Map) {
      for (final entry in dynamicPrioridade.entries) {
        final v = entry.value;
        if (v is num) {
          prioridadePorTipo[entry.key.toString()] = v.toInt();
        }
      }
    }

    final fallbackTempo = (json['tempo_permanencia_baixo_s'] as num?)?.toInt();
    final fallbackRaioCheckin =
        (json['raio_checkin_patrulha_m'] as num?)?.toInt();

    return PlanningConfig(
      raioCheckin: (json['raio_checkin'] as num?)?.toInt() ??
          fallbackRaioCheckin ??
          30,
      raioSos:
          (json['raio_sos'] as num?)?.toInt() ??
          (json['raio_sos_m'] as num?)?.toInt() ??
          100,
      tempoMinimoPadrao:
          (json['tempo_minimo_padrao'] as num?)?.toInt() ??
          fallbackTempo ??
          60,
      tempoPorTipo: tempoPorTipo,
      prioridadePorTipo: prioridadePorTipo,
      autoStartPatrulha: json['auto_start_patrulha'] as bool? ?? false,
      atualizacaoLocalizacaoIntervalo:
          (json['atualizacao_localizacao_intervalo'] as num?)?.toInt() ?? 3000,
      toleranciaGps: (json['tolerancia_gps'] as num?)?.toDouble() ?? 1.5,
    );
  }

  int tempoMinimoPara(OperationPointType tipo, OperationPointSubtype subtipo) {
    final tipoKey = '${tipo.name}:${subtipo.name}';
    return tempoPorTipo[tipoKey] ?? tempoMinimoPadrao;
  }

  int prioridadePara(OperationPointType tipo, OperationPointSubtype subtipo) {
    final tipoKey = '${tipo.name}:${subtipo.name}';
    return prioridadePorTipo[tipoKey] ?? (tipo == OperationPointType.sos ? 100 : 10);
  }
}
