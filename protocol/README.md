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

Implementations: [`hub/lib/src/protocol.dart`](../hub/lib/src/protocol.dart) (Dart) and
[`quest/Assets/CalmCore/Scripts/Core/CalmCoreProtocol.cs`](../quest/Assets/CalmCore/Scripts/Core/CalmCoreProtocol.cs) (C#).
Keep both in step when adding a type.

## Transport and discovery

| What | Value |
|---|---|
| Hub WebSocket | `ws://<mac-ip>:8765/ws` |
| Web console | `http://localhost:8765/` (page) and `ws://localhost:8765/console` (live state). Only from the Mac itself unless the hub runs with `--remote-console` |
| HTTPS / wss | port **8443**, same paths. Self-signed certificate in `~/.calmcore/`. The Quest browser only allows VR on https pages. |
| Health check | `GET http://<mac-ip>:8765/health` → `{"name", "protocol", "devices"}` |
| UDP beacon | hub → broadcast, port **8766**, once a second, a `hub.beacon` message |
| Bonjour | service type `_calmcore._tcp`, port 8765, TXT `protocol=1` |

## Messages

| Type | Direction | Payload | Notes |
|---|---|---|---|
| `hello` | device → hub | `name`, `role` (`quest` \| `phone` \| `tool`), `platform`, `protocol` | First message after connecting. The hub ignores a device until it says hello. |
| `welcome` | hub → device | `deviceId`, `hubName`, `protocol`, `intensity` | Reply to `hello`. Carries the current intensity so late joiners catch up. |
| `ping` | hub → device | `id`, `lastRttMs` (number or null) | Sent every 2 s and on "Ping all". `lastRttMs` tells the device its own latency. |
| `pong` | device → hub | `id` | Must echo the ping's `id` straight away. |
| `intensity.set` | hub → device | `value` (0 to 1) | Exposure intensity. Devices clamp to 0..1. |
| `session.state` | hub → device | `paused` (bool), `by` | Sent when the session is paused or resumed. `welcome` also carries `paused`. While paused, scenes show a calm neutral view. |
| `session.pause` | device → hub | `reason` | E.g. the headset's two-grip squeeze. A device can pause but never resume. |
| `suds.report` | device → hub | `value` (0 to 10) | Distress rating. The hub logs it with the current intensity. |
| `hub.beacon` | hub → UDP broadcast | `name`, `port`, `protocol` | Discovery only, never sent over WebSocket. |

## Console messages

These go between the hub and the web console on `/console`, never to devices.

| Type | Direction | Payload | Notes |
|---|---|---|---|
| `console.state` | hub → console | `hubName`, `port`, `protocol`, `addresses`, `status` (label → text), `intensity`, `paused`, `suds` (newest first: `atMs`, `value`, `intensity`, `source`), `tlsPort`, `devices` (list of `id`, `name`, `role`, `platform`, `rttMs`, `connectedForS`) | Sent on connect and after every change, at most about 20 times a second. |
| `intensity.set` | console → hub | `value` (0 to 1) | The hub clamps it and sends `intensity.set` to every device. |
| `console.pingAll` | console → hub | none | Same as the "Ping all" button. |
| `session.pause`, `session.resume` | console → hub | none | Pause or resume for every device. |
| `suds.report` | console → hub | `value` (0 to 10) | Logged with the intensity at that moment. |

A device that hears nothing for 6 seconds should treat the link as dead and reconnect.

## Planned (Milestone 2 and later)

| Type | Direction | Payload |
|---|---|---|
| `hr.sample` | phone → hub | `bpm`, `rrMs` (list), `sensor` |
