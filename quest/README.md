# CalmCore on Meta Quest 3

The Quest connects to the Mac hub and shows a cube that follows the Mac's
intensity slider, plus a status line (connected, round trip, intensity).

What is here:

| Path | What |
|---|---|
| `Assets/CalmCore/Scripts/Core/` | Networking: protocol, UDP discovery, WebSocket connection with auto-reconnect. Plain C#, no Unity types. |
| `Assets/CalmCore/Scripts/Unity/` | `CalmCoreClient` (connection), `IntensityCube` (the cube), `ConnectionStatusText` (status in the headset) |
| `QuestSim/` | Runs the `Core` scripts outside Unity as a pretend Quest: `dotnet run` |

The Unity project files (`ProjectSettings/`, `Packages/`) are created on your
Mac the first time, because they come from Meta's project template.

## One-time setup (on the Mac)

1. Install **Meta Quest Developer Hub** and **Unity 6** (LTS) with **Android Build Support**
   (includes OpenJDK and Android SDK/NDK).
2. Put the Quest in developer mode (Meta Horizon phone app → your headset → Developer mode)
   and connect it to the Mac with USB-C. Allow USB debugging in the headset.
3. In Meta Quest Developer Hub, choose **Create Unity XR project**. Set **XR Plugin** to
   **OpenXR** and **SDKs** to **All**. Create it anywhere, for example `~/Unity/CalmCoreQuest`.
   ([Meta's guide](https://developers.meta.com/horizon/documentation/unity/unity-project-setup/))
4. Copy that project's `Packages/` and `ProjectSettings/` folders, and everything inside its
   `Assets/` folder, into this `quest/` folder. Keep our `Assets/CalmCore/`.
5. In Unity Hub, **Add → Add project from disk** and pick this `quest/` folder. Open it.
6. Window → Package Manager → **+** → **Add package by name** → `com.unity.nuget.newtonsoft-json`
   (skip if it is already listed).
7. Window → Meta → Tools → **Project Setup Tool** → **Fix All** on the Android tab.
8. Edit → Project Settings → Player → Android → Other Settings → **Internet Access: Require**.

## Build the Milestone 1 scene

1. In the scene from the template (it has an `OVRCameraRig` or camera rig), add an empty
   GameObject named `CalmCore` and add the **Calm Core Client** component.
   Leave *Manual Hub Address* empty to find the Mac automatically.
2. GameObject → 3D Object → **Cube**. Position `(0, 1.4, 1)`. Add **Intensity Cube**.
3. GameObject → 3D Object → **3D Text** (TextMesh). Position `(0, 1.9, 1)`, scale `0.02`,
   anchor *Middle Center*. Add **Connection Status Text**.
4. File → Build Profiles → Android → select the Quest under *Run Device* → **Build and Run**.

Start the hub on the Mac first (`dart run bin/calmcore_hub.dart` in `hub/`), then put on the headset. The text should say
"Connected to CalmCore Mac", and the cube should follow the Mac's slider.

## If the Quest cannot find the Mac

- Check both are on the same Wi-Fi network (Quest: Settings → Wi-Fi).
- Type the address shown on the Mac into **Manual Hub Address** on the `CalmCore`
  object (for example `192.168.1.20:8765`) and build again.
- On the Mac, allow incoming connections for CalmCore if macOS asks, and check
  System Settings → Privacy & Security → Local Network.
- Run `dotnet run` in `QuestSim/` on the Mac: if the pretend Quest connects, the
  problem is in the headset's network, not the code.
