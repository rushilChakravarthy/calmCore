# CalmCore

A supervised, adaptive VR exposure platform. A therapist runs a session from
the Mac while the user wears a Meta Quest 3; phones relay heart rate and
distress ratings.

The Mac runs the **hub**, a small server, and the therapist uses the
**console**, a web page the hub serves at <http://localhost:8765>. No Mac app
to build or install.

Current step: **the console running on the Mac.** Connecting the Quest and
phones comes after that, and the code for it is already here.

```
                       browser on the Mac
                     (therapist console, web)
                               ⇅
Quest 3 (Unity)   ⇄    hub on the Mac (Dart)    ⇄  Android phone / iPhone (Flutter)
                                                    ⇠ BLE heart-rate strap (Milestone 2)
```

| Folder | What | Built with |
|---|---|---|
| [`hub/`](hub/) | The hub server and the console web page (`hub/web/`) | Dart, HTML/JS |
| [`app/`](app/) | Phone app for Android and iPhone | Flutter (Dart) |
| [`quest/`](quest/) | Quest 3 networking scripts and a Unity setup guide | Unity, C# |
| [`quest/QuestSim/`](quest/QuestSim/) | The Quest's networking code as a command-line "pretend Quest" | .NET 8 |
| [`protocol/`](protocol/) | The message format every device speaks | JSON over WebSocket |

## Start here: the console on the Mac

You need [Dart](https://dart.dev/get-dart) on the Mac (`brew install dart`, or
install Flutter, which includes it).

```sh
git clone https://github.com/rushilChakravarthy/calmCore
cd calmCore/hub
dart pub get
dart run bin/calmcore_hub.dart
```

Your browser opens <http://localhost:8765> showing the console. To see a device
appear without any hardware, open a second Terminal window and run:

```sh
cd calmCore/hub
dart run bin/fake_client.dart 127.0.0.1
```

It shows up under Devices with its round trip, and moving the Intensity slider
changes its value live.

## How the devices find each other

1. The hub listens for WebSocket connections on **port 8765** (`ws://<mac-ip>:8765/ws`).
2. It announces itself two ways: a UDP broadcast beacon on **port 8766** every second
   (the Quest listens for this), and Bonjour service `_calmcore._tcp` (the phones browse for this).
3. Every device can also type the Mac's address by hand, shown on the Mac's screen.
4. The hub pings every device every 2 seconds and shows the round-trip time.
   Devices reconnect on their own about one second after the Mac comes back.

All devices must be on the **same Wi-Fi network**. Campus or office Wi-Fi often
blocks device-to-device traffic ("client isolation"). If nothing connects, use a
phone hotspot or a small travel router for the session.

## The heights scene on the Quest

1. Start the hub on the Mac (above). The console shows an address like
   `https://192.168.1.20:8443/heights`.
2. On the Quest, open the **Browser** app and type that address.
3. The first time, the browser warns that the connection isn't private,
   because the hub makes its own certificate. Choose **Advanced**, then
   **Proceed**. This is expected on your own network.
4. Press **Enter VR**. You're standing on an open glass lift on the side of a
   tower, above a city.
5. On the Mac console:
   - **Intensity** sets the height: 0 is the street, 1 is about 80 m up. The
     lift travels there slowly (1.5 m per second).
   - **Pause** switches the headset to a calm, neutral room at once. The
     Space bar does the same. Only the console can resume.
   - **Distress rating** buttons (0 to 10) log the answer with the height at
     that moment.
6. The user can pause from the headset by squeezing **both grip buttons**.
   If the headset loses the hub for 6 seconds, it shows the calm room too.

Turn the Quest's volume up: wind gets louder with height.

## Quest or phone in 1 minute: the device page

No app to install. With the hub running, look at the console: it shows an
address like `http://192.168.1.20:8765/device`. Open that in the Quest's
browser (or a phone's). The device shows up under Devices, and the big square
follows the Intensity slider.

If the page doesn't load on the Quest:
- Mac and Quest must be on the same Wi-Fi. Campus and office Wi-Fi often block
  devices from reaching each other; a phone hotspot avoids that.
- The first time the hub starts, macOS asks whether to allow incoming
  connections. Choose **Allow**. If you missed it: System Settings → Network →
  Firewall → Options, and allow `dart`.

## Later: the native apps

You need on the Mac: [Flutter](https://docs.flutter.dev/get-started/install/macos),
Xcode (for the iPhone build), Android Studio or the Android SDK (for the
Android build), and Unity 6 with Android Build Support (for the Quest). Keep the
hub running while you do this.

```sh
cd app
flutter pub get
flutter devices              # find the device ids
flutter run -d <android-id>
flutter run -d <iphone-id>   # first time: set your Apple team in ios/Runner.xcworkspace
# Quest 3: see quest/README.md
cd ../quest/QuestSim && dotnet run   # or a pretend Quest, no headset needed
```

## Milestone 1 checklist

- [ ] The console opens at http://localhost:8765 and shows "Listening on port 8765"
- [ ] A fake client appears under Devices and follows the slider
- [ ] Quest, Android and iPhone each appear in the Mac's device list
- [ ] "Ping all" shows a round trip for every device (target: under 50 ms)
- [ ] Moving the console's slider changes the cube on the Quest and the square on the phones
- [ ] Turning a device's Wi-Fi off and on reconnects it within 5 seconds
- [ ] All four stay connected for 10 minutes

## Tests

```sh
cd hub && dart test                                 # hub, console and clients over real sockets
cd quest/QuestSim && dotnet run -- --selftest       # C# protocol checks
```
