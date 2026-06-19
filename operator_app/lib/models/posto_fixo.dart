class PostoFixo {
  final String id;
  final String nome;
  final String tipo;
  final double latitude;
  final double longitude;

  const PostoFixo({
    required this.id,
    required this.nome,
    required this.tipo,
    required this.latitude,
    required this.longitude,
  });

  factory PostoFixo.fromJson(Map<String, dynamic> json) {
    final nomeRaw =
        (json['nome'] as String?) ??
        (json['nome_posto'] as String?) ??
        (json['descricao'] as String?);
    final nomeLimpo = nomeRaw?.trim();

    return PostoFixo(
      id: json['id'] as String,
      nome: (nomeLimpo == null || nomeLimpo.isEmpty)
          ? 'Posto Fixo'
          : nomeLimpo,
      tipo: json['tipo'] as String? ?? 'predio_publico',
      latitude: (json['latitude'] as num?)?.toDouble() ?? 0,
      longitude: (json['longitude'] as num?)?.toDouble() ?? 0,
    );
  }

  bool get hasLocation => latitude != 0 && longitude != 0;
}
