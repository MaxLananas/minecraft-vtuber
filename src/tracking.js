// Webcam + MediaPipe (Face, Pose and Hand Landmarkers) -> raw measurements.
//
// Robustness:
//  - every model is created on the GPU and falls back to the CPU if that fails
//  - a model that throws repeatedly while running (lost GPU context, driver hiccup)
//    is rebuilt on the CPU automatically instead of breaking tracking for good
//  - timestamps passed to MediaPipe are strictly increasing (it rejects anything else)
//  - camera start: concurrent starts can't leak a stream, a vanished device falls back
//    to the default camera, a driver that never answers times out
import { T } from './i18n.js';
import { FaceLandmarker, PoseLandmarker, HandLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import * as THREE from 'three';
import { faceMetrics, mouthOpenness } from './face-metrics.js';
import { assignHands } from './hands.js';
import { SupersededError, errorMessage } from './errors.js';
import { frameTime } from './timing.js';

const WASM = '/node_modules/@mediapipe/tasks-vision/wasm';
const GCS = 'https://storage.googleapis.com/mediapipe-models';
export const MODELS = {
  face: { local: '/models/face_landmarker.task', remote: `${GCS}/face_landmarker/face_landmarker/float16/1/face_landmarker.task` },
  pose: (q) => ({ local: `/models/pose_landmarker_${q}.task`, remote: `${GCS}/pose_landmarker/pose_landmarker_${q}/float16/1/pose_landmarker_${q}.task` }),
  hands: { local: '/models/hand_landmarker.task', remote: `${GCS}/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task` },
};
const CAMERA_TIMEOUT = 12000;
const MAX_ERRORS = 3;

/** Is a local model file there? Answered once per URL (a restarted tracker doesn't ask again). */
const existsCache = new Map();
const exists = (url) => {
  if (!existsCache.has(url)) {
    existsCache.set(url, fetch(url, { method: 'HEAD', cache: 'no-store' }).then((r) => r.ok).catch(() => false));
  }
  return existsCache.get(url);
};

/** Create a MediaPipe task from the local model if present (else Google's), GPU first. */
async function createTask(Cls, fileset, model, options, cpuOnly = false) {
  const path = (await exists(model.local)) ? model.local : model.remote;
  let lastErr;
  for (const delegate of cpuOnly ? ['CPU'] : ['GPU', 'CPU']) {
    try {
      const task = await Cls.createFromOptions(fileset, { ...options, baseOptions: { modelAssetPath: path, delegate } });
      return { task, delegate };
    } catch (e) {
      lastErr = e;
      console.warn(`${Cls.name ?? 'Task'}: ${delegate} delegate failed`, e);
    }
  }
  throw lastErr;
}

const FACE_OPTS = {
  runningMode: 'VIDEO',
  numFaces: 1,
  minFaceDetectionConfidence: 0.5,
  minFacePresenceConfidence: 0.4,   // a bit lower than default: keeps tracking at wider angles
  minTrackingConfidence: 0.4,
  outputFaceBlendshapes: true,
  outputFacialTransformationMatrixes: true,
};
const POSE_OPTS = { runningMode: 'VIDEO', numPoses: 1, minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5 };
const HAND_OPTS = { runningMode: 'VIDEO', numHands: 2, minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5 };

// Kept as a re-export for older imports; the helper lives with the other device code.
export { mediaErrorMessage as cameraErrorMessage } from './devices.js';

export class Tracker {
  constructor(video) {
    this.video = video;
    this.fileset = null;
    this.face = null; this.pose = null; this.hands = null;
    this.delegates = { face: null, pose: null, hands: null };
    this.poseQuality = null; this.handsOn = false;
    this.cpuOnly = { face: false, pose: false, hands: false };
    this.errors = { face: 0, pose: 0, hands: 0 };
    this.rebuilding = { face: false, pose: false, hands: false };
    this.stream = null;
    this.startToken = 0;
    this.lastVideoTime = -1;
    this.lastTs = 0;
    this.raw = null;          // latest face measurement
    this.landmarks = null;    // latest face landmarks (normalised image coords)
    this.lastLandmarks = null;
    this.seq = 0;             // increments for every processed video frame
    this.frameT = 0;          // timestamp of the latest processed frame, seconds
    this.bodyEvery = 1;       // run the body (and hand) trackers every Nth frame
    this.faceMs = 0; this.poseMs = 0; this.handMs = 0;   // smoothed cost of each tracker, milliseconds
    this.poseImage = null;    // latest pose landmarks, normalised image coords (+ visibility)
    this.poseWorld = null;    // latest pose landmarks, metres, hip-centred
    this.poseSeq = 0; this.poseT = 0;
    this.handResult = null;   // latest raw HandLandmarkerResult
    this.handsBySide = { left: null, right: null };
    this.lastSeen = 0;
    this.fps = 0;
    this.onEnded = null;      // camera switched off from outside
    this.onIssue = null;      // (message) non-fatal problem worth telling the user
    /** @type {string} how mouth openness is measured: 'fused' | 'jaw' (set by the app from the settings) */
    /** Which mouth measure to use ('fused' | 'jaw'); main.js replaces this with a live settings lookup. */
    /** @type {() => string} */
    this.mouthMetric = () => 'fused';
    this.newFrame = false;    // set by requestVideoFrameCallback when the webcam delivered a frame
    this.captureT = 0;        // capture time of that frame (ms, performance.now() clock), 0 = unknown
    this._lastFrameT = 0;     // frame time handed to the filters last time (ms)
    this._faceSample = { raw: null, seq: 0, t: 0 };
    this._bodySample = { image: null, world: null, seq: 0, t: 0, hands: null };
    this._frames = 0; this._fpsT = performance.now(); this._poseTick = 0;
    this._m = new THREE.Matrix4();
    this._e = new THREE.Euler();
    this._q = new THREE.Quaternion();
    this._p = new THREE.Vector3();
    this._s = new THREE.Vector3();
  }

  async init() {
    if (this.face) return;
    this.fileset ||= await FilesetResolver.forVisionTasks(WASM);
    const { task, delegate } = await createTask(FaceLandmarker, this.fileset, MODELS.face, FACE_OPTS, this.cpuOnly.face);
    this.face = task; this.delegates.face = delegate;
  }

  get ready() { return !!this.face; }

  /** Turn body/arm tracking on (quality: 'lite' | 'full') or off (null). */
  async setPose(quality) {
    if (quality === this.poseQuality && (this.pose || !quality)) return;
    this.closeTask('pose');
    this.poseQuality = quality;
    this.poseImage = this.poseWorld = null;
    if (!quality) return;
    this.fileset ||= await FilesetResolver.forVisionTasks(WASM);
    const { task, delegate } = await createTask(PoseLandmarker, this.fileset, MODELS.pose(quality), POSE_OPTS, this.cpuOnly.pose);
    if (this.poseQuality === quality && !this.pose) { this.pose = task; this.delegates.pose = delegate; }
    else task.close();   // switched again while loading
  }

  /** Turn the precise hand tracker on or off. */
  async setHands(on) {
    on = !!on;
    if (on === this.handsOn && (this.hands || !on)) return;
    this.closeTask('hands');
    this.handsOn = on;
    this.handResult = null; this.handsBySide = { left: null, right: null };
    if (!on) return;
    this.fileset ||= await FilesetResolver.forVisionTasks(WASM);
    const { task, delegate } = await createTask(HandLandmarker, this.fileset, MODELS.hands, HAND_OPTS, this.cpuOnly.hands);
    if (this.handsOn && !this.hands) { this.hands = task; this.delegates.hands = delegate; }
    else task.close();
  }

  closeTask(name) {
    try { this[name]?.close(); } catch (e) { console.warn(`Closing ${name} tracker failed`, e); }
    this[name] = null; this.delegates[name] = null; this.errors[name] = 0;
  }

  /** A model keeps failing while running: rebuild it on the CPU. */
  async rebuild(name) {
    if (this.rebuilding[name]) return;
    this.rebuilding[name] = true;
    const quality = this.poseQuality, handsOn = this.handsOn;
    this.cpuOnly[name] = true;
    this.onIssue?.(name === 'face' ? T('The face tracker crashed. Restarting it on the CPU…')
      : name === 'pose' ? T('The body tracker crashed. Restarting it on the CPU…') : T('The hand tracker crashed. Restarting it on the CPU…'));
    try {
      this.closeTask(name);
      if (name === 'face') await this.init();
      else if (name === 'pose') { this.poseQuality = null; await this.setPose(quality); }
      else { this.handsOn = false; await this.setHands(handsOn); }
    } catch (e) {
      console.error(`Rebuilding the ${name} tracker failed`, e);
      const error = errorMessage(e);
      this.onIssue?.(name === 'face' ? T('The face tracker could not be restarted: {error}', { error })
        : name === 'pose' ? T('The body tracker could not be restarted: {error}', { error }) : T('The hand tracker could not be restarted: {error}', { error }));
    } finally {
      this.rebuilding[name] = false;
    }
  }

  /** Run one model call; errors are counted and trigger a rebuild instead of propagating. */
  run(name, fn) {
    try {
      const r = fn();
      this.errors[name] = 0;
      return r;
    } catch (e) {
      const n = ++this.errors[name];
      if (n === 1) console.error(`${name} tracker error`, e);
      if (n >= MAX_ERRORS) this.rebuild(name);
      return null;
    }
  }

  /** opts: { fps: 30 | 60, res: '480p' | '720p' }. Returns the device actually used ('' = default). */
  async start(deviceId, opts = {}) {
    const token = ++this.startToken;
    this.stop();
    const [w, h] = opts.res === '720p' ? [1280, 720] : [640, 480];
    const constraints = (id) => ({
      video: { deviceId: id ? { exact: id } : undefined, width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: opts.fps || 30 } },
      audio: false,
    });
    let stream, usedId = deviceId || '';
    try {
      stream = await withTimeout(navigator.mediaDevices.getUserMedia(constraints(deviceId)), CAMERA_TIMEOUT);
    } catch (e) {
      // The chosen camera is gone (unplugged, renamed): use the default one instead.
      if (deviceId && (e.name === 'OverconstrainedError' || e.name === 'NotFoundError')) {
        stream = await withTimeout(navigator.mediaDevices.getUserMedia(constraints('')), CAMERA_TIMEOUT);
        usedId = '';
        this.onIssue?.(T('The selected webcam was not found, so the default webcam is used.'));
      } else throw e;
    }
    if (token !== this.startToken) {   // stopped or restarted while we waited for permission
      for (const t of stream.getTracks()) t.stop();
      throw new SupersededError('Camera');
    }
    this.stream = stream;
    this.video.srcObject = stream;
    try { await this.video.play(); } catch (e) { if (e.name !== 'AbortError') throw e; }
    // Windows (or another app) can switch the camera off under us, e.g. when a fullscreen
    // game takes over. Report it so the app can reconnect. (Our own stop() doesn't fire this.)
    stream.getVideoTracks()[0]?.addEventListener('ended', () => { if (this.stream === stream) this.onEnded?.(); });
    // Browsers may pause a video nobody can see; the tracker still needs its frames.
    // At most one retry per second, so a browser that insists on pausing can't cause a play/pause loop.
    let lastReplay = 0;
    this.video.onpause = () => {
      const now = performance.now();
      if (this.stream !== stream || now - lastReplay < 1000) return;
      lastReplay = now;
      this.video.play().catch(() => {});
    };
    // A live video's currentTime keeps advancing between frames, so it can't tell us
    // when a *new* webcam frame arrived. requestVideoFrameCallback can.
    this.newFrame = false;
    if ('requestVideoFrameCallback' in this.video) {
      const onFrame = (_now, meta) => {
        if (this.stream !== stream) return;           // camera restarted/stopped
        this.newFrame = true;
        // When the camera reports it, the moment the picture was taken: the filters then
        // see the real spacing between frames instead of when we happened to poll them.
        this.captureT = meta?.captureTime || meta?.expectedDisplayTime || 0;
        this.video.requestVideoFrameCallback(onFrame);
      };
      this.video.requestVideoFrameCallback(onFrame);
    }
    this._frames = 0; this._fpsT = performance.now();
    return usedId;
  }

  /** Stop, and also cancel a start() that is still waiting for camera permission. */
  cancel() {
    this.startToken++;
    this.stop();
  }

  stop() {
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    this.stream = null;
    this.video.onpause = null;
    this.video.srcObject = null;
    this.raw = null;
    this.landmarks = this.lastLandmarks = null;
    this.poseImage = this.poseWorld = null;
    this.handResult = null; this.handsBySide = { left: null, right: null };
  }

  get running() { return !!this.stream; }

  /** What the webcam actually delivers (it may ignore what we asked for). */
  get cameraInfo() {
    const s = this.stream?.getVideoTracks()[0]?.getSettings?.();
    return s ? { fps: s.frameRate, width: s.width, height: s.height } : null;
  }

  static async cameras() {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((d) => d.kind === 'videoinput');
  }

  /** Latest face measurement for HeadFilter. */
  get faceSample() {
    if (!this.running) return null;
    const f = this._faceSample;   // reused: this is read every rendered frame
    f.raw = this.raw; f.seq = this.seq; f.t = this.frameT;
    return f;
  }

  /** Latest body measurement for ArmFilter. */
  get bodySample() {
    if (!this.running || !this.pose) return null;
    const b = this._bodySample;
    b.image = this.poseImage; b.world = this.poseWorld; b.seq = this.poseSeq; b.t = this.poseT; b.hands = this.handsBySide;
    return b;
  }

  /** Call every animation frame. Returns true when a new measurement arrived. */
  poll() {
    const v = this.video;
    if (!this.face || !this.stream || v.readyState < 2 || !v.videoWidth || !v.videoHeight) return false;
    if ('requestVideoFrameCallback' in v && !document.hidden) {   // frame callbacks pause while hidden
      if (!this.newFrame) return false;              // no new webcam frame since last time
      this.newFrame = false;
    } else {
      if (v.currentTime === this.lastVideoTime) return false;
      this.lastVideoTime = v.currentTime;
    }
    // MediaPipe requires strictly increasing timestamps (ms).
    let ts = performance.now();
    if (ts <= this.lastTs) ts = this.lastTs + 1;
    this.lastTs = ts;
    const frameT = frameTime(this.captureT, ts, this._lastFrameT);
    this._lastFrameT = frameT;
    this.captureT = 0;

    const t0 = performance.now();
    const res = this.face ? this.run('face', () => this.face.detectForVideo(v, ts)) : null;
    const t1 = performance.now();
    this.faceMs += (t1 - t0 - this.faceMs) * 0.1;
    this._poseTick++;
    if (this.pose && this._poseTick >= this.bodyEvery) {
      this._poseTick = 0;
      const pr = this.run('pose', () => this.pose.detectForVideo(v, ts));
      const t2 = performance.now();
      this.poseMs += (t2 - t1 - this.poseMs) * 0.1;
      if (pr) {
        this.poseImage = pr.landmarks?.[0] ?? null;
        this.poseWorld = pr.worldLandmarks?.[0] ?? null;
        if (this.hands) {
          const hr = this.run('hands', () => this.hands.detectForVideo(v, ts));
          this.handMs += (performance.now() - t2 - this.handMs) * 0.1;
          this.handResult = hr;
          this.handsBySide = hr ? assignHands(hr, this.poseImage, v.videoWidth / v.videoHeight) : { left: null, right: null };
        } else {
          this.handResult = null; this.handsBySide = { left: null, right: null };
        }
        this.poseSeq++;
        this.poseT = frameT / 1000;
      }
    }
    if (!res) return false;   // face model failed this frame (being rebuilt): no new measurement
    this._frames++;
    const now = performance.now();
    if (now - this._fpsT > 1000) { this.fps = (this._frames * 1000) / (now - this._fpsT); this._frames = 0; this._fpsT = now; }

    this.seq++;
    this.frameT = frameT / 1000;
    this.landmarks = res.faceLandmarks?.[0] ?? null;
    if (this.landmarks) this.lastLandmarks = this.landmarks;
    this.raw = this.landmarks && res.facialTransformationMatrixes?.length ? this.measure(res, v.videoWidth, v.videoHeight) : null;
    if (this.raw) this.lastSeen = now;
    return true;
  }

  /** MediaPipe face result -> raw measurement. */
  measure(res, w, h) {
    this._m.fromArray(res.facialTransformationMatrixes[0].data);
    this._m.decompose(this._p, this._q, this._s);
    this._e.setFromQuaternion(this._q, 'YXZ');
    if (![this._e.x, this._e.y, this._e.z, this._p.x, this._p.y].every(Number.isFinite)) return null;
    const bs = {};
    for (const c of res.faceBlendshapes?.[0]?.categories ?? []) bs[c.categoryName] = c.score;
    /** @type {Partial<ReturnType<typeof faceMetrics>>} */
    const geo = faceMetrics(this.landmarks, w, h) ?? {};
    return {
      yaw: this._e.y, pitch: this._e.x, roll: this._e.z,
      x: this._p.x, y: this._p.y, z: this._p.z,            // centimetres-ish, camera space
      blinkL: bs.eyeBlinkLeft ?? NaN, blinkR: bs.eyeBlinkRight ?? NaN,  // subject's own left/right
      earL: geo.earL ?? NaN, earR: geo.earR ?? NaN, visL: geo.visL ?? 1, visR: geo.visR ?? 1,
      jaw: bs.jawOpen ?? 0, lip: geo.lip ?? NaN,
      mouth: mouthOpenness(bs.jawOpen ?? 0, geo.lip, Math.min(geo.visL ?? 1, geo.visR ?? 1), this.mouthMetric()),
    };
  }
}

/**
 * getUserMedia with a timeout. Some drivers never answer; if the stream does arrive
 * after we gave up, it's stopped at once so the camera light doesn't stay on.
 */
function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    let done = false;
    const timer = setTimeout(() => {
      done = true;
      const e = new Error(T('no answer after {s} s', { s: ms / 1000 })); e.name = 'TimeoutError';
      reject(e);
    }, ms);
    promise.then((stream) => {
      if (done) { for (const t of stream?.getTracks?.() ?? []) t.stop(); return; }
      done = true; clearTimeout(timer); resolve(stream);
    }, (err) => {
      if (done) return;
      done = true; clearTimeout(timer); reject(err);
    });
  });
}

/** Kept for older imports. */
export { Tracker as FaceTracker };
