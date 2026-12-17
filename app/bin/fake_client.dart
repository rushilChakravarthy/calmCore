// Pretend to be a device, to test the Mac hub without a headset or phone:
//   dart run bin/fake_client.dart                 (find the hub by beacon)
//   dart run bin/fake_client.dart 192.168.1.20    (connect to this address)
import 'dart:io';

import 'package:calmcore/core/beacon.dart';
import 'package:calmcore/core/hub_client.dart';
import 'package:calmcore/core/protocol.dart';

Future<void> main(List<String> args) async {
  final client = HubClient(
    name: 'Fake device (${Platform.localHostname})',
    role: Role.tool,
    platform: Platform.operatingSystem,
  );
  var last = '';
  client.changes.listen((_) {
    final line = '${client.status.name} ${client.target ?? ''} '
        'intensity=${client.intensity.toStringAsFixed(2)} '
        'rtt=${client.rttMs?.toStringAsFixed(1) ?? '…'} ms';
    if (line != last) {
      last = line;
      stdout.writeln(line);
    }
  });

  if (args.isNotEmpty) {
    final address = HubAddress.parse(args.first);
    if (address == null) {
      stderr.writeln('Could not read address "${args.first}"');
      exit(64);
    }
    client.connectTo(address);
  } else {
    stdout.writeln('Listening for the hub beacon on UDP $kBeaconPort…');
    final listener = BeaconListener();
    await listener.start();
    listener.found.listen(client.connectTo);
  }
}
