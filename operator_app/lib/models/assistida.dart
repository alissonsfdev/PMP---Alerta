enum MedidaStatus { valida, vencida, indeterminada }

class Assistida {
  final String id;
  final String? usuarioId;
  final String cidadeId;
  final String nomeCompleto;
  final String? cpf;
  final String? telefone;
  final String? email;
  final String? fotoUrl;
  final String? endereco;
  final double? latitudeResidencia;
  final double? longitudeResidencia;
  final DateTime? medidaInicio;
  final DateTime? medidaFim;
  final bool medidaIndeterminada;
  final String? observacoes;
  final bool ativa;
  final double? tempLatitude;
  final double? tempLongitude;
  final DateTime? tempLocationUntil;

  Assistida({
    required this.id,
    this.usuarioId,
    required this.cidadeId,
    required this.nomeCompleto,
    this.cpf,
    this.telefone,
    this.email,
    this.fotoUrl,
    this.endereco,
    this.latitudeResidencia,
    this.longitudeResidencia,
    this.medidaInicio,
    this.medidaFim,
    this.medidaIndeterminada = false,
    this.observacoes,
    this.ativa = true,
    this.tempLatitude,
    this.tempLongitude,
    this.tempLocationUntil,
  });

  factory Assistida.fromJson(Map<String, dynamic> json) {
    final usuarioRaw = json['usuario'];
    String? email;
    if (json['email'] is String) {
      email = json['email'] as String;
    } else if (usuarioRaw is Map && usuarioRaw['email'] is String) {
      email = usuarioRaw['email'] as String;
    } else if (usuarioRaw is List && usuarioRaw.isNotEmpty) {
      final first = usuarioRaw.first;
      if (first is Map && first['email'] is String) {
        email = first['email'] as String;
      }
    }

    return Assistida(
      id: json['id'] as String,
      usuarioId: json['usuario_id'] as String?,
      cidadeId: json['cidade_id'] as String,
      nomeCompleto: json['nome_completo'] as String,
      cpf: json['cpf'] as String?,
      telefone: json['telefone'] as String?,
      email: email,
      fotoUrl: json['foto_url'] as String?,
      endereco: json['endereco'] as String?,
      latitudeResidencia: (json['latitude_residencia'] as num?)?.toDouble(),
      longitudeResidencia: (json['longitude_residencia'] as num?)?.toDouble(),
      medidaInicio: json['medida_inicio'] != null
          ? DateTime.tryParse(json['medida_inicio'] as String)
          : null,
      medidaFim: json['medida_fim'] != null
          ? DateTime.tryParse(json['medida_fim'] as String)
          : null,
      medidaIndeterminada: json['medida_indeterminada'] as bool? ?? false,
      observacoes: json['observacoes'] as String?,
      ativa: json['ativa'] as bool? ?? true,
      tempLatitude: (json['temp_latitude'] as num?)?.toDouble(),
      tempLongitude: (json['temp_longitude'] as num?)?.toDouble(),
      tempLocationUntil: json['temp_location_until'] != null
          ? DateTime.tryParse(json['temp_location_until'] as String)
          : null,
    );
  }

  /// Returns the effective latitude (temp if still valid, otherwise residence)
  double? get effectiveLatitude {
    if (tempLatitude != null &&
        tempLocationUntil != null &&
        DateTime.now().isBefore(tempLocationUntil!)) {
      return tempLatitude;
    }
    return latitudeResidencia;
  }

  double? get effectiveLongitude {
    if (tempLongitude != null &&
        tempLocationUntil != null &&
        DateTime.now().isBefore(tempLocationUntil!)) {
      return tempLongitude;
    }
    return longitudeResidencia;
  }

  MedidaStatus get medidaStatus {
    if (medidaIndeterminada) return MedidaStatus.indeterminada;
    if (medidaFim == null) return MedidaStatus.indeterminada;
    return DateTime.now().isBefore(medidaFim!)
        ? MedidaStatus.valida
        : MedidaStatus.vencida;
  }

  bool get hasLocation =>
      effectiveLatitude != null && effectiveLongitude != null;
}
