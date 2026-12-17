import 'dart:async';
import 'dart:io';

import 'package:material_ui/material_ui.dart';

import '../core/beacon.dart';
import '../core/hub_client.dart';
import '../core/protocol.dart';
import '../net/bonjour.dart';
import 'intensity_view.dart';

/// Phone app (Android and iPhone): finds the Mac hub and stays connected.
class ClientScreen extends StatefulWidget {
  const ClientScreen({super.key});

  @override
  State<ClientScreen> createState() => _ClientScreenState();
}

class _ClientScreenState extends State<ClientScreen> {
  late final HubClient _client = HubClient(
    name: _deviceName(),
    role: Role.phone,
    platform: Platform.operatingSystem,
  );
  final _bonjour = BonjourFinder();
  final _beacon = BeaconListener();
  final _addressField = TextEditingController();
  final _subs = <StreamSubscription<Object?>>[];

  /// True once the user typed an address; discovery then stops steering.
  bool _manual = false;
  HubAddress? _discovered;

  @override
  void initState() {
    super.initState();
    _subs.add(_client.changes.listen((_) => setState(() {})));
    _startDiscovery();
  }

  Future<void> _startDiscovery() async {
    // Bonjour works on iPhone and Android. The UDP beacon is a second path on
    // Android; on iPhone it usually stays silent, which is fine.
    try {
      await _bonjour.start();
      _subs.add(_bonjour.found.listen(_onFound));
    } on Object {
      // Ignore: the beacon or manual entry still work.
    }
    try {
      await _beacon.start();
      _subs.add(_beacon.found.listen(_onFound));
    } on Object {
      // Ignore.
    }
  }

  void _onFound(HubAddress address) {
    _discovered = address;
    if (!_manual) _client.connectTo(address);
    if (mounted) setState(() {});
  }

  void _connectManually() {
    final address = HubAddress.parse(_addressField.text);
    if (address == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Type the address shown on the Mac, like 192.168.1.20')),
      );
      return;
    }
    _manual = true;
    _client.connectTo(address);
    FocusScope.of(context).unfocus();
  }

  @override
  void dispose() {
    for (final s in _subs) {
      s.cancel();
    }
    _bonjour.stop();
    _beacon.dispose();
    _client.dispose();
    _addressField.dispose();
    super.dispose();
  }

  static String _deviceName() {
    if (Platform.isIOS) return 'iPhone';
    if (Platform.isAndroid) return 'Android phone';
    return '${Platform.operatingSystem} test client';
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final (statusText, statusColor) = switch (_client.status) {
      ClientStatus.connected => ('Connected to ${_client.hubName ?? 'hub'}', Colors.green),
      ClientStatus.connecting => ('Connecting to ${_client.target}…', Colors.orange),
      ClientStatus.reconnecting => ('Reconnecting to ${_client.target}…', Colors.orange),
      ClientStatus.idle => ('Looking for the Mac…', theme.colorScheme.outline),
    };
    final rtt = _client.rttMs;
    return Scaffold(
      appBar: AppBar(title: Text('CalmCore · ${_client.name}')),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(24),
          children: [
            Row(children: [
              Icon(Icons.circle, size: 14, color: statusColor),
              const SizedBox(width: 8),
              Expanded(child: Text(statusText, style: theme.textTheme.titleMedium)),
            ]),
            const SizedBox(height: 4),
            Text(
              rtt == null ? 'Round trip: waiting for a ping' : 'Round trip: ${rtt.toStringAsFixed(1)} ms',
              style: theme.textTheme.bodyMedium,
            ),
            if (_discovered != null)
              Text('Found hub at $_discovered', style: theme.textTheme.bodySmall),
            const SizedBox(height: 32),
            Center(child: IntensityView(value: _client.intensity, size: 200)),
            const SizedBox(height: 8),
            Center(
              child: Text('Intensity ${_client.intensity.toStringAsFixed(2)}',
                  style: theme.textTheme.headlineSmall),
            ),
            const SizedBox(height: 32),
            Text('Can\'t find the Mac? Type the address it shows:', style: theme.textTheme.bodyMedium),
            const SizedBox(height: 8),
            Row(children: [
              Expanded(
                child: TextField(
                  controller: _addressField,
                  keyboardType: TextInputType.url,
                  decoration: const InputDecoration(
                    hintText: '192.168.1.20:$kHubPort',
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                  onSubmitted: (_) => _connectManually(),
                ),
              ),
              const SizedBox(width: 8),
              FilledButton(onPressed: _connectManually, child: const Text('Connect')),
            ]),
          ],
        ),
      ),
    );
  }
}
