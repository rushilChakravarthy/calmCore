# CalmCore app (Flutter)

One codebase, two roles:

- **macOS: the hub.** Runs the WebSocket server, broadcasts the beacon, advertises
  Bonjour, and shows connected devices, their round trip and the intensity slider.
- **Android and iPhone: clients.** Find the Mac (Bonjour, then the UDP beacon, or a
  typed address), stay connected, and show the live intensity.

Force a role with `--dart-define=CALMCORE_ROLE=hub` or `=client`.

| Path | What |
|---|---|
| `lib/core/` | Protocol, hub server, client, UDP beacon. No Flutter imports. |
| `lib/net/bonjour.dart` | Bonjour advertise and browse (bonsoir plugin) |
| `lib/ui/` | Hub and client screens |
| `bin/hub.dart`, `bin/fake_client.dart` | Headless hub and pretend device for testing |
| `test/hub_test.dart` | Hub and clients over real sockets |

Platform settings already made: macOS network client and server entitlements and
Local Network text; iOS Local Network text and `NSBonjourServices`; Android
internet, Wi-Fi state and multicast permissions.
