// Client side of the connection, used by the Android and iPhone apps
// (and by bin/fake_client.dart for testing). The Quest has a C# twin of this
// in quest/Assets/CalmCore/Scripts/Net/HubConnection.cs.

import 'dart:async';
import 'dart:io';

import 'protocol.dart';

enum ClientStatus { idle, connecting, connected, reconnecting }

class HubClient {
  HubClient({
    required this.name,
    required this.role,
    required this.platform,
    this.retryDelay = const Duration(seconds: 1),
  });

  final String name;
  final String role;
  final String platform;

  /// Wait between reconnect attempts. Short, so a Wi-Fi blip heals fast.
  final Duration retryDelay;

  final _changes = StreamController<void>.broadcast();
  WebSocket? _socket;
  HubAddress? _target;
  Timer? _retryTimer;
  int _generation = 0;
  bool _disposed = false;

  ClientStatus status = ClientStatus.idle;
  String? deviceId;
  String? hubName;
  double intensity = 0;

  /// Round-trip time the hub measured for this device on its last ping.
  double? rttMs;

  /// Fires whenever any public field changes.
  Stream<void> get changes => _changes.stream;
  HubAddress? get target => _target;

  /// Connects to [address] and keeps reconnecting until [disconnect] or
  /// [dispose]. Calling it again with a new address switches hubs.
  void connectTo(HubAddress address) {
    if (_disposed) return;
    if (address == _target && status != ClientStatus.idle) return;
    _target = address;
    _restart();
  }

  Future<void> disconnect() async {
    _target = null;
    _generation++;
    _retryTimer?.cancel();
    await _socket?.close(WebSocketStatus.normalClosure);
    _socket = null;
    _set(ClientStatus.idle);
  }

  Future<void> dispose() async {
    _disposed = true;
    await disconnect();
    await _changes.close();
  }

  void _restart() {
    _generation++;
    _retryTimer?.cancel();
    _socket?.close(WebSocketStatus.goingAway);
    _socket = null;
    _attempt(_generation);
  }

  Future<void> _attempt(int generation) async {
    final target = _target;
    if (target == null || generation != _generation) return;
    _set(
      status == ClientStatus.idle
          ? ClientStatus.connecting
          : ClientStatus.reconnecting,
    );
    try {
      final socket = await WebSocket.connect(
        target.wsUri.toString(),
      ).timeout(const Duration(seconds: 4));
      if (generation != _generation) {
        await socket.close();
        return;
      }
      socket.pingInterval = const Duration(seconds: 2);
      _socket = socket;
      socket.listen(
        (raw) => _handle(Message.tryDecode(raw)),
        onDone: () => _lost(generation),
        onError: (Object _) => _lost(generation),
        cancelOnError: true,
      );
      _send(MsgType.hello, {
        'name': name,
        'role': role,
        'platform': platform,
        'protocol': kProtocolVersion,
      });
    } on Object {
      _lost(generation);
    }
  }

  void _handle(Message? msg) {
    if (msg == null) return;
    switch (msg.type) {
      case MsgType.welcome:
        deviceId = msg.payload['deviceId'] as String?;
        hubName = msg.payload['hubName'] as String?;
        intensity = _number(msg.payload['intensity']) ?? intensity;
        _set(ClientStatus.connected);
      case MsgType.ping:
        _send(MsgType.pong, {'id': msg.payload['id']});
        final last = _number(msg.payload['lastRttMs']);
        if (last != null) {
          rttMs = last;
          _notify();
        }
      case MsgType.intensitySet:
        final value = _number(msg.payload['value']);
        if (value != null) {
          intensity = value.clamp(0.0, 1.0);
          _notify();
        }
    }
  }

  void _lost(int generation) {
    if (generation != _generation || _disposed) return;
    _socket = null;
    if (_target == null) return;
    _set(ClientStatus.reconnecting);
    _retryTimer?.cancel();
    _retryTimer = Timer(retryDelay, () => _attempt(generation));
  }

  void _send(String type, Map<String, dynamic> payload) {
    try {
      _socket?.add(Message(type, deviceId ?? name, payload: payload).encode());
    } on StateError {
      // Socket already closing; _lost will handle the reconnect.
    }
  }

  void _set(ClientStatus next) {
    status = next;
    _notify();
  }

  void _notify() {
    if (!_changes.isClosed) _changes.add(null);
  }

  static double? _number(Object? value) =>
      value is num ? value.toDouble() : null;
}
