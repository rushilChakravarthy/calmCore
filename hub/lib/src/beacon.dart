// UDP discovery beacon. The hub broadcasts a small JSON packet every second;
// the Quest (and Android) listen for it to find the hub without typing an IP.
// iPhones use Bonjour instead (see app/lib/net/bonjour.dart; the hub advertises with lib/src/bonjour.dart), because iOS needs a
// special Apple entitlement to receive UDP broadcasts.
//
// Plain Dart, no Flutter.

import 'dart:async';
import 'dart:io';

import 'protocol.dart';

class BeaconSender {
  BeaconSender({
    required this.hubName,
    required this.hubPort,
    this.beaconPort = kBeaconPort,
    this.every = const Duration(seconds: 1),
    this.extraTargets = const [],
  });

  final String hubName;
  final int hubPort;
  final int beaconPort;
  final Duration every;

  /// Extra addresses to send to, besides the broadcast ones (used by tests).
  final List<InternetAddress> extraTargets;

  RawDatagramSocket? _socket;
  Timer? _timer;

  Future<void> start() async {
    if (_socket != null) return;
    final socket = await RawDatagramSocket.bind(InternetAddress.anyIPv4, 0);
    socket.broadcastEnabled = true;
    _socket = socket;
    _timer = Timer.periodic(every, (_) => _sendOnce());
    await _sendOnce();
  }

  void stop() {
    _timer?.cancel();
    _timer = null;
    _socket?.close();
    _socket = null;
  }

  Future<void> _sendOnce() async {
    final socket = _socket;
    if (socket == null) return;
    final bytes = Message(
      MsgType.hubBeacon,
      'hub',
      payload: {'name': hubName, 'port': hubPort, 'protocol': kProtocolVersion},
    ).encode().codeUnits;
    for (final target in [...await _broadcastTargets(), ...extraTargets]) {
      try {
        socket.send(bytes, target, beaconPort);
      } on SocketException {
        // Some interfaces refuse broadcast; the others still get it.
      }
    }
  }

  /// 255.255.255.255 plus the /24 broadcast address of each interface.
  /// Sending to both covers routers and OSes that drop one or the other.
  static Future<List<InternetAddress>> _broadcastTargets() async {
    final targets = <InternetAddress>[InternetAddress('255.255.255.255')];
    try {
      final interfaces = await NetworkInterface.list(
        type: InternetAddressType.IPv4,
      );
      for (final i in interfaces) {
        for (final a in i.addresses) {
          if (a.isLoopback) continue;
          final parts = a.address.split('.');
          targets.add(
            InternetAddress('${parts[0]}.${parts[1]}.${parts[2]}.255'),
          );
        }
      }
    } on SocketException {
      // Fall back to the global broadcast address only.
    }
    return targets;
  }
}

class BeaconListener {
  BeaconListener({this.beaconPort = kBeaconPort});

  final int beaconPort;
  RawDatagramSocket? _socket;
  final _found = StreamController<HubAddress>.broadcast();

  /// Emits a hub address every time a beacon arrives (about once a second).
  Stream<HubAddress> get found => _found.stream;

  Future<void> start() async {
    if (_socket != null) return;
    final socket = await RawDatagramSocket.bind(
      InternetAddress.anyIPv4,
      beaconPort,
      reuseAddress: true,
    );
    _socket = socket;
    socket.listen((event) {
      if (event != RawSocketEvent.read) return;
      final datagram = socket.receive();
      if (datagram == null) return;
      final msg = Message.tryDecode(String.fromCharCodes(datagram.data));
      if (msg == null || msg.type != MsgType.hubBeacon) return;
      final port = msg.payload['port'];
      if (port is! int) return;
      _found.add(
        HubAddress(
          datagram.address.address,
          port,
          name: msg.payload['name'] as String? ?? 'CalmCore hub',
        ),
      );
    });
  }

  void stop() {
    _socket?.close();
    _socket = null;
  }

  Future<void> dispose() async {
    stop();
    await _found.close();
  }
}
