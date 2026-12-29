# CalmCore protocol, version 1

Every message is one JSON object in a WebSocket **text** frame:

```json
{"type": "intensity.set", "from": "hub", "ts": 1766000000000, "payload": {"value": 0.6}}
```

- `type`: one of the types below.
- `from`: `"hub"` for the Mac; for a device, its `deviceId` once welcomed (its name before that).
- `ts`: sender's clock, milliseconds since the Unix epoch. Clocks are not synced, so never
  subtract timestamps from two devices. The hub measures round trips with its own clock.
- `payload`: an object; fields depend on `type`. Unknown fields must be ignored.

Implementations: [`hub/lib/src/protocol.dart`](../hub/lib/src/protocol.dart) (the hub) and the
browser pages, [`hub/web/shared.js`](../hub/web/shared.js) (used by every scene) and [`hub/web/device.js`](../hub/web/device.js).
Keep them in step when adding a type.

## Transport

| What | Value |
|---|---|
| Hub WebSocket | `ws://<mac-ip>:8765/ws` |
| Web console | `http://localhost:8765/` (page) and `ws://localhost:8765/console` (live state). Only from the Mac itself unless the hub runs with `--remote-console` |
| HTTPS / wss | port **8443**, same paths. Self-signed certificate in `~/.calmcore/`. The Quest browser only allows VR on https pages. |
| Health check | `GET http://<mac-ip>:8765/health` → `{"name", "protocol", "devices"}` |

## Messages

| Type | Direction | Payload | Notes |
|---|---|---|---|
| `hello` | device → hub | `name`, `role` (`quest` \| `phone` \| `tool`), `platform`, `protocol` | First message after connecting. The hub ignores a device until it says hello. |
| `welcome` | hub → device | `deviceId`, `hubName`, `protocol`, `intensity`, `paused`, `headsetControl`, `scene`, `audience` | Reply to `hello`. Carries the current intensity so late joiners catch up. |
| `ping` | hub → device | `id`, `lastRttMs` (number or null) | Sent every 2 s and on "Ping all". `lastRttMs` tells the device its own latency. |
| `pong` | device → hub | `id` | Must echo the ping's `id` straight away. |
| `intensity.set` | hub → device | `value` (0 to 1) | Exposure intensity. Devices clamp to 0..1. In the heights scene, height = value × 200 m. In the public speaking scene, audience = value × 60 people. |
| `session.state` | hub → device | `paused`, `headsetControl` (bools), `scene` (`heights` \| `speaking`), `by` | Sent when the session is paused or resumed or the scene changes. A page for another scene shows the calm view and moves to this one once out of VR. `welcome` also carries `paused`. While paused, scenes show a calm neutral view. |
| `session.pause` | device → hub | `reason` | E.g. the headset's two-grip squeeze. A device can pause but never resume. |
| `view.pose` | device → hub → console | `scene`, `head`, `left`, `right` (each `[x, y, z, qx, qy, qz, qw]` in world metres, hands may be null), `calm`, `fade`, `vr`. Heights adds `roof` and `objects` (`[x, y, z, held]` each); public speaking adds `count` (people) and `voice` (can it speak questions) | Sent about 20 times a second by the scenes. The hub passes it to every console unchanged and keeps none of it; the console's live view rebuilds the user's view from it. |
| `intensity.request` | device → hub | `value` (0 to 1) | The headset asks for a level. Applied only while the console allows it (`headsetControl`) and not paused. |
| `audience.state` | hub → device | `mood` (`friendly` \| `neutral` \| `bored` \| `tough`), `topic`, `listen` (send the microphone's sound), `question` (`{id, turn, text, phase, audio, seat}` or null) | Public speaking. A new `id` means someone asks a new question, a new `turn` that the same person says something else; null means they sit down. `phase` is `asking`, `listening` or `judging`. `audio` is the path of a WAV file, null while it is being made, empty if there is none. |
| `audience.said` | device → hub | `id`, `turn` | The line has been said to the end. |
| (binary) | device → hub | 16-bit little-endian samples, 16 kHz, one channel | The microphone, only while `listen` is true, the session runs and `phase` isn't `asking`. |
| `audience.applaud` | hub → device, console | none | Public speaking. The audience claps for a few seconds. |
| `suds.report` | device → hub | `value` (0 to 10) | Distress rating. The hub logs it with the current intensity. |

## Console messages

These go between the hub and the web console on `/console`, never to devices.

| Type | Direction | Payload | Notes |
|---|---|---|---|
| `console.state` | hub → console | `hubName`, `port`, `protocol`, `addresses`, `status` (label → text), `intensity`, `paused`, `headsetControl`, `suds` (newest first: `atMs`, `value`, `intensity`, `source`, `scene`, `mood`), `scene`, `audience` (as in `audience.state`), `ai` (`model`, `state`: `ready` \| `notRunning` \| `notDownloaded` \| null, `said`, `auto`, `writing`, `problem`), `speech` (`state`: `ready` \| `missing` \| `downloading` \| `unsupported`, `progress`, `megabytes`, `listen`, `hearing`, `speaking`, `problem`), `conversations` (newest first: `id`, `turns` of `speaker`, `text`, `quality`: `yes` \| `partly` \| `no` \| null, `missing`), `tlsPort`, `devices` (list of `id`, `name`, `role`, `platform`, `rttMs`, `connectedForS`) | Sent on connect and after every change, at most about 20 times a second. |
| `intensity.set` | console → hub | `value` (0 to 1) | The hub clamps it and sends `intensity.set` to every device. |
| `console.pingAll` | console → hub | none | Same as the "Ping all" button. |
| `session.pause`, `session.resume` | console → hub | none | Pause or resume for every device. |
| `session.headsetControl` | console → hub | `enabled` | Let the headset change the level with `intensity.request`. Off by default. |
| `suds.report` | console → hub | `value` (0 to 10) | Logged with the intensity and scene at that moment. |
| `scene.set` | console → hub | `scene` | Switches scene. Intensity goes to 0 and headset control off. |
| `audience.set` | console → hub | `mood`, `topic` and/or `said` | `said` is what the speaker has said so far. Only the AI model reads it; devices never get it. |
| `audience.ask` | console → hub | `text` | Ignored while paused, with an empty room, or in another scene. |
| `audience.answered` | console → hub | none | Moves on: ends the current question. |
| `audience.answer` | console → hub | `text`, or nothing | The speaker's answer, typed. Without `text`: they have finished answering, don't wait for a silence. |
| `audience.listen` | console → hub | `enabled` | Whether to use the speaker's microphone. |
| `speech.install` | console → hub | none | Downloads the voices and the speech recognition. |
| `audience.applaud` | console → hub | none | |
| `audience.auto` | console → hub | `enabled` | The audience asks questions written by the AI model by itself, one at a time. Goes off on a scene change or if the model fails. |
| `questions.suggest` | console → hub | `topic`, `said` | Asks the AI model for questions, without asking them. |
| `questions.suggested` | hub → console | `questions` (list) or `error` | Only to the console that asked. |

A device that hears nothing for 6 seconds should treat the link as dead and reconnect.

## Planned (Milestone 2 and later)

| Type | Direction | Payload |
|---|---|---|
| `hr.sample` | phone → hub | `bpm`, `rrMs` (list), `sensor` |
