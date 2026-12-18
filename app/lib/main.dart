import 'package:material_ui/material_ui.dart';

import 'ui/client_screen.dart';

/// The phone app (Android and iPhone). The Mac runs the hub and its web
/// console instead: see hub/ at the repository root.
void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const CalmCoreApp());
}

class CalmCoreApp extends StatelessWidget {
  const CalmCoreApp({super.key});

  @override
  Widget build(BuildContext context) {
    final scheme = ColorScheme.fromSeed(seedColor: const Color(0xFF2E7D8C));
    return MaterialApp(
      title: 'CalmCore',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(colorScheme: scheme, useMaterial3: true),
      darkTheme: ThemeData(
        colorScheme: ColorScheme.fromSeed(
          seedColor: const Color(0xFF2E7D8C),
          brightness: Brightness.dark,
        ),
        useMaterial3: true,
      ),
      home: const ClientScreen(),
    );
  }
}
