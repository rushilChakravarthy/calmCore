// The hub that runs inside the Mac app. Every other device connects here.
//
// No Flutter imports: bin/hub.dart runs this headless for testing.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'protocol.dart';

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

class HubServer {
  HubServer({
    this.port = kHubPort,
    this.hubName = 'CalmCore Mac',
    this.pingEvery = const Duration(seconds: 2),
  });

  /// Port to listen on. Use 0 in tests to pick a free one.
  final int port;
  final String hubName;
  final Duration pingEvery;

  static const String _from = 'hub';

  HttpServer? _http;
  Timer? _pingTimer;
  final _clock = Stopwatch();
  final _sockets = <String, ConnectedDevice>{};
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

  Future<void> start() async {
    if (_http != null) return;
    _clock.start();
    final http = await HttpServer.bind(InternetAddress.anyIPv4, port);
    _http = http;
    http.listen(_handleRequest, onError: (Object _) {});
    _pingTimer = Timer.periodic(pingEvery, (_) => pingAll());
  }

  Future<void> stop() async {
    _pingTimer?.cancel();
    _pingTimer = null;
    for (final device in _sockets.values.toList()) {
      await device._socket.close(WebSocketStatus.goingAway, 'hub stopping');
    }
    _sockets.clear();
    _pendingPings.clear();
    await _http?.close(force: true);
    _http = null;
    _notify();
  }

  Future<void> dispose() async {
    await stop();
    await _changes.close();
  }

  /// Sends a ping to every device. Replies update [ConnectedDevice.rttMs].
  void pingAll() {
    _dropStalePings();
    for (final device in devices) {
      final id = 'p${++_pingSeq}';
      _pendingPings[id] = (deviceId: device.id, sentUs: _clock.elapsedMicroseconds);
      _send(device, MsgType.ping, {'id': id, 'lastRttMs': device.rttMs});
    }
  }

  /// Sets the exposure intensity (clamped to 0..1) and sends it to everyone.
  void setIntensity(double value) {
    _intensity = value.clamp(0.0, 1.0);
    for (final device in devices) {
      _send(device, MsgType.intensitySet, {'value': _intensity});
    }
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
    if (path == '/health') {
      request.response
        ..headers.contentType = ContentType.json
        ..write(jsonEncode({
          'name': hubName,
          'protocol': kProtocolVersion,
          'devices': devices.length,
        }));
      await request.response.close();
      return;
    }
    request.response.statusCode = HttpStatus.notFound;
    await request.response.close();
  }

  void _accept(WebSocket socket) {
    final device = ConnectedDevice._('d${++_deviceSeq}', socket, DateTime.now());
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
        });
        _notify();
        pingAll();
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
    final cutoff = _clock.elapsedMicroseconds - 10 * Duration.microsecondsPerSecond;
    _pendingPings.removeWhere((_, p) => p.sentUs < cutoff);
  }

  void _send(ConnectedDevice device, String type, Map<String, dynamic> payload) {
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

/// The Mac's IPv4 addresses, for showing "connect to ..." in the UI.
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
