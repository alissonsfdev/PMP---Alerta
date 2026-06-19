import 'package:flutter/material.dart';
import '../models/operador.dart';

class OperatorMarkerWidget extends StatelessWidget {
  final Operador operador;

  const OperatorMarkerWidget({super.key, required this.operador});

  @override
  Widget build(BuildContext context) {
    final isPaused = operador.status == 'pausado';
    final color = isPaused ? Colors.red : Colors.blue;
    final speedKmh = (operador.velocidade ?? 0);

    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        // Name label
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 1),
          decoration: BoxDecoration(
            color: Colors.black87,
            borderRadius: BorderRadius.circular(3),
          ),
          child: Text(
            operador.nome.length > 12
                ? '${operador.nome.substring(0, 12)}...'
                : operador.nome,
            style: const TextStyle(
              color: Colors.white,
              fontSize: 9,
              fontWeight: FontWeight.bold,
            ),
          ),
        ),
        const SizedBox(height: 2),
        // Car icon with rotation (bearing)
        Transform.rotate(
          angle: (operador.direcao ?? 0) * 3.14159 / 180,
          child: Container(
            width: 36,
            height: 36,
            decoration: BoxDecoration(
              color: color,
              shape: BoxShape.circle,
              border: Border.all(color: Colors.white, width: 2),
              boxShadow: [
                BoxShadow(
                  color: color.withValues(alpha: 0.4),
                  blurRadius: 6,
                ),
              ],
            ),
            child: const Center(
              child: Text('🚔', style: TextStyle(fontSize: 18)),
            ),
          ),
        ),
        // Speed (if moving)
        if (speedKmh > 5)
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 3, vertical: 1),
            decoration: BoxDecoration(
              color: Colors.black54,
              borderRadius: BorderRadius.circular(3),
            ),
            child: Text(
              '${speedKmh.toInt()} km/h',
              style: const TextStyle(color: Colors.white, fontSize: 8),
            ),
          ),
      ],
    );
  }
}
