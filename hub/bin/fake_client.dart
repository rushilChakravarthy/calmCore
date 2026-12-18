// Pretend to be a device, to test the hub without a headset or phone:
//   dart run bin/fake_client.dart                 (this Mac)
//   dart run bin/fake_client.dart 192.168.1.20    (another computer)
import 'dart:io';

import 'package:calmcore_hub/calmcore_hub.dart';

Future<void> main(List<String> args) async {
  final client = HubClient(
    name: 'Fake device (${Platform.localHostname})',
    role: Role.tool,
    platform: Platform.operatingSystem,
  );
  var last = '';
  client.changes.listen((_) {
    final line =
        '${client.status.name} ${client.target ?? ''} '
        'intensity=${client.intensity.toStringAsFixed(2)} '
        'rtt=${client.rttMs?.toStringAsFixed(1) ?? '…'} ms';
    if (line != last) {
      last = line;
      stdout.writeln(line);
    }
  });

  final text = args.isNotEmpty ? args.first : '127.0.0.1';
  final address = HubAddress.parse(text);
  if (address == null) {
    stderr.writeln('Could not read address "$text"');
    exit(64);
  }
  client.connectTo(address);
}
