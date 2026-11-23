import 'dart:math' as math;

import 'package:flutter/material.dart';

/// Navy hexagonal backdrop used by the welcome and sign-in surfaces.
///
/// The grid is painted rather than exported as a bitmap so it stays crisp on
/// every screen density and the accent hexes can follow the layout.
class HexagonBackdrop extends StatelessWidget {
  const HexagonBackdrop({
    super.key,
    this.radius = 26,
    this.showAccents = true,
    this.start = const Color(0xFF10164A),
    this.end = const Color(0xFF2B3584),
    this.accent = const Color(0xFFF5A800),
  });

  final double radius;
  final bool showAccents;
  final Color start;
  final Color end;
  final Color accent;

  @override
  Widget build(BuildContext context) {
    return DecoratedBox(
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: <Color>[start, end],
        ),
      ),
      child: CustomPaint(
        painter: _HexagonPainter(
          radius: radius,
          showAccents: showAccents,
          accent: accent,
        ),
        child: const SizedBox.expand(),
      ),
    );
  }
}

class _HexagonPainter extends CustomPainter {
  _HexagonPainter({
    required this.radius,
    required this.showAccents,
    required this.accent,
  });

  final double radius;
  final bool showAccents;
  final Color accent;

  @override
  void paint(Canvas canvas, Size size) {
    final stroke = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1
      ..color = Colors.white.withValues(alpha: 0.055);

    final horizontal = math.sqrt(3) * radius;
    final vertical = 1.5 * radius;
    var row = 0;
    for (double y = -radius; y < size.height + radius; y += vertical) {
      final offset = row.isEven ? 0.0 : horizontal / 2;
      for (double x = -horizontal;
          x < size.width + horizontal;
          x += horizontal) {
        canvas.drawPath(_hexagon(Offset(x + offset, y), radius), stroke);
      }
      row += 1;
    }

    if (!showAccents) return;

    void fill(double dx, double dy, double r, Color color) {
      final paint = Paint()..color = color;
      canvas.drawPath(
          _hexagon(Offset(size.width * dx, size.height * dy), r), paint);
    }

    fill(0.09, 0.10, radius * 0.7, accent);
    fill(0.94, 0.29, radius * 0.5, const Color(0xFF5464D8));
    fill(0.84, 0.67, radius * 0.45, const Color(0xFF3D49B8));
  }

  Path _hexagon(Offset center, double r) {
    final path = Path();
    for (var i = 0; i < 6; i += 1) {
      final angle = (math.pi / 3) * i - math.pi / 6;
      final point = Offset(
        center.dx + r * math.cos(angle),
        center.dy + r * math.sin(angle),
      );
      if (i == 0) {
        path.moveTo(point.dx, point.dy);
      } else {
        path.lineTo(point.dx, point.dy);
      }
    }
    return path..close();
  }

  @override
  bool shouldRepaint(_HexagonPainter oldDelegate) =>
      oldDelegate.radius != radius ||
      oldDelegate.showAccents != showAccents ||
      oldDelegate.accent != accent;
}
