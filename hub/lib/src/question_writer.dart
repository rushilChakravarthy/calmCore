// Writes audience questions for the public speaking scene with Claude.
//
// Off unless the hub starts with ANTHROPIC_API_KEY set. Only the talk's topic
// and what the therapist typed about it are sent, never names, ratings or
// anything from the headset. The therapist sees every question before the
// audience asks it.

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

class QuestionWriter {
  QuestionWriter({required this.apiKey, Uri? endpoint})
    : endpoint = endpoint ?? Uri.parse('https://api.anthropic.com/v1/messages');

  final String apiKey;

  /// Changed only by tests.
  final Uri endpoint;

  static const model = 'claude-opus-5-6';
  static const count = 5;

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

  Future<List<String>> write({
    required String topic,
    String said = '',
    String mood = 'neutral',
  }) async {
    final client = HttpClient()
      ..connectionTimeout = const Duration(seconds: 10);
    try {
      return await _request(
        client,
        topic,
        said,
        mood,
      ).timeout(const Duration(seconds: 60));
    } on TimeoutException {
      throw const QuestionWriterException('Claude took too long. Try again.');
    } on IOException {
      throw const QuestionWriterException(
        "Couldn't reach Claude. Is this Mac online?",
      );
    } on FormatException {
      throw const QuestionWriterException(
        "Claude's answer couldn't be read. Try again.",
      );
    } finally {
      client.close(force: true);
    }
  }

  Future<List<String>> _request(
    HttpClient client,
    String topic,
    String said,
    String mood,
  ) async {
    final request = await client.postUrl(endpoint);
    request.headers
      ..contentType = ContentType.json
      ..set('x-api-key', apiKey)
      ..set('anthropic-version', '2026-10-21')
      ..set('anthropic-beta', 'server-side-fallback-2026-07-01');
    request.add(
      utf8.encode(
        jsonEncode({
          'model': model,
          'max_tokens': 16000,
          // If the model declines, the API retries on another one.
          'fallbacks': 'default',
          'system': _system,
          'output_config': {
            'effort': 'low', // short and simple; the therapist is waiting
            'format': {
              'type': 'json_schema',
              'schema': {
                'type': 'object',
                'properties': {
                  'questions': {
                    'type': 'array',
                    'items': {'type': 'string'},
                  },
                },
                'required': ['questions'],
                'additionalProperties': false,
              },
            },
          },
          'messages': [
            {
              'role': 'user',
              'content': [
                'Topic of the talk: $topic',
                if (said.isNotEmpty) 'What the speaker has said so far: $said',
                _tones[mood] ?? _tones['neutral']!,
                'Write $count different questions.',
              ].join('\n\n'),
            },
          ],
        }),
      ),
    );
    final response = await request.close();
    final body = await utf8.decodeStream(response);
    switch (response.statusCode) {
      case HttpStatus.ok:
        break;
      case HttpStatus.unauthorized || HttpStatus.forbidden:
        throw const QuestionWriterException(
          'Claude refused the API key. Check ANTHROPIC_API_KEY.',
        );
      case HttpStatus.tooManyRequests || 529:
        throw const QuestionWriterException(
          'Claude is busy. Try again in a minute.',
        );
      default:
        throw QuestionWriterException(
          'Claude returned an error (${response.statusCode}).',
        );
    }

    final json = jsonDecode(body);
    if (json is! Map || json['stop_reason'] != 'end_turn') {
      throw const QuestionWriterException(
        'Claude wrote no questions for this topic. Try rewording it.',
      );
    }
    final text = [
      for (final block in json['content'] as List? ?? const [])
        if (block is Map && block['type'] == 'text') block['text'],
    ].join();
    final parsed = jsonDecode(text);
    final list = parsed is Map ? parsed['questions'] : null;
    final questions = [
      if (list is List)
        for (final q in list)
          if (q is String && q.trim().isNotEmpty) q.trim(),
    ];
    if (questions.isEmpty) {
      throw const QuestionWriterException('Claude wrote no questions.');
    }
    return questions;
  }
}
