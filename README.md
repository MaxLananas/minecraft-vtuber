# Minecraft VTuber Engine

Webcam face and arm tracking that drives a 3D voxel model built from any Minecraft skin.

## Images
<img width="92" height="80" alt="image" src="https://github.com/user-attachments/assets/fd60c484-dc3f-41b7-8514-1bd04814c425" />
<img width="120" height="80" alt="image" src="https://github.com/user-attachments/assets/eafa9cbd-6fe8-44a0-8ac4-7f2d9d412561" />
<img width="60" height="80" alt="image" src="https://github.com/user-attachments/assets/b40a3961-f3f7-4953-ab58-ebafadf1cfad" />
<img width="120" height="80" alt="image" src="https://github.com/user-attachments/assets/14dfa413-58ae-456d-98e7-da8efba5872e" />
<img width="120" height="80" alt="image" src="https://github.com/user-attachments/assets/0592ae00-1aea-41c3-95f1-8f397b822f93" />



<img width="2529" height="1350" alt="image" src="https://github.com/user-attachments/assets/a177f481-4ecb-45d1-bc90-542a954ee5c8" />




## Installation

### Requirements
- **[Node.js](https://nodejs.org/) 20 or newer.** It's used only to install the libraries and run a small local web server. Choose the LTS installer, and check it worked with `node --version`.
- **Google Chrome or Microsoft Edge.** Other browsers haven't been tested.
- **A webcam.** A **microphone** is optional, for mouth movement.
- **An internet connection for the first run**, to download the libraries and, unless you download them yourself (see below), the tracking models.

### Steps
1. **Get the code.** Clone the repository, or download it as a ZIP and extract it somewhere, for example `Documents\Minecraft VTuber`.
   ```
   git clone <repository-url> "Minecraft VTuber"
   cd "Minecraft VTuber"
   ```
2. **Install the libraries** (three.js, MediaPipe and lil-gui go into `node_modules/`):
   ```
   npm install
   ```
   On Windows you can skip this step, because `start.bat` runs it automatically every time it starts.
3. **Optional: download the tracking models for offline use.** Without them the app downloads the models from Google each time it starts. Run these from the project folder:
   ```
   mkdir models
   curl -L -o models/face_landmarker.task https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task
   curl -L -o models/pose_landmarker_lite.task https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task
   curl -L -o models/pose_landmarker_full.task https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task
   curl -L -o models/hand_landmarker.task https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task
   ```
   In Windows PowerShell, the default on Windows 10 and 11, type `curl.exe` instead of `curl`; there, `curl` runs a different command. Command Prompt, macOS and Linux use `curl` as shown.

### Running it
- **Windows:** double-click **`start.bat`**. It starts the server and opens the app in its own Chrome or Edge window. That window keeps running at full speed when a fullscreen game covers it (see *Fullscreen games* below). It uses its own browser profile, stored in `data/browser`, so the first time it asks again for camera and mic permission.
- **Any system:** run `npm start`, then open http://localhost:8417.

Keep the terminal window open while you use the app, and press Ctrl+C in it to stop. The first time you start the webcam and microphone, the browser asks for permission. Click **Allow**.

You must open the page through the server. Opening `index.html` directly won't work, because browsers only allow webcam access on `localhost` or `https`.

### Updating
Pull or download the new version, run `npm install` again, then restart. Your settings, skin, painted faces and background are stored in the browser, so they're kept.

### Troubleshooting
- **`EADDRINUSE` error when starting:** another copy is probably already running, so close that terminal window. Or use a different port: `PORT=9000 npm start` (macOS/Linux) or `set PORT=9000 && npm start` (Windows Command Prompt).
- **Webcam permission denied:** click the camera icon in the address bar, allow the camera and the microphone, then reload.
- **"Unknown host name" (error 421):** the server only answers to `localhost` and IP addresses, which blocks websites from reaching it through a trick called DNS rebinding. If you open it from another device by a computer name, start it with `ALLOWED_HOSTS=my-pc npm start`.
- **Using it from another device on your network:** start it with `HOST=0.0.0.0 npm start` and open `http://<this PC's IP>:8417`. Note that browsers only allow the webcam on `localhost` or `https://`, so the webcam page itself should stay on this PC.
- **"This browser cannot draw 3D":** hardware acceleration is off in the browser settings, or the graphics driver is blocked. Turn it on (Chrome/Edge: Settings → System) and restart the browser.
- **Webcam is black or won't start:** another app (OBS, Discord, Zoom, Teams) may be using it. Close that app, or in OBS use the browser window instead of capturing the webcam directly.
- **"Face tracking failed to load":** you're offline and the models aren't in `models/`. Connect to the internet once, or download them (step 3).
- **Fullscreen games (e.g. Minecraft) stop the tracking:** when a window is covered, Windows tells the browser it's hidden, and the browser slows down or pauses that page, including the webcam. Open the app with `start.bat`, whose window is launched with that turned off. If you open the app in a normal browser tab instead, put it on a second monitor, or play in windowed or borderless mode. If Windows or another app does switch the webcam off, the app reconnects to it by itself.
- **Low FPS:** see *Performance* under *Using it*, and make sure hardware acceleration is on in your browser settings.

## Using it
- **Skin:** drag a skin PNG onto the page, use *Upload skin PNG*, or type a username and click *Load skin from username*. 64×64, legacy 64×32 and HD skins all work. Slim arms are detected automatically.
- **Tracking:** *Face tracking → Start webcam*, look straight at the camera, then click *Calibrate* (or press **C**). The webcam preview shows what the tracker sees: white dots along your face outline, eyes, brows and lips, and a red arrow for head direction. The dots turn orange while the face is lost.
- **Arms & hands:** the arms have a fake elbow (*Model → Bendable elbows*). One pixel row of the arm stretches over the bend, and *Elbow joint row* picks which row. Body tracking aims the upper arm from your shoulder to your elbow and bends the forearm toward your wrist. Rotating your hand twists the forearm. With elbows off, the whole arm is one rigid block pointing at your wrist. When an arm leaves the frame it eases back to its idle pose, so sit far enough back that your arms are visible if you want to use them. Tracked arms are drawn in blue on the webcam preview.
- **Losing the face** (for example, turning too far): the model holds its last pose until tracking comes back, then turns smoothly back. One-frame tracking glitches are ignored, and *Max head turn speed* limits how fast the head can move. Set *Face lost: re-centre after* if you'd rather it drift back to centre after some seconds.
- **Faces:** *Expressions → Open face editor* lets you paint the head's front for each state: **Normal**, **Eyes closed**, **Talking** and **Loud**. Painted squares replace the skin there, and empty squares show the skin. Starter faces are guessed from your skin, and the model shows the face you're editing while you paint. Every stroke, *Clear*, *Copy from* and *Auto-generate* can be undone (↶ / Ctrl+Z).
- **Mouth:** in *Mouth (mic + face)*, choose a *Mouth source*: mic only, face tracking only, **either** (mic or face can open it; the default) or **must agree** (it opens only when the mic hears you *and* your mouth is open, so background noise and keyboard clicks are ignored). If one input isn't available, for example your face leaves the frame, the other one is used. The meter shows a mic bar and a face bar, each with white and red marks for its *talking* and *loud* thresholds. Set the mic's talking mark just above your background noise.
- **Blinks** come from the webcam. Turn on *Separate eyes (winks)* so each half of the *Eyes closed* face closes on its own. *Calibrate* with your eyes open so naturally narrow eyes don't read as half closed. When you turn your head, the eye facing away is hard to see and copies the visible one (*Turned head: hidden eye copies visible*).
- **Smoothing vs. responsiveness:** *Smoothing (when still)* removes jitter while you hold still; *Responsiveness (fast moves)* decides how quickly smoothing lets go when you move fast. The same pair exists for the arms.
- **Body turn:** with arm tracking on, the body turns and tilts with your shoulders (*Body turns & tilts with shoulders*); the head keeps facing where your face does.
- **Precise hands:** *Precise hands (hand tracker)* adds MediaPipe's Hand Landmarker for the hand twist. It's much more accurate than the body model's rough hand points (on a test photo the body model put a wrist 16 cm off), but costs performance.
- **Look:** *Model* has voxel size, outer-layer style and depth, and shading. *Lighting* has exposure, ambient and sky light, and add/remove lights with colour, intensity, position and shadows.
- **Performance:** turn on *Performance → Show FPS counter* to see render FPS, tracking FPS, what your webcam actually delivers, and how many milliseconds the face and body trackers take. *Fast preset* applies the cheap options in one click. You can also ask for a 60 fps webcam, run arm tracking every 2nd or 3rd frame, lower the render resolution, cap the render FPS and set shadow quality. Keep the browser window visible while streaming, because browsers slow down hidden windows.
- **Background:** *Scene & camera → Background → Image / video*. Upload any image (PNG, JPG, GIF, WebP) or a looping video, or paste an image URL. You can choose fill, fit, stretch, centre or tile, and add blur and darken. Dropping a file onto the page works too: skin-sized PNGs (64×64 or 64×32) load as the skin, and anything else becomes the background. The background is saved in the browser and included in exported settings files.
- **Keyboard shortcuts:** **H** hides/shows all UI, **C** calibrates, **W** turns the webcam on/off, **M** the microphone, **Esc** closes the face editor, **?** shows this list. In the face editor: **Ctrl+Z** / **Ctrl+Y** undo and redo, and the pixel grid can be painted with the keyboard (arrow keys, Space/Enter to paint, Delete to go back to the skin, P to pick a colour).
- **Mouse:** drag to orbit, scroll to zoom, right-drag to pan.

## Streaming with OBS

### Browser Source (recommended)
The app has two pages that stay in sync through the local server:
- **Control page**, http://localhost:8417, in Chrome or Edge. It runs your webcam, mic and tracking and has all the settings.
- **Overlay page**, http://localhost:8417/overlay, in OBS. It shows only the model, with a transparent background, and follows the control page live.

Setup:
1. Start the app and open the control page. Get the webcam (and mic) running, and set everything up there.
2. In OBS: **Sources → + → Browser**.
   - **URL:** `http://localhost:8417/overlay`. The panel's *OBS (Browser Source) → Copy overlay URL* copies it for you.
   - **Width/Height:** your canvas size, e.g. `1920` × `1080`.
   - Leave **Shutdown source when not visible** and **Refresh browser when scene becomes active** unchecked.
3. The control page's *OBS* section should now say **1 connected ✔**.

Notes:
- **Keep the control page running while you stream.** It does the tracking. Open it with `start.bat` so it keeps tracking under a fullscreen game. Minimised or covered, it tracks at about 30 fps.
- **Changes show up live:** skin, faces, lighting, camera angle, background and so on. Drag the camera in the control page to frame the shot.
- **Background:** OBS gets a transparent background by default, so your OBS scene shows behind the model. Untick *Transparent background in OBS* to use the app's colour or image background instead.
- **No webcam access in OBS:** OBS never touches your webcam for this, so it doesn't fight Discord or Zoom for the camera.
- **Shared storage:** settings, skin, painted faces and background are also stored by the server in `data/`. That's how OBS, which has its own separate browser storage, gets them.

### Window Capture (alternative)
Set the background to **Green screen** (or an image), press **H** to hide the UI, and add a **Window Capture** of the browser window in OBS. With green screen, add a **Chroma Key** filter.

The webcam and mic turn back on automatically if they were on last time. Use *Save / load settings* to export everything to a file, including the skin and background.

## How tracking works
Per webcam frame (MediaPipe Face/Pose/Hand Landmarker, GPU with automatic CPU fallback):
- **Head:** angles from the face transformation matrix → outlier rejection (a jump larger than any real head movement must persist 3 frames) → [1€ filter](https://gery.casiez.net/1euro/) at the frame's own timestamp, with a small speed deadband so measurement noise doesn't reopen the filter while you're still → per display frame: easing + turn-speed limit (smooth 60/144 fps from 30 fps tracking).
- **Blinks:** the model's blink score *and* the measured eye shape (eye aspect ratio) are fused, relative to your calibrated open eyes, with two thresholds (hysteresis). On test photos the blink score alone missed a clear wink (0.49) that the eye shape showed plainly (0.10 vs 0.30 open).
- **Mouth (face):** jaw opening fused with the measured lip gap, which registers the small openings of normal speech that the jaw score barely moves for.
- **Timing:** every filter runs on the time the webcam *captured* the frame (when the browser reports it), not when the page got round to processing it, so uneven processing doesn't show up as jitter.
- **Arms:** each arm counts only when shoulder, elbow and wrist are confident *and* inside the picture (the model reports confident elbows outside the frame), confirmed over 2 frames. When the arm is raised (waving), the elbow may be slightly outside the picture as long as the shoulder and the wrist are clearly in it. Frames where a bone suddenly changes length or the arm swings implausibly are rejected *before* filtering, so a glitch never drags the smoothing. Hands from the Hand Landmarker are matched to arms by position (the Left/Right label is only a tie-breaker).
- **OBS overlay:** poses are buffered and played back slightly in the past, interpolated, so motion stays even when they arrive unevenly; the buffer adapts to the measured jitter (~20 ms on a local connection).

Ideas borrowed from: XR Animator (1€ filter, separate face/pose/hand models, hand-label correction), Kalidokit (hidden-eye blink stabilisation), and the MediaPipe model cards.

### Known limitations
- **A big smile while looking down can read as a blink.** On a test photo of someone smiling at a laptop, every measurement (blink score 0.77, eye shape 0.05, squint, gaze) matched real closed eyes. Calibrating or raising *Blink threshold* helps somewhat; no setting separates the two reliably.
- **Side profiles (beyond ~70°)** degrade the face model; the app holds the last good pose rather than following bad readings.
- **Fingers** aren't animated (the Minecraft arm has no fingers); the hand only twists the arm.

## Development
```
npm install
npm run check          # lint + type check (tsc on the JSDoc types) + unit tests
npm run test:coverage  # unit tests with a coverage report
npm run test:browser   # end-to-end in headless Chrome (needs puppeteer: npm i --no-save puppeteer)
node test/browser/smoke.mjs path/to/webcam.y4m   # same, with a real face video as fake webcam
```
The unit tests cover the filters, blink/mouth measurements (with values measured on real photos), head and arm filtering (noise, glitches, NaN, lost tracking), hand assignment, settings validation, OBS pose interpolation, undo history, device menus, IndexedDB failures, frame timestamps and the server (malformed URLs, concurrent uploads, origin and Host checks, byte ranges and caching, WebSocket relay and limits, clean shutdown, port in use).

The source is plain JavaScript with JSDoc types; `npm run typecheck` checks them with TypeScript (`jsconfig.json`), no build step.

## Files
- `src/model.js`: turns the skin into voxel geometry and rigs it. The head is rebuilt for each expression
- `src/faces.js` / `src/editor.js`: expression faces and the pixel editor
- `src/audio.js`: mic level and the mouth open/loud gate
- `src/tracking.js`: webcam and the MediaPipe Face, Pose and Hand Landmarkers (GPU/CPU fallback, recovery)
- `src/filters.js`: 1€ filter, hysteresis, confirmation and other signal helpers
- `src/face-metrics.js`: eye aspect ratio, lip gap, blink and mouth fusion
- `src/head.js`: head pose, blinks and the face-lost behaviour
- `src/hands.js`: matching Hand Landmarker hands to arms
- `src/arms.js`: body landmarks to arm rotations (upper arm, elbow hinge, hand twist) and body turn
- `src/settings.js` / `src/settings-io.js`: defaults, validation and migration of settings; export/import files
- `src/remote.js`: the OBS overlay's buffered, interpolated pose playback
- `src/hud.js`: status line, toasts, FPS counter and mouth meter
- `src/skin.js`: skin loading, legacy conversion, slim detection and the built-in placeholder skin
- `src/scene.js`: renderer, camera, background and lights
- `src/background.js`: background image/video, stored in IndexedDB
- `src/idb.js`: the small IndexedDB store used for the background and the skin
- `src/errors.js`, `src/devices.js`, `src/undo.js`, `src/timing.js`: shared error types, camera/mic menus, the editor's undo history, frame timestamps
- `src/sync.js`: shared state and the live link between the control page and OBS overlays
- `server.js`: local web server; stores shared state in `data/` and relays tracking to overlays over a WebSocket
- `src/ui.js`: the settings panel
- `test/`: unit tests and the headless-browser smoke test
- `models/*.task`: the face, body and hand tracking models. They're not in git; if they're missing the app downloads them from Google
