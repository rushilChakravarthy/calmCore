// End-to-end tests of the hub and client over real sockets on localhost.
import 'dart:async';
import 'dart:io';

import 'package:calmcore/core/beacon.dart';
import 'package:calmcore/core/hub_client.dart';
import 'package:calmcore/core/hub_server.dart';
import 'package:calmcore/core/protocol.dart';
import 'package:flutter_test/flutter_test.dart';

Future<void> waitFor(bool Function() condition, {Duration timeout = const Duration(seconds: 5)}) async {
  final deadline = DateTime.now().add(timeout);
  while (!condition()) {
    if (DateTime.now().isAfter(deadline)) throw TimeoutException('condition not met');
    await Future<void>.delayed(const Duration(milliseconds: 20));
  }
}

void main() {
  late HubServer hub;
  final clients = <HubClient>[];

  HubClient makeClient(String name, String role) {
    final c = HubClient(
      name: name,
      role: role,
      platform: 'test',
      retryDelay: const Duration(milliseconds: 200),
    );
    clients.add(c);
    return c;
  }

  setUp(() async {
    hub = HubServer(port: 0, pingEvery: const Duration(milliseconds: 300));
    await hub.start();
  });

  tearDown(() async {
    for (final c in clients) {
      await c.dispose();
    }
    clients.clear();
    await hub.dispose();
  });

  test('protocol round-trips and rejects junk', () {
    final m = Message(MsgType.intensitySet, 'hub', payload: {'value': 0.5}, ts: 42);
    final back = Message.tryDecode(m.encode())!;
    expect(back.type, MsgType.intensitySet);
    expect(back.ts, 42);
    expect(back.payload['value'], 0.5);
    expect(Message.tryDecode('not json'), isNull);
    expect(Message.tryDecode('[1,2]'), isNull);
    expect(HubAddress.parse('192.168.1.20'), const HubAddress('192.168.1.20', kHubPort));
    expect(HubAddress.parse('ws://10.0.0.5:9000/ws'), const HubAddress('10.0.0.5', 9000));
    expect(HubAddress.parse('  '), isNull);
  });

  test('three devices connect, get pinged and receive intensity', () async {
    final address = HubAddress('127.0.0.1', hub.boundPort);
    final quest = makeClient('Quest 3', Role.quest)..connectTo(address);
    final android = makeClient('Android phone', Role.phone)..connectTo(address);
    final iphone = makeClient('iPhone', Role.phone)..connectTo(address);

    await waitFor(() => hub.devices.length == 3);
    expect(hub.devices.map((d) => d.name), containsAll(['Quest 3', 'Android phone', 'iPhone']));
    await waitFor(() => clients.every((c) => c.status == ClientStatus.connected));

    // Automatic pings fill in RTT on the hub and are echoed back to clients.
    await waitFor(() => hub.devices.every((d) => d.rttMs != null));
    await waitFor(() => clients.every((c) => c.rttMs != null));
    for (final d in hub.devices) {
      expect(d.rttMs, lessThan(50), reason: '${d.name} RTT on localhost');
    }

    hub.setIntensity(0.73);
    await waitFor(() => clients.every((c) => (c.intensity - 0.73).abs() < 1e-9));
    hub.setIntensity(4); // clamped
    await waitFor(() => quest.intensity == 1.0);
    expect(android.intensity, 1.0);
    expect(iphone.intensity, 1.0);
  });

  test('a late joiner gets the current intensity in welcome', () async {
    hub.setIntensity(0.4);
    final late = makeClient('Late phone', Role.phone)
      ..connectTo(HubAddress('127.0.0.1', hub.boundPort));
    await waitFor(() => late.status == ClientStatus.connected);
    expect(late.intensity, 0.4);
  });

  test('device leaves the list when it disconnects', () async {
    final c = makeClient('Phone', Role.phone)..connectTo(HubAddress('127.0.0.1', hub.boundPort));
    await waitFor(() => hub.devices.length == 1);
    await c.disconnect();
    await waitFor(() => hub.devices.isEmpty);
    expect(c.status, ClientStatus.idle);
  });

  test('clients reconnect on their own after the hub restarts', () async {
    final port = hub.boundPort;
    final c = makeClient('Phone', Role.phone)..connectTo(HubAddress('127.0.0.1', port));
    await waitFor(() => c.status == ClientStatus.connected);

    await hub.stop();
    await waitFor(() => c.status == ClientStatus.reconnecting);

    final watch = Stopwatch()..start();
    final again = HubServer(port: port, pingEvery: const Duration(milliseconds: 300));
    await again.start();
    try {
      await waitFor(() => c.status == ClientStatus.connected && again.devices.length == 1);
      expect(watch.elapsed, lessThan(const Duration(seconds: 5)));
      again.setIntensity(0.25);
      await waitFor(() => c.intensity == 0.25);
    } finally {
      await again.dispose();
    }
  });

  test('beacon listener finds the hub', () async {
    // Use a free port so the test does not clash with a real hub.
    final probe = await RawDatagramSocket.bind(InternetAddress.loopbackIPv4, 0);
    final beaconPort = probe.port;
    probe.close();

    final listener = BeaconListener(beaconPort: beaconPort);
    await listener.start();
    final first = listener.found.first;
    final sender = BeaconSender(
      hubName: 'Test hub',
      hubPort: 8765,
      beaconPort: beaconPort,
      every: const Duration(milliseconds: 100),
      extraTargets: [InternetAddress.loopbackIPv4],
    );
    await sender.start();
    try {
      final found = await first.timeout(const Duration(seconds: 3));
      expect(found.port, 8765);
      expect(found.name, 'Test hub');
    } finally {
      sender.stop();
      await listener.dispose();
    }
  });
}
