/// CalmCore networking: protocol, hub server, device client and discovery.
/// Plain Dart (dart:io), so the hub runs with `dart run` and the Flutter
/// phone app reuses the same code.
library;

export 'src/beacon.dart';
export 'src/bonjour.dart';
export 'src/hub_client.dart';
export 'src/hub_server.dart';
export 'src/protocol.dart';
