// Bonjour (mDNS) advertising and discovery through the bonsoir plugin.
// The Mac advertises `_calmcore._tcp`; phones browse for it.

import 'dart:async';

import 'package:bonsoir/bonsoir.dart';

import '../core/protocol.dart';

class BonjourAdvertiser {
  BonjourAdvertiser({required this.hubName, required this.port});

  final String hubName;
  final int port;
  BonsoirBroadcast? _broadcast;

  Future<void> start() async {
    final broadcast = BonsoirBroadcast(
      service: BonsoirService(
        name: hubName,
        type: kBonjourType,
        port: port,
        attributes: {'protocol': '$kProtocolVersion'},
      ),
    );
    await broadcast.initialize();
    await broadcast.start();
    _broadcast = broadcast;
  }

  Future<void> stop() async {
    await _broadcast?.stop();
    _broadcast = null;
  }
}

class BonjourFinder {
  BonsoirDiscovery? _discovery;
  StreamSubscription<BonsoirDiscoveryEvent>? _sub;
  final _found = StreamController<HubAddress>.broadcast();

  Stream<HubAddress> get found => _found.stream;

  Future<void> start() async {
    final discovery = BonsoirDiscovery(type: kBonjourType);
    await discovery.initialize();
    _sub = discovery.eventStream?.listen((event) {
      switch (event) {
        case BonsoirDiscoveryServiceFoundEvent():
          discovery.serviceResolver.resolveService(event.service);
        case BonsoirDiscoveryServiceResolvedEvent():
          final service = event.service;
          // Prefer an IPv4 address: simpler to show and type.
          final addresses = service.hostAddresses;
          final host = addresses.firstWhere(
            (a) => !a.contains(':'),
            orElse: () => addresses.isNotEmpty ? addresses.first : '',
          );
          if (host.isNotEmpty) {
            _found.add(HubAddress(host, service.port, name: service.name));
          }
        default:
          break;
      }
    });
    await discovery.start();
    _discovery = discovery;
  }

  Future<void> stop() async {
    await _sub?.cancel();
    await _discovery?.stop();
    _discovery = null;
  }
}
