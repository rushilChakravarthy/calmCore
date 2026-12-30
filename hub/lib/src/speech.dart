// The audience's voices and ears: speaks questions aloud and writes down what
// the speaker says, on this Mac, for free and offline.
//
// Both run in sherpa-onnx (https://github.com/k2-fsa/sherpa-onnx), with the
// Kokoro voices and NVIDIA's Parakeet speech recognition (English). They are
// downloaded once, when the therapist asks for it, into ~/.calmcore/speech.
// Sound is only on disk for the second it takes to write it down.

import 'dart:async';
import 'dart:convert';
import 'dart:ffi' show Abi;
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';

import 'listener.dart';

class SpeechException implements Exception {
  const SpeechException(this.message);

  final String message;

  @override
  String toString() => message;
}

enum SpeechState { unsupported, missing, downloading, ready }

/// One of the voices. [id] is Kokoro's number for it.
typedef Voice = ({int id, String name, String sex});

/// Clear, natural voices with a pitch that fits. Kokoro has more, but some
/// whisper, are of low quality, or don't sound like an adult in an audience.
const List<Voice> kVoices = [
  (id: 3, name: 'Heart', sex: 'f'),
  (id: 16, name: 'Michael', sex: 'm'),
  (id: 31, name: 'Alpha', sex: 'f'),
  (id: 33, name: 'Omega', sex: 'm'),
  (id: 21, name: 'Emma', sex: 'f'),
  (id: 26, name: 'George', sex: 'm'),
  (id: 2, name: 'Bella', sex: 'f'),
  (id: 14, name: 'Fenrir', sex: 'm'),
  (id: 32, name: 'Beta', sex: 'f'),
  (id: 34, name: 'Psi', sex: 'm'),
  (id: 9, name: 'Sarah', sex: 'f'),
  (id: 25, name: 'Fable', sex: 'm'),
  (id: 1, name: 'Aoede', sex: 'f'),
  (id: 18, name: 'Puck', sex: 'm'),
  (id: 5, name: 'Kore', sex: 'f'),
  (id: 22, name: 'Isabella', sex: 'f'),
];

/// The voices made for Hindi.
const _hindi = {31, 32, 33, 34};

class Speech {
  Speech({Directory? folder})
    : folder =
          folder ??
          Directory('${Platform.environment['HOME'] ?? '.'}/.calmcore/speech');

  final Directory folder;

  static const _release =
      'https://github.com/k2-fsa/sherpa-onnx/releases/download';
  static const _voices = 'kokoro-int8-multi-lang-v1_0';
  static const _ears = 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8';

  /// The program for this computer, with its checksum, because it is run.
  static final ({String name, String sha256})?
  _engine = switch (Abi.current()) {
    Abi.macosArm64 => (
      name: 'sherpa-onnx-v1.13.6-osx-arm64-shared',
      sha256:
          '19b90f21925edb21ffbc003489316353b45d31712c6e88d93eaa13a72c31cb84',
    ),
    Abi.linuxX64 => (
      name: 'sherpa-onnx-v1.13.6-linux-x64-shared',
      sha256:
          '58cc7d360fdedf9702954e8b585eb400bbee8668484bf25e4461d5d22ba439d8',
    ),
    _ => null,
  };

  static final List<({String name, String url, String? sha256, int megabytes})>
  _downloads = [
    if (_engine case (:final name, :final sha256))
      (
        name: name,
        url: '$_release/v1.13.6/$name.tar.bz2',
        sha256: sha256,
        megabytes: 20,
      ),
    (
      name: _voices,
      url: '$_release/tts-models/$_voices.tar.bz2',
      sha256: null,
      megabytes: 132,
    ),
    (
      name: _ears,
      url: '$_release/asr-models/$_ears.tar.bz2',
      sha256: null,
      megabytes: 482,
    ),
  ];

  /// Size of everything, for the download button.
  static int get megabytes =>
      _downloads.fold(0, (sum, part) => sum + part.megabytes);

  bool _downloading = false;

  /// 0 to 1 while downloading.
  double progress = 0;

  SpeechState get state {
    if (_engine == null) return SpeechState.unsupported;
    if (_downloading) return SpeechState.downloading;
    final all = _downloads.every(
      (part) => Directory('${folder.path}/${part.name}').existsSync(),
    );
    return all ? SpeechState.ready : SpeechState.missing;
  }

  /// Downloads what is missing. [onProgress] is called about once a percent.
  Future<void> install({void Function()? onProgress}) async {
    if (_downloading || state != SpeechState.missing) return;
    _downloading = true;
    progress = 0;
    final client = HttpClient();
    try {
      await folder.create(recursive: true);
      var doneMb = 0;
      for (final part in _downloads) {
        final target = Directory('${folder.path}/${part.name}');
        if (!await target.exists()) {
          final file = File('${folder.path}/${part.name}.tar.bz2');
          await _fetch(client, part.url, file, (bytes) {
            final now = min(0.99, (doneMb + bytes / 1e6) / Speech.megabytes);
            if (now - progress < 0.01) return;
            progress = now;
            onProgress?.call();
          });
          if (part.sha256 case final sum?) await _verify(file, sum);
          await _unpack(file, target);
        }
        doneMb += part.megabytes;
      }
    } on IOException {
      throw const SpeechException(
        "The download didn't finish. Check the internet connection and the "
        'free disk space, then try again.',
      );
    } finally {
      client.close(force: true);
      _downloading = false;
    }
  }

  static Future<void> _fetch(
    HttpClient client,
    String url,
    File file,
    void Function(int bytes) onBytes,
  ) async {
    final response = await (await client.getUrl(Uri.parse(url))).close();
    if (response.statusCode != HttpStatus.ok) {
      throw HttpException('${response.statusCode}');
    }
    var bytes = 0;
    await response
        .timeout(
          const Duration(seconds: 30),
          onTimeout: (sink) {
            sink.addError(const HttpException('stalled'));
            sink.close();
          },
        )
        .map((chunk) {
          onBytes(bytes += chunk.length);
          return chunk;
        })
        .pipe(file.openWrite());
    if (response.contentLength >= 0 && bytes != response.contentLength) {
      throw const HttpException('cut off');
    }
  }

  static Future<void> _verify(File file, String sum) async {
    final result = await Process.run('shasum', ['-a', '256', file.path]);
    if ('${result.stdout}'.split(' ').first == sum) return;
    await file.delete();
    throw const SpeechException(
      "The download isn't the file it should be, so it was deleted. Try again.",
    );
  }

  /// Unpacks next to the target and then renames, so that a half-unpacked
  /// folder never looks finished.
  Future<void> _unpack(File file, Directory target) async {
    final half = await Directory('${folder.path}/unpacking').create();
    final result = await Process.run('tar', [
      '-xjf',
      file.path,
      '-C',
      half.path,
    ]);
    await file.delete();
    if (result.exitCode != 0) {
      await half.delete(recursive: true);
      throw const FileSystemException('tar failed');
    }
    await Directory(
      '${half.path}/${target.uri.pathSegments.lastWhere((s) => s.isNotEmpty)}',
    ).rename(target.path);
    await half.delete(recursive: true);
  }

  /// Speaks [text]. Returns a WAV file and how long it lasts.
  Future<({Uint8List wav, Duration length})> say(
    String text,
    Voice voice,
  ) async {
    final hindi = RegExp(r'[\u0900-\u097F]').hasMatch(text);
    final id = hindi && !_hindi.contains(voice.id)
        ? (voice.sex == 'f' ? 31 : 33)
        : voice.id;
    final model = '${folder.path}/$_voices';
    return _withFile((file) async {
      await _run('sherpa-onnx-offline-tts', [
        '--kokoro-model=$model/model.int8.onnx',
        '--kokoro-voices=$model/voices.bin',
        '--kokoro-tokens=$model/tokens.txt',
        '--kokoro-data-dir=$model/espeak-ng-data',
        // Without this, names and numbers would be left out.
        '--kokoro-lang=${hindi ? 'hi' : 'en-us'}',
        '--num-threads=4',
        '--sid=$id',
        '--output-filename=${file.path}',
        text.replaceAll(RegExp(r'[*_#`"\s]+'), ' ').trim(),
      ]);
      return evenLoudness(await file.readAsBytes());
    });
  }

  /// Writes down speech: 16-bit samples at [kMicRate].
  Future<String> hear(Int16List samples) async {
    final model = '${folder.path}/$_ears';
    return _withFile((file) async {
      await file.writeAsBytes(wavFile(samples, kMicRate));
      final out = await _run('sherpa-onnx-offline', [
        '--encoder=$model/encoder.int8.onnx',
        '--decoder=$model/decoder.int8.onnx',
        '--joiner=$model/joiner.int8.onnx',
        '--tokens=$model/tokens.txt',
        '--model-type=nemo_transducer',
        '--num-threads=4',
        file.path,
      ]);
      for (final line in const LineSplitter().convert(out)) {
        if (!line.startsWith('{')) continue;
        final json = jsonDecode(line);
        if (json is Map && json['text'] is String) {
          return (json['text'] as String).trim();
        }
      }
      return '';
    });
  }

  Future<T> _withFile<T>(Future<T> Function(File file) work) async {
    final dir = await Directory.systemTemp.createTemp('calmcore');
    try {
      return await work(File('${dir.path}/sound.wav'));
    } on IOException {
      throw const SpeechException('The voice files are damaged or missing.');
    } on FormatException {
      throw const SpeechException('The voice files are damaged or missing.');
    } finally {
      await dir.delete(recursive: true);
    }
  }

  Future<String> _run(String program, List<String> args) async {
    final process = await Process.start(
      '${folder.path}/${_engine!.name}/bin/$program',
      args,
    );
    final out = process.stdout.transform(utf8.decoder).join();
    unawaited(process.stderr.drain<void>());
    final code = await process.exitCode.timeout(
      const Duration(seconds: 60),
      onTimeout: () {
        process.kill(ProcessSignal.sigkill);
        return -1;
      },
    );
    if (code != 0) {
      throw const SpeechException('The voice program stopped unexpectedly.');
    }
    return out;
  }
}

/// [samples] as a WAV file, one channel.
Uint8List wavFile(Int16List samples, int rate) {
  final bytes = ByteData(44 + samples.length * 2);
  void text(int at, String s) {
    for (var i = 0; i < 4; i++) {
      bytes.setUint8(at + i, s.codeUnitAt(i));
    }
  }

  text(0, 'RIFF');
  bytes.setUint32(4, 36 + samples.length * 2, Endian.little);
  text(8, 'WAVE');
  text(12, 'fmt ');
  bytes
    ..setUint32(16, 16, Endian.little)
    ..setUint16(20, 1, Endian.little)
    ..setUint16(22, 1, Endian.little)
    ..setUint32(24, rate, Endian.little)
    ..setUint32(28, rate * 2, Endian.little)
    ..setUint16(32, 2, Endian.little)
    ..setUint16(34, 16, Endian.little);
  text(36, 'data');
  bytes.setUint32(40, samples.length * 2, Endian.little);
  for (var i = 0; i < samples.length; i++) {
    bytes.setInt16(44 + i * 2, samples[i], Endian.little);
  }
  return bytes.buffer.asUint8List();
}

/// Brings a voice to the same loudness as the others. They differ by a factor
/// of three as they come.
({Uint8List wav, Duration length}) evenLoudness(Uint8List wav) {
  final data = ByteData.sublistView(wav);
  if (wav.length < 46 || data.getUint32(36, Endian.little) != 0x61746164) {
    throw const FormatException('not a plain WAV file');
  }
  final rate = data.getUint32(24, Endian.little);
  final samples = Int16List.fromList([
    for (var i = 44; i + 1 < wav.length; i += 2)
      data.getInt16(i, Endian.little),
  ]);
  var sum = 0.0;
  var peak = 1;
  for (final s in samples) {
    sum += s * s;
    peak = max(peak, s.abs());
  }
  final level = sqrt(sum / samples.length);
  final gain = min(32768 * 0.09 / max(level, 1), 32000 / peak);
  for (var i = 0; i < samples.length; i++) {
    samples[i] = (samples[i] * gain).round();
  }
  return (
    wav: wavFile(samples, rate),
    length: Duration(milliseconds: samples.length * 1000 ~/ rate),
  );
}
