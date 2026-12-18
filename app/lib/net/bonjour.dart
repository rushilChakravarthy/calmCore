// Bonjour (mDNS) discovery through the bonsoir plugin. The hub on the Mac
// advertises `_calmcore._tcp` (hub/lib/src/bonjour.dart); phones browse for it.

import 'dart:async';

import 'package:bonsoir/bonsoir.dart';

import 'package:calmcore_hub/calmcore_hub.dart';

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
