// End-to-end tests of the hub and client over real sockets on localhost.
import 'dart:async';
import 'dart:io';

import 'package:calmcore_hub/calmcore_hub.dart';
import 'package:test/test.dart';

Future<void> waitFor(
  bool Function() condition, {
  Duration timeout = const Duration(seconds: 5),
}) async {
  final deadline = DateTime.now().add(timeout);
  while (!condition()) {
    if (DateTime.now().isAfter(deadline)) {
      throw TimeoutException('condition not met');
    }
    await Future<void>.delayed(const Duration(milliseconds: 20));
  }
}

Future<Map<String, dynamic>> nextState(Stream<dynamic> console) async {
  final raw = await console.first.timeout(const Duration(seconds: 3));
  final msg = Message.tryDecode(raw)!;
  expect(msg.type, MsgType.consoleState);
  return msg.payload;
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
    final m = Message(
      MsgType.intensitySet,
      'hub',
      payload: {'value': 0.5},
      ts: 42,
    );
    final back = Message.tryDecode(m.encode())!;
    expect(back.type, MsgType.intensitySet);
    expect(back.ts, 42);
    expect(back.payload['value'], 0.5);
    expect(Message.tryDecode('not json'), isNull);
    expect(Message.tryDecode('[1,2]'), isNull);
    expect(
      HubAddress.parse('192.168.1.20'),
      const HubAddress('192.168.1.20', kHubPort),
    );
    expect(
      HubAddress.parse('ws://10.0.0.5:9000/ws'),
      const HubAddress('10.0.0.5', 9000),
    );
    expect(HubAddress.parse('  '), isNull);
  });

  test('three devices connect, get pinged and receive intensity', () async {
    final address = HubAddress('127.0.0.1', hub.boundPort);
    final quest = makeClient('Quest 3', Role.quest)..connectTo(address);
    final android = makeClient('Android phone', Role.phone)..connectTo(address);
    final iphone = makeClient('iPhone', Role.phone)..connectTo(address);

    await waitFor(() => hub.devices.length == 3);
    expect(
      hub.devices.map((d) => d.name),
      containsAll(['Quest 3', 'Android phone', 'iPhone']),
    );
    await waitFor(
      () => clients.every((c) => c.status == ClientStatus.connected),
    );

    // Automatic pings fill in RTT on the hub and are echoed back to clients.
    await waitFor(() => hub.devices.every((d) => d.rttMs != null));
    await waitFor(() => clients.every((c) => c.rttMs != null));
    for (final d in hub.devices) {
      expect(d.rttMs, lessThan(50), reason: '${d.name} RTT on localhost');
    }

    hub.setIntensity(0.73);
    await waitFor(
      () => clients.every((c) => (c.intensity - 0.73).abs() < 1e-9),
    );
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
    final c = makeClient('Phone', Role.phone)
      ..connectTo(HubAddress('127.0.0.1', hub.boundPort));
    await waitFor(() => hub.devices.length == 1);
    await c.disconnect();
    await waitFor(() => hub.devices.isEmpty);
    expect(c.status, ClientStatus.idle);
  });

  test('clients reconnect on their own after the hub restarts', () async {
    final port = hub.boundPort;
    final c = makeClient('Phone', Role.phone)
      ..connectTo(HubAddress('127.0.0.1', port));
    await waitFor(() => c.status == ClientStatus.connected);

    await hub.stop();
    await waitFor(() => c.status == ClientStatus.reconnecting);

    final watch = Stopwatch()..start();
    final again = HubServer(
      port: port,
      pingEvery: const Duration(milliseconds: 300),
    );
    await again.start();
    try {
      await waitFor(
        () => c.status == ClientStatus.connected && again.devices.length == 1,
      );
      expect(watch.elapsed, lessThan(const Duration(seconds: 5)));
      again.setIntensity(0.25);
      await waitFor(() => c.intensity == 0.25);
    } finally {
      await again.dispose();
    }
  });

  group('web console', () {
    late HubServer webHub;
    late Directory web;

    setUp(() async {
      web = await Directory.systemTemp.createTemp('calmcore_web');
      await File('${web.path}/index.html').writeAsString('<h1>console</h1>');
      await File('${web.path}/device.html').writeAsString('<h1>device</h1>');
      await Directory('${web.path}/models/office').create(recursive: true);
      await File('${web.path}/models/old house.glb').writeAsBytes([0]);
      await File('${web.path}/models/office/scene.gltf').writeAsString('{}');
      await File(
        '${web.path}/models/credits.json',
      ).writeAsString('{"office": "Office by someone (CC BY 4.0)"}');
      webHub = HubServer(port: 0, webRoot: web);
      await webHub.start();
    });

    tearDown(() async {
      await webHub.dispose();
      await web.delete(recursive: true);
    });

    test('serves the page and refuses paths outside it', () async {
      final http = HttpClient();
      try {
        Future<(int, String)> get(String path) async {
          final res = await (await http.get(
            '127.0.0.1',
            webHub.boundPort,
            path,
          )).close();
          return (
            res.statusCode,
            await res.transform(const SystemEncoding().decoder).join(),
          );
        }

        final (code, body) = await get('/');
        expect(code, 200);
        expect(body, contains('console'));
        expect((await get('/device')).$2, contains('device'));
        final models = await get('/models/list');
        expect(models.$2, contains('/models/old%20house.glb'));
        expect(models.$2, contains('Office by someone'));
        expect((await get('/models/old%20house.glb')).$1, 200);
        expect((await get('/missing.js')).$1, 404);
        expect((await get('/../pubspec.yaml')).$1, 404);
      } finally {
        http.close(force: true);
      }
    });

    test('console sees devices and controls intensity', () async {
      final ws = await WebSocket.connect(
        'ws://127.0.0.1:${webHub.boundPort}$kConsolePath',
      );
      final states = ws.asBroadcastStream();
      try {
        final first = await nextState(states);
        expect(first['devices'], isEmpty);
        expect(first['intensity'], 0);

        final phone = makeClient('Phone', Role.phone)
          ..connectTo(HubAddress('127.0.0.1', webHub.boundPort));
        await waitFor(() => phone.status == ClientStatus.connected);
        Map<String, dynamic> state = first;
        final sub = states.listen(
          (raw) => state = Message.tryDecode(raw)!.payload,
        );
        await waitFor(() => (state['devices'] as List).length == 1);
        expect((state['devices'] as List).single['name'], 'Phone');

        ws.add(
          Message(
            MsgType.intensitySet,
            'console',
            payload: {'value': 0.6},
          ).encode(),
        );
        await waitFor(() => phone.intensity == 0.6);
        await waitFor(() => state['intensity'] == 0.6);
        await sub.cancel();
      } finally {
        await ws.close();
      }
    });
  });

  test('pause, resume and distress ratings', () async {
    final quest = makeClient('Quest', Role.quest)
      ..connectTo(HubAddress('127.0.0.1', hub.boundPort));
    await waitFor(() => hub.devices.length == 1);
    final raw = await WebSocket.connect(
      'ws://127.0.0.1:${hub.boundPort}$kWsPath',
    );
    final seen = <Message>[];
    raw.listen((m) => seen.add(Message.tryDecode(m)!));
    raw.add(
      Message(
        MsgType.hello,
        'x',
        payload: {'name': 'Headset', 'role': Role.quest},
      ).encode(),
    );
    await waitFor(() => hub.devices.length == 2);

    // A device can pause, and everyone hears about it.
    raw.add(Message(MsgType.sessionPause, 'x').encode());
    await waitFor(() => hub.paused);
    await waitFor(
      () => seen.any(
        (m) => m.type == MsgType.sessionState && m.payload['paused'] == true,
      ),
    );

    // A device cannot resume; only the console can.
    raw.add(Message(MsgType.sessionResume, 'x').encode());
    await Future<void>.delayed(const Duration(milliseconds: 200));
    expect(hub.paused, isTrue);
    hub.setPaused(false);
    await waitFor(
      () => seen.any(
        (m) => m.type == MsgType.sessionState && m.payload['paused'] == false,
      ),
    );

    hub.setIntensity(0.5);
    hub.reportSuds(7.4);
    raw.add(Message(MsgType.sudsReport, 'x', payload: {'value': 42}).encode());
    await waitFor(() => hub.sudsLog.length == 2);
    expect(hub.sudsLog.first.value, 7);
    expect(hub.sudsLog.first.intensity, 0.5);
    expect(hub.sudsLog.last.value, 10);
    expect(hub.sudsLog.last.source, 'Headset');
    expect(hub.consoleState()['paused'], isFalse);
    expect((hub.consoleState()['suds'] as List).first['value'], 10);
    await raw.close();
    expect(quest.status, ClientStatus.connected);
  });

  test('headset can choose the height only when allowed', () async {
    final raw = await WebSocket.connect(
      'ws://127.0.0.1:${hub.boundPort}$kWsPath',
    );
    raw.listen((_) {});
    raw.add(
      Message(
        MsgType.hello,
        'x',
        payload: {'name': 'Headset', 'role': Role.quest},
      ).encode(),
    );
    await waitFor(() => hub.devices.length == 1);
    raw.add(
      Message(MsgType.intensityRequest, 'x', payload: {'value': 0.5}).encode(),
    );
    await Future<void>.delayed(const Duration(milliseconds: 200));
    expect(hub.intensity, 0);
    hub.setHeadsetControl(true);
    raw.add(
      Message(MsgType.intensityRequest, 'x', payload: {'value': 0.5}).encode(),
    );
    await waitFor(() => hub.intensity == 0.5);
    hub.setPaused(true);
    raw.add(
      Message(MsgType.intensityRequest, 'x', payload: {'value': 0.9}).encode(),
    );
    await Future<void>.delayed(const Duration(milliseconds: 200));
    expect(hub.intensity, 0.5);
    await raw.close();
  });
}
