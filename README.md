# CalmCore

A supervised, adaptive VR exposure platform. A therapist runs a session from
the Mac while the user wears a Meta Quest 3; phones relay heart rate and
distress ratings.

This repository is at **Milestone 1: devices connected**. The Mac app is a
hub, and the Quest 3, Android phone and iPhone find it on Wi-Fi and stay
connected. A slider on the Mac changes a cube on the Quest live.

```
           Cloud sync (later)
                  ┊
Quest 3  ⇄   Mac app (hub)   ⇄  Android phone
(Unity)     therapist console ⇄ iPhone        ⇠ BLE heart-rate strap (Milestone 2)
```

| Folder | What | Built with |
|---|---|---|
| [`app/`](app/) | One app: the hub on macOS, the client on Android and iPhone | Flutter (Dart) |
| [`quest/`](quest/) | Quest 3 networking scripts and a Unity setup guide | Unity, C# |
| [`quest/QuestSim/`](quest/QuestSim/) | The Quest's networking code as a command-line "pretend Quest" | .NET 8 |
| [`protocol/`](protocol/) | The message format every device speaks | JSON over WebSocket |

## How the devices find each other

1. The Mac app listens for WebSocket connections on **port 8765** (`ws://<mac-ip>:8765/ws`).
2. It announces itself two ways: a UDP broadcast beacon on **port 8766** every second
   (the Quest listens for this), and Bonjour service `_calmcore._tcp` (the phones browse for this).
3. Every device can also type the Mac's address by hand, shown on the Mac's screen.
4. The hub pings every device every 2 seconds and shows the round-trip time.
   Devices reconnect on their own about one second after the Mac comes back.

All devices must be on the **same Wi-Fi network**. Campus or office Wi-Fi often
blocks device-to-device traffic ("client isolation"). If nothing connects, use a
phone hotspot or a small travel router for the session.

## Quick start

You need on the Mac: [Flutter](https://docs.flutter.dev/get-started/install/macos),
Xcode (for the Mac and iPhone builds), Android Studio or the Android SDK (for the
Android build), and Unity 6 with Android Build Support (for the Quest).

```sh
# 1. Mac hub
cd app
flutter pub get
flutter run -d macos

# 2. Android phone (USB debugging on) and iPhone (plugged in, trusted)
flutter devices              # find the device ids
flutter run -d <android-id>
flutter run -d <iphone-id>   # first time: set your Apple team in ios/Runner.xcworkspace

# 3. Quest 3: see quest/README.md
```

No headset or phone handy? Pretend devices:

```sh
cd app && dart run bin/fake_client.dart           # finds the hub by beacon
cd quest/QuestSim && dotnet run                   # the Quest's C# code, outside Unity
cd app && dart run bin/hub.dart                   # a hub without the Mac UI
```

## Milestone 1 checklist

- [ ] Mac app shows its address and "Listening on port 8765"
- [ ] Quest, Android and iPhone each appear in the Mac's device list
- [ ] "Ping all" shows a round trip for every device (target: under 50 ms)
- [ ] Moving the Mac's slider changes the cube on the Quest and the square on the phones
- [ ] Turning a device's Wi-Fi off and on reconnects it within 5 seconds
- [ ] All four stay connected for 10 minutes

## Tests

```sh
cd app && flutter test                              # hub + client over real sockets
cd quest/QuestSim && dotnet run -- --selftest       # C# protocol checks
```
