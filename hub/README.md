# CalmCore hub and web console

Runs on the Mac. It is a small server that does two jobs:

1. **Serves the therapist console**, a web page at <http://localhost:8765>,
   and the VR scenes for the headset over HTTPS on port 8443.
2. **Connects the devices** (Quest 3, phones) over Wi-Fi when they are added.

Plain Dart, no Flutter needed to run it.

```sh
dart pub get
dart run bin/calmcore_hub.dart        # opens the console in your browser
```

| Option | What |
|---|---|
| `--port 8770` | Use another port (default 8765) |
| `--name "Lab Mac"` | Name shown to devices |
| `--remote-console` | Let other computers on the network open the console. Off by default, because the console controls the exposure. |
| `--no-open` | Don't open the browser on start |

| Path | What |
|---|---|
| `web/scene.html`, `web/scene.js` | The heights scene (WebXR, three.js), at `https://<mac-ip>:8443/heights` |
| `web/device.html`, `web/device.js` | Simple test page that joins as a device, at `/device` |
| `web/vendor/three/` | three.js 0.187 (MIT licence), served locally so the headset needs no internet |
| `web/` | The console page: `index.html`, `app.js`, `style.css`. Plain HTML and JavaScript, no build step. Edit and refresh the browser. |
| `lib/src/hub_server.dart` | WebSocket server for devices (`/ws`) and the console (`/console`), and the page files |
| `lib/src/protocol.dart` | Message format (see [`../protocol`](../protocol)) |
| `lib/src/beacon.dart`, `lib/src/bonjour.dart` | Discovery: UDP beacon for the Quest, Bonjour (macOS `dns-sd`) for phones |
| `lib/src/hub_client.dart` | The device side, used by the phone app and `bin/fake_client.dart` |
| `bin/fake_client.dart` | A pretend device: `dart run bin/fake_client.dart 127.0.0.1` |

```sh
dart test      # hub, console and clients over real sockets
```
