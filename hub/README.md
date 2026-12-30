# CalmCore hub and web console

Runs on the Mac. It is a small server that does two jobs:

1. **Serves the therapist console**, a web page at <http://localhost:8765>,
   and the VR scenes for the headset over HTTPS on port 8443.
2. **Connects the headset** over Wi-Fi: the scenes talk to it on `/ws`.

Plain Dart: `brew install dart-sdk` is all it needs.

```sh
dart pub get
dart run bin/calmcore_hub.dart        # opens the console in your browser
```

| Option | What |
|---|---|
| `--port 8770` | Use another port (default 8765) |
| `--name "Lab Mac"` | Name shown in the headset |
| `--remote-console` | Let other computers on the network open the console. Off by default, because the console controls the exposure. |
| `--no-open` | Don't open the browser on start |

| Path | What |
|---|---|
| `web/scene.html`, `web/scene.js` | The heights scene (WebXR, three.js), at `https://<mac-ip>:8443/heights` |
| `web/speaking.html`, `web/speaking.js` | The public speaking scene, at `https://<mac-ip>:8443/speaking` |
| `web/hall.js` | The theatre: stage, screens, seats |
| `web/audience.js`, `web/crowd.js` | The people in it: the front rows, who can ask, and the hundreds behind them |
| `web/voice.js`, `web/mic-worklet.js` | Playing the audience's voices, and the microphone |
| `web/shared.js` | What every scene shares: hub link, pause and calm room, walking, VR button, live view |
| `web/device.html`, `web/device.js` | Simple test page that joins as a device, at `/device` |
| `web/vendor/three/` | three.js 0.187 and its glTF loader (MIT licence), served locally so the headset needs no internet |
| `web/models/` | Your downloaded building models (.glb / .gltf) and `credits.json`; listed at `/models/list` |
| `web/` | The console page: `index.html`, `app.js`, `style.css`. Plain HTML and JavaScript, no build step. Edit and refresh the browser. |
| `lib/src/hub_server.dart` | WebSocket server for devices (`/ws`) and the console (`/console`), and the page files |
| `lib/src/protocol.dart` | Message format (see [`../protocol`](../protocol)) |
| `web/vendor/fonts/` | Playfair Display and Hanken Grotesk, both free under the SIL Open Font License |
| `lib/src/audience_session.dart` | The public speaking audience: who asks what, and the conversation that follows |
| `lib/src/audience_ai.dart` | Writes questions and judges answers with a free AI model on this Mac, through [Ollama](https://ollama.com) |
| `lib/src/speech.dart` | Voices and speech recognition on this Mac, through [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx), and their download |
| `lib/src/listener.dart` | Finds the stretches of speech in the microphone's sound |
| `lib/src/hub_client.dart` | A device connection in Dart, for `bin/fake_client.dart` and the tests |
| `bin/fake_client.dart` | A pretend device: `dart run bin/fake_client.dart 127.0.0.1` |

```sh
dart test      # hub, console and clients over real sockets
```
