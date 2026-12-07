// Settings panel (lil-gui). Every change writes into app.settings and calls back into the app.
import GUI from 'lil-gui';
import { MAX_LIGHTS } from './settings.js';

export function buildGui(app) {
  const s = app.settings;
  const gui = new GUI({ title: 'Minecraft VTuber  ·  H to hide', width: 320 });
  // Rebuilding the voxel model is the most expensive thing the UI can trigger; a slider
  // drag fires many changes per frame, so rebuilds are coalesced to one per frame.
  const rebuild = () => { app.scheduleRebuild(); app.save(); };
  const relight = () => { app.applyLighting(); app.save(); };
  const rescene = () => { app.applyScene(); app.save(); };
  const save = () => app.save();

  // ---- Skin
  const fSkin = gui.addFolder('Skin');
  fSkin.add({ upload: () => app.pickSkinFile() }, 'upload').name('📁 Upload skin PNG…');
  fSkin.add(s.skin, 'username').name('Minecraft username');
  fSkin.add({ fetch: () => app.loadUsername() }, 'fetch').name('⬇ Load skin from username');
  fSkin.add(s.skin, 'arms', { 'Auto-detect': 'auto', 'Classic (4px)': 'classic', 'Slim (3px)': 'slim' }).name('Arm width').onChange(rebuild);
  fSkin.add({ reset: () => app.resetSkin() }, 'reset').name('Use built-in skin');

  // ---- Model
  const fModel = gui.addFolder('Model');
  fModel.add(s.model, 'voxelSize', 0.3, 1, 0.01).name('Voxel size').onChange(() => app.scheduleRebuild()).onFinishChange(rebuild);
  fModel.add(s.model, 'showOuter').name('Outer layer (hat/jacket)').onChange(rebuild);
  fModel.add(s.model, 'outerStyle', { '3D voxels': 'voxel', 'Flat (vanilla)': 'flat' }).name('Outer layer style').onChange(rebuild);
  fModel.add(s.model, 'outerThickness', 0.25, 2, 0.05).name('Outer layer depth').onChange(() => app.scheduleRebuild()).onFinishChange(rebuild);
  fModel.add(s.model, 'shading', { 'Lit': 'lit', 'Unlit (flat colours)': 'unlit' }).name('Shading').onChange(() => { app.avatar.applyCheap(s); save(); });
  // Roughness is a material setting: no geometry rebuild needed.
  fModel.add(s.model, 'roughness', 0, 1, 0.01).name('Surface roughness').onChange(() => { app.avatar.applyCheap(s); save(); });
  fModel.add(s.model, 'showLegs').name('Show legs').onChange(() => { app.avatar.applyCheap(s); save(); });
  fModel.add(s.model, 'elbows').name('Bendable elbows').onChange(rebuild);
  fModel.add(s.model, 'elbowRow', 1, 10, 1).name('Elbow joint row (1 = by shoulder)').onChange(rebuild);
  // Scale only changes the root transform (and the shadow box): no rebuild either.
  fModel.add(s.model, 'scale', 0.3, 3, 0.01).name('Model scale').onChange(() => { app.avatar.applyCheap(s); app.applyLighting(); save(); });

  // ---- Faces
  const fFace = gui.addFolder('Expressions (faces)');
  fFace.add({ open: () => app.editor.toggle(true) }, 'open').name('✏️ Open face editor');

  // ---- Microphone
  const fMic = gui.addFolder('Mouth (mic + face)');
  fMic.add(s.audio, 'source', {
    'Mic or face (either opens it)': 'either',
    'Mic and face must agree': 'both',
    'Microphone only': 'mic',
    'Face tracking only': 'face',
  }).name('Mouth source').onChange(save);
  fMic.add(s.audio, 'faceMetric', { 'Jaw + lips (more sensitive)': 'fused', 'Jaw only': 'jaw' }).name('Face: mouth measure').onChange(save);
  app.micButton = fMic.add({ toggle: () => app.toggleMic() }, 'toggle').name('▶ Start microphone');
  app.micDeviceCtrl = fMic.add(s.audio, 'deviceId', { 'Default microphone': '' }).name('Microphone').onChange(() => { save(); if (app.mic.running) app.startMic(); });
  fMic.add(s.audio, 'gain', -20, 30, 0.5).name('Mic boost (dB)').onChange(save);
  fMic.add(s.audio, 'quietDb', -90, -5, 0.5).name('Talking threshold (dB)').onChange(save);
  fMic.add(s.audio, 'loudDb', -80, 0, 0.5).name('Loud threshold (dB)').onChange(save);
  fMic.add(s.audio, 'faceQuiet', 0.02, 0.9, 0.01).name('Face: talking threshold').onChange(save);
  fMic.add(s.audio, 'faceLoud', 0.05, 1, 0.01).name('Face: wide-open threshold').onChange(save);
  fMic.add(s.audio, 'holdMs', 0, 500, 10).name('Keep mouth open (ms)').onChange(save);
  fMic.add(s.audio, 'noiseSuppression').name('Noise suppression').onChange(() => { save(); if (app.mic.running) app.startMic(); });

  // ---- Tracking
  const fTrack = gui.addFolder('Face tracking');
  const camState = { toggle: () => app.toggleCamera() };
  app.camButton = fTrack.add(camState, 'toggle').name('▶ Start webcam');
  app.deviceCtrl = fTrack.add(s.tracking, 'deviceId', { 'Default camera': '' }).name('Camera').onChange(() => { save(); if (app.tracker.running) app.startCamera(); });
  fTrack.add({ cal: () => app.calibrate() }, 'cal').name('🎯 Calibrate (sit straight, eyes open)');
  fTrack.add(s.tracking, 'showPreview').name('Show webcam preview').onChange(() => { app.applyScene(); save(); });
  fTrack.add(s.tracking, 'overlay', { 'Face outline': 'contours', 'Full mesh': 'mesh', 'Points': 'points', 'Off': 'off' }).name('Tracking overlay').onChange(save);
  fTrack.add(s.tracking, 'previewSize', { Small: 'small', Medium: 'medium', Large: 'large' }).name('Preview size').onChange(() => { app.applyScene(); save(); });
  fTrack.add(s.tracking, 'previewOnStream').name('Keep preview when UI hidden').onChange(() => { app.applyScene(); save(); });
  fTrack.add(s.tracking, 'mirror').name('Mirror (like a mirror)').onChange(save);
  fTrack.add(s.tracking, 'smoothing', 0, 0.95, 0.01).name('Smoothing (when still)').onChange(save);
  fTrack.add(s.tracking, 'responsiveness', 0, 3, 0.05).name('Responsiveness (fast moves)').onChange(save);
  fTrack.add(s.tracking, 'headSensitivity', 0.2, 2.5, 0.05).name('Head sensitivity').onChange(save);
  fTrack.add(s.tracking, 'maxSpeed', 1, 20, 0.5).name('Max head turn speed').onChange(save);
  fTrack.add(s.tracking, 'returnAfter', 0, 30, 0.5).name('Face lost: re-centre after (s, 0 = never)').onChange(save);
  fTrack.add(s.tracking, 'pitchInvert').name('Invert nod').onChange(save);
  fTrack.add(s.tracking, 'bodyFollow', 0, 0.8, 0.01).name('Body follows head').onChange(save);
  fTrack.add(s.tracking, 'lean', 0, 3, 0.05).name('Lean amount').onChange(save);
  fTrack.add(s.tracking, 'blinkMethod', { 'Model + eye shape (best)': 'fused', 'Model only': 'model', 'Eye shape only': 'shape' }).name('Blink detection').onChange(save);
  fTrack.add(s.tracking, 'blinkThreshold', 0.15, 0.9, 0.01).name('Blink threshold').onChange(save);
  fTrack.add(s.tracking, 'stabilizeBlink').name('Turned head: hidden eye copies visible').onChange(save);
  fTrack.add(s.tracking, 'winks').name('Separate eyes (winks)').onChange(save);

  // ---- Arms
  const fArms = gui.addFolder('Arm & hand tracking');
  const reArms = () => { save(); app.applyArms(); };
  fArms.add(s.arms, 'enabled').name('Track arms').onChange(reArms);
  fArms.add(s.arms, 'quality', { 'Lite (fast)': 'lite', 'Full (more accurate)': 'full' }).name('Body tracker').onChange(reArms);
  fArms.add(s.arms, 'handTracker').name('Precise hands (hand tracker, slower)').onChange(reArms);
  fArms.add(s.arms, 'torso').name('Body turns & tilts with shoulders').onChange(save);
  fArms.add(s.arms, 'torsoAmount', 0, 1.5, 0.05).name('Body turn amount').onChange(save);
  fArms.add(s.arms, 'aim', { 'Shoulder → wrist': 'wrist', 'Shoulder → elbow': 'elbow' }).name('No elbows: arm points at').onChange(save);
  fArms.add(s.arms, 'handTwist').name('Hand rotation twists arm').onChange(save);
  fArms.add(s.arms, 'twistAmount', 0, 1.5, 0.05).name('Twist amount').onChange(save);
  fArms.add(s.arms, 'twistOffset', -180, 180, 5).name('Hand twist offset (°)').onChange(save);
  fArms.add(s.arms, 'depth', 0, 1.5, 0.05).name('Forward/back reach').onChange(save);
  fArms.add(s.arms, 'smoothing', 0, 0.95, 0.01).name('Arm smoothing (when still)').onChange(save);
  fArms.add(s.arms, 'responsiveness', 0, 3, 0.05).name('Arm responsiveness (fast moves)').onChange(save);
  fArms.add(s.arms, 'minVisibility', 0.2, 0.95, 0.01).name('Visibility needed').onChange(save);
  fArms.close();

  // ---- Animation
  const fAnim = gui.addFolder('Idle animation');
  fAnim.add(s.animation, 'breathing', 0, 3, 0.05).name('Breathing').onChange(save);
  fAnim.add(s.animation, 'idleSway', 0, 3, 0.05).name('Arm sway').onChange(save);
  fAnim.add(s.animation, 'talkBob', 0, 3, 0.05).name('Talking head bob').onChange(save);
  fAnim.add(s.animation, 'elbowBend', 0, 120, 1).name('Resting elbow bend (°)').onChange(save);
  fAnim.close();

  // ---- Lighting
  const fLight = gui.addFolder('Lighting');
  fLight.add(s.lighting, 'exposure', 0.2, 2.5, 0.01).name('Exposure').onChange(relight);
  fLight.addColor(s.lighting, 'ambientColor').name('Ambient colour').onChange(relight);
  fLight.add(s.lighting, 'ambientIntensity', 0, 3, 0.01).name('Ambient intensity').onChange(relight);
  fLight.addColor(s.lighting, 'skyColor').name('Sky colour').onChange(relight);
  fLight.addColor(s.lighting, 'groundColor').name('Ground bounce colour').onChange(relight);
  fLight.add(s.lighting, 'hemiIntensity', 0, 3, 0.01).name('Sky/ground intensity').onChange(relight);
  fLight.add(s.lighting, 'shadows').name('Shadows').onChange(relight);
  fLight.add(s.lighting, 'showHelpers').name('Show light positions').onChange(relight);
  fLight.add({ add: () => addLight('directional') }, 'add').name('＋ Add directional light');
  fLight.add({ add: () => addLight('point') }, 'add').name('＋ Add point light');
  const lightFolders = [];
  function addLight(type) {
    if (s.lighting.lights.length >= MAX_LIGHTS) { app.hud?.toast?.(`At most ${MAX_LIGHTS} lights.`); return; }
    const base = type === 'point' ? 'Point' : 'Directional';
    const names = new Set(s.lighting.lights.map((l) => l.name));
    let n = s.lighting.lights.length + 1;
    while (names.has(`${base} light ${n}`)) n++;
    s.lighting.lights.push({ name: `${base} light ${n}`, type, color: '#ffffff', intensity: type === 'point' ? 1.5 : 1, x: 20, y: 30, z: 30, castShadow: false, range: 0 });
    relight(); renderLights();
  }
  function renderLights() {
    while (lightFolders.length) lightFolders.pop().destroy();
    s.lighting.lights.forEach((l, i) => {
      if (l.enabled === undefined) l.enabled = true;
      const f = fLight.addFolder(`💡 ${l.name}`);
      lightFolders.push(f);
      f.add(l, 'enabled').name('On').onChange(relight);
      f.addColor(l, 'color').name('Colour').onChange(relight);
      f.add(l, 'intensity', 0, 6, 0.01).name('Intensity').onChange(relight);
      f.add(l, 'x', -100, 100, 0.5).name('Position X (left/right)').onChange(relight);
      f.add(l, 'y', -20, 120, 0.5).name('Position Y (height)').onChange(relight);
      f.add(l, 'z', -100, 100, 0.5).name('Position Z (front/back)').onChange(relight);
      f.add(l, 'castShadow').name('Casts shadows').onChange(relight);
      if (l.type === 'point') f.add(l, 'range', 0, 200, 1).name('Range (0 = infinite)').onChange(relight);
      f.add({ rm: () => { s.lighting.lights.splice(i, 1); relight(); renderLights(); } }, 'rm').name('🗑 Remove light');
      f.close();
    });
  }
  app.renderLights = renderLights;
  renderLights();
  fLight.close();

  // ---- Scene
  const fScene = gui.addFolder('Scene & camera');
  fScene.add(s.scene, 'background', { 'Solid colour': 'color', 'Image / video': 'image', 'Green screen': 'green', 'Transparent': 'transparent' }).name('Background').onChange((v) => { rescene(); if (v === 'image' && !app.bg.hasSource(s.scene)) app.pickBackgroundFile(); });
  fScene.addColor(s.scene, 'bgColor').name('Background colour').onChange(rescene);
  fScene.add({ up: () => app.pickBackgroundFile() }, 'up').name('🖼 Upload background image / video…');
  fScene.add(s.scene, 'bgUrl').name('…or image URL').onFinishChange(save);
  fScene.add({ go: () => app.useBackgroundUrl() }, 'go').name('Use image URL');
  fScene.add(s.scene, 'bgFit', { 'Fill (crop)': 'cover', 'Fit (letterbox)': 'contain', 'Stretch': 'stretch', 'Centre (original size)': 'center', 'Tile': 'tile' }).name('Image fit').onChange(rescene);
  fScene.add(s.scene, 'bgBlur', 0, 30, 0.5).name('Image blur').onChange(rescene);
  fScene.add(s.scene, 'bgDim', 0, 0.9, 0.01).name('Image darken').onChange(rescene);
  fScene.add({ rm: () => app.removeBackground() }, 'rm').name('✕ Remove background image');
  fScene.add(s.scene, 'floor').name('Floor shadow').onChange(rescene);
  fScene.add(s.scene, 'fov', 10, 70, 1).name('Field of view').onChange(rescene);
  fScene.add({ v: () => app.setView('head') }, 'v').name('📷 Head close-up');
  fScene.add({ v: () => app.setView('upper') }, 'v').name('📷 Upper body');
  fScene.add({ v: () => app.setView('full') }, 'v').name('📷 Full body');
  fScene.add(s.scene, 'lockCamera').name('Lock camera (no drag)').onChange(rescene);
  fScene.close();

  // ---- OBS
  const fObs = gui.addFolder('OBS (Browser Source)');
  const obsInfo = { status: 'not connected', url: app.overlayUrl };
  const statusCtrl = fObs.add(obsInfo, 'status').name('Overlays in OBS').disable();
  app.obsStatus = () => {
    obsInfo.status = !app.link?.connected ? 'server not reachable' : app.overlays ? `${app.overlays} connected ✔` : 'none connected';
    statusCtrl.updateDisplay();
  };
  fObs.add(obsInfo, 'url').name('Browser Source URL').disable();
  fObs.add({ copy: () => app.copyOverlayUrl() }, 'copy').name('📋 Copy overlay URL');
  fObs.add(s.obs, 'transparent').name('Transparent background in OBS').onChange(save);

  // ---- Performance
  const fPerf = gui.addFolder('Performance');
  const restartCam = () => { save(); if (app.tracker.running) app.startCamera(); };
  const perf = () => { app.applyPerf(); save(); };
  fPerf.add(s.perf, 'showFps').name('Show FPS counter').onChange(perf);
  fPerf.add({ go: () => app.fastPreset() }, 'go').name('⚡ Fast preset (slower PCs)');
  fPerf.add(s.perf, 'cameraFps', { '30 fps': 30, '60 fps (if your webcam supports it)': 60 }).name('Webcam frame rate').onChange(restartCam);
  fPerf.add(s.perf, 'cameraRes', { '640×480 (faster)': '480p', '1280×720': '720p' }).name('Webcam resolution').onChange(restartCam);
  fPerf.add(s.perf, 'bodyEvery', { 'Every frame': 1, 'Every 2nd frame': 2, 'Every 3rd frame': 3 }).name('Arm tracking runs').onChange(perf);
  fPerf.add(s.perf, 'renderScale', 0.25, 1, 0.05).name('Render resolution').onChange(perf);
  fPerf.add(s.perf, 'maxFps', { 'Match display': 0, '60 fps': 60, '30 fps': 30 }).name('Max render FPS').onChange(perf);
  fPerf.add(s.perf, 'shadowSize', { 'Low (512)': 512, 'Medium (1024)': 1024, 'High (2048)': 2048, 'Ultra (4096)': 4096 }).name('Shadow quality').onChange(relight);
  fPerf.close();

  // ---- Presets
  const fPre = gui.addFolder('Save / load settings');
  fPre.add({ x: () => app.exportSettings() }, 'x').name('💾 Export settings file');
  fPre.add({ x: () => app.importSettings() }, 'x').name('📂 Import settings file');
  fPre.add({ x: () => app.resetAll() }, 'x').name('↺ Reset everything');
  fPre.close();

  return gui;
}
