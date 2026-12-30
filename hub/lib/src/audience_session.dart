// The audience of the public speaking scene and the panel of the job
// interview: how they behave, who asks what, and the conversation that follows.
//
// One question goes like this:
//   asking     someone raises a hand, stands up and says it
//   listening  the speaker answers; the headset's microphone is written down
//   judging    they've been quiet for a while: does the answer do?
//   asking     again: a thank you, after which the person sits down, or, if
//              the answer was weak, what is still missing
// The therapist can step in at every point, and everything waits while the
// session is paused.
//
// A whole interview is a row of these: the lead interviewer welcomes the
// candidate and asks about them, the panel takes turns, and the lead says
// goodbye after the last question.

import 'dart:async';
import 'dart:math';
import 'dart:typed_data';

import 'audience_ai.dart';
import 'listener.dart';
import 'protocol.dart';
import 'speech.dart';

enum AskPhase { asking, listening, judging }

class _Turn {
  _Turn.audience(this.text) : speaker = false;
  _Turn.speaker(this.text) : speaker = true;

  final bool speaker;
  String text;

  /// For the speaker's turns, once judged.
  AnswerQuality? quality;
  String missing = '';

  Map<String, dynamic> toJson() => {
    'speaker': speaker,
    'text': text,
    'quality': quality?.name,
    'missing': missing,
  };
}

/// One person's question and everything said about it.
class _Exchange {
  _Exchange(this.id, this.seat, this.setting);

  final int id;
  final Setting setting;

  /// Who asks, counted from the best seat. They always have the same voice.
  final int seat;
  Voice get voice {
    final fitting = [
      for (final v in kVoices)
        if (v.sex == (seat.isEven ? 'f' : 'm')) v,
    ];
    return fitting[seat ~/ 2 % fitting.length];
  }

  final turns = <_Turn>[];
  AskPhase phase = AskPhase.asking;

  /// The line now being said is the last one: the person sits down after it.
  bool closing = false;
  int pushbacks = 0;

  /// Where the headset finds the line's sound. Null while it is being made,
  /// empty if there is none.
  String? audio;

  /// How long the line takes to say.
  Duration length = Duration.zero;

  Map<String, dynamic> toJson() => {
    'id': id,
    'turns': [for (final t in turns) t.toJson()],
  };
}

/// What the therapist chose, kept for each setting.
class _Setup {
  String mood = 'friendly';

  /// Of the talk, or the job.
  String topic = '';

  /// What was said in the talk, or what is known about the candidate.
  String said = '';
}

class AudienceSession {
  AudienceSession({
    required this.ai,
    required this.speech,
    required this.autoAskAfter,
    required this.answerQuiet,
    required this.isOpen,
    required this.setting,
    required this.people,
    required this.isPaused,
    required this.changed,
    required this.notify,
  });

  /// Null: no questions by itself and no judging.
  final AudienceAi? ai;

  /// Null: no voices from the hub and no listening.
  final Speech? speech;

  /// How long the room is quiet before the audience asks by itself.
  final Duration autoAskAfter;

  /// How long the speaker is quiet before an answer counts as finished.
  final Duration answerQuiet;

  /// True in a scene where people ask questions.
  final bool Function() isOpen;
  final Setting Function() setting;

  /// How many people are in the room. None in another scene.
  final int Function() people;
  final bool Function() isPaused;

  /// Something the headset must know changed.
  final void Function() changed;

  /// Something only the console shows changed.
  final void Function() notify;

  final _setups = {for (final s in Setting.values) s: _Setup()};
  _Setup get _setup => _setups[setting()]!;
  String get _mood => _setup.mood;
  String get _topic => _setup.topic;
  String get _said => _setup.said;
  bool get _interview => setting() == Setting.interview;

  String get mood => _mood;

  _Exchange? _now;
  final _past = <_Exchange>[]; // newest first
  int _exchangeSeq = 0;
  final _clips = <String, Uint8List>{};
  Timer? _spokenTimer;

  /// What the person standing said last.
  String? get question => _now?.turns.lastWhere((t) => !t.speaker).text;
  AskPhase? get phase => _now?.phase;

  /// The sound of a line, for the headset.
  Uint8List? clip(String name) => _clips[name];

  /// Changes how the people behave, the topic of the talk or the job, and what
  /// the speaker has [said] or is known about the candidate, which only the AI
  /// model reads.
  void set({String? mood, String? topic, String? said}) {
    final before = (_mood, _topic, _said);
    if (mood != null && kAudienceMoods.contains(mood)) _setup.mood = mood;
    if (topic != null) _setup.topic = clipText(topic, 120);
    if (said != null) _setup.said = _lastPart(said.trim());
    if (before != (_mood, _topic, _said)) _forgetWritten();
    changed();
    _planAutoAsk();
  }

  // -------------------------------------------------------------- one question

  /// Has someone ask [text]. Ignored while paused, with an empty room, or in
  /// another scene.
  void ask(String text) {
    final line = clipText(text, 300);
    if (line.isEmpty || isPaused() || people() == 0) return;
    _endExchange();
    final id = ++_exchangeSeq;
    // Interviewers take turns, starting with the lead.
    final int seat = _interview
        ? _turnsTaken++ % people()
        : (id * 7 + 2) % min(people(), kAskers);
    final exchange = _Exchange(id, seat, setting());
    _now = exchange;
    _asked.add(line);
    if (_asked.length > 15) _asked.removeAt(0);
    _say(exchange, line);
  }

  /// The therapist moves on, or the person is done: they sit down.
  void finish() {
    if (_now == null) return;
    _endExchange();
    changed();
    _planAutoAsk();
  }

  void _endExchange() {
    final exchange = _now;
    if (exchange == null) return;
    _spokenTimer?.cancel();
    _now = null;
    _listener.reset();
    _past.insert(0, exchange);
    if (_past.length > 20) _past.removeLast();
  }

  /// The person standing says [line].
  Future<void> _say(_Exchange exchange, String line) async {
    exchange
      ..turns.add(_Turn.audience(line))
      ..phase = AskPhase.asking
      ..audio = null
      ..length = Duration(
        milliseconds: 600 + 380 * line.split(RegExp(r'\s+')).length,
      );
    final turn = exchange.turns.length;
    _autoTimer?.cancel();
    changed();
    var audio = '';
    final speech = this.speech;
    if (speech != null && speech.state == SpeechState.ready) {
      try {
        final said = await speech.say(line, exchange.voice);
        final name = '${exchange.id}-$turn.wav';
        _clips[name] = said.wav;
        if (_clips.length > 8) _clips.remove(_clips.keys.first);
        audio = '/speech/$name';
        exchange.length = said.length;
      } on SpeechException catch (e) {
        _speechProblem = e.message;
      }
    }
    if (_now != exchange || exchange.turns.length != turn) return;
    exchange.audio = audio;
    changed();
    _waitForLine();
  }

  // The headset says when a line has been said. If it doesn't, for example
  // because no scene is open, carry on after a while anyway.
  void _waitForLine() {
    _spokenTimer?.cancel();
    final exchange = _now;
    if (exchange == null ||
        exchange.phase != AskPhase.asking ||
        exchange.audio == null ||
        isPaused()) {
      return;
    }
    _spokenTimer = Timer(
      exchange.length + const Duration(seconds: 8),
      () => lineSaid(exchange.id, exchange.turns.length),
    );
  }

  /// The headset finished saying the line [turn] of question [id].
  void lineSaid(Object? id, Object? turn) {
    final exchange = _now;
    if (exchange == null ||
        isPaused() ||
        exchange.phase != AskPhase.asking ||
        exchange.id != id ||
        exchange.turns.length != turn) {
      return;
    }
    _spokenTimer?.cancel();
    if (exchange.closing) {
      finish();
      return;
    }
    exchange.phase = AskPhase.listening;
    _listener.reset();
    _finishNow = false;
    changed();
  }

  /// The speaker's answer, typed by the therapist.
  void answer(String text) {
    final line = clipText(text, 2000);
    final exchange = _now;
    if (line.isEmpty || exchange == null) return;
    if (exchange.closing || exchange.phase == AskPhase.judging) return;
    _spokenTimer?.cancel();
    exchange.phase = AskPhase.listening;
    _addAnswer(exchange, line);
    unawaited(_judge(exchange));
  }

  /// The therapist says the speaker has finished answering.
  void answerDone() {
    if (_now?.phase != AskPhase.listening) return;
    _finishNow = true;
    _listener.finish();
    _maybeJudge();
  }

  void _addAnswer(_Exchange exchange, String text) {
    final last = exchange.turns.last;
    if (last.speaker) {
      last.text = clipText('${last.text} $text', 4000);
    } else {
      exchange.turns.add(_Turn.speaker(text));
    }
  }

  void _maybeJudge() {
    final exchange = _now;
    if (exchange == null ||
        exchange.phase != AskPhase.listening ||
        !exchange.turns.last.speaker ||
        _transcribing > 0 ||
        _listener.speaking ||
        isPaused()) {
      return;
    }
    if (_finishNow || _listener.quietFor >= answerQuiet) {
      unawaited(_judge(exchange));
    }
  }

  Future<void> _judge(_Exchange exchange) async {
    final ai = this.ai;
    _finishNow = false;
    if (ai == null) {
      changed();
      return; // the therapist decides
    }
    exchange.phase = AskPhase.judging;
    _aiProblem = '';
    changed();
    final turns = exchange.turns;
    final answer = turns.last;
    final heard = answer.text;
    // If they go on talking, this is no longer about the whole answer.
    bool current() =>
        _now == exchange &&
        exchange.phase == AskPhase.judging &&
        answer.text == heard;
    try {
      final verdict = await ai.judge(
        setting: exchange.setting,
        topic: _topic,
        question: turns.first.text,
        answer: heard,
        mood: _mood,
        before: [
          for (final t in turns.sublist(1, turns.length - 1))
            (speaker: t.speaker, text: t.text),
        ],
      );
      if (!current()) return;
      answer
        ..quality = verdict.quality
        ..missing = verdict.missing;
      final happy = verdict.satisfies(_mood);
      // Nobody is kept on the spot for ever.
      final most = _mood == 'friendly' || _mood == 'bored' ? 1 : 2;
      if (happy || exchange.pushbacks >= most) {
        exchange.closing = true;
        await _say(
          exchange,
          happy
              ? verdict.thanks
              : "All right, let's leave it there. Thank you.",
        );
      } else {
        exchange.pushbacks++;
        await _say(exchange, verdict.pushback);
      }
    } on AudienceAiException catch (e) {
      if (!current()) return;
      _aiProblem = e.message;
      exchange.phase = AskPhase.listening;
      _listener.reset();
      changed();
    }
  }

  // ---------------------------------------------------------------- listening

  /// False when the therapist doesn't want the microphone used.
  bool get listen => _listen;
  bool _listen = true;
  String _speechProblem = '';
  bool _finishNow = false;
  int _transcribing = 0;
  Future<void> _transcripts = Future.value();
  late final _listener = SpeechListener(
    onStart: () {
      _autoTimer?.cancel();
      // They only paused for breath: wait for the rest.
      final exchange = _now;
      if (exchange != null && exchange.phase == AskPhase.judging) {
        exchange.phase = AskPhase.listening;
        changed();
      } else {
        notify();
      }
    },
    onSpeech: _writeDown,
  );

  /// True when the headset should send what its microphone hears.
  bool get wantsSound => _listen && speech?.state == SpeechState.ready;

  void setListen(bool value) {
    if (_listen == value) return;
    _listen = value;
    _listener.reset();
    changed();
  }

  /// A piece of sound from the headset, 16-bit samples at [kMicRate].
  void sound(Uint8List pcm) {
    // While someone in the audience talks, that is all there is to hear.
    if (!wantsSound ||
        isPaused() ||
        people() == 0 ||
        _now?.phase == AskPhase.asking) {
      return;
    }
    _listener.add(pcm);
    _maybeJudge();
  }

  // One stretch of speech at a time, in order: part of an answer, or of the
  // talk itself.
  void _writeDown(Int16List samples) {
    final exchange = _now;
    final setup = _setup;
    // In an interview only answers are written down.
    if (exchange == null && _interview) return;
    _transcribing++;
    notify();
    _transcripts = _transcripts.then((_) async {
      try {
        final text = await speech!.hear(samples);
        _speechProblem = '';
        if (text.isEmpty) return;
        if (exchange == null) {
          setup.said = _lastPart('${setup.said} $text'.trim());
        } else if (_now == exchange && exchange.phase != AskPhase.asking) {
          _addAnswer(exchange, text);
        }
      } on SpeechException catch (e) {
        _speechProblem = e.message;
      } finally {
        _transcribing--;
        notify();
        _maybeJudge();
        if (_now == null) _planAutoAsk();
      }
    });
  }

  Future<void> installSpeech() async {
    final speech = this.speech;
    if (speech == null) return;
    _speechProblem = '';
    try {
      final done = speech.install(onProgress: notify);
      notify();
      await done;
    } on SpeechException catch (e) {
      _speechProblem = e.message;
    }
    changed();
  }

  // ---------------------------------------------- questions the model writes

  ModelState? _modelState; // null until the first check
  bool _autoAsk = false;
  String _aiProblem = '';
  Timer? _autoTimer;
  bool _autoWriting = false;
  final _asked = <String>[]; // recent questions, so none comes twice
  final _written = <String>[]; // by the model, waiting to be asked
  int _writtenFor = 0; // goes up when what they were written for changes

  /// True while the audience asks questions by itself.
  bool get autoAsk => _autoAsk;

  // The interview now going on: how many questions it has, and how many of
  // them are still to come.
  int _length = 0;
  int _left = 0;
  int _turnsTaken = 0;

  /// Lets the audience ask its own questions, written by the AI model: one at
  /// a time, [autoAskAfter] after the room is free. It waits while paused,
  /// with an empty room, or while the speaker talks.
  ///
  /// In the interview scene this starts a whole interview of [questions]
  /// questions, or stops it.
  void setAutoAsk(bool value, {int questions = 5}) {
    if (value && (ai == null || !isOpen())) return;
    if (value && _interview) {
      if (_autoAsk) return;
      _endExchange();
      _length = _left = questions.clamp(1, 12);
      _turnsTaken = 0;
      _asked.clear();
      changed();
    }
    _autoAsk = value;
    _aiProblem = '';
    _forgetWritten();
    _planAutoAsk();
    notify();
  }

  void _forgetWritten() {
    _written.clear();
    _writtenFor++;
  }

  bool get _canAutoAsk =>
      _autoAsk &&
      !isPaused() &&
      people() > 0 &&
      _now == null &&
      !_listener.speaking &&
      _transcribing == 0 &&
      _topic.isNotEmpty;

  /// Restarts the wait for the next question, or drops it if none may come.
  void _planAutoAsk() {
    _autoTimer?.cancel();
    if (_canAutoAsk) {
      // Interviewers don't wait as long as a hall does.
      final wait = _interview ? autoAskAfter * 0.3 : autoAskAfter;
      _autoTimer = Timer(wait, () => unawaited(_autoAskNext()));
    }
  }

  Future<void> _autoAskNext() async {
    if (_interview && _left == _length) {
      _left--;
      ask(
        "Hello, and welcome. Thank you for coming in today. Let's start with "
        'you: could you tell ${people() == 1 ? 'me' : 'us'} a little about '
        'yourself?',
      );
      // While they answer, the model thinks of the rest.
      if (_left > 0) await _write();
      _planAutoAsk();
      return;
    }
    if (_interview && _left == 0) {
      _sayGoodbye();
      return;
    }
    if (_autoWriting) return; // that call plans the next one when it ends
    if (_written.isEmpty) await _write();
    // Much can have changed while the model was writing.
    if (_canAutoAsk && _written.isNotEmpty) {
      _left--;
      ask(_written.removeAt(0));
    } else {
      _planAutoAsk();
    }
  }

  /// Has the model write questions. Stops asking if it can't.
  Future<void> _write() async {
    final writtenFor = _writtenFor;
    _autoWriting = true;
    notify();
    try {
      final questions = await ai!.write(
        setting: setting(),
        topic: _topic,
        said: _said,
        mood: _mood,
        asked: List.of(_asked),
        count: _interview ? max(_left, 1) : AudienceAi.batch,
      );
      if (writtenFor == _writtenFor) {
        _written.addAll(questions.where((q) => !_asked.contains(q)));
      }
    } on AudienceAiException catch (e) {
      if (writtenFor == _writtenFor) {
        _autoAsk = false;
        _aiProblem = e.message;
      }
    } finally {
      _autoWriting = false;
      notify();
    }
  }

  /// The lead interviewer ends the interview.
  void _sayGoodbye() {
    _autoAsk = false;
    final exchange = _Exchange(++_exchangeSeq, 0, setting())..closing = true;
    _now = exchange;
    unawaited(
      _say(
        exchange,
        "That's everything we wanted to ask. Thank you for your time today. "
        "We'll be in touch soon. Goodbye.",
      ),
    );
  }

  /// Questions for the therapist to pick from.
  Future<List<String>> suggest({required String topic, required String said}) =>
      ai!.write(
        setting: setting(),
        topic: clipText(topic, 300),
        said: _lastPart(said),
        mood: _mood,
        asked: List.of(_asked),
      );

  Future<void> checkModel() async {
    final now = await ai?.check();
    if (now == _modelState) return;
    _modelState = now;
    notify();
  }

  // ------------------------------------------------------------- from the hub

  /// Paused or resumed.
  void pauseChanged() {
    _listener.reset();
    _waitForLine();
    if (isPaused()) _spokenTimer?.cancel();
    _planAutoAsk();
  }

  /// People came or left.
  void sizeChanged() {
    if (people() == 0) finish(); // nobody left to ask it
    _planAutoAsk();
  }

  void leaveScene() {
    setAutoAsk(false);
    _endExchange();
    _turnsTaken = _length = _left = 0;
    _asked.clear();
    changed();
  }

  void stop() {
    _autoAsk = false;
    _autoTimer?.cancel();
    _spokenTimer?.cancel();
    _now = null;
  }

  /// For the headset.
  Map<String, dynamic> toDevice() => {
    'mood': _mood,
    'topic': _topic,
    'listen': wantsSound,
    'question': switch (_now) {
      final now? => {
        'id': now.id,
        'turn': now.turns.lastIndexWhere((t) => !t.speaker) + 1,
        'text': question,
        'phase': now.phase.name,
        'audio': now.audio,
        'seat': now.seat,
      },
      null => null,
    },
  };

  /// For the console.
  Map<String, dynamic> aiState() => {
    'model': ai?.model,
    'state': _modelState?.name,
    'said': _said,
    'auto': _autoAsk,
    'writing': _autoWriting,
    'problem': _aiProblem,
    // In an interview: how far it is.
    'questions': _length,
    'asked': _length - _left,
  };

  Map<String, dynamic> speechState() => {
    'state': (speech?.state ?? SpeechState.unsupported).name,
    'progress': speech?.progress ?? 0,
    'megabytes': Speech.megabytes,
    'listen': _listen,
    'speaking': _listener.speaking,
    'problem': _speechProblem,
  };

  List<Map<String, dynamic>> conversations() => [
    ?_now?.toJson(),
    for (final e in _past)
      if (e.setting == setting()) e.toJson(),
  ];

  /// The end of a long text is what the audience remembers.
  static String _lastPart(String text) =>
      text.length > 4000 ? text.substring(text.length - 4000) : text;
}

String clipText(String text, int max) {
  final line = text.trim();
  return line.length > max ? line.substring(0, max) : line;
}
