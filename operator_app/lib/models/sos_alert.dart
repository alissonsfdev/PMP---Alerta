enum SosStatus {
  ativo,
  confirmado,
  emDeslocamento,
  noLocal,
  finalizado,
  cancelado,
}

class SosAlert {
  final String id;
  final String assistidaId;
  final String cidadeId;
  final double? latitudeInicial;
  final double? longitudeInicial;
  final double? latitudeAtual;
  final double? longitudeAtual;
  final bool foraResidencia;
  final SosStatus status;
  final String? adminResponsavelId;
  final DateTime? confirmadoEm;
  final DateTime? emDeslocamentoEm;
  final DateTime? chegouLocalEm;
  final DateTime? finalizadoEm;
  final String? relatorio;
  final DateTime createdAt;

  // Joined data
  final String? assistidaNome;
  final String? assistidaTelefone;
  final String? adminResponsavelNome;
  final double? assistidaLatitude;
  final double? assistidaLongitude;

  // Posto fixo SOS support
  final bool isPostoSos;
  final String? postoFixoId;
  final String? postoNome;

  SosAlert({
    required this.id,
    required this.assistidaId,
    required this.cidadeId,
    this.latitudeInicial,
    this.longitudeInicial,
    this.latitudeAtual,
    this.longitudeAtual,
    this.foraResidencia = false,
    required this.status,
    this.adminResponsavelId,
    this.confirmadoEm,
    this.emDeslocamentoEm,
    this.chegouLocalEm,
    this.finalizadoEm,
    this.relatorio,
    required this.createdAt,
    this.assistidaNome,
    this.assistidaTelefone,
    this.adminResponsavelNome,
    this.assistidaLatitude,
    this.assistidaLongitude,
    this.isPostoSos = false,
    this.postoFixoId,
    this.postoNome,
  });

  /// The table name for this alert type.
  String get tableName => isPostoSos ? 'alertas_sos_postos' : 'alertas_sos';

  /// Display name for voice / UI.
  String get displayName => isPostoSos
      ? (postoNome ?? 'Posto Fixo')
      : (assistidaNome ?? 'Assistida');

  factory SosAlert.fromJson(Map<String, dynamic> json) {
    return SosAlert(
      id: json['id'] as String,
      assistidaId: json['assistida_id'] as String,
      cidadeId: json['cidade_id'] as String,
      latitudeInicial: _toDouble(json['latitude_inicial']),
      longitudeInicial: _toDouble(json['longitude_inicial']),
      latitudeAtual: _toDouble(json['latitude_atual']),
      longitudeAtual: _toDouble(json['longitude_atual']),
      foraResidencia: json['fora_residencia'] as bool? ?? false,
      status: _parseStatus(json['status'] as String?),
      adminResponsavelId: json['admin_responsavel_id'] as String?,
      confirmadoEm: json['confirmado_em'] != null
          ? DateTime.tryParse(json['confirmado_em'] as String)
          : null,
      emDeslocamentoEm: json['em_deslocamento_em'] != null
          ? DateTime.tryParse(json['em_deslocamento_em'] as String)
          : null,
      chegouLocalEm: json['chegou_local_em'] != null
          ? DateTime.tryParse(json['chegou_local_em'] as String)
          : null,
      finalizadoEm: json['finalizado_em'] != null
          ? DateTime.tryParse(json['finalizado_em'] as String)
          : null,
      relatorio: json['relatorio'] as String?,
      createdAt:
          DateTime.tryParse(json['created_at'] as String? ?? '') ??
          DateTime.now(),
      assistidaNome: _extractAssistidaNome(json),
      assistidaTelefone: _extractAssistidaTelefone(json),
      adminResponsavelNome: _extractAdminResponsavelNome(json),
      assistidaLatitude: _extractAssistidaLatitude(json),
      assistidaLongitude: _extractAssistidaLongitude(json),
    );
  }

  static String? _extractAssistidaNome(Map<String, dynamic> json) {
    final assistida = json['assistida'];
    if (assistida is Map<String, dynamic>) {
      return assistida['nome_completo'] as String?;
    }
    if (assistida is List && assistida.isNotEmpty) {
      final first = assistida.first;
      if (first is Map<String, dynamic>) {
        return first['nome_completo'] as String?;
      }
      if (first is Map) {
        return first['nome_completo'] as String?;
      }
    }
    return json['assistida_nome'] as String?;
  }

  static String? _extractAssistidaTelefone(Map<String, dynamic> json) {
    final assistida = json['assistida'];
    if (assistida is Map<String, dynamic>) {
      return assistida['telefone'] as String?;
    }
    if (assistida is List && assistida.isNotEmpty) {
      final first = assistida.first;
      if (first is Map<String, dynamic>) {
        return first['telefone'] as String?;
      }
      if (first is Map) {
        return first['telefone'] as String?;
      }
    }
    return json['assistida_telefone'] as String?;
  }

  static String? _extractAdminResponsavelNome(Map<String, dynamic> json) {
    final admin = json['admin_responsavel'];
    if (admin is Map<String, dynamic>) {
      return admin['nome'] as String?;
    }
    if (admin is List && admin.isNotEmpty) {
      final first = admin.first;
      if (first is Map<String, dynamic>) {
        return first['nome'] as String?;
      }
      if (first is Map) {
        return first['nome'] as String?;
      }
    }
    return json['admin_responsavel_nome'] as String?;
  }

  static double? _extractAssistidaLatitude(Map<String, dynamic> json) {
    final assistida = json['assistida'];
    if (assistida is Map<String, dynamic>) {
      return _toDouble(assistida['temp_latitude']) ??
          _toDouble(assistida['latitude_residencia']);
    }
    if (assistida is List && assistida.isNotEmpty) {
      final first = assistida.first;
      if (first is Map) {
        return _toDouble(first['temp_latitude']) ??
            _toDouble(first['latitude_residencia']);
      }
    }
    return null;
  }

  static double? _extractAssistidaLongitude(Map<String, dynamic> json) {
    final assistida = json['assistida'];
    if (assistida is Map<String, dynamic>) {
      return _toDouble(assistida['temp_longitude']) ??
          _toDouble(assistida['longitude_residencia']);
    }
    if (assistida is List && assistida.isNotEmpty) {
      final first = assistida.first;
      if (first is Map) {
        return _toDouble(first['temp_longitude']) ??
            _toDouble(first['longitude_residencia']);
      }
    }
    return null;
  }

  static double? _toDouble(dynamic value) {
    if (value == null) return null;
    if (value is num) return value.toDouble();
    return double.tryParse(value.toString());
  }

  /// Public version for external callers (e.g. SosFlowService).
  static double? toDoubleStatic(dynamic value) => _toDouble(value);

  static SosStatus _parseStatus(String? s) {
    switch (s) {
      case 'ativo':
        return SosStatus.ativo;
      case 'confirmado':
        return SosStatus.confirmado;
      case 'em_deslocamento':
        return SosStatus.emDeslocamento;
      case 'no_local':
        return SosStatus.noLocal;
      case 'finalizado':
        return SosStatus.finalizado;
      case 'cancelado':
        return SosStatus.cancelado;
      default:
        return SosStatus.ativo;
    }
  }

  /// Create a SosAlert from alertas_sos_postos JSON + posto location.
  factory SosAlert.fromPostoJson(Map<String, dynamic> json, {
    double? postoLat,
    double? postoLng,
    String? postoNome,
  }) {
    final nome = postoNome ?? _extractPostoNome(json);
    return SosAlert(
      id: json['id'] as String,
      assistidaId: json['posto_fixo_id'] as String,
      cidadeId: json['cidade_id'] as String,
      latitudeInicial: postoLat,
      longitudeInicial: postoLng,
      latitudeAtual: postoLat,
      longitudeAtual: postoLng,
      foraResidencia: false,
      status: _parseStatus(json['status'] as String?),
      adminResponsavelId: json['admin_responsavel_id'] as String?,
      confirmadoEm: json['confirmado_em'] != null
          ? DateTime.tryParse(json['confirmado_em'] as String)
          : null,
      emDeslocamentoEm: json['em_deslocamento_em'] != null
          ? DateTime.tryParse(json['em_deslocamento_em'] as String)
          : null,
      chegouLocalEm: json['chegou_local_em'] != null
          ? DateTime.tryParse(json['chegou_local_em'] as String)
          : null,
      finalizadoEm: json['finalizado_em'] != null
          ? DateTime.tryParse(json['finalizado_em'] as String)
          : null,
      relatorio: json['relatorio'] as String?,
      createdAt:
          DateTime.tryParse(json['created_at'] as String? ?? '') ??
          DateTime.now(),
      assistidaNome: nome,
      assistidaTelefone: null,
      adminResponsavelNome: _extractAdminResponsavelNome(json),
      assistidaLatitude: postoLat,
      assistidaLongitude: postoLng,
      isPostoSos: true,
      postoFixoId: json['posto_fixo_id'] as String,
      postoNome: nome,
    );
  }

  static String? _extractPostoNome(Map<String, dynamic> json) {
    final posto = json['posto_fixo'];
    if (posto is Map<String, dynamic>) return posto['nome'] as String?;
    if (posto is List && posto.isNotEmpty) {
      final first = posto.first;
      if (first is Map) return first['nome'] as String?;
    }
    return null;
  }

  SosAlert copyWith({
    SosStatus? status,
    String? adminResponsavelId,
    String? adminResponsavelNome,
    DateTime? confirmadoEm,
    DateTime? emDeslocamentoEm,
    DateTime? chegouLocalEm,
    DateTime? finalizadoEm,
    String? relatorio,
  }) {
    return SosAlert(
      id: id,
      assistidaId: assistidaId,
      cidadeId: cidadeId,
      latitudeInicial: latitudeInicial,
      longitudeInicial: longitudeInicial,
      latitudeAtual: latitudeAtual,
      longitudeAtual: longitudeAtual,
      foraResidencia: foraResidencia,
      status: status ?? this.status,
      adminResponsavelId: adminResponsavelId ?? this.adminResponsavelId,
      confirmadoEm: confirmadoEm ?? this.confirmadoEm,
      emDeslocamentoEm: emDeslocamentoEm ?? this.emDeslocamentoEm,
      chegouLocalEm: chegouLocalEm ?? this.chegouLocalEm,
      finalizadoEm: finalizadoEm ?? this.finalizadoEm,
      relatorio: relatorio ?? this.relatorio,
      createdAt: createdAt,
      assistidaNome: assistidaNome,
      assistidaTelefone: assistidaTelefone,
      adminResponsavelNome: adminResponsavelNome ?? this.adminResponsavelNome,
      assistidaLatitude: assistidaLatitude,
      assistidaLongitude: assistidaLongitude,
      isPostoSos: isPostoSos,
      postoFixoId: postoFixoId,
      postoNome: postoNome,
    );
  }

  bool get isActive =>
      status == SosStatus.ativo ||
      status == SosStatus.confirmado ||
      status == SosStatus.emDeslocamento ||
      status == SosStatus.noLocal;

  double? get effectiveLatitude => latitudeAtual ?? latitudeInicial;
  double? get effectiveLongitude => longitudeAtual ?? longitudeInicial;
}
