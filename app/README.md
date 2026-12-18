# CalmCore phone app (Flutter)

The Android and iPhone app. It finds the hub on the Mac (Bonjour, then the UDP
beacon, or a typed address), stays connected, and shows the live intensity.

The networking code (protocol, client, beacon) lives in [`../hub`](../hub) and
is shared through a path dependency, so the hub and the phones always speak the
same protocol.

| Path | What |
|---|---|
| `lib/ui/client_screen.dart` | The phone screen |
| `lib/net/bonjour.dart` | Bonjour browsing (bonsoir plugin) |

Platform settings already made: iOS Local Network text and `NSBonjourServices`;
Android internet, Wi-Fi state and multicast permissions.
