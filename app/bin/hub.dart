// Headless hub for testing without the Mac UI:
//   dart run bin/hub.dart
// Type a number between 0 and 1 and press Enter to set the intensity.
import 'dart:convert';
import 'dart:io';

import 'package:calmcore/core/beacon.dart';
import 'package:calmcore/core/hub_server.dart';
import 'package:calmcore/core/protocol.dart';

Future<void> main(List<String> args) async {
  final port = args.isNotEmpty ? int.parse(args.first) : kHubPort;
  final hub = HubServer(port: port, hubName: 'CalmCore headless hub');
  await hub.start();
  final beacon = BeaconSender(hubName: hub.hubName, hubPort: hub.boundPort);
  await beacon.start();

  stdout.writeln('Hub on port ${hub.boundPort}. Addresses: ${(await localIPv4Addresses()).join(', ')}');
  stdout.writeln('Type an intensity (0 to 1) and press Enter. Ctrl+C to quit.');

  var lastLine = '';
  hub.changes.listen((_) {
    final line = hub.devices
        .map((d) => '${d.name} (${d.role}) ${d.rttMs?.toStringAsFixed(1) ?? '…'} ms')
        .join(' | ');
    if (line != lastLine) {
      lastLine = line;
      stdout.writeln('[${hub.devices.length} devices] $line  intensity=${hub.intensity.toStringAsFixed(2)}');
    }
  });

  stdin.transform(utf8.decoder).transform(const LineSplitter()).listen((line) {
    final value = double.tryParse(line.trim());
    if (value != null) hub.setIntensity(value);
  });

  ProcessSignal.sigint.watch().listen((_) async {
    beacon.stop();
    await hub.dispose();
    exit(0);
  });
}
