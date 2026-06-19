import 'package:flutter/material.dart';
import 'dart:math' as math;
import '../models/assistida.dart';

class AssistidaMarkerWidget extends StatelessWidget {
  final Assistida assistida;
  final bool isSos;
  final bool isSelected;

  const AssistidaMarkerWidget({
    super.key,
    required this.assistida,
    this.isSos = false,
    this.isSelected = false,
  });

  @override
  Widget build(BuildContext context) {
    final color = _markerColor;

    return AnimatedContainer(
      duration: const Duration(milliseconds: 300),
      width: isSelected ? 46 : 38,
      height: isSelected ? 46 : 38,
      decoration: BoxDecoration(
        color: color,
        shape: BoxShape.circle,
        border: Border.all(
          color: isSelected ? Colors.yellow : Colors.white,
          width: isSelected ? 3 : 2,
        ),
        boxShadow: [
          if (isSos)
            BoxShadow(
              color: Colors.red.withValues(alpha: 0.6),
              blurRadius: 12,
              spreadRadius: 4,
            )
          else
            BoxShadow(
              color: color.withValues(alpha: 0.3),
              blurRadius: 6,
              spreadRadius: 1,
            ),
        ],
      ),
      child: Stack(
        alignment: Alignment.center,
        children: [
          CustomPaint(
            size: const Size(34, 34),
            painter: _AssistidaFlowerPainter(background: color),
          ),
          if (isSos) const Icon(Icons.warning, color: Colors.white, size: 14),
        ],
      ),
    );
  }

  Color get _markerColor {
    if (isSos) return Colors.red;
    if (isSelected) return Colors.amber;

    // Temp location = cyan
    if (assistida.tempLatitude != null &&
        assistida.tempLocationUntil != null &&
        DateTime.now().isBefore(assistida.tempLocationUntil!)) {
      return Colors.cyan;
    }

    return switch (assistida.medidaStatus) {
      MedidaStatus.valida => const Color(0xFF40C057),
      MedidaStatus.vencida => Colors.grey,
      MedidaStatus.indeterminada => const Color(0xFF7950F2),
    };
  }
}

class _AssistidaFlowerPainter extends CustomPainter {
  final Color background;

  const _AssistidaFlowerPainter({required this.background});

  @override
  void paint(Canvas canvas, Size size) {
    final c = Offset(size.width / 2, size.height / 2);
    final bgPaint = Paint()..color = background;
    canvas.drawCircle(c, size.width * 0.46, bgPaint);

    const petals = 14;
    for (var i = 0; i < petals; i++) {
      final angle = (2 * math.pi * i) / petals;
      final x = c.dx + math.cos(angle) * (size.width * 0.24);
      final y = c.dy + math.sin(angle) * (size.height * 0.24);
      canvas.save();
      canvas.translate(x, y);
      canvas.rotate(angle);
      final petal = RRect.fromRectAndRadius(
        Rect.fromCenter(
          center: const Offset(0, 0),
          width: size.width * 0.18,
          height: size.height * 0.30,
        ),
        Radius.circular(size.width * 0.08),
      );
      canvas.drawRRect(
        petal,
        Paint()
          ..color = i.isEven
              ? const Color(0xFFFACC15)
              : const Color(0xFFF97316),
      );
      canvas.restore();
    }

    canvas.drawCircle(
      c,
      size.width * 0.16,
      Paint()..color = const Color(0xFF7C2D12),
    );
    canvas.drawCircle(
      c,
      size.width * 0.11,
      Paint()..color = const Color(0xFF92400E),
    );
  }

  @override
  bool shouldRepaint(covariant _AssistidaFlowerPainter oldDelegate) {
    return oldDelegate.background != background;
  }
}
