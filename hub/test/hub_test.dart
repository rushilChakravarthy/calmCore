// End-to-end tests of the hub and client over real sockets on localhost.
import 'dart:async';
import 'dart:convert';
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

  /// A raw device on `/ws` and everything the hub has sent it.
  Future<(WebSocket, List<Message>)> rawDevice(HubServer to) async {
    final ws = await WebSocket.connect(
      'ws://127.0.0.1:${to.boundPort}$kWsPath',
    );
    final seen = <Message>[];
    ws.listen((m) => seen.add(Message.tryDecode(m)!));
    ws.add(
      Message(
        MsgType.hello,
        'x',
        payload: {'name': 'Headset', 'role': Role.quest},
      ).encode(),
    );
    await waitFor(() => seen.any((m) => m.type == MsgType.welcome));
    return (ws, seen);
  }

  group('public speaking', () {
    test('switching scene starts it at the lowest level', () async {
      final (ws, seen) = await rawDevice(hub);
      hub.setIntensity(0.8);
      hub.setHeadsetControl(true);
      await waitFor(() => seen.any((m) => m.payload['value'] == 0.8));
      seen.clear();
      hub.setScene('nonsense');
      expect(hub.scene, SceneName.heights);
      expect(hub.intensity, 0.8);

      hub.setScene(SceneName.speaking);
      expect(hub.intensity, 0);
      expect(hub.headsetControl, isFalse);
      await waitFor(() => seen.any((m) => m.type == MsgType.intensitySet));
      // The scene comes first, so the old page is calm before the level moves.
      final order = [
        for (final m in seen)
          if (m.type == MsgType.sessionState || m.type == MsgType.intensitySet)
            m.type,
      ];
      expect(order, [MsgType.sessionState, MsgType.intensitySet]);
      expect(seen.first.payload['scene'], SceneName.speaking);
      await ws.close();
    });

    test('questions need an audience and a running session', () async {
      hub.setIntensity(0.5);
      hub.askQuestion('In the heights scene?');
      expect(hub.question, isNull);
      hub.setScene(SceneName.speaking);
      hub.askQuestion('To an empty room?');
      expect(hub.question, isNull);
      hub.setIntensity(0.25);
      hub.setPaused(true);
      hub.askQuestion('While paused?');
      expect(hub.question, isNull);
      hub.setPaused(false);

      final (ws, seen) = await rawDevice(hub);
      hub.setAudience(mood: 'tough', topic: ' Trees ');
      hub.askQuestion('  Why trees?  ');
      await waitFor(() => seen.any((m) => m.payload['question'] != null));
      final state = seen.last.payload;
      expect(state['mood'], 'tough');
      expect(state['topic'], 'Trees');
      expect((state['question'] as Map)['text'], 'Why trees?');

      hub.setAudience(mood: 'furious'); // unknown: unchanged
      hub.reportSuds(4);
      expect(hub.sudsLog.last.mood, 'tough');
      expect(hub.sudsLog.last.scene, SceneName.speaking);

      // Emptying the room ends the question.
      hub.setIntensity(0);
      expect(hub.question, isNull);
      await ws.close();
    });
  });

  group('AI audience', () {
    late HttpServer ollama;
    late Map<String, dynamic> asked;
    var calls = 0;
    var status = 200;
    var models = <String>[];
    Object answer = const {};

    setUp(() async {
      calls = 0;
      status = 200;
      models = ['gemma4:e4b'];
      ollama = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      ollama.listen((request) async {
        final response = request.response;
        response.headers.contentType = ContentType.json;
        if (request.uri.path == '/api/tags') {
          response.write(
            jsonEncode({
              'models': [
                for (final m in models) {'name': m},
              ],
            }),
          );
        } else {
          calls++;
          asked = jsonDecode(await utf8.decodeStream(request));
          response.statusCode = status;
          response.write(jsonEncode(answer));
        }
        await response.close();
      });
    });
    tearDown(() => ollama.close(force: true));

    QuestionWriter writer() =>
        QuestionWriter(server: Uri.parse('http://127.0.0.1:${ollama.port}'));

    Map<String, dynamic> message(String text) => {
      'message': {'role': 'assistant', 'content': text},
      'done': true,
      'done_reason': 'stop',
    };

    Future<HubServer> startHub() async {
      final hub = HubServer(
        port: 0,
        questionWriter: writer(),
        autoAskAfter: const Duration(milliseconds: 40),
      );
      await hub.start();
      addTearDown(hub.dispose);
      return hub;
    }

    test('the console gets questions about the topic', () async {
      answer = message('{"questions": ["Why trees?", " ", "Who pays? ₹"]}');
      final hub = await startHub();
      final ws = await WebSocket.connect(
        'ws://127.0.0.1:${hub.boundPort}$kConsolePath',
      );
      final seen = <Message>[];
      ws.listen((m) => seen.add(Message.tryDecode(m)!));
      ws.add(
        Message(
          MsgType.questionsSuggest,
          'console',
          payload: {'topic': 'More trees', 'said': 'Shade cools paths'},
        ).encode(),
      );
      await waitFor(
        () => seen.any((m) => m.type == MsgType.questionsSuggested),
      );
      final reply = seen.lastWhere((m) => m.type == MsgType.questionsSuggested);
      expect(reply.payload['questions'], ['Why trees?', 'Who pays? ₹']);
      expect(asked['model'], 'gemma4:e4b');
      final prompt = jsonEncode(asked['messages']);
      expect(prompt, contains('More trees'));
      expect(prompt, contains('Shade cools paths'));
      expect((hub.consoleState()['ai'] as Map)['state'], 'ready');
      await ws.close();
    });

    test('the audience asks by itself, one question at a time', () async {
      answer = message('{"questions": ["One?", "Two?"]}');
      final hub = await startHub();
      const wait = Duration(milliseconds: 150);

      hub.setAutoAsk(true);
      expect(hub.autoAsk, isFalse, reason: 'only in the speaking scene');
      hub
        ..setScene(SceneName.speaking)
        ..setAudience(topic: 'Trees')
        ..setAutoAsk(true);
      await Future<void>.delayed(wait);
      expect(hub.question, isNull, reason: 'the room is empty');

      hub.setIntensity(0.5);
      await waitFor(() => hub.question == 'One?');
      await Future<void>.delayed(wait);
      expect(hub.question, 'One?', reason: 'waits for the answer');

      hub
        ..setPaused(true)
        ..questionAnswered();
      await Future<void>.delayed(wait);
      expect(hub.question, isNull, reason: 'paused');
      hub.setPaused(false);
      await waitFor(() => hub.question == 'Two?');
      expect(calls, 1);

      answer = message('{"questions": ["Two?", "Three?"]}');
      hub.questionAnswered();
      await waitFor(() => hub.question == 'Three?');
      expect(jsonEncode(asked['messages']), contains('Two?'));

      hub.setScene(SceneName.heights);
      expect(hub.autoAsk, isFalse);
    });

    test('questions written before a change are dropped', () async {
      answer = message('{"questions": ["Old one?", "Old two?"]}');
      final hub = await startHub();
      hub
        ..setScene(SceneName.speaking)
        ..setAudience(topic: 'Trees')
        ..setIntensity(0.5)
        ..setAutoAsk(true);
      await waitFor(() => hub.question == 'Old one?');
      answer = message('{"questions": ["New?"]}');
      hub
        ..setAudience(topic: 'Rivers')
        ..questionAnswered();
      await waitFor(() => hub.question == 'New?');
    });

    test('it stops asking and says why when the model fails', () async {
      status = 500;
      final hub = await startHub();
      hub
        ..setScene(SceneName.speaking)
        ..setAudience(topic: 'Trees')
        ..setIntensity(0.5)
        ..setAutoAsk(true);
      await waitFor(() => !hub.autoAsk);
      expect(
        (hub.consoleState()['ai'] as Map)['problem'],
        contains('error (500)'),
      );
      expect(hub.question, isNull);
    });

    test('failures become a sentence for the therapist', () async {
      final model = writer();
      Future<void> fails(String words) => expectLater(
        model.write(topic: 'x'),
        throwsA(
          isA<QuestionWriterException>().having(
            (e) => e.message,
            'message',
            contains(words),
          ),
        ),
      );
      expect(await model.check(), ModelState.ready);
      models = ['gemma4:e2b'];
      expect(await model.check(), ModelState.notDownloaded);
      status = 404;
      await fails('ollama pull gemma4:e4b');
      status = 500;
      await fails('error (500)');
      status = 200;
      answer = message('{"questions": []}');
      await fails('no questions');
      answer = message('{"questions": ["cut off');
      await fails("couldn't be read");
      await ollama.close(force: true);
      await fails('Is the Ollama app open?');
      expect(await model.check(), ModelState.notRunning);
    });
  });
}
