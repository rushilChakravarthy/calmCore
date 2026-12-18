// Bonjour (mDNS) advertising for the hub, so phones find it without typing an
// address. Uses the `dns-sd` command that ships with macOS, so the hub needs
// no plugins. On other systems it reports itself off and the UDP beacon and
// typed addresses still work.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'protocol.dart';

class BonjourAdvertiser {
  BonjourAdvertiser({required this.hubName, required this.port});

  final String hubName;
  final int port;
  Process? _process;

  /// Starts advertising. Throws [UnsupportedError] when `dns-sd` is missing.
  Future<void> start() async {
    if (_process != null) return;
    if (!Platform.isMacOS) {
      throw UnsupportedError('Bonjour advertising needs macOS (dns-sd)');
    }
    final process = await Process.start('dns-sd', [
      '-R',
      hubName,
      kBonjourType,
      'local',
      '$port',
      'protocol=$kProtocolVersion',
    ]);
    _process = process;
    // dns-sd prints "Name now registered and active" once it is advertising.
    final registered = Completer<void>();
    process.stdout.transform(utf8.decoder).listen((text) {
      if (text.contains('registered') && !registered.isCompleted) {
        registered.complete();
      }
    });
    process.stderr.drain<void>();
    unawaited(
      process.exitCode.then((code) {
        if (!registered.isCompleted) {
          registered.completeError(StateError('dns-sd exited with code $code'));
        }
        _process = null;
      }),
    );
    await registered.future.timeout(const Duration(seconds: 5));
  }

  void stop() {
    _process?.kill();
    _process = null;
  }
}
