import 'dart:io';

import 'package:material_ui/material_ui.dart';

import 'ui/client_screen.dart';
import 'ui/hub_screen.dart';

/// The Mac runs the hub (therapist console); phones run the client.
/// Run the Mac as a client for testing with:
///   flutter run -d macos --dart-define=CALMCORE_ROLE=client
const String _roleOverride = String.fromEnvironment('CALMCORE_ROLE');

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  final isHub = _roleOverride.isNotEmpty ? _roleOverride == 'hub' : Platform.isMacOS;
  runApp(CalmCoreApp(isHub: isHub));
}

class CalmCoreApp extends StatelessWidget {
  const CalmCoreApp({super.key, required this.isHub});

  final bool isHub;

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
      home: isHub ? const HubScreen() : const ClientScreen(),
    );
  }
}
