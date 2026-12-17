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

Implementations: [`app/lib/core/protocol.dart`](../app/lib/core/protocol.dart) (Dart) and
[`quest/Assets/CalmCore/Scripts/Core/CalmCoreProtocol.cs`](../quest/Assets/CalmCore/Scripts/Core/CalmCoreProtocol.cs) (C#).
Keep both in step when adding a type.

## Transport and discovery

| What | Value |
|---|---|
| Hub WebSocket | `ws://<mac-ip>:8765/ws` |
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
| `hub.beacon` | hub → UDP broadcast | `name`, `port`, `protocol` | Discovery only, never sent over WebSocket. |

A device that hears nothing for 6 seconds should treat the link as dead and reconnect.

## Planned (Milestone 2 and later)

| Type | Direction | Payload |
|---|---|---|
| `hr.sample` | phone → hub | `bpm`, `rrMs` (list), `sensor` |
| `suds.report` | phone or quest → hub | `value` (0 to 10) |
| `pause` | any → hub → all | `reason` |
