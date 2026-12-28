// The hub that runs on the Mac. Every device connects here, and the therapist
// console (a web page) is served from here too.
//
//   /ws       devices (Quest, phones, test tools) speak the CalmCore protocol
//   /console  the web console gets live state and sends commands
//   /health   JSON status
//   /         the console's files (index.html, app.js, style.css)

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'protocol.dart';
import 'question_writer.dart';

class ConnectedDevice {
  ConnectedDevice._(this.id, this._socket, this.connectedAt);

  final String id;
  final WebSocket _socket;
  final DateTime connectedAt;

  String name = 'Unknown device';
  String role = Role.tool;
  String platform = 'unknown';

  /// Latest round-trip time measured by the hub, in milliseconds.
  double? rttMs;

  /// False until the device has sent `hello`.
  bool ready = false;
}

class SudsEntry {
  const SudsEntry({
    required this.at,
    required this.value,
    required this.intensity,
    required this.source,
    required this.scene,
    this.mood,
  });

  final DateTime at;
  final int value;
  final double intensity;
  final String source;

  /// The scene the user was in, which says what [intensity] means.
  final String scene;

  /// How the audience behaved, in the public speaking scene only.
  final String? mood;
}

class HubServer {
  HubServer({
    this.port = kHubPort,
    this.hubName = 'CalmCore Mac',
    this.pingEvery = const Duration(seconds: 2),
    this.webRoot,
    this.allowRemoteConsole = false,
    this.tls,
    this.tlsPort = kHubTlsPort,
    this.questionWriter,
    this.autoAskAfter = const Duration(seconds: 8),
  });

  /// Certificate for the HTTPS listener. The headset browser only allows
  /// VR (WebXR) on https pages, so the heights scene is opened over this.
  /// Null: no HTTPS.
  final SecurityContext? tls;

  /// Writes audience questions with an AI model. Null: that part is off.
  final QuestionWriter? questionWriter;

  /// How long the room is quiet before the audience asks by itself.
  final Duration autoAskAfter;

  /// Port for HTTPS and wss. Use 0 in tests.
  final int tlsPort;

  /// Port to listen on. Use 0 in tests to pick a free one.
  final int port;
  final String hubName;
  final Duration pingEvery;

  /// Folder with the console's web files. Null serves no page.
  final Directory? webRoot;

  /// The console can change the exposure, so by default only a browser on
  /// this Mac may open it. True lets other computers on the network in.
  final bool allowRemoteConsole;

  /// Shown on the console, e.g. {'Quest discovery': 'Broadcasting on UDP 8766'}.
  final Map<String, String> statusLines = {};

  /// The Mac's addresses, shown on the console for typing into a device.
  List<String> addresses = const [];

  static const String _from = 'hub';

  HttpServer? _http;
  HttpServer? _https;
  Timer? _pingTimer;
  final _clock = Stopwatch();
  final _sockets = <String, ConnectedDevice>{};
  final _consoles = <WebSocket>{};
  Timer? _consoleTimer;
  StreamSubscription<void>? _consoleSub;
  final _pendingPings = <String, ({String deviceId, int sentUs})>{};
  final _changes = StreamController<void>.broadcast();
  int _deviceSeq = 0;
  int _pingSeq = 0;
  double _intensity = 0;

  /// Fires whenever the device list, an RTT or the intensity changes.
  Stream<void> get changes => _changes.stream;

  /// Devices that have completed `hello`, oldest first.
  List<ConnectedDevice> get devices =>
      _sockets.values.where((d) => d.ready).toList()
        ..sort((a, b) => a.connectedAt.compareTo(b.connectedAt));

  double get intensity => _intensity;
  bool get isRunning => _http != null;

  /// The port actually bound (useful when [port] is 0).
  int get boundPort => _http?.port ?? port;

  /// The HTTPS port actually bound, or null when HTTPS is off.
  int? get boundTlsPort => _https?.port;

  Future<void> start() async {
    if (_http != null) return;
    _clock.start();
    final http = await HttpServer.bind(InternetAddress.anyIPv4, port);
    _http = http;
    http.listen(_handleRequest, onError: (Object _) {});
    final context = tls;
    if (context != null) {
      final https = await HttpServer.bindSecure(
        InternetAddress.anyIPv4,
        tlsPort,
        context,
      );
      _https = https;
      https.listen(_handleRequest, onError: (Object _) {});
    }
    _pingTimer = Timer.periodic(pingEvery, (_) => pingAll());
    if (questionWriter != null) {
      unawaited(_checkModel());
      _modelTimer = Timer.periodic(const Duration(seconds: 5), (_) {
        if (_consoles.isNotEmpty) unawaited(_checkModel());
      });
    }
    // Coalesce bursts of changes into at most ~20 console updates a second.
    _consoleSub ??= _changes.stream.listen(
      (_) => _consoleTimer ??= Timer(
        const Duration(milliseconds: 50),
        _pushConsoleState,
      ),
    );
  }

  /// Number of web consoles currently open.
  int get consoleCount => _consoles.length;

  Future<void> stop() async {
    _pingTimer?.cancel();
    _pingTimer = null;
    _modelTimer?.cancel();
    _modelTimer = null;
    _autoAsk = false;
    _autoTimer?.cancel();
    for (final device in _sockets.values.toList()) {
      await device._socket.close(WebSocketStatus.goingAway, 'hub stopping');
    }
    _sockets.clear();
    for (final console in _consoles.toList()) {
      await console.close(WebSocketStatus.goingAway, 'hub stopping');
    }
    _consoles.clear();
    _consoleTimer?.cancel();
    _consoleTimer = null;
    _pendingPings.clear();
    await _http?.close(force: true);
    _http = null;
    await _https?.close(force: true);
    _https = null;
    _notify();
  }

  Future<void> dispose() async {
    await stop();
    await _consoleSub?.cancel();
    await _changes.close();
  }

  /// Sends a ping to every device. Replies update [ConnectedDevice.rttMs].
  void pingAll() {
    _dropStalePings();
    for (final device in devices) {
      final id = 'p${++_pingSeq}';
      _pendingPings[id] = (
        deviceId: device.id,
        sentUs: _clock.elapsedMicroseconds,
      );
      _send(device, MsgType.ping, {'id': id, 'lastRttMs': device.rttMs});
    }
  }

  bool _paused = false;
  bool _headsetControl = false;

  /// True when the person in the headset may change the height themselves.
  bool get headsetControl => _headsetControl;

  /// Lets (or stops) devices change the intensity with `intensity.request`.
  void setHeadsetControl(bool value) {
    if (_headsetControl == value) return;
    _headsetControl = value;
    _broadcastSession('console');
  }

  void _broadcastSession(String by) {
    for (final device in devices) {
      _send(device, MsgType.sessionState, {
        'paused': _paused,
        'headsetControl': _headsetControl,
        'scene': _scene,
        'by': by,
      });
    }
    _notify();
  }

  String _scene = SceneName.heights;
  String _mood = 'friendly';
  String _topic = '';
  String _said = '';
  ({int id, String text})? _question;
  int _questionSeq = 0;

  /// The scene the therapist picked. Pages showing another one go calm and
  /// move to this one.
  String get scene => _scene;

  /// The question an audience member is asking now, if any.
  String? get question => _question?.text;

  /// Switches scene. The new one always starts at its lowest level.
  void setScene(String value) {
    if (_scene == value || !SceneName.all.contains(value)) return;
    _scene = value;
    _headsetControl = false;
    setAutoAsk(false);
    // The scene goes first, so the old one is calm before the level changes.
    _broadcastSession('console');
    setIntensity(0);
  }

  /// Changes how the audience behaves, the topic on the room's screen, and
  /// the notes on what the speaker has [said], which only the AI model reads.
  void setAudience({String? mood, String? topic, String? said}) {
    final before = (_mood, _topic, _said);
    if (mood != null && kAudienceMoods.contains(mood)) _mood = mood;
    if (topic != null) _topic = _clip(topic, 120);
    if (said != null) _said = _clip(said, 4000);
    if (before != (_mood, _topic, _said)) _forgetWritten();
    _broadcastAudience();
    _planAutoAsk();
  }

  /// Has someone in the audience ask [text]. Ignored while paused, with an
  /// empty room, or in another scene.
  void askQuestion(String text) {
    final clipped = _clip(text, 300);
    if (clipped.isEmpty ||
        _paused ||
        _intensity == 0 ||
        _scene != SceneName.speaking) {
      return;
    }
    _question = (id: ++_questionSeq, text: clipped);
    _asked.add(clipped);
    if (_asked.length > 15) _asked.removeAt(0);
    _broadcastAudience();
    _planAutoAsk();
  }

  /// The user has answered: the person who asked sits down again.
  void questionAnswered() {
    if (_question == null) return;
    _question = null;
    _broadcastAudience();
    _planAutoAsk();
  }

  ModelState? _modelState; // null until the first check
  Timer? _modelTimer;
  bool _autoAsk = false;
  String _autoProblem = '';
  Timer? _autoTimer;
  bool _autoWriting = false;
  final _asked = <String>[]; // recent questions, so none comes twice
  final _written = <String>[]; // by the model, waiting to be asked
  int _writtenFor = 0; // goes up when what they were written for changes

  /// True while the audience asks questions by itself.
  bool get autoAsk => _autoAsk;

  /// Lets the audience ask its own questions, written by the AI model: one at
  /// a time, [autoAskAfter] after the room is free. Off after every scene
  /// change, and it waits while paused or with an empty room.
  void setAutoAsk(bool value) {
    if (value && (questionWriter == null || _scene != SceneName.speaking)) {
      return;
    }
    _autoAsk = value;
    _autoProblem = '';
    _forgetWritten();
    _planAutoAsk();
    _notify();
  }

  void _forgetWritten() {
    _written.clear();
    _writtenFor++;
  }

  bool get _canAutoAsk =>
      _autoAsk &&
      !_paused &&
      _intensity > 0 &&
      _question == null &&
      _topic.isNotEmpty;

  /// Restarts the wait for the next question, or drops it if none may come.
  void _planAutoAsk() {
    _autoTimer?.cancel();
    if (_canAutoAsk) {
      _autoTimer = Timer(autoAskAfter, () => unawaited(_autoAskNext()));
    }
  }

  Future<void> _autoAskNext() async {
    if (_autoWriting) return; // that call plans the next one when it ends
    if (_written.isEmpty) {
      final writtenFor = _writtenFor;
      _autoWriting = true;
      _notify();
      try {
        final questions = await questionWriter!.write(
          topic: _topic,
          said: _said,
          mood: _mood,
          asked: List.of(_asked),
        );
        if (writtenFor == _writtenFor) {
          _written.addAll(questions.where((q) => !_asked.contains(q)));
        }
      } on QuestionWriterException catch (e) {
        if (writtenFor == _writtenFor) {
          _autoAsk = false;
          _autoProblem = e.message;
        }
      } finally {
        _autoWriting = false;
        _notify();
      }
    }
    // Much can have changed while the model was writing.
    if (_canAutoAsk && _written.isNotEmpty) {
      askQuestion(_written.removeAt(0));
    } else {
      _planAutoAsk();
    }
  }

  Future<void> _checkModel() async {
    final now = await questionWriter!.check();
    if (now == _modelState || !isRunning) return;
    _modelState = now;
    _notify();
  }

  Map<String, dynamic> _audience() => {
    'mood': _mood,
    'topic': _topic,
    'question': switch (_question) {
      (:final id, :final text) => {'id': id, 'text': text},
      null => null,
    },
  };

  void _broadcastAudience() {
    for (final device in devices) {
      _send(device, MsgType.audienceState, _audience());
    }
    _notify();
  }

  void _applaud() {
    if (_paused || _intensity == 0 || _scene != SceneName.speaking) return;
    for (final device in devices) {
      _send(device, MsgType.audienceApplaud, const {});
    }
    _relayToConsoles(Message(MsgType.audienceApplaud, _from).encode());
  }

  Future<void> _suggestQuestions(WebSocket console, Message msg) async {
    final writer = questionWriter;
    if (writer == null) return;
    Map<String, dynamic> reply;
    try {
      reply = {
        'questions': await writer.write(
          topic: _clip(_string(msg.payload['topic'], ''), 300),
          said: _clip(_string(msg.payload['said'], ''), 4000),
          mood: _mood,
          asked: List.of(_asked),
        ),
      };
    } on QuestionWriterException catch (e) {
      reply = {'error': e.message};
    }
    try {
      console.add(
        Message(MsgType.questionsSuggested, _from, payload: reply).encode(),
      );
    } on StateError {
      _consoles.remove(console);
    }
  }

  static String _clip(String text, int max) {
    final line = text.trim();
    return line.length > max ? line.substring(0, max) : line;
  }

  final _suds = <SudsEntry>[];

  /// True while the session is paused: devices show a calm, neutral view.
  bool get paused => _paused;

  /// Distress ratings (SUDS, 0 to 10) reported this run, oldest first.
  List<SudsEntry> get sudsLog => List.unmodifiable(_suds);

  /// Pauses or resumes the session and tells every device.
  /// [by] says who asked, e.g. 'console' or a device name.
  void setPaused(bool value, {String by = 'console'}) {
    if (_paused == value) return;
    _paused = value;
    _broadcastSession(by);
    _planAutoAsk();
  }

  /// Records a distress rating (clamped to 0..10, whole numbers).
  void reportSuds(num value, {String source = 'console'}) {
    _suds.add(
      SudsEntry(
        at: DateTime.now(),
        value: value.round().clamp(0, 10),
        intensity: _intensity,
        source: source,
        scene: _scene,
        mood: _scene == SceneName.speaking ? _mood : null,
      ),
    );
    if (_suds.length > 500) _suds.removeAt(0);
    _notify();
  }

  /// Sets the exposure intensity (clamped to 0..1) and sends it to everyone.
  void setIntensity(double value) {
    _intensity = value.clamp(0.0, 1.0);
    for (final device in devices) {
      _send(device, MsgType.intensitySet, {'value': _intensity});
    }
    if (_intensity == 0) questionAnswered(); // nobody left to ask it
    _planAutoAsk();
    _notify();
  }

  Future<void> _handleRequest(HttpRequest request) async {
    final path = request.uri.path;
    if (path == kWsPath && WebSocketTransformer.isUpgradeRequest(request)) {
      final socket = await WebSocketTransformer.upgrade(request);
      socket.pingInterval = const Duration(seconds: 2);
      _accept(socket);
      return;
    }
    if (path == kConsolePath &&
        WebSocketTransformer.isUpgradeRequest(request)) {
      if (!_consoleAllowed(request)) {
        request.response.statusCode = HttpStatus.forbidden;
        await request.response.close();
        return;
      }
      final socket = await WebSocketTransformer.upgrade(request);
      _acceptConsole(socket);
      return;
    }
    if (path == '/models/list') {
      request.response
        ..headers.contentType = ContentType.json
        ..headers.set(HttpHeaders.cacheControlHeader, 'no-store')
        ..write(jsonEncode(await modelList()));
      await request.response.close();
      return;
    }
    if (path == '/health') {
      request.response
        ..headers.contentType = ContentType.json
        ..write(
          jsonEncode({
            'name': hubName,
            'protocol': kProtocolVersion,
            'devices': devices.length,
          }),
        );
      await request.response.close();
      return;
    }
    await _serveFile(request);
  }

  /// The 3D models in `web/models/`: every .glb or .gltf file (a .gltf may
  /// sit in its own folder with its textures), with its credit line from
  /// `web/models/credits.json` (`{"file name": "Title by Author, CC BY 4.0"}`).
  Future<List<Map<String, String>>> modelList() async {
    final root = webRoot;
    if (root == null) return const [];
    final dir = Directory('${root.path}/models');
    if (!await dir.exists()) return const [];
    var credits = <String, dynamic>{};
    final creditsFile = File('${dir.path}/credits.json');
    if (await creditsFile.exists()) {
      try {
        final json = jsonDecode(await creditsFile.readAsString());
        if (json is Map<String, dynamic>) credits = json;
      } on FormatException {
        // A broken credits file shouldn't stop the models loading.
      }
    }
    final models = <Map<String, String>>[];
    await for (final entity in dir.list(recursive: true)) {
      if (entity is! File) continue;
      final rel = entity.path
          .substring(dir.path.length + 1)
          .replaceAll(r'\', '/');
      final lower = rel.toLowerCase();
      if (!lower.endsWith('.glb') && !lower.endsWith('.gltf')) continue;
      final name = rel.split('/').first;
      models.add({
        'url': '/models/${rel.split('/').map(Uri.encodeComponent).join('/')}',
        'name': name,
        'credit': '${credits[rel] ?? credits[name] ?? ''}',
      });
    }
    models.sort((a, b) => a['url']!.compareTo(b['url']!));
    return models;
  }

  bool _consoleAllowed(HttpRequest request) {
    if (allowRemoteConsole) return true;
    final remote = request.connectionInfo?.remoteAddress;
    return remote != null && remote.isLoopback;
  }

  static const _contentTypes = {
    'html': 'text/html; charset=utf-8',
    'js': 'text/javascript; charset=utf-8',
    'css': 'text/css; charset=utf-8',
    'svg': 'image/svg+xml',
    'png': 'image/png',
    'ico': 'image/x-icon',
    'json': 'application/json',
    'glb': 'model/gltf-binary',
    'gltf': 'model/gltf+json',
    'bin': 'application/octet-stream',
    'jpg': 'image/jpeg',
    'jpeg': 'image/jpeg',
    'webp': 'image/webp',
  };

  /// Pages any device on the network may open: the device page lets a
  /// headset or phone browser join as a device. Everything else in [webRoot]
  /// is the console and follows [allowRemoteConsole].
  static bool isPublicFile(String rel) =>
      const {
        'device.html',
        'device.js',
        'scene.html',
        'scene.js',
        'speaking.html',
        'speaking.js',
        'audience.js',
        'shared.js',
        'style.css',
      }.contains(rel) ||
      rel.startsWith('vendor/') ||
      rel.startsWith('models/');

  Future<void> _serveFile(HttpRequest request) async {
    final response = request.response;
    final root = webRoot;
    final rel = switch (request.uri.path) {
      '/' => 'index.html',
      '/device' || '/device/' => 'device.html',
      '/heights' => 'scene.html',
      '/speaking' => 'speaking.html',
      final p => Uri.decodeComponent(p.substring(1)),
    };
    final allowed = isPublicFile(rel) || _consoleAllowed(request);
    if (!allowed) {
      response
        ..statusCode = HttpStatus.forbidden
        ..headers.contentType = ContentType.html
        ..write(
          '<p>The CalmCore console only opens on the Mac running the hub. '
          'To join as a device, open <a href="/device">/device</a>.</p>',
        );
      await response.close();
      return;
    }
    final file = root == null ? null : File('${root.path}/$rel');
    if (request.method != 'GET' ||
        rel.split('/').contains('..') ||
        file == null ||
        !await file.exists()) {
      response.statusCode = HttpStatus.notFound;
      await response.close();
      return;
    }
    final ext = rel.contains('.') ? rel.split('.').last : '';
    response.headers
      ..set(
        HttpHeaders.contentTypeHeader,
        _contentTypes[ext] ?? 'application/octet-stream',
      )
      ..set(HttpHeaders.cacheControlHeader, 'no-store');
    await response.addStream(file.openRead());
    await response.close();
  }

  void _acceptConsole(WebSocket socket) {
    _consoles.add(socket);
    socket.listen(
      (raw) => _handleConsole(socket, Message.tryDecode(raw)),
      onDone: () => _consoles.remove(socket),
      onError: (Object _) => _consoles.remove(socket),
      cancelOnError: true,
    );
    _sendConsole(socket, consoleState());
  }

  void _handleConsole(WebSocket console, Message? msg) {
    if (msg == null) return;
    switch (msg.type) {
      case MsgType.intensitySet:
        final value = msg.payload['value'];
        if (value is num) setIntensity(value.toDouble());
      case MsgType.consolePingAll:
        pingAll();
      case MsgType.sessionPause:
        setPaused(true);
      case MsgType.sessionResume:
        setPaused(false);
      case MsgType.headsetControl:
        setHeadsetControl(msg.payload['enabled'] == true);
      case MsgType.sudsReport:
        final value = msg.payload['value'];
        if (value is num) reportSuds(value);
      case MsgType.sceneSet:
        setScene(_string(msg.payload['scene'], ''));
      case MsgType.audienceSet:
        final mood = msg.payload['mood'];
        final topic = msg.payload['topic'];
        final said = msg.payload['said'];
        setAudience(
          mood: mood is String ? mood : null,
          topic: topic is String ? topic : null,
          said: said is String ? said : null,
        );
      case MsgType.audienceAuto:
        setAutoAsk(msg.payload['enabled'] == true);
      case MsgType.audienceAsk:
        askQuestion(_string(msg.payload['text'], ''));
      case MsgType.audienceAnswered:
        questionAnswered();
      case MsgType.audienceApplaud:
        _applaud();
      case MsgType.questionsSuggest:
        unawaited(_suggestQuestions(console, msg));
    }
  }

  /// Everything the console shows, as one snapshot.
  Map<String, dynamic> consoleState() => {
    'hubName': hubName,
    'port': boundPort,
    'tlsPort': boundTlsPort,
    'protocol': kProtocolVersion,
    'addresses': addresses,
    'status': statusLines,
    'intensity': _intensity,
    'paused': _paused,
    'headsetControl': _headsetControl,
    'scene': _scene,
    'audience': _audience(),
    'ai': {
      'model': questionWriter?.model,
      'state': _modelState?.name,
      'said': _said,
      'auto': _autoAsk,
      'writing': _autoWriting,
      'problem': _autoProblem,
    },
    'suds': [
      for (final e in _suds.reversed.take(50))
        {
          'atMs': e.at.millisecondsSinceEpoch,
          'value': e.value,
          'intensity': e.intensity,
          'source': e.source,
          'scene': e.scene,
          'mood': e.mood,
        },
    ],
    'devices': [
      for (final d in devices)
        {
          'id': d.id,
          'name': d.name,
          'role': d.role,
          'platform': d.platform,
          'rttMs': d.rttMs,
          'connectedForS': DateTime.now().difference(d.connectedAt).inSeconds,
        },
    ],
  };

  void _pushConsoleState() {
    _consoleTimer = null;
    if (_consoles.isEmpty) return;
    final state = consoleState();
    for (final console in _consoles.toList()) {
      _sendConsole(console, state);
    }
  }

  void _sendConsole(WebSocket socket, Map<String, dynamic> state) {
    try {
      socket.add(Message(MsgType.consoleState, _from, payload: state).encode());
    } on StateError {
      _consoles.remove(socket);
    }
  }

  void _relayToConsoles(String encoded) {
    for (final console in _consoles.toList()) {
      try {
        console.add(encoded);
      } on StateError {
        _consoles.remove(console);
      }
    }
  }

  /// Tells consoles that statusLines or addresses changed.
  void statusChanged() => _notify();

  void _accept(WebSocket socket) {
    final device = ConnectedDevice._(
      'd${++_deviceSeq}',
      socket,
      DateTime.now(),
    );
    _sockets[device.id] = device;
    socket.listen(
      (raw) => _handleMessage(device, Message.tryDecode(raw)),
      onDone: () => _remove(device),
      onError: (Object _) => _remove(device),
      cancelOnError: true,
    );
  }

  void _handleMessage(ConnectedDevice device, Message? msg) {
    if (msg == null) return;
    switch (msg.type) {
      case MsgType.hello:
        device
          ..name = _string(msg.payload['name'], 'Unknown device')
          ..role = _string(msg.payload['role'], Role.tool)
          ..platform = _string(msg.payload['platform'], 'unknown')
          ..ready = true;
        _send(device, MsgType.welcome, {
          'deviceId': device.id,
          'hubName': hubName,
          'protocol': kProtocolVersion,
          'intensity': _intensity,
          'paused': _paused,
          'headsetControl': _headsetControl,
          'scene': _scene,
          'audience': _audience(),
        });
        _notify();
        pingAll();
      case MsgType.sessionPause:
        // A device (e.g. the headset's pause gesture) can only pause, never
        // resume: resuming is the therapist's call.
        setPaused(true, by: device.name);
      case MsgType.sudsReport:
        final value = msg.payload['value'];
        if (value is num) reportSuds(value, source: device.name);
      case MsgType.viewPose:
        // What the headset sees, ~20 times a second, for the console's live
        // view. Passed straight through; the hub keeps none of it.
        _relayToConsoles(
          Message(MsgType.viewPose, device.id, payload: msg.payload).encode(),
        );
      case MsgType.intensityRequest:
        // The headset may pick a height only while the console allows it,
        // and never while paused.
        final value = msg.payload['value'];
        if (_headsetControl && !_paused && value is num) {
          setIntensity(value.toDouble());
        }
      case MsgType.pong:
        final pending = _pendingPings.remove(msg.payload['id']);
        if (pending == null || pending.deviceId != device.id) return;
        device.rttMs = (_clock.elapsedMicroseconds - pending.sentUs) / 1000.0;
        _notify();
    }
  }

  void _remove(ConnectedDevice device) {
    if (_sockets.remove(device.id) != null) {
      _pendingPings.removeWhere((_, p) => p.deviceId == device.id);
      _notify();
    }
  }

  void _dropStalePings() {
    final cutoff =
        _clock.elapsedMicroseconds - 10 * Duration.microsecondsPerSecond;
    _pendingPings.removeWhere((_, p) => p.sentUs < cutoff);
  }

  void _send(
    ConnectedDevice device,
    String type,
    Map<String, dynamic> payload,
  ) {
    try {
      device._socket.add(Message(type, _from, payload: payload).encode());
    } on StateError {
      _remove(device);
    }
  }

  void _notify() {
    if (!_changes.isClosed) _changes.add(null);
  }

  static String _string(Object? value, String fallback) =>
      value is String && value.trim().isNotEmpty ? value.trim() : fallback;
}

/// The Mac's IPv4 addresses, for showing "connect to ..." on the console.
Future<List<String>> localIPv4Addresses() async {
  final interfaces = await NetworkInterface.list(
    type: InternetAddressType.IPv4,
    includeLoopback: false,
  );
  return [
    for (final i in interfaces)
      for (final a in i.addresses) a.address,
  ];
}
