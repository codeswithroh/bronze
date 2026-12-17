# Bronze

**Play a living statue. Passersby try to make you crack. Presage SmartSpectra is the referee.**

**[Watch the demo (1:27)](https://www.youtube.com/watch?v=PU3XqQqyDv0)**

![The joke kid delivers the punchline to the bronze bust in the 3D plaza](docs/joker.jpg)

You're a bronze bust on a plinth in a snowy plaza at dusk, rendered in real-time 3D. Your webcam picture is cast in bronze, live, and wrapped onto the bust's face, and the head turns when you turn yours. One at a time, passersby walk up and test you:

| Visitor | Wants you to | Signal that decides |
| --- | --- | --- |
| Two quiet admirers | nothing, they open the show | none |
| The joke kid | smile | `face.expression` (HAPPY), relative to your resting face |
| The pigeon | flinch when it lands on your head | `face.landmarks` (head shift in eye-widths) |
| The lost tourist | answer a question | `face.talking` |
| The photographer | blink on the countdown | `face.blinking` |
| The street drummer | jump | `cardio.pulseRate`: how long until you're back inside your calm band |

Between visitors, the **crowd** gathers around the plinth when your pulse sits inside your own calm band, your breathing stays at or below your resting pace and you keep still. When they don't, people drift off. More watchers, more coins arcing into the hat. If you hold your breath (a flat chest trace), you get a gentle reminder that statues breathe too. The front row also watches *you*: when your head shift, smile or talking gets close to your line, they lean in and someone whispers "Did it just move?". Keep going past your line and the **suspicion meter** fills (about 2 to 3 seconds of tells, with a heartbeat that quickens and a red vignette closing in); full means the crowd shouts "IT MOVED!" and you crack, visitor or no visitor. Head turns, nods and tilts count, not just sliding the head. Holding still builds a **stillness streak** that multiplies every coin (×2 at 10 s, up to ×5 at 70 s), lost the moment the crowd sees a tell. Each visitor's challenge flashes a banner with a draining timer (DON'T SMILE, DON'T MOVE…); beat it and the crowd tosses a bonus. The **final 30 seconds** pay double tips, the crowd watches harder, and the last ten seconds count down. Three cracks and the statue crumbles; otherwise the show ends after three minutes with a **referee's notes** card and a **bronze plaque engraved with your own breathing** from the show, which you can save as a postcard.

Stillness is the whole game, and it's also exactly when camera vitals measure best. That's not an accident.

### Act II: Night Walk

When the curtain falls the crowd goes home, and the bronze climbs off its plinth. You cross the old town (Lamplighter Lane, Market Row, Fountain Square) to meet the Mermaid at the fountain, picking up your hat and a rose on the way, before dawn (four minutes). Arrow keys hop; hold Shift to creep.

Everyone still out has a sightline painted on the cobbles: the couple on the bench glance round, the street sweeper looks where he walks, the night guard swings his lantern and checks behind him, the fountain warden turns often. A **?** over someone's head means they're about to turn. Then you **freeze for real**. Letting go of the keys isn't enough: the camera is still on your face, so a twitch, a grin or a word while someone is looking right at you fills the **Noticed** meter, though more slowly than hopping does. Duck into a bush, or stop on an empty pedestal and hold perfectly still, and nobody looks twice. The market dog sleeps lightly: it wakes if you hop past, or if it hears your heart racing above your own calm line (`cardio.pulseRate` against the band from casting), and its bark makes the guard turn round. Get spotted three times and the town knows your secret. The referee's notes end with how the night went, including how many times someone looked straight at you and saw only bronze.

| | |
| --- | --- |
| ![Frozen in the couple's sightline](docs/walk-seen.jpg) | ![The dog heard a racing heart](docs/walk-dog.jpg) |

![A live round: the pigeon lands on the bust, whose face is my own camera picture in bronze](docs/live-pigeon.jpg)
*A live round on the SDK. The other screenshots here are Practice mode, which uses simulated signals.*

## Run it

Built and tested on macOS (Apple Silicon). The SDK also ships Windows x64 and Linux (glibc 2.35+) runtimes, but Bronze is untested there. Needs Node 20+, a webcam, and a free [Presage API key](https://physiology.presagetech.com/auth/register).

```bash
git clone https://github.com/codeswithroh/bronze && cd bronze
npm install
npm start
```

Click **API key & data**, paste your key (saved encrypted with your OS keychain), then **Allow camera & step onto the plinth**. Or run with `PRESAGE_API_KEY=... npm start`.

**No key or no camera?** Choose **Practice with the keyboard**: hold `S` smile, `M` move, `T` talk, `B` blink, `H` hold breath, `P` racing pulse. Practice is always labelled as simulated.

For a good reading: sit back so your face **and shoulders** are in view, light in front of you (not behind; in a dim room the SDK won't read you at all, and the casting card says so), sit still, don't chew gum. With a laptop camera close to your face, pulse can take a while to lock on. If it hasn't by the end of casting you can still start the show, and the crowd follows your breathing and stillness.

### For judges

- **Live signal in about a minute:** start a live show; the *What the referee sees* panel (top right) shows pulse, breathing, smile %, head shift, talking and blinks straight from the SDK, with your personal line marked.
- `npm test`: 31 unit tests for the referee, the show and the Night Walk (smile/flinch/talk/blink calls, unstable frames ignored, stale pulse ignored, pause while unmeasurable, unseen windows never penalised).
- `npm run smoke`: drives a full practice show in Electron and saves screenshots to `docs/shots/`. `npm run tour` visits every passerby and saves to `docs/tour/`. `npm run walk` skips to Act II and lets a scripted player cross town (caught once on purpose, pulse racing by the dog), saving to `docs/walk/`.

## How SmartSpectra is used

`@smartspectra/node-sdk` 3.5 via its Electron path: `bindSmartSpectraIpc` in the main process, the SDK preload bundled into Bronze's own preload, and the renderer SDK capturing the camera. Requested metrics: `CHEST_BREATHING`, `BREATHING_RATE`, `PULSE_RATE`, `ARTERIAL_PRESSURE_TRACE`, `FACE_LANDMARKS`, `BLINKING`, `TALKING`, `EXPRESSIONS`.

- **Casting = calibration.** For the first ~45–100 s the bust turns from plaster to bronze while Bronze learns *your* baseline: median of stable pulse readings (needs 8), your breathing pace, the 90th percentile of your resting smile score and the 95th percentile of your natural head sway.
- **Every line is personal.** Smile line = max(55%, your resting p90 + 35). Flinch line = 3 × your sway, kept between 0.22 and 0.6 eye-widths so a fidgety casting can't buy a line you'd never cross. A move past it counts after 250 ms, or after 60 ms if it's a jerk of 1.5× the line. Calm band = baseline + max(5 bpm, 7%).
- **Honest calls.** Unstable expression frames never count. A pulse reading older than 6 s or outside 40–110 bpm (the model card range) is ignored. A smile must hold ~350 ms. If a test window has too few stable readings it is marked *unseen* and doesn't count either way.
- **Validation codes become the world.** When the SDK reports no face, too dark, too much motion and so on, the lamps dim, the show pauses, the clock stops, and the reason is shown in plain words. "Chest not visible" and "camera tuning" show as a hint without pausing, since a laptop camera often crops the chest.
- **Your chest keeps your face tracked.** Without about one face-height of chest in view, the SDK withholds landmarks, expressions and pulse (measured with 3.5). So Bronze asks the camera for its tallest view rather than its widest, scales it to 720p's pixel count, and shows a framing preview while casting and whenever the show pauses.
- **The picture is registered to the sculpture.** Your eyes and chin are mapped onto the bust's eyes and chin every time the landmarks update, so the cast stays on the statue wherever you sit.
- **Face landmarks drive the bust.** Head yaw, pitch and roll from the 478 landmarks turn the bust's head, so the pigeon rides your head and you see yourself flinch.
- **The bronze breathes with you.** The chest trace, normalised over the last 12 s, swells the bust's chest and lifts its head a few millimetres in time with your real breath.
- **The crowd reads your tells.** How close your head shift and smile are to your own lines (and whether you're talking) sets how far the front row leans in; past 75% someone murmurs about it (at most every 7 s). Murmurs never count against you.
- **The plaque is your data, engraved.** During the show Bronze samples your breath phase and the crowd's calm reading every 200 ms. At curtain they're engraved on a bronze plaque with your resting pulse and breathing pace from casting. A reading that never arrived is left off, never invented. Practice plaques say "A practice cast".

## The 3D plaza

Three.js 0.187, everything generated in code (no downloaded models or textures). The art direction is a lamplit miniature at blue hour: a cobalt sky and slate-blue façades, so the gas lamps, lit windows and the bronze are the only warm things in frame, and a tilt-shift pass blurs the top and bottom of the wide shots like a tabletop diorama.

- **The bust** (`three/bust.js`): a sculpted head, neck and shoulders. The live bronze cast from `statue.js` becomes the face's colour, bump and real vertex displacement, so the lamps rake across your features like a cast. A crack shakes the camera, splits the colour for a moment and throws dust and bronze chips that bounce off the plinth.
- **The world** (`three/world.js`): gradient sky with stars and a moon, wet cobbles, a ring of façades with lit windows, gas lamps, strings of warm bulbs sagging across the square, a fir hung with lights, snow, the plinth with its plaque and the hat.
- **The people** (`three/people.js`): toy-proportioned townsfolk with big round heads, eyes that blink and widen, rosy cheeks, mittens and winter coats. They walk, wave, clap, laugh, flinch and lean in; each passerby has their prop (camera and flash, map, drum); the crowd; the pigeon.
- **Camera and look** (`scene.js`): a directed camera that leans toward whoever is performing at you and moves in when the pigeon lands, shadows, bloom and a colour grade through an `EffectComposer` pipeline.
- **Performance with the SDK running.** The SDK reads camera frames on the same thread that draws the scene, and it needs 25 fps or more. During live casting and the show, Bronze caps drawing at ~30 fps with lighter settings (1× pixel ratio, no MSAA or tilt-shift, fewer shadow casters) and updates the bronze texture ~12 times a second. That keeps the camera at 30 fps on an Apple Silicon MacBook. If the frame rate still dips (a crowd of 20+ toy townsfolk is a lot of draw calls), a governor draws fewer of them until it recovers; the crowd count and tips are unchanged. Practice mode uses full quality.
- **Low light** (`sources.js`). Bronze opens the camera itself and hands the SDK that stream. With enough light, frames pass through untouched. If the SDK reports "too dark" for about 4 seconds, Bronze applies a uniform software gain (the same multiplier on every pixel, which keeps the relative colour changes that pulse depends on) and shows a note in the referee panel saying readings may be noisier. A lamp in front of you is still better.
- **Pauses** only when the SDK can't measure you: no face, too dark, too bright, too much motion. Turning away doesn't pause the show (the SDK keeps measuring, and the head-shift rule already cracks a statue that looks off), so you can't dodge a visitor by looking away. If the SDK stops mid-show, the curtain closes on what you played instead of waiting forever.

Code: `src/core/signals.js` (payload → flat samples), `src/core/body.js` (baseline + referee), `src/core/show.js` (the show), `src/renderer/sources.js` (SDK wiring), `src/renderer/statue.js` (the live bronze cast), `src/renderer/scene.js` and `src/renderer/three/` (the 3D plaza), `src/renderer/plaque.js` (the keepsake).

## Consent and data

- The camera runs only during casting and the show, after you click **Allow camera**. It stops when the show ends or you step down. Camera permission is granted only to Bronze's own page and only for video (no microphone).
- Frames are processed on your computer by the SmartSpectra SDK. **No video, images, landmarks or vital readings are uploaded or saved.** Presage's servers are contacted only to validate the API key and record usage.
- **SDK telemetry is off** (`enableTelemetry: false`), so no session summaries or readiness reports are sent ([Presage: Telemetry & Privacy](https://smartspectra.presagetech.com/docs/telemetry-and-privacy)).
- Stored locally, in the app's user-data folder: the API key (encrypted via Electron `safeStorage`), a mute setting, and your best take (tips, cracks, crowd size, date). **Delete my data** removes all three. Postcards are saved only when you click, to a file you choose.
- No accounts, no analytics, no AI services. The renderer's CSP blocks all network access.
- Bronze is a game. It compares estimates with your own baseline for fun and doesn't diagnose, treat or monitor anything.

## License

MIT for Bronze's code. three.js is MIT. The SmartSpectra SDK is Presage's proprietary software, installed from npm under its own terms.
