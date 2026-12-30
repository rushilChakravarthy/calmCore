// The CalmCore hub. Run it on the Mac, then open the console in a browser:
//   dart run bin/calmcore_hub.dart
//   open http://localhost:8765
//
// Options:
//   --port 8765          WebSocket and web port
//   --name "CalmCore"    name shown to devices
//   --remote-console     let other computers on the network open the console
//   --no-open            do not open the browser on start
//   --model gemma4:e2b   another Ollama model for the audience's questions
//
// The public speaking audience's questions are written by a free AI model on
// this Mac, if Ollama is running (see the README). Without it, questions are
// typed or picked from a list. Voices and listening are downloaded from the
// console.
//
// The VR scenes are served over HTTPS on port 8443, because the headset
// browser only allows VR on https pages. The certificate is self-signed.
import 'dart:async';
import 'dart:io';
import 'dart:isolate';

import 'package:calmcore_hub/calmcore_hub.dart';

Future<void> main(List<String> args) async {
  int option(String name, int fallback) {
    final i = args.indexOf(name);
    return i >= 0 && i + 1 < args.length ? int.parse(args[i + 1]) : fallback;
  }

  String text(String name, String fallback) {
    final i = args.indexOf(name);
    return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
  }

  final tls = await _certificate();
  final model = text('--model', AudienceAi.defaultModel);
  if (AudienceAi.isCloudModel(model)) {
    stderr.writeln(
      '$model runs on a server, not on this Mac, so notes about the session '
      'would leave it. Pick another model.',
    );
    exit(1);
  }
  final hub = HubServer(
    tls: tls.context,
    port: option('--port', kHubPort),
    hubName: text('--name', 'CalmCore Mac'),
    webRoot: await _webRoot(),
    allowRemoteConsole: args.contains('--remote-console'),
    ai: AudienceAi(model: model),
    speech: Speech(),
  );
  try {
    await hub.start();
  } on SocketException catch (e) {
    stderr.writeln(
      'Could not listen on port ${hub.port}: ${e.osError?.message ?? e.message}',
    );
    stderr.writeln('Is the hub already running? Close it, or use --port 8770.');
    exit(1);
  }
  hub.statusLines['Console and test page'] = 'Port ${hub.boundPort}';
  hub.statusLines['Headset (HTTPS)'] = hub.boundTlsPort != null
      ? 'Port ${hub.boundTlsPort}'
      : 'Off: ${tls.problem}';

  Future<void> refreshAddresses() async {
    try {
      final now = await localIPv4Addresses();
      if (now.join() != hub.addresses.join()) {
        hub.addresses = now;
        hub.statusChanged();
      }
    } on Object {
      // Keep the last list.
    }
  }

  await refreshAddresses();
  // Wi-Fi can change while the hub runs (e.g. switching to a hotspot).
  Timer.periodic(const Duration(seconds: 5), (_) => refreshAddresses());

  final consoleUrl = 'http://localhost:${hub.boundPort}';
  stdout
    ..writeln('CalmCore hub is running.')
    ..writeln('  Console:  $consoleUrl  (open this in a browser on this Mac)')
    ..writeln(
      '  Quest: ${hub.boundTlsPort == null ? 'needs HTTPS (off)' : hub.addresses.map((a) => 'https://$a:${hub.boundTlsPort}/${hub.scene}').join(' or ')} (moves to the scene picked on the console)',
    )
    ..writeln(
      '  Test page for any device: open ${hub.addresses.map((a) => 'http://$a:${hub.boundPort}/device').join(' or ')} in its browser',
    )
    ..writeln(
      '  ${hub.statusLines.entries.map((e) => '${e.key}: ${e.value}').join('\n  ')}',
    )
    ..writeln('Press Ctrl+C to stop.');

  var last = '';
  hub.changes.listen((_) {
    final line =
        '${hub.devices.length} device(s): '
        '${hub.devices.map((d) => d.name).join(', ')}';
    if (line != last) {
      last = line;
      stdout.writeln(line);
    }
  });

  if (Platform.isMacOS && !args.contains('--no-open')) {
    unawaited(
      Process.run('open', [consoleUrl]).then((_) {}, onError: (Object _) {}),
    );
  }

  ProcessSignal.sigint.watch().listen((_) async {
    await hub.dispose();
    exit(0);
  });
}

/// The `web/` folder next to this package's `lib/`.
Future<Directory> _webRoot() async {
  final lib = await Isolate.resolvePackageUri(
    Uri.parse('package:calmcore_hub/'),
  );
  if (lib != null) return Directory.fromUri(lib.resolve('../web/'));
  return Directory('${File.fromUri(Platform.script).parent.parent.path}/web');
}

/// A self-signed certificate in ~/.calmcore, made with openssl on first run.
/// The headset browser warns about it once; choose Advanced, then Proceed.
Future<({SecurityContext? context, String problem})> _certificate() async {
  final home = Platform.environment['HOME'] ?? '.';
  final dir = Directory('$home/.calmcore');
  final cert = File('${dir.path}/cert.pem');
  final key = File('${dir.path}/key.pem');
  try {
    if (!await cert.exists() || !await key.exists()) {
      await dir.create(recursive: true);
      final result = await Process.run('openssl', [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-sha256',
        '-days',
        '825',
        '-subj',
        '/CN=CalmCore hub',
        '-keyout',
        key.path,
        '-out',
        cert.path,
      ]);
      if (result.exitCode != 0) {
        return (context: null, problem: 'openssl failed: ${result.stderr}');
      }
    }
    final context = SecurityContext()
      ..useCertificateChain(cert.path)
      ..usePrivateKey(key.path);
    return (context: context, problem: '');
  } on Object catch (e) {
    return (context: null, problem: '$e');
  }
}
