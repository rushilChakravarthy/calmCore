// Finds the stretches of speech in the microphone's sound, so that only those
// are written down, and tells how long the speaker has been quiet.
//
// Time is counted in sound received, not on the clock: nothing runs on while
// the session is paused.

import 'dart:math';
import 'dart:typed_data';

/// Samples per second the headset sends: 16-bit, one channel.
const int kMicRate = 16000;

class SpeechListener {
  SpeechListener({required this.onStart, required this.onSpeech});

  /// Someone started talking.
  final void Function() onStart;

  /// They paused: one stretch of speech, as 16-bit samples.
  final void Function(Int16List samples) onSpeech;

  static const _frame = kMicRate ~/ 50; // 20 ms
  static const _before = 15; // frames kept from before speech is noticed
  static const _pause = 40; // quiet frames that end a stretch (0.8 s)
  static const _longest = 25 * 50; // cut endless speech into pieces
  static const _shortest = 12; // loud frames; less is a cough or a bump

  final _partial = BytesBuilder(copy: false);
  // Loudness of the last 6 s, to know the background. It starts out as quiet,
  // for someone who is already talking.
  final _levels = List.filled(50, 0.0, growable: true);
  final _stretch = <Int16List>[];
  int _loud = 0; // loud frames in this stretch
  int _run = 0; // loud frames in a row, while waiting
  int _quiet = 0;

  bool speaking = false;

  /// How long it has been quiet, up to the sound received last.
  Duration get quietFor => Duration(milliseconds: _quiet * 20);

  void add(Uint8List pcm) {
    _partial.add(pcm);
    if (_partial.length < _frame * 2) return;
    final bytes = _partial.takeBytes();
    final whole = bytes.length ~/ (_frame * 2) * (_frame * 2);
    for (var i = 0; i < whole; i += _frame * 2) {
      final data = ByteData.sublistView(bytes, i, i + _frame * 2);
      _add(
        Int16List.fromList([
          for (var j = 0; j < _frame; j++) data.getInt16(j * 2, Endian.little),
        ]),
      );
    }
    _partial.add(Uint8List.sublistView(bytes, whole));
  }

  void _add(Int16List frame) {
    var sum = 0.0;
    for (final s in frame) {
      sum += s * s;
    }
    final level = sqrt(sum / frame.length) / 32768;
    _levels.add(level);
    if (_levels.length > 300) _levels.removeAt(0);
    final sorted = [..._levels]..sort();
    final background = sorted[sorted.length ~/ 10];
    final loud = level > max(0.01, background * 3);

    _quiet = loud ? 0 : _quiet + 1;
    _stretch.add(frame);
    if (!speaking) {
      _run = loud ? _run + 1 : 0;
      if (_stretch.length > _before) _stretch.removeAt(0);
      if (_run < 3) return;
      speaking = true;
      _loud = _run;
      onStart();
      return;
    }
    if (loud) _loud++;
    if (_quiet >= _pause || _stretch.length >= _longest) finish();
  }

  /// Ends the stretch now, if there is one.
  void finish() {
    if (!speaking) return;
    speaking = false;
    _run = 0;
    final samples = Int16List.fromList([for (final f in _stretch) ...f]);
    _stretch.clear();
    if (_loud >= _shortest) onSpeech(samples);
  }

  /// Forgets everything but the level of the background.
  void reset() {
    speaking = false;
    _run = _quiet = _loud = 0;
    _stretch.clear();
    _partial.clear();
  }
}
