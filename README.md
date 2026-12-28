# CalmCore

A supervised, adaptive VR exposure platform. A therapist runs the session from
a web console on the Mac while the user wears a Meta Quest 3.

The Mac runs the **hub**, a small server. It serves the **console** at
<http://localhost:8765> and the **VR scenes**, which the Quest opens in its
own browser. Nothing to install on the headset.

```
browser on the Mac (therapist console)
                 ⇅
        hub on the Mac (Dart)
                 ⇅  Wi-Fi
   Quest 3 browser (WebXR scenes: heights, public speaking)
```

| Folder | What |
|---|---|
| [`hub/`](hub/) | The hub server (Dart), the console page and the VR scenes (`hub/web/`) |
| [`protocol/`](protocol/) | The JSON messages the hub, console and scenes exchange |

## Start the hub

You need [Dart](https://dart.dev/get-dart) on the Mac: `brew install dart-sdk`.

```sh
git clone https://github.com/rushilChakravarthy/calmCore
cd calmCore/hub
dart pub get
dart run bin/calmcore_hub.dart
```

Your browser opens the console. Leave the Terminal window open while you work.

## Opening a scene on the Quest

1. Put the Mac and the Quest on the same Wi-Fi. Campus Wi-Fi often blocks
   devices from reaching each other; a phone hotspot avoids that.
2. Pick the scene at the top of the console: **Heights** or **Public speaking**.
   On the Quest, open the **Browser** app and type the `https://…:8443/…`
   address the console shows.
3. The first time, the browser says the connection isn't private, because the
   hub makes its own certificate. Choose **Advanced**, then **Proceed**.
4. Press **Enter VR**.

The headset follows the scene picked on the console. If you switch while
someone is in VR, they see the calm room; pulling the trigger leaves VR, the
new scene opens, and they press **Enter VR** again. A new scene always starts
at its lowest level.

## The heights scene

You stand on the open roof of a tower in a city: no railings, a scaffold plank
sticking 4 m out past the front edge, traffic and trees far below, birds and
wind.

**In the headset**

| Control | Does |
|---|---|
| Real steps, or the left stick | Walk. The stick stops you at the roof edge and the plank's end. |
| Right stick left / right | Turn 30° |
| Trigger near an object | Pick it up. Let go while moving your hand to throw it, e.g. off the edge. |
| A / B | Up / down a height level, only if the console allows it |
| Both grip buttons | Pause |

Real steps can't be stopped by the scene, so keep the Quest's Guardian on and
the play area clear.

**On the console**

- **Live view**: what the user sees, rebuilt on the Mac from the headset's head
  and hand positions about 20 times a second (no video, so it stays sharp and
  fast). Switch between *Their eyes*, *Behind them* and *From above*. A line
  underneath says the height, how far they are from the edge or how far out
  on the plank, where they're looking and what they're holding.
- **How to run a session**: step-by-step instructions for before, during and
  after a session, what to tell the user, and what to do if something goes
  wrong.

- **Height**: Street, 4, 10, 20, 40, 80, 120 or 200 m, or anything on the
  slider. The headset fades to black and back at the new height.
- **Pause** (or the Space bar): the headset switches to a calm, neutral room at
  once. Only the console can resume. The headset also shows the calm room if
  it loses the hub for 6 seconds.
- **Distress rating** 0 to 10: logged with the height at that moment.
- **Let the person in the headset change the height**: off by default.

**Your own building models**: download glTF or GLB models (for example from
Sketchfab) into `hub/web/models/` and reload the scene. They replace the
nearest generated buildings. See [`hub/web/models/README.md`](hub/web/models/README.md)
for sizes and credits.

On a computer the scene also works without VR: drag to look, W A S D to walk,
T to throw a ball.

## The public speaking scene

You stand on the stage of a lecture hall with a lectern, facing 60 seats. The
people in them breathe, blink, look at you, react, and can stand up and ask you
something.

In the headset, walking, turning and pausing work as in the heights scene.
A / B bring more / fewer people, only if the console allows it.

**On the console**

- **Audience size**: empty, 1, 3, 8, 15, 30 or 60 people, or anything on the
  slider.
- **How they behave**: *Friendly* (smiles, nods), *Neutral*, *Bored* (phones,
  whispering, dozing) or *Tough* (arms crossed, frowns, shaking heads).
- **Topic**: shown on the screen behind the speaker.
- **Question from the audience**: type one or pick a ready-made one. Someone
  raises a hand, stands up and asks it, in a speech bubble and, if the
  headset's browser has a voice, out loud. If it doesn't, tick *Read questions
  aloud on this Mac*. Press **Answered** when the user has replied.
- **Applause**, for the end of the talk.
- Pause, distress ratings and the live view work as in the heights scene.
  Ratings are logged with the audience size and behaviour.

**AI audience (free, optional).** A free AI model, Google's Gemma 4, thinks up
what the audience asks about the topic, to match how they behave. It runs on
the Mac through [Ollama](https://ollama.com): no account, no key, no internet
needed after the download, and nothing about the session leaves the Mac. Set it
up once:

1. Install Ollama from <https://ollama.com/download> and open it.
2. In Terminal, run `ollama pull gemma4:e4b`. The download is several GB.
3. The console shows **Ready** next to *AI audience*. Nothing to restart.

Then type the topic, and what the user has said so far if you like, and either

- press **Write questions**, read the five it writes and pick one, or
- tick **Let the audience ask by itself**. Someone asks a question about 8
  seconds after the room is free; press **Answered** and the next one follows.
  You don't see these questions beforehand. It waits while the session is
  paused, and goes off when you untick it or switch scene.

If the Mac is short of memory or slow, use the smaller model:
`ollama pull gemma4:e2b`, then start the hub with `--model gemma4:e2b`.

The scene doesn't listen to the user: nothing they say is recorded or sent.

## Tests

```sh
cd hub && dart test      # hub, console and devices over real sockets
```
