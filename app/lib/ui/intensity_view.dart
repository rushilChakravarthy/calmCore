import 'package:material_ui/material_ui.dart';

/// A square that grows and warms up with intensity, the same as the cube on
/// the Quest. Handy for checking a phone gets the value too.
class IntensityView extends StatelessWidget {
  const IntensityView({super.key, required this.value, this.size = 160});

  final double value;
  final double size;

  @override
  Widget build(BuildContext context) {
    final color = Color.lerp(const Color(0xFF4FB3BF), const Color(0xFFE5734A), value)!;
    final side = size * (0.4 + 0.6 * value);
    return SizedBox(
      width: size,
      height: size,
      child: Center(
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 120),
          width: side,
          height: side,
          decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(12)),
        ),
      ),
    );
  }
}
