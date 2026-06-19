enum OperationPointType { visita, patrulha, sos }

enum OperationPointSubtype { assistida, posto }

enum OperationPointStatus {
  pendente,
  emDeslocamento,
  noRaio,
  checkin,
  emPermanencia,
  concluido,
  cancelado,
}

class OperationPoint {
  final String id;
  final OperationPointType tipo;
  final OperationPointSubtype subtipo;
  final double latitude;
  final double longitude;
  final String nome;
  final int prioridade;
  final int tempoMinimo;
  final OperationPointStatus status;
  final String origemEvento;
  final DateTime timestamp;

  const OperationPoint({
    required this.id,
    required this.tipo,
    required this.subtipo,
    required this.latitude,
    required this.longitude,
    required this.nome,
    required this.prioridade,
    required this.tempoMinimo,
    required this.status,
    required this.origemEvento,
    required this.timestamp,
  });

  OperationPoint copyWith({
    String? id,
    OperationPointType? tipo,
    OperationPointSubtype? subtipo,
    double? latitude,
    double? longitude,
    String? nome,
    int? prioridade,
    int? tempoMinimo,
    OperationPointStatus? status,
    String? origemEvento,
    DateTime? timestamp,
  }) {
    return OperationPoint(
      id: id ?? this.id,
      tipo: tipo ?? this.tipo,
      subtipo: subtipo ?? this.subtipo,
      latitude: latitude ?? this.latitude,
      longitude: longitude ?? this.longitude,
      nome: nome ?? this.nome,
      prioridade: prioridade ?? this.prioridade,
      tempoMinimo: tempoMinimo ?? this.tempoMinimo,
      status: status ?? this.status,
      origemEvento: origemEvento ?? this.origemEvento,
      timestamp: timestamp ?? this.timestamp,
    );
  }
}
