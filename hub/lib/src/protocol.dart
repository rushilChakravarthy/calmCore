// CalmCore wire protocol, version 1.
//
// Every message is one JSON object sent as a WebSocket text frame:
//   {"type": "...", "from": "...", "ts": 1734420000000, "payload": {...}}
// `ts` is the sender's clock in milliseconds since the Unix epoch.
// See protocol/README.md at the repository root for the full list.
//
// Plain Dart. The browser pages (web/*.js) speak the same JSON.

import 'dart:convert';

const int kProtocolVersion = 1;

/// TCP port the Mac hub listens on for WebSocket connections.
const int kHubPort = 8765;

/// HTTPS (and wss) port. The headset's browser needs https for VR.
const int kHubTlsPort = 8443;

/// WebSocket path on the hub.
const String kWsPath = '/ws';

/// WebSocket path for the therapist console (the web page).
const String kConsolePath = '/console';

/// Message types.
abstract final class MsgType {
  static const hello = 'hello'; // client -> hub
  static const welcome = 'welcome'; // hub -> client
  static const ping = 'ping'; // hub -> client
  static const pong = 'pong'; // client -> hub
  static const intensitySet = 'intensity.set'; // hub -> client
  static const sessionState = 'session.state'; // hub -> device
  static const sessionPause = 'session.pause'; // console or device -> hub
  static const sessionResume = 'session.resume'; // console -> hub
  static const viewPose = 'view.pose'; // device -> hub -> console
  static const intensityRequest = 'intensity.request'; // device -> hub
  static const headsetControl = 'session.headsetControl'; // console -> hub
  static const sudsReport = 'suds.report'; // console or device -> hub
  static const consoleState = 'console.state'; // hub -> console
  static const consolePingAll = 'console.pingAll'; // console -> hub
  static const sceneSet = 'scene.set'; // console -> hub
  static const audienceState = 'audience.state'; // hub -> device
  static const audienceSet = 'audience.set'; // console -> hub
  static const audienceAsk = 'audience.ask'; // console -> hub
  static const audienceAnswered = 'audience.answered'; // console -> hub
  static const audienceApplaud =
      'audience.applaud'; // console -> hub -> device, console
  static const audienceSaid = 'audience.said'; // device -> hub
  static const audienceAnswer = 'audience.answer'; // console -> hub
  static const audienceListen = 'audience.listen'; // console -> hub
  static const audienceAuto = 'audience.auto'; // console -> hub
  static const speechInstall = 'speech.install'; // console -> hub
  static const questionsSuggest = 'questions.suggest'; // console -> hub
  static const questionsSuggested = 'questions.suggested'; // hub -> console
}

/// The VR scenes, each served at `/<name>`.
abstract final class SceneName {
  static const heights = 'heights';
  static const speaking = 'speaking';
  static const interview = 'interview';
  static const all = {heights, speaking, interview};
}

/// People in the public speaking hall at intensity 1.
const int kMaxAudience = 500;

/// Interviewers in the job interview at intensity 1.
const int kMaxPanel = 5;

/// The people at the front are drawn in full and can stand up and ask. The
/// scene seats a woman, a man, a woman and so on, so the voice always fits.
const int kAskers = 44;

/// How the audience, or the interviewers, behave.
const Set<String> kAudienceMoods = {'friendly', 'neutral', 'bored', 'tough'};

/// Device roles a client can announce in `hello`.
abstract final class Role {
  static const quest = 'quest';
  static const phone = 'phone';
  static const tool = 'tool'; // test clients and scripts
}

class Message {
  Message(this.type, this.from, {Map<String, dynamic>? payload, int? ts})
    : payload = payload ?? const {},
      ts = ts ?? DateTime.now().millisecondsSinceEpoch;

  final String type;
  final String from;
  final int ts;
  final Map<String, dynamic> payload;

  String encode() =>
      jsonEncode({'type': type, 'from': from, 'ts': ts, 'payload': payload});

  /// Returns null when [raw] is not a valid CalmCore message.
  static Message? tryDecode(Object? raw) {
    if (raw is! String) return null;
    try {
      final json = jsonDecode(raw);
      if (json is! Map<String, dynamic>) return null;
      final type = json['type'];
      if (type is! String) return null;
      final payload = json['payload'];
      return Message(
        type,
        json['from'] is String ? json['from'] as String : '',
        payload: payload is Map<String, dynamic> ? payload : const {},
        ts: json['ts'] is int ? json['ts'] as int : 0,
      );
    } on FormatException {
      return null;
    }
  }

  @override
  String toString() => 'Message($type from $from: $payload)';
}

/// Where a hub can be reached.
class HubAddress {
  const HubAddress(this.host, this.port, {this.name = 'CalmCore hub'});

  final String host;
  final int port;
  final String name;

  Uri get wsUri => Uri(scheme: 'ws', host: host, port: port, path: kWsPath);

  /// Parses user input such as `192.168.1.20`, `192.168.1.20:8765` or a full
  /// `ws://` URL. Returns null if it cannot be understood.
  static HubAddress? parse(String input) {
    final text = input.trim();
    if (text.isEmpty) return null;
    final uri = Uri.tryParse(text.contains('://') ? text : 'ws://$text');
    if (uri == null || uri.host.isEmpty) return null;
    return HubAddress(uri.host, uri.hasPort ? uri.port : kHubPort);
  }

  @override
  bool operator ==(Object other) =>
      other is HubAddress && other.host == host && other.port == port;

  @override
  int get hashCode => Object.hash(host, port);

  @override
  String toString() => '$host:$port';
}
