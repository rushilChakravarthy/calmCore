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

You stand on the round red carpet of a large, dark theatre, like at a TED talk,
with a screen behind you and up to 500 people in front of you. They watch,
nod, get bored, clap, and people in the front rows stand up and ask you
something. You answer out loud, and if your answer is weak, they say so.

In the headset, walking, turning and pausing work as in the heights scene.
A / B bring more / fewer people, only if the console allows it.

**On the console**

- **Audience size**: empty, 1, 5, 15, 40, 100, 250 or 500 people, or anything
  on the slider.
- **How they behave**: *Friendly* (smiles, nods), *Neutral*, *Bored* (phones,
  whispering, dozing) or *Tough* (arms crossed, frowns, shaking heads).
- **Topic**: shown on the screen behind the speaker.
- **Question from the audience**: type one, pick a ready-made one, or let the
  AI ask. Someone raises a hand, stands up and says it into a microphone.
- **Questions and answers**: what was asked, what the user answered, and what
  the audience made of it. Type the answer yourself if there is no microphone,
  press **They've finished answering** to not wait for a silence, or **Move
  on** to end it at any time.
- **Applause**, for the end of the talk.
- Pause, distress ratings and the live view work as in the heights scene.
  Ratings are logged with the audience size and behaviour.

### Setting up the AI audience (free, once)

Everything runs on the Mac: no account, no key, no internet needed after the
downloads, and nothing said in a session leaves the Mac.

1. **The mind.** Install [Ollama](https://ollama.com/download), open it, and run
   `ollama pull gemma4:e4b` in Terminal (several GB). It writes the questions,
   judges the answers and replies, using Google's Gemma 4. The console then
   shows **Ready** next to *AI audience*.
2. **The voices and ears.** On the console, press **Download voices and
   listening** (634 MB, needs a Mac with an Apple chip). The voices are
   [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M), the speech recognition
   is NVIDIA's Parakeet, and both run in
   [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx). They go into
   `~/.calmcore/speech`; delete that folder to remove them.
3. **The microphone.** On the Quest, open the scene, press **Allow
   microphone**, then **Enter VR**.

If the Mac is short of memory or slow, use the smaller model:
`ollama pull gemma4:e2b`, then start the hub with `--model gemma4:e2b`.

### A question round

1. Type the topic. While the user gives their talk, what they say is written
   down under *What the speaker has said so far*, so the questions fit it.
2. Tick **Let the audience ask by itself**, or press **Write questions** and pick
   one. By itself, someone asks about 8 seconds after the user stops talking.
   You don't see these questions beforehand.
3. The user answers out loud. After 3.5 seconds of silence, the person who asked
   judges the answer. If it does, they thank the user and sit down. If it is
   vague, off the point or missing the main thing, they say what they didn't
   hear and ask again: at most once if the audience is friendly or bored, twice
   if it is neutral or tough. A tough audience also wants more than half an
   answer.

The audience judges what was said, never the user's voice, accent or nerves. It
is a small AI model and can be wrong; the therapist can always move on.

**Listening** happens only in the public speaking scene, once the user has
allowed the microphone, and never while the session is paused. Untick *Listen
to the speaker* to turn it off. Speech recognition understands English. The
sound isn't kept; the text is gone when the hub stops.

## Tests

```sh
cd hub && dart test      # hub, console and devices over real sockets
```
