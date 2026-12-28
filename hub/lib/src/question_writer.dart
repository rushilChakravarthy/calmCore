// Writes the audience's questions with a free AI model on this Mac.
//
// The model (Google's Gemma 4 by default) runs in Ollama, https://ollama.com.
// It costs nothing, works offline, and the topic and notes never leave the Mac.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

/// Why no questions came back, in words for the therapist.
class QuestionWriterException implements Exception {
  const QuestionWriterException(this.message);

  final String message;

  @override
  String toString() => message;
}

/// Whether the model can be used right now.
enum ModelState {
  ready,

  /// Ollama doesn't answer: not installed, or not open.
  notRunning,

  /// Ollama runs, but the model hasn't been downloaded.
  notDownloaded,
}

class QuestionWriter {
  QuestionWriter({String model = defaultModel, Uri? server})
    : model = model.contains(':') ? model : '$model:latest',
      server = server ?? Uri.parse('http://127.0.0.1:11434');

  static const defaultModel = 'gemma4:e4b';
  static const count = 5;

  /// Ollama's name for the model, e.g. `gemma4:e4b`.
  final String model;

  /// Where Ollama listens. Changed only by tests.
  final Uri server;

  /// Ollama runs models with these names on its own servers, not on this Mac.
  static bool isCloudModel(String model) => model.endsWith('cloud');

  static const _system =
      'You write questions that audience members ask after a talk. The talk is '
      'practice for someone who is afraid of public speaking, in a supervised '
      'exposure session, and the questions are spoken aloud by a virtual '
      'audience. Write each question the way a real person in the room would '
      'say it: one or two short spoken sentences, about the content of the '
      'talk, answerable by the speaker without special preparation. Never '
      'comment on the speaker, their nerves, their appearance or how they '
      'speak, and never insult or mock. Write in the language of the topic.';

  static const _tones = {
    'friendly': 'The audience is warm and curious. Keep the questions easy.',
    'neutral': 'The audience is polite and attentive. Mix easy and searching.',
    'bored':
        'The audience is only half listening. Keep the questions short and a '
        'little flat, some asking about something already covered.',
    'tough':
        'The audience is sceptical. Ask searching questions that challenge the '
        'argument or ask for evidence, while staying civil.',
  };

  Future<ModelState> check() async {
    try {
      final reply = await _call(
        'GET',
        '/api/tags',
      ).timeout(const Duration(seconds: 3));
      final json = jsonDecode(reply.body);
      final models = json is Map ? json['models'] : null;
      final found =
          models is List && models.any((m) => m is Map && m['name'] == model);
      return found ? ModelState.ready : ModelState.notDownloaded;
    } on Exception {
      return ModelState.notRunning;
    }
  }

  /// Questions about [topic] to fit [mood], avoiding those [asked] before.
  Future<List<String>> write({
    required String topic,
    String said = '',
    String mood = 'neutral',
    List<String> asked = const [],
  }) async {
    try {
      // The first call after a break also loads the model into memory.
      return await _write(
        topic,
        said,
        mood,
        asked,
      ).timeout(const Duration(seconds: 120));
    } on TimeoutException {
      throw const QuestionWriterException(
        'The AI model took too long. Try again.',
      );
    } on IOException {
      throw const QuestionWriterException(
        "Couldn't reach the AI model. Is the Ollama app open?",
      );
    } on FormatException {
      throw const QuestionWriterException(
        "The AI model's answer couldn't be read. Try again.",
      );
    }
  }

  Future<List<String>> _write(
    String topic,
    String said,
    String mood,
    List<String> asked,
  ) async {
    final reply = await _call('POST', '/api/chat', {
      'model': model,
      'stream': false,
      'think': false, // short and simple; the room is waiting
      'keep_alive': '30m', // stay loaded for the session
      'options': {'num_ctx': 8192, 'num_predict': 1000},
      'format': {
        'type': 'object',
        'properties': {
          'questions': {
            'type': 'array',
            'items': {'type': 'string'},
            'minItems': count,
            'maxItems': count,
          },
        },
        'required': ['questions'],
      },
      'messages': [
        {'role': 'system', 'content': _system},
        {
          'role': 'user',
          'content': [
            'Topic of the talk: $topic',
            if (said.isNotEmpty) 'What the speaker has said so far: $said',
            if (asked.isNotEmpty)
              'Already asked, do not repeat:\n${asked.join('\n')}',
            _tones[mood] ?? _tones['neutral']!,
            'Write $count different questions.',
          ].join('\n\n'),
        },
      ],
    });
    if (reply.status == HttpStatus.notFound) {
      throw QuestionWriterException(
        'The AI model is not downloaded. Run: ollama pull $model',
      );
    }
    if (reply.status != HttpStatus.ok) {
      throw QuestionWriterException(
        'The AI model returned an error (${reply.status}).',
      );
    }

    final json = jsonDecode(reply.body);
    final message = json is Map ? json['message'] : null;
    final text = message is Map ? message['content'] : null;
    final parsed = text is String ? jsonDecode(text) : null;
    final list = parsed is Map ? parsed['questions'] : null;
    final questions = [
      if (list is List)
        for (final q in list)
          if (q is String && q.trim().isNotEmpty) q.trim(),
    ];
    if (questions.isEmpty) {
      throw const QuestionWriterException(
        'The AI model wrote no questions. Try rewording the topic.',
      );
    }
    return questions;
  }

  Future<({int status, String body})> _call(
    String method,
    String path, [
    Object? json,
  ]) async {
    final client = HttpClient()
      ..connectionTimeout = const Duration(seconds: 3)
      ..findProxy = (_) => 'DIRECT';
    try {
      final request = await client.openUrl(method, server.resolve(path));
      if (json != null) {
        // A fixed length, not chunks.
        final bytes = utf8.encode(jsonEncode(json));
        request.headers.contentType = ContentType.json;
        request.contentLength = bytes.length;
        request.add(bytes);
      }
      final response = await request.close();
      return (
        status: response.statusCode,
        body: await utf8.decodeStream(response),
      );
    } finally {
      client.close(force: true);
    }
  }
}
