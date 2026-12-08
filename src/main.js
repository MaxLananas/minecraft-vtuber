import { Stage, CAMERA_PRESETS } from './scene.js';
import { Avatar } from './model.js';
import { Tracker } from './tracking.js';
import { HeadFilter } from './head.js';
import { ArmFilter } from './arms.js';
import { defaultSkin, skinFromFile, skinFromUsername, storeSkin, storedSkin, clearStoredSkin, prepareSkin, loadImage } from './skin.js';
import { loadSettings, saveSettings, saveSettingsNow, sanitizeSettings, DEFAULTS } from './settings.js';
import { buildGui } from './ui.js';
import { Mic, MouthGate, FaceMouthGate } from './audio.js';
import { FaceEditor } from './editor.js';
import { autoPatches } from './faces.js';
import { drawOverlay, drawBody, drawHands } from './overlay.js';
import { Background, loadBackgroundFile, saveBackgroundFile } from './background.js';
import { fetchState, fetchBackground, uploadBackground, deleteBackground, Link, packPose } from './sync.js';
import { PoseInterpolator, blankPose, easeToIdle } from './remote.js';
import { Hud } from './hud.js';
import { buildExport, download, parseSettingsFile } from './settings-io.js';
import { approach } from './filters.js';
import { isSuperseded, errorMessage } from './errors.js';
import { deviceOptions, mediaErrorMessage } from './devices.js';
import { T, translateDom, num } from './i18n.js';

const $ = (id) => document.getElementById(id);
/** @param {string} id */
const canvasEl = (id) => /** @type {HTMLCanvasElement} */ (document.getElementById(id));
// /overlay = the OBS Browser Source: no UI, no webcam, just the model driven by the control page.
const OVERLAY = location.pathname.startsWith('/overlay') || new URLSearchParams(location.search).has('overlay');
const PREFER_LOCAL = 'mcvt.preferLocal';
const STALE_AFTER = 1.5;   // s without poses before the overlay eases to idle

const SHORTCUTS = 'Shortcuts: H hide/show the panels · C calibrate · W webcam on/off · M microphone on/off · Esc close the face editor · ? this help';
// The static page (status line, meters, drop hint…) in the chosen language, before anything shows.
translateDom(document);

/** WebGL available at all? (Very old GPUs/drivers, or hardware acceleration switched off.) */
function webglAvailable() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; }
}

class App {
  constructor() {
    // Every field the app uses, declared up front (filled in by init / buildGui).
    this.overlay = OVERLAY;
    /** @type {Hud} */ this.hud = null;
    /** @type {import('./settings.js').Settings} */ this.settings = null;
    /** @type {Stage} */ this.stage = null;
    /** @type {Avatar} */ this.avatar = null;
    /** @type {Tracker} */ this.tracker = null;
    /** @type {HeadFilter} */ this.head = null;
    /** @type {ArmFilter} */ this.armFilter = null;
    /** @type {Mic} */ this.mic = null;
    /** @type {MouthGate} */ this.gate = null;
    /** @type {FaceMouthGate} */ this.faceGate = null;
    /** @type {Background} */ this.bg = null;
    /** @type {any} */ this.skin = null;
    /** @type {FaceEditor|null} */ this.editor = null;
    /** @type {Link} */ this.link = null;
    /** @type {any} lil-gui root */ this.gui = null;
    /** @type {PoseInterpolator|null} */ this.remote = null;
    /** @type {any} */ this.remotePose = null;
    /** @type {Promise<void>|null} */ this.trackerReady = null;
    /** @type {Worker|null} */ this.ticker = null;
    // GUI hooks (set by buildGui; absent on the overlay).
    /** @type {null | (() => void)} */ this.obsStatus = null;
    /** @type {any} */ this.camButton = null;
    /** @type {any} */ this.micButton = null;
    /** @type {any} */ this.deviceCtrl = null;
    /** @type {any} */ this.micDeviceCtrl = null;
    /** @type {null | (() => void)} */ this.renderLights = null;
    this.overlays = 0;            // OBS overlays connected
    this.controls = 1;            // control pages connected (more than 1 = they fight)
    this.reconnecting = false;
    this.freshTrack = false;      // a new tracking result arrived since the last render
    this.last = 0; this.lastRender = 0; this.lastPoseSent = 0;
    this.renderCount = 0; this.renderFps = 0; this.fpsT = 0;
    this.poseSeq = 0;
    this._camSent = 0; this._errT = 0; this._pushT = 0; this._rebuildRaf = 0;
    /** @type {string|null} */ this._sentSkin = null;
    /** @type {Promise<void>|null} */ this._q = null;
  }

  async init() {
    if (!webglAvailable()) {
      throw new Error(T('This browser cannot draw 3D (WebGL is off or unsupported). Turn on "Use hardware acceleration" in the browser settings, or try Chrome/Edge.'));
    }
    this.overlay = OVERLAY;
    this.hud = new Hud();
    if (OVERLAY) document.body.classList.add('overlay-mode');
    // The server holds the shared state so the OBS overlay sees the same setup.
    // After an import/reset the local copy is newer, so it wins once.
    const preferLocal = sessionStorage.getItem(PREFER_LOCAL) === '1';
    sessionStorage.removeItem(PREFER_LOCAL);
    const server = preferLocal ? null : await fetchState();
    this.settings = server?.settings ? sanitizeSettings(server.settings) : (OVERLAY ? DEFAULTS() : loadSettings());
    if (server?.settings && !OVERLAY) saveSettings(this.settings);

    this.stage = new Stage($('stage'));
    this.stage.onContextChange = (lost) => {
      if (lost) this.status(T('The graphics card reset. Waiting for it to come back…'), 'err');
      else { this.applyLighting(); this.rebuildModel(); this.status(T('Graphics restored'), 'ok'); }
    };
    this.avatar = new Avatar();
    this.stage.scene.add(this.avatar.root);
    this.tracker = new Tracker($('video'));
    this.tracker.mouthMetric = () => this.settings.audio.faceMetric;
    this.tracker.onEnded = () => this.reconnectCamera();
    this.tracker.onIssue = (msg) => this.toast(msg, true);
    this.head = new HeadFilter();
    this.armFilter = new ArmFilter();
    this.mic = new Mic();
    this.mic.onEnded = () => { this.toast(T('The microphone was disconnected'), true); this.stopMic(false); };
    this.gate = new MouthGate();
    this.faceGate = new FaceMouthGate();

    // Background: server copy first; otherwise the browser's own copy (and share it).
    this.bg = new Background($('bg'));
    this.bg.onError = (msg) => { if (!OVERLAY) this.toast(msg, true); };
    const serverBg = preferLocal ? null : await fetchBackground();
    if (serverBg) await this.bg.setFile(serverBg, !OVERLAY).catch(() => {});
    else if (!OVERLAY) {
      const local = await loadBackgroundFile();
      if (local) { await this.bg.setFile(local, false).catch(() => {}); uploadBackground(local).catch(() => {}); }
    }
    // Skin: same idea.
    if (server?.skin) {
      try { this.skin = prepareSkin(await loadImage(server.skin)); if (!OVERLAY) storeSkin(server.skin); } catch { this.skin = null; }
    }
    this.skin ||= (OVERLAY ? null : await storedSkin()) || defaultSkin();
    if (!this.settings.face.patches) this.regenerateFaces(true);
    if (!OVERLAY) this.editor = new FaceEditor(this);
    this.rebuildModel();
    this.applyLighting();
    this.applyScene();
    if (!this.stage.setCamera(this.settings.scene.camera)) this.stage.setCamera(CAMERA_PRESETS.upper);

    this.link = new Link(OVERLAY ? 'overlay' : 'control', (m) => this.onLink(m));
    this.last = this.lastRender = this.lastPoseSent = performance.now();
    this.renderCount = 0; this.renderFps = 0; this.fpsT = this.last;
    this.poseSeq = 0;
    this.applyPerf();
    if (OVERLAY) {
      this.remote = new PoseInterpolator();
      this.remotePose = blankPose();
    }
    this.stage.renderer.setAnimationLoop(() => this.safeFrame());
    if (OVERLAY) return;   // the overlay only draws what the control page sends

    this.stage.controls.addEventListener('end', () => { this.settings.scene.camera = this.stage.getCamera(); this.save(); });
    this.stage.controls.addEventListener('change', () => {
      const now = performance.now();
      if (this.overlays && now - (this._camSent || 0) > 40) { this._camSent = now; this.link.send({ type: 'camera', camera: this.stage.getCamera() }); }
    });
    this.gui = buildGui(this);
    this.setupInput();
    this.setupBackgroundTicks();
    navigator.mediaDevices?.addEventListener?.('devicechange', () => this.refreshDevices());
    this.status(T('Ready. Open “Face tracking” and press Start webcam.'), 'warn');
    if (preferLocal) this.pushState();

    // Load the tracking model in the background so the page appears immediately.
    this.loadTracker();
    // Turn the webcam/mic back on if they were on last time.
    if (this.settings.tracking.autoStart || new URLSearchParams(location.search).has('autostart')) this.startCamera();
    if (this.settings.audio.autoStart) this.startMic();
  }

  /** (Re)load the face model. A failed load (offline) can be retried by starting the webcam again. */
  loadTracker() {
    this.trackerReady = this.tracker.init()
      .then(() => this.applyArms())
      .catch((e) => {
        console.error(e);
        this.status(T('Face tracking failed to load: {error}. Check your connection or the models folder, then press Start webcam to retry.', { error: errorMessage(e) }), 'err');
        this.trackerReady = null;
        throw e;
      });
    this.trackerReady.catch(() => {});
    return this.trackerReady;
  }

  // ---------------------------------------------------------------- OBS link
  onLink(m) {
    if (!this.overlay) {
      if (m.type === 'open') { this._sentSkin = null; this.pushState(true); }   // (re)connected: make sure the server is current
      if (m.type === 'overlays') { this.overlays = m.count | 0; this.obsStatus?.(); }
      if (m.type === 'controls') {
        const n = m.count | 0;
        if (n > 1 && this.controls <= 1) this.toast(T('Another control page is open. Close the extra tabs: they fight over the model in OBS.'), true);
        this.controls = n;
      }
      if (m.type === 'closed') { this.overlays = 0; this.obsStatus?.(); }
      return;
    }
    switch (m.type) {
      case 'open':
        // Catch up on anything that changed while disconnected.
        this.queue(async () => { const st = await fetchState(); if (st) await this.applyRemoteState(st); await this.refreshRemoteBackground(); });
        break;
      case 'state': this.queue(() => this.applyRemoteState(m.state)); break;
      case 'background': this.queue(() => this.refreshRemoteBackground()); break;
      case 'camera': if (m.camera?.pos && m.camera?.target) this.stage.setCamera(m.camera); break;
      case 'pose': this.remote.push(m, performance.now()); break;
    }
  }
  queue(fn) { this._q = (this._q || Promise.resolve()).then(fn).catch((e) => console.warn(e)); }

  async applyRemoteState(state) {
    if (!state?.settings) return;
    const next = sanitizeSettings(state.settings);
    let skinChanged = false;
    if (typeof state.skin === 'string' && state.skin !== this.skin?.dataURL) {
      try { this.skin = prepareSkin(await loadImage(state.skin)); skinChanged = true; } catch (e) { console.warn('Bad skin from server', e); }
    }
    // Only changes that need new geometry rebuild the model (roughness, shading, legs and
    // scale are applied in place: rebuilding on every slider tick stutters in OBS).
    const key = (s) => { const { roughness, shading, showLegs, scale, ...geo } = s.model; return JSON.stringify([geo, s.face, s.skin.arms]); };
    const rebuild = skinChanged || key(next) !== key(this.settings);
    const camChanged = JSON.stringify(next.scene.camera) !== JSON.stringify(this.settings.scene.camera);
    this.settings = next;
    if (rebuild) this.rebuildModel(); else this.avatar.applyCheap(next);
    this.applyLighting(); this.applyScene(); this.applyPerf();
    if (camChanged && next.scene.camera) this.stage.setCamera(next.scene.camera);
  }

  async refreshRemoteBackground() {
    const blob = await fetchBackground();
    if (blob) await this.bg.setFile(blob, false).catch(() => {}); else await this.bg.clearFile();
    this.applyScene();
  }

  /** Send settings + skin to the server (saved there and passed to OBS overlays). */
  pushState(now = false) {
    if (this.overlay || !this.link) return;
    clearTimeout(this._pushT);
    // The skin only travels when it changed (or after a reconnect): settings change on
    // every slider move and shouldn't drag a 100 kB image along each time.
    const go = () => {
      const state = { settings: this.settings };
      if (this._sentSkin !== this.skin.dataURL) state.skin = this.skin.dataURL;
      if (this.link.send({ type: 'state', state }) && state.skin) this._sentSkin = state.skin;
    };
    if (now) go(); else this._pushT = setTimeout(go, 250);
  }

  /** The OBS overlay URL, and copying it. */
  get overlayUrl() { return `${location.origin}/overlay`; }
  async copyOverlayUrl() {
    try { await navigator.clipboard.writeText(this.overlayUrl); this.toast(T('Copied {url}. In OBS add a Browser source and paste it', { url: this.overlayUrl })); }
    catch { prompt(T('Copy this URL into an OBS Browser source:'), this.overlayUrl); }
  }

  /**
   * Browsers stop animation frames when the window is minimised or covered (e.g. by OBS).
   * A worker timer keeps tracking and sending poses to OBS while the page is hidden.
   */
  setupBackgroundTicks() {
    const src = 'let t=null;onmessage=(e)=>{clearInterval(t);if(e.data>0)t=setInterval(()=>postMessage(0),e.data);};';
    try {
      const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
      // The worker keeps its script once constructed, so the URL can be released straight away.
      try { this.ticker = new Worker(url); } finally { URL.revokeObjectURL(url); }
      this.ticker.onmessage = () => { if (document.hidden) this.safeFrame(); };
      const update = () => this.ticker.postMessage(document.hidden ? 1000 / 30 : 0);
      document.addEventListener('visibilitychange', update);
      update();
    } catch (e) { console.warn('Background ticks unavailable', e); }
  }

  /** One frame, never throwing: an error is reported (throttled) and the next frame runs normally. */
  safeFrame() {
    try { this.frame(); }
    catch (e) {
      const now = performance.now();
      if (!this._errT || now - this._errT > 5000) {
        this._errT = now;
        console.error('Frame error', e);
        this.status(T('Something went wrong: {error}. Still running; see the browser console (F12) for details.', { error: errorMessage(e) }), 'err');
      }
    }
  }

  frame() {
    const now = performance.now();
    if (this.overlay) return this.overlayFrame(now);
    const hidden = document.hidden;
    // Tracking runs every display frame, so no webcam frames are missed even when rendering is capped.
    if (this.tracker.running && this.tracker.poll()) this.freshTrack = true;
    const cap = this.settings.perf.maxFps;
    if (cap) {
      const interval = 1000 / cap, elapsed = now - this.lastRender;
      if (elapsed < interval - 0.5) return;
      this.lastRender = now - (elapsed % interval);   // keeps an even cadence on 120/144 Hz screens
    }
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const fresh = this.freshTrack;
    this.freshTrack = false;
    let pose = this.head.update(this.tracker.faceSample, this.settings, dt, now);
    pose.arms = this.armFilter.update(this.tracker.bodySample, this.settings, dt);
    pose.torso = this.armFilter.torso;
    if (this.tracker.running) {
      this.status(this.trackingStatus(pose), this.tracker.raw ? 'ok' : 'warn', true);
      if (fresh && !hidden) this.drawPreview(pose);
    }
    this.updateMouth(pose, now, dt);
    const forced = this.editor.previewState();
    if (forced) pose = { ...pose, blinkR: forced.eyeR, blinkL: forced.eyeL, mouthLevel: forced.mouth, talk: 0 };
    // Stream the pose to OBS overlays (at most ~60 times a second).
    if (this.overlays && now - this.lastPoseSent > 15) { this.lastPoseSent = now; this.link.send(packPose(pose, now, ++this.poseSeq)); }
    if (hidden) return;   // nobody can see this window: skip drawing, keep tracking
    this.avatar.update(pose, this.settings);
    this.stage.render();
    this.countFps(now);
  }

  trackingStatus(pose) {
    const t = this.tracker, s = this.settings;
    if (!t.raw) return pose.lost ? T('Face lost: holding the last pose until it comes back') : T('No face found. Check lighting and look at the camera.');
    const parts = [T('Tracking · {fps} fps', { fps: t.fps.toFixed(0) })];
    if (s.arms.enabled) {
      if (!t.pose) parts.push(T('arms: loading…'));
      else {
        const L = T('left (short)'), R = T('right (short)');
        const sides = [pose.arms.left.seen && L, pose.arms.right.seen && R].filter(Boolean).join(' ');
        parts.push(T('arms: {sides}', { sides: sides || T('out of view') }));
        if (s.arms.handTracker) {
          const hands = [t.handsBySide.left && L, t.handsBySide.right && R].filter(Boolean).join(' ');
          parts.push(t.hands ? T('hands: {sides}', { sides: hands || T('none') }) : T('hands: loading…'));
        }
      }
    }
    return parts.join(' · ');
  }

  /** OBS overlay: animate the model from the poses the control page sent. */
  overlayFrame(now) {
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const p = this.remotePose;
    p.t += dt;
    if (this.remote.silence(now) > STALE_AFTER || !this.remote.sample(now, p)) easeToIdle(p, approach(dt, 2));
    this.avatar.update(p, this.settings);
    this.stage.render();
  }

  countFps(now) {
    this.renderCount++;
    if (now - this.fpsT < 500) return;
    this.renderFps = (this.renderCount * 1000) / (now - this.fpsT);
    this.renderCount = 0; this.fpsT = now;
    const show = this.settings.perf.showFps;
    if (!show) return this.hud.fps(false);
    const t = this.tracker, cam = t.cameraInfo;
    // Only numbers and our own translations go into this HTML.
    const parts = [T('Render <b>{fps}</b> fps', { fps: this.renderFps.toFixed(0) })];
    if (t.running) {
      parts.push(T('Tracking <b>{fps}</b> fps', { fps: t.fps.toFixed(0) }));
      if (cam) parts.push(T('Webcam {w}×{h} @ {fps}', { w: cam.width | 0, h: cam.height | 0, fps: Math.round(cam.fps || 0) }));
      const ms = [T('Face {ms} ms', { ms: num(t.faceMs, 1) })];
      if (t.pose) ms.push(T('Body {ms} ms', { ms: num(t.poseMs, 1) }));
      if (t.hands) ms.push(T('Hands {ms} ms', { ms: num(t.handMs, 1) }));
      parts.push(ms.join(' · '));
      const d = t.delegates;
      parts.push(`GPU: ${[d.face, d.pose, d.hands].filter(Boolean).map((x) => (x === 'GPU' ? '✔' : 'CPU')).join(' ')}`);
    }
    this.hud.fps(true, parts);
  }

  /** Apply the Performance settings that don't need a restart. */
  applyPerf() {
    const p = this.settings.perf;
    this.stage.setRenderScale(p.renderScale);
    this.tracker.bodyEvery = Math.max(1, p.bodyEvery | 0);
    if (!p.showFps) this.hud.fps(false);
  }

  /** One click: the cheap options for slower PCs. */
  fastPreset() {
    const s = this.settings;
    Object.assign(s.perf, { bodyEvery: 2, renderScale: 0.75, shadowSize: 1024, showFps: true });
    s.arms.quality = 'lite';
    s.arms.handTracker = false;
    s.lighting.shadows = false;
    s.tracking.overlay = s.tracking.overlay === 'mesh' ? 'contours' : s.tracking.overlay;
    this.applyPerf(); this.applyLighting(); this.applyArms(); this.save();
    this.refreshGui();
    this.toast(T('Fast preset applied: Lite body tracker, no hand tracker, body every 2nd frame, 75% resolution, no shadows'));
  }

  // ---------------------------------------------------------------- model / scene
  rebuildModel() {
    cancelAnimationFrame(this._rebuildRaf);
    this._rebuildRaf = 0;
    this.avatar.build(this.skin, this.settings);
    this.editor?.refresh();
  }
  /** Rebuild on the next frame; several requests in the same frame build once. */
  scheduleRebuild() {
    if (this._rebuildRaf) return;
    this._rebuildRaf = requestAnimationFrame(() => { this._rebuildRaf = 0; this.rebuildModel(); });
  }
  /** Re-guess the expression faces from the skin (unless the user has painted their own). */
  regenerateFaces(force = false) {
    const f = this.settings.face;
    if (!force && !f.autoGenerated) return false;
    f.patches = autoPatches(this.skin, this.settings.model.showOuter);
    f.autoGenerated = true;
    this.avatar.invalidateFaces();   // head is rebuilt on the next frame
    this.save();
    return true;
  }
  applyLighting() { this.stage.applyLighting(this.settings); }
  applyScene() {
    // In OBS the background is usually transparent so the model sits on top of your scene.
    const s = this.settings;
    const eff = this.overlay && s.obs.transparent ? { ...s, scene: { ...s.scene, background: 'transparent' } } : s;
    this.stage.applyScene(eff);
    this.bg?.apply(eff.scene);
    if (this.overlay) { this.stage.controls.enabled = false; return; }
    const tr = this.settings.tracking, pv = $('preview');
    pv.style.display = this.tracker?.running && tr.showPreview ? 'block' : 'none';
    pv.classList.toggle('mirror', tr.mirror);
    pv.classList.toggle('keep', tr.previewOnStream);
    pv.style.width = { small: '220px', medium: '320px', large: '440px' }[tr.previewSize] || '320px';
    if (this.tracker && (!tr.showPreview || !this.tracker.running)) this.clearPreview();
  }
  clearPreview() {
    const c = canvasEl('overlay');
    c.getContext('2d')?.clearRect(0, 0, c.width, c.height);
  }
  setView(name) {
    this.stage.setCamera(CAMERA_PRESETS[name]);
    this.settings.scene.camera = this.stage.getCamera();
    this.save();
  }
  save() {
    if (this.overlay) return;
    saveSettings(this.settings);
    this.pushState();
    $('preview').classList.toggle('mirror', this.settings.tracking.mirror);
  }

  // ---------------------------------------------------------------- skins
  setSkin(skin, label) {
    this.skin = skin;
    storeSkin(skin.dataURL).then((ok) => { if (!ok) this.toast(T('This skin could not be saved in the browser: it will be gone after a reload'), true); });
    const regenerated = this.regenerateFaces();
    this.rebuildModel();
    this.save();
    this.toast(T('{name} loaded', { name: label }) + (skin.slim ? T(' (slim arms detected)') : '') + (regenerated ? '' : T('. Your painted faces were kept (Auto-generate in the face editor redoes them)')));
  }
  pickSkinFile() { $('file-skin').click(); }

  // ---------------------------------------------------------------- background image
  pickBackgroundFile() { $('file-bg').click(); }
  async setBackgroundFile(file) {
    try {
      await this.bg.setFile(file);
      uploadBackground(file).catch((e) => this.toast(T('OBS won’t get this background: {error}', { error: errorMessage(e) }), true));
      this.settings.scene.background = 'image';
      this.applyScene(); this.save(); this.refreshGui();
      this.toast(T('Background set to {name}', { name: file.name || T('image') }));
    } catch (e) { this.toast(T('Could not use that background: {error}', { error: errorMessage(e) }), true); }
  }
  async useBackgroundUrl() {
    const url = this.settings.scene.bgUrl.trim();
    if (!/^https?:\/\//i.test(url) && !url.startsWith('data:image')) return this.toast(T('Paste a link starting with http:// or https://'), true);
    try {
      // A URL only takes effect when there's no uploaded file, so drop the file.
      await deleteBackground();
      await this.bg.clearFile();
      this.settings.scene.background = 'image';
      this.applyScene(); this.save(); this.refreshGui();
      this.toast(T('Background set from link'));
    } catch (e) { this.toast(T('Could not use that link: {error}', { error: errorMessage(e) }), true); }
  }
  async removeBackground() {
    try {
      await this.bg.clearFile();
      await deleteBackground();
      this.settings.scene.bgUrl = '';
      this.settings.scene.background = 'color';
      this.applyScene(); this.save(); this.refreshGui();
      this.toast(T('Background image removed'));
    } catch (e) { this.toast(T('Could not remove the background: {error}', { error: errorMessage(e) }), true); }
  }
  refreshGui() { for (const c of this.gui?.controllersRecursive() ?? []) c.updateDisplay(); }

  /** Dropped/picked file: settings, a skin if it has skin dimensions, otherwise a background. */
  async loadImageFile(file) {
    if (/\.json$/i.test(file.name) || file.type === 'application/json') return this.applyImported(file);
    if (file.type.startsWith('video/')) return this.setBackgroundFile(file);
    if (!file.type.startsWith('image/')) return this.toast(T('Can’t use {name}: drop an image, a video or a settings file', { name: file.name }), true);
    try { this.setSkin(await skinFromFile(file), file.name); }
    catch (e) {
      if (/Not a Minecraft skin/.test(errorMessage(e))) return this.setBackgroundFile(file);
      this.toast(errorMessage(e), true);
    }
  }
  async loadSkinFile(file) {
    try { this.setSkin(await skinFromFile(file), file.name); } catch (e) { this.toast(errorMessage(e), true); }
  }
  async loadUsername() {
    const name = this.settings.skin.username;
    if (!name) return this.toast(T('Type a username first'), true);
    try { this.setSkin(await skinFromUsername(name), T('{name}’s skin', { name })); } catch (e) { this.toast(errorMessage(e), true); }
  }
  async resetSkin() {
    try { await clearStoredSkin(); } catch (e) { console.warn('Could not forget the stored skin', e); }
    this.skin = defaultSkin(); this.regenerateFaces(); this.rebuildModel(); this.save();
    this.toast(T('Using the built-in skin (starter faces regenerated)'));
  }

  // ---------------------------------------------------------------- webcam
  /** @returns {Promise<boolean>} whether the webcam is running afterwards */
  async toggleCamera() {
    if (!this.tracker.running) return this.startCamera();
    this.stopCamera();
    return false;
  }
  async startCamera() {
    try {
      this.status(T('Starting webcam…'), 'warn');
      if (!this.trackerReady) this.loadTracker();
      await this.trackerReady;
      const p = this.settings.perf;
      const used = await this.tracker.start(this.settings.tracking.deviceId, { fps: p.cameraFps, res: p.cameraRes });
      if (used !== this.settings.tracking.deviceId) { this.settings.tracking.deviceId = used; this.refreshGui(); }
      const cam = this.tracker.cameraInfo;
      if (cam && p.cameraFps > 30 && cam.fps && cam.fps < p.cameraFps - 1) {
        this.toast(T('Your webcam is running at {got} fps. It doesn’t offer {asked} fps at this resolution', { got: Math.round(cam.fps), asked: p.cameraFps }));
      }
      this.camButton?.name(T('■ Stop webcam'));
      this.settings.tracking.autoStart = true; this.save();
      this.applyScene();
      this.refreshDevices();
      return true;
    } catch (e) {
      if (isSuperseded(e)) return false;   // a newer start/stop took over
      console.error(e);
      this.status(mediaErrorMessage(e, 'Webcam'), 'err');
      return false;
    }
  }
  /** Fill the camera and microphone lists (labels appear once permission is granted). */
  async refreshDevices() {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const cams = devices.filter((d) => d.kind === 'videoinput'), mics = devices.filter((d) => d.kind === 'audioinput');
      const camOpts = deviceOptions(cams, T('Default camera'), T('Camera'), this.settings.tracking.deviceId, T('Saved camera (not connected)'));
      const micOpts = deviceOptions(mics, T('Default microphone'), T('Microphone'), this.settings.audio.deviceId, T('Saved microphone (not connected)'));
      // Option controllers update in place (handlers are kept).
      this.deviceCtrl?.options(camOpts);
      this.micDeviceCtrl?.options(micOpts);
    } catch (e) { console.warn('Could not list devices', e); }
  }
  /** The camera was switched off from outside (Windows, another app): keep trying to get it back. */
  async reconnectCamera() {
    if (this.reconnecting) return;
    this.reconnecting = true;
    this.tracker.stop();
    this.toast(T('The webcam was switched off by Windows or another app. Reconnecting…'), true);
    let wait = 1000;
    while (this.settings.tracking.autoStart && !this.tracker.running) {
      await new Promise((r) => { setTimeout(r, wait); });
      wait = Math.min(10000, wait * 1.6);
      if (!this.settings.tracking.autoStart || this.tracker.running) break;   // stopped or restarted by hand
      if (await this.startCamera()) { this.toast(T('Webcam reconnected')); break; }
    }
    this.reconnecting = false;
  }
  stopCamera() {
    this.tracker.cancel();   // also cancels a start that is still waiting for permission
    this.head.reset();
    this.armFilter.reset();
    this.settings.tracking.autoStart = false; this.save();
    this.camButton?.name(T('▶ Start webcam'));
    this.freshTrack = false;
    this.applyScene();
    this.hud.previewTag(T('webcam'), false);
    this.status(T('Webcam stopped'), 'warn');
  }
  // ---------------------------------------------------------------- microphone
  /** @returns {Promise<void>} */
  async toggleMic() {
    if (!this.mic.running) return this.startMic();
    this.stopMic();
  }
  async startMic() {
    try {
      const a = this.settings.audio;
      const used = await this.mic.start(a.deviceId, a.noiseSuppression);
      if (used !== a.deviceId) { a.deviceId = used; this.toast(T('The selected microphone was not found, so the default one is used.'), true); }
      a.autoStart = true; this.save();
      this.micButton?.name(T('■ Stop microphone'));
      this.applyScene();
      this.refreshDevices();
      if (this.mic.suspended) this.toast(T('Click anywhere on the page to switch the mic on'));
    } catch (e) {
      if (isSuperseded(e)) return;
      console.error(e);
      this.toast(mediaErrorMessage(e, 'Microphone'), true);
    }
  }
  stopMic(forget = true) {
    this.mic.cancel();
    if (forget) { this.settings.audio.autoStart = false; this.save(); }
    this.micButton?.name(T('▶ Start microphone'));
    this.applyScene();
  }
  /** Mouth level from the mic, the face tracker, or a combination of the two. */
  updateMouth(pose, now, dt) {
    const a = this.settings.audio;
    const micOn = this.mic.running && !this.mic.suspended;
    const faceOn = this.tracker.running && !!this.tracker.raw;   // a face is actually visible
    const mic = micOn ? this.gate.update(this.mic.levelDb(), a, now, dt) : 0;
    const face = faceOn ? this.faceGate.update(this.tracker.raw.mouth, a, now, dt) : 0;
    const micT = micOn ? this.gate.talk : 0, faceT = faceOn ? this.faceGate.talk : 0;
    let level = 0, talk = 0;
    if (a.source === 'mic') { level = mic; talk = micT; }
    else if (a.source === 'face') { level = face; talk = faceT; }
    else if (a.source === 'either') { level = Math.max(mic, face); talk = Math.max(micT, faceT); }
    else if (a.source === 'both' && micOn && faceOn) { level = Math.min(mic, face); talk = Math.min(micT, faceT); }   // both must agree
    else { level = micOn ? mic : face; talk = micOn ? micT : faceT; }   // 'both' with only one input available: use it
    pose.mouthLevel = level;
    pose.talk = talk;
    const showMic = this.mic.running && a.source !== 'face', showFace = this.tracker.running && a.source !== 'mic';
    this.hud.mouth({
      showMic, showFace,
      micDb: this.gate.db, quietDb: a.quietDb, loudDb: a.loudDb,
      face: this.faceGate.jaw, faceQuiet: a.faceQuiet, faceLoud: a.faceLoud,
      label: this.mic.suspended && showMic ? T('click page to enable mic') : [T('closed'), T('talking'), T('loud')][level],
    });
  }

  /** Load / unload the body and hand trackers to match the arm settings. */
  async applyArms() {
    const a = this.settings.arms;
    if (!this.tracker.ready) return;   // done once the face model has loaded
    try {
      if (a.enabled && !this.tracker.pose) this.status(a.quality === 'full' ? T('Loading arm tracking (full model)…') : T('Loading arm tracking (lite model)…'), 'warn');
      await this.tracker.setPose(a.enabled ? a.quality : null);
      await this.tracker.setHands(a.enabled && a.handTracker);
      if (!a.enabled) this.armFilter.reset();
      if (!this.tracker.running) this.status(T('Ready. Open “Face tracking” and press Start webcam.'), 'warn');
    } catch (e) {
      console.error(e);
      this.toast(T('Arm/hand tracking failed to load: {error}', { error: errorMessage(e) }), true);
    }
  }

  drawPreview(pose) {
    const tr = this.settings.tracking;
    if (!tr.showPreview) return;
    const t = this.tracker, canvas = $('overlay');
    const lost = !t.landmarks;
    drawOverlay(canvas, t.video, lost ? t.lastLandmarks : t.landmarks, { style: tr.overlay, lost });
    if (this.settings.arms.enabled && tr.overlay !== 'off') {
      drawBody(canvas, t.poseImage, { minVisibility: this.settings.arms.minVisibility, arms: pose.arms, mirror: tr.mirror });
      if (t.hands) drawHands(canvas, t.handsBySide);
    }
    const deg = (r) => `${Math.round((r * 180) / Math.PI)}°`;
    const text = !lost
      ? T('● tracking  ·  turn {yaw}  nod {pitch}  tilt {roll}', { yaw: deg(pose.headYaw), pitch: deg(pose.headPitch), roll: deg(pose.headRoll) }) + (pose.blinkL || pose.blinkR ? T('  ·  blink') : '')
      : pose.lost ? T('◌ face lost: holding pose') : T('◌ no face');
    this.hud.previewTag(text, lost);
  }

  /** Current face (and shoulders, if tracked) become the neutral pose; open eyes become the blink baseline. */
  calibrate() {
    const r = this.tracker.raw;
    if (!r) return this.toast(T('Start the webcam and face the camera first'), true);
    const n = this.settings.tracking.neutral;
    Object.assign(n, { yaw: r.yaw, pitch: r.pitch, roll: r.roll, x: r.x, y: r.y });
    const eyesOpen = Number.isFinite(r.earL) && Number.isFinite(r.earR) && r.earL > 0.15 && r.earR > 0.15 && (r.blinkL ?? 0) < 0.45 && (r.blinkR ?? 0) < 0.45;
    if (eyesOpen) Object.assign(n, { earL: r.earL, earR: r.earR, blinkL: r.blinkL || 0, blinkR: r.blinkR || 0 });
    const torso = this.armFilter.torsoRaw;
    if (torso && this.armFilter.torso.seen) Object.assign(n, { torsoYaw: torso.yaw, torsoRoll: torso.roll });
    this.settings.tracking.neutral = sanitizeSettings({ tracking: { neutral: n } }).tracking.neutral;
    this.save();
    this.toast(eyesOpen ? T('Calibrated: this is now your neutral pose') : T('Calibrated: this is now your neutral pose (eyes looked closed, so blink calibration was skipped)'));
  }

  // ---------------------------------------------------------------- settings files
  async exportSettings() {
    try { download(await buildExport(this.settings, this.skin.dataURL, this.bg.blob), 'minecraft-vtuber-settings.json'); }
    catch (e) { this.toast(T('Could not export: {error}', { error: errorMessage(e) }), true); }
  }
  importSettings() { $('file-settings').click(); }
  async applyImported(file) {
    try {
      const { settings, skin, background } = parseSettingsFile(await file.text());
      if (skin) {
        this.skin = prepareSkin(await loadImage(skin));   // throws on a broken skin, before anything is changed
        await storeSkin(this.skin.dataURL);   // must be saved before the page reloads
      }
      if (background) {
        const blob = await (await fetch(background)).blob();
        await saveBackgroundFile(blob);
        await uploadBackground(blob).catch(() => {});
      }
      this.settings = settings;
      this.saveAndReload();
    } catch (e) { this.toast(T('Could not import: {error}', { error: errorMessage(e) }), true); }
  }
  resetAll() {
    if (!confirm(T('Reset all settings to defaults? (Your skin is kept.)'))) return;
    this.settings = DEFAULTS();
    this.saveAndReload();
  }
  saveAndReload() {
    saveSettingsNow(this.settings);
    sessionStorage.setItem(PREFER_LOCAL, '1');   // this copy is newer than the server's
    location.reload();
  }

  // ---------------------------------------------------------------- input & HUD
  setupInput() {
    const pick = (id, fn) => $(id).addEventListener('change', (e) => {
      const input = /** @type {HTMLInputElement} */ (e.target);
      const f = input.files?.[0];
      if (f) fn(f);
      input.value = '';   // picking the same file again fires 'change' again
    });
    pick('file-skin', (f) => this.loadSkinFile(f));
    pick('file-settings', (f) => this.applyImported(f));
    pick('file-bg', (f) => this.setBackgroundFile(f));
    let depth = 0;
    const isFileDrag = (e) => [...(e.dataTransfer?.types ?? [])].includes('Files');
    window.addEventListener('dragenter', (e) => { if (!isFileDrag(e)) return; e.preventDefault(); depth++; $('drop').classList.add('show'); });
    window.addEventListener('dragleave', (e) => { if (!isFileDrag(e)) return; if (--depth <= 0) { depth = 0; $('drop').classList.remove('show'); } });
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => {
      e.preventDefault(); depth = 0; $('drop').classList.remove('show');
      const f = e.dataTransfer?.files?.[0];
      if (f) this.loadImageFile(f);
    });
    window.addEventListener('keydown', (e) => {
      const el = /** @type {HTMLElement|null} */ (e.target instanceof HTMLElement ? e.target : null);
      const tag = el?.tagName;
      if (e.key === 'Escape' && this.editor?.open) { this.editor.toggle(false); return; }
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      switch (e.key.toLowerCase()) {
        case 'h': document.body.classList.toggle('hide-ui'); break;
        case 'c': this.calibrate(); break;
        case 'w': this.toggleCamera(); break;
        case 'm': this.toggleMic(); break;
        case '?': this.toast(T(SHORTCUTS)); break;   // i18n-dynamic: SHORTCUTS is a constant key
        default: return;
      }
      e.preventDefault();
    });
    // Settings are saved a moment after the last change; don't lose that moment when
    // the tab is closed or reloaded.
    window.addEventListener('pagehide', () => { if (this.settings && !this.overlay) { saveSettingsNow(this.settings); this.pushState(true); } });
  }
  status(text, level = 'ok', quiet = false) { this.hud.status(text, level, quiet); }
  toast(text, error = false) { this.hud.toast(text, error); }
}

const app = new App();
window.app = app;   // handy from the browser console (F12) when diagnosing problems
window.addEventListener('unhandledrejection', (e) => console.warn('Unhandled promise rejection', e.reason));
app.init().catch((e) => {
  console.error(e);
  const el = document.getElementById('status-text');
  if (el) el.textContent = T('Error: {error}', { error: errorMessage(e) });
  const box = document.getElementById('status');
  if (box) box.className = 'hud err';
});
