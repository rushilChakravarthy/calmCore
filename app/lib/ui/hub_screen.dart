import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../core/beacon.dart';
import '../core/hub_server.dart';
import '../core/protocol.dart';
import '../net/bonjour.dart';
import 'intensity_view.dart';

/// Mac app: runs the hub and shows every connected device.
class HubScreen extends StatefulWidget {
  const HubScreen({super.key});

  @override
  State<HubScreen> createState() => _HubScreenState();
}

class _HubScreenState extends State<HubScreen> {
  static const _hubName = 'CalmCore Mac';

  final _hub = HubServer(hubName: _hubName);
  late final _beacon = BeaconSender(hubName: _hubName, hubPort: kHubPort);
  late final _bonjour = BonjourAdvertiser(hubName: _hubName, port: kHubPort);
  StreamSubscription<void>? _sub;
  Timer? _ticker;

  List<String> _addresses = const [];
  String _hubStatus = 'Starting…';
  String _beaconStatus = 'Starting…';
  String _bonjourStatus = 'Starting…';

  @override
  void initState() {
    super.initState();
    _sub = _hub.changes.listen((_) => setState(() {}));
    // Refresh "connected for" times once a second.
    _ticker = Timer.periodic(const Duration(seconds: 1), (_) => setState(() {}));
    _start();
  }

  Future<void> _start() async {
    try {
      await _hub.start();
      _hubStatus = 'Listening on port ${_hub.boundPort}';
    } on Object catch (e) {
      _hubStatus = 'Could not start: $e';
    }
    try {
      await _beacon.start();
      _beaconStatus = 'Broadcasting on UDP $kBeaconPort';
    } on Object catch (e) {
      _beaconStatus = 'Off: $e';
    }
    try {
      await _bonjour.start();
      _bonjourStatus = 'Advertising $kBonjourType';
    } on Object catch (e) {
      _bonjourStatus = 'Off: $e';
    }
    try {
      _addresses = await localIPv4Addresses();
    } on Object {
      _addresses = const [];
    }
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    _ticker?.cancel();
    _sub?.cancel();
    _beacon.stop();
    _bonjour.stop();
    _hub.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final devices = _hub.devices;
    return Scaffold(
      appBar: AppBar(title: const Text('CalmCore hub')),
      body: ListView(
        padding: const EdgeInsets.all(24),
        children: [
          _Section(
            title: 'Hub',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                _StatusLine(label: 'Server', value: _hubStatus),
                _StatusLine(label: 'Quest discovery', value: _beaconStatus),
                _StatusLine(label: 'Phone discovery', value: _bonjourStatus),
                const SizedBox(height: 8),
                Text('Manual address (type this on a device if it cannot find the hub):',
                    style: theme.textTheme.bodySmall),
                for (final a in _addresses)
                  SelectableText('$a:$kHubPort', style: theme.textTheme.titleMedium),
                if (_addresses.isEmpty)
                  Text('No network address found. Is Wi-Fi on?', style: theme.textTheme.bodyMedium),
              ],
            ),
          ),
          _Section(
            title: 'Intensity',
            child: Row(
              children: [
                IntensityView(value: _hub.intensity, size: 96),
                const SizedBox(width: 16),
                Expanded(
                  child: Slider(
                    value: _hub.intensity,
                    divisions: 100,
                    label: _hub.intensity.toStringAsFixed(2),
                    onChanged: _hub.setIntensity,
                  ),
                ),
                SizedBox(
                  width: 48,
                  child: Text(_hub.intensity.toStringAsFixed(2), style: theme.textTheme.titleMedium),
                ),
              ],
            ),
          ),
          _Section(
            title: 'Devices (${devices.length})',
            trailing: FilledButton.tonal(
              onPressed: devices.isEmpty ? null : _hub.pingAll,
              child: const Text('Ping all'),
            ),
            child: devices.isEmpty
                ? const Padding(
                    padding: EdgeInsets.symmetric(vertical: 12),
                    child: Text('Waiting for the Quest and phones to connect…'),
                  )
                : Column(children: [for (final d in devices) _DeviceTile(device: d)]),
          ),
        ],
      ),
    );
  }
}

class _DeviceTile extends StatelessWidget {
  const _DeviceTile({required this.device});

  final ConnectedDevice device;

  @override
  Widget build(BuildContext context) {
    final icon = switch (device.role) {
      Role.quest => Icons.vrpano_outlined,
      Role.phone => Icons.smartphone,
      _ => Icons.developer_board,
    };
    final rtt = device.rttMs;
    final since = DateTime.now().difference(device.connectedAt);
    return ListTile(
      contentPadding: EdgeInsets.zero,
      leading: Icon(icon),
      title: Text(device.name),
      subtitle: Text('${device.platform} · connected ${_duration(since)}'),
      trailing: Text(rtt == null ? '…' : '${rtt.toStringAsFixed(1)} ms',
          style: Theme.of(context).textTheme.titleMedium),
    );
  }

  static String _duration(Duration d) =>
      d.inMinutes > 0 ? '${d.inMinutes} min ${d.inSeconds % 60} s' : '${d.inSeconds} s';
}

class _Section extends StatelessWidget {
  const _Section({required this.title, required this.child, this.trailing});

  final String title;
  final Widget child;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    return Card(
      margin: const EdgeInsets.only(bottom: 16),
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(children: [
              Expanded(child: Text(title, style: Theme.of(context).textTheme.titleLarge)),
              ?trailing,
            ]),
            const SizedBox(height: 8),
            child,
          ],
        ),
      ),
    );
  }
}

class _StatusLine extends StatelessWidget {
  const _StatusLine({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 2),
        child: Text('$label: $value'),
      );
}
