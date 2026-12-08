// Settings panel (lil-gui). Every change writes into app.settings and calls back into the app.
import GUI from 'lil-gui';
import { MAX_LIGHTS } from './settings.js';
import { T, opts, getLanguage, setLanguage } from './i18n.js';

export function buildGui(app) {
  const s = app.settings;
  const gui = new GUI({ title: T('Minecraft VTuber  ·  H to hide'), width: getLanguage() === 'fr' ? 370 : 320 });   // French labels are longer
  // Rebuilding the voxel model is the most expensive thing the UI can trigger; a slider
  // drag fires many changes per frame, so rebuilds are coalesced to one per frame.
  const rebuild = () => { app.scheduleRebuild(); app.save(); };
  const relight = () => { app.applyLighting(); app.save(); };
  const rescene = () => { app.applyScene(); app.save(); };
  const save = () => app.save();

  // ---- Language (both names written in their own language, so anyone can find theirs)
  const langState = { lang: getLanguage() };
  gui.add(langState, 'lang', { 'Français': 'fr', 'English': 'en' }).name('🌐 Langue / Language')
    .onChange((v) => { if (setLanguage(v)) app.saveAndReload(); });

  // ---- Skin
  const fSkin = gui.addFolder(T('Skin'));
  fSkin.add({ upload: () => app.pickSkinFile() }, 'upload').name(T('📁 Upload skin PNG…'));
  fSkin.add(s.skin, 'username').name(T('Minecraft username'));
  fSkin.add({ fetch: () => app.loadUsername() }, 'fetch').name(T('⬇ Load skin from username'));
  fSkin.add(s.skin, 'arms', opts({ 'Auto-detect': 'auto', 'Classic (4px)': 'classic', 'Slim (3px)': 'slim' })).name(T('Arm width')).onChange(rebuild);
  fSkin.add({ reset: () => app.resetSkin() }, 'reset').name(T('Use built-in skin'));

  // ---- Model
  const fModel = gui.addFolder(T('Model'));
  fModel.add(s.model, 'voxelSize', 0.3, 1, 0.01).name(T('Voxel size')).onChange(() => app.scheduleRebuild()).onFinishChange(rebuild);
  fModel.add(s.model, 'showOuter').name(T('Outer layer (hat/jacket)')).onChange(rebuild);
  fModel.add(s.model, 'outerStyle', opts({ '3D voxels': 'voxel', 'Flat (vanilla)': 'flat' })).name(T('Outer layer style')).onChange(rebuild);
  fModel.add(s.model, 'outerThickness', 0.25, 2, 0.05).name(T('Outer layer depth')).onChange(() => app.scheduleRebuild()).onFinishChange(rebuild);
  fModel.add(s.model, 'shading', opts({ 'Lit': 'lit', 'Unlit (flat colours)': 'unlit' })).name(T('Shading')).onChange(() => { app.avatar.applyCheap(s); save(); });
  // Roughness is a material setting: no geometry rebuild needed.
  fModel.add(s.model, 'roughness', 0, 1, 0.01).name(T('Surface roughness')).onChange(() => { app.avatar.applyCheap(s); save(); });
  fModel.add(s.model, 'showLegs').name(T('Show legs')).onChange(() => { app.avatar.applyCheap(s); save(); });
  fModel.add(s.model, 'elbows').name(T('Bendable elbows')).onChange(rebuild);
  fModel.add(s.model, 'elbowRow', 1, 10, 1).name(T('Elbow joint row (1 = by shoulder)')).onChange(rebuild);
  // Scale only changes the root transform (and the shadow box): no rebuild either.
  fModel.add(s.model, 'scale', 0.3, 3, 0.01).name(T('Model scale')).onChange(() => { app.avatar.applyCheap(s); app.applyLighting(); save(); });

  // ---- Faces
  const fFace = gui.addFolder(T('Expressions (faces)'));
  fFace.add({ open: () => app.editor.toggle(true) }, 'open').name(T('✏️ Open face editor'));

  // ---- Microphone
  const fMic = gui.addFolder(T('Mouth (mic + face)'));
  fMic.add(s.audio, 'source', opts({
    'Mic or face (either opens it)': 'either',
    'Mic and face must agree': 'both',
    'Microphone only': 'mic',
    'Face tracking only': 'face',
  })).name(T('Mouth source')).onChange(save);
  fMic.add(s.audio, 'faceMetric', opts({ 'Jaw + lips (more sensitive)': 'fused', 'Jaw only': 'jaw' })).name(T('Face: mouth measure')).onChange(save);
  app.micButton = fMic.add({ toggle: () => app.toggleMic() }, 'toggle').name(T('▶ Start microphone'));
  app.micDeviceCtrl = fMic.add(s.audio, 'deviceId', opts({ 'Default microphone': '' })).name(T('Microphone')).onChange(() => { save(); if (app.mic.running) app.startMic(); });
  fMic.add(s.audio, 'gain', -20, 30, 0.5).name(T('Mic boost (dB)')).onChange(save);
  fMic.add(s.audio, 'quietDb', -90, -5, 0.5).name(T('Talking threshold (dB)')).onChange(save);
  fMic.add(s.audio, 'loudDb', -80, 0, 0.5).name(T('Loud threshold (dB)')).onChange(save);
  fMic.add(s.audio, 'faceQuiet', 0.02, 0.9, 0.01).name(T('Face: talking threshold')).onChange(save);
  fMic.add(s.audio, 'faceLoud', 0.05, 1, 0.01).name(T('Face: wide-open threshold')).onChange(save);
  fMic.add(s.audio, 'holdMs', 0, 500, 10).name(T('Keep mouth open (ms)')).onChange(save);
  fMic.add(s.audio, 'noiseSuppression').name(T('Noise suppression')).onChange(() => { save(); if (app.mic.running) app.startMic(); });

  // ---- Tracking
  const fTrack = gui.addFolder(T('Face tracking'));
  const camState = { toggle: () => app.toggleCamera() };
  app.camButton = fTrack.add(camState, 'toggle').name(T('▶ Start webcam'));
  app.deviceCtrl = fTrack.add(s.tracking, 'deviceId', opts({ 'Default camera': '' })).name(T('Camera')).onChange(() => { save(); if (app.tracker.running) app.startCamera(); });
  fTrack.add({ cal: () => app.calibrate() }, 'cal').name(T('🎯 Calibrate (sit straight, eyes open)'));
  fTrack.add(s.tracking, 'showPreview').name(T('Show webcam preview')).onChange(() => { app.applyScene(); save(); });
  fTrack.add(s.tracking, 'overlay', opts({ 'Face outline': 'contours', 'Full mesh': 'mesh', 'Points': 'points', 'Off': 'off' })).name(T('Tracking overlay')).onChange(save);
  fTrack.add(s.tracking, 'previewSize', opts({ 'Small': 'small', 'Medium': 'medium', 'Large': 'large' })).name(T('Preview size')).onChange(() => { app.applyScene(); save(); });
  fTrack.add(s.tracking, 'previewOnStream').name(T('Keep preview when UI hidden')).onChange(() => { app.applyScene(); save(); });
  fTrack.add(s.tracking, 'mirror').name(T('Mirror (like a mirror)')).onChange(save);
  fTrack.add(s.tracking, 'smoothing', 0, 0.95, 0.01).name(T('Smoothing (when still)')).onChange(save);
  fTrack.add(s.tracking, 'responsiveness', 0, 3, 0.05).name(T('Responsiveness (fast moves)')).onChange(save);
  fTrack.add(s.tracking, 'headSensitivity', 0.2, 2.5, 0.05).name(T('Head sensitivity')).onChange(save);
  fTrack.add(s.tracking, 'maxSpeed', 1, 20, 0.5).name(T('Max head turn speed')).onChange(save);
  fTrack.add(s.tracking, 'returnAfter', 0, 30, 0.5).name(T('Face lost: re-centre after (s, 0 = never)')).onChange(save);
  fTrack.add(s.tracking, 'pitchInvert').name(T('Invert nod')).onChange(save);
  fTrack.add(s.tracking, 'bodyFollow', 0, 0.8, 0.01).name(T('Body follows head')).onChange(save);
  fTrack.add(s.tracking, 'lean', 0, 3, 0.05).name(T('Lean amount')).onChange(save);
  fTrack.add(s.tracking, 'blinkMethod', opts({ 'Model + eye shape (best)': 'fused', 'Model only': 'model', 'Eye shape only': 'shape' })).name(T('Blink detection')).onChange(save);
  fTrack.add(s.tracking, 'blinkThreshold', 0.15, 0.9, 0.01).name(T('Blink threshold')).onChange(save);
  fTrack.add(s.tracking, 'stabilizeBlink').name(T('Turned head: hidden eye copies visible')).onChange(save);
  fTrack.add(s.tracking, 'winks').name(T('Separate eyes (winks)')).onChange(save);

  // ---- Arms
  const fArms = gui.addFolder(T('Arm & hand tracking'));
  const reArms = () => { save(); app.applyArms(); };
  fArms.add(s.arms, 'enabled').name(T('Track arms')).onChange(reArms);
  fArms.add(s.arms, 'quality', opts({ 'Lite (fast)': 'lite', 'Full (more accurate)': 'full' })).name(T('Body tracker')).onChange(reArms);
  fArms.add(s.arms, 'handTracker').name(T('Precise hands (hand tracker, slower)')).onChange(reArms);
  fArms.add(s.arms, 'torso').name(T('Body turns & tilts with shoulders')).onChange(save);
  fArms.add(s.arms, 'torsoAmount', 0, 1.5, 0.05).name(T('Body turn amount')).onChange(save);
  fArms.add(s.arms, 'aim', opts({ 'Shoulder → wrist': 'wrist', 'Shoulder → elbow': 'elbow' })).name(T('No elbows: arm points at')).onChange(save);
  fArms.add(s.arms, 'handTwist').name(T('Hand rotation twists arm')).onChange(save);
  fArms.add(s.arms, 'twistAmount', 0, 1.5, 0.05).name(T('Twist amount')).onChange(save);
  fArms.add(s.arms, 'twistOffset', -180, 180, 5).name(T('Hand twist offset (°)')).onChange(save);
  fArms.add(s.arms, 'depth', 0, 1.5, 0.05).name(T('Forward/back reach')).onChange(save);
  fArms.add(s.arms, 'smoothing', 0, 0.95, 0.01).name(T('Arm smoothing (when still)')).onChange(save);
  fArms.add(s.arms, 'responsiveness', 0, 3, 0.05).name(T('Arm responsiveness (fast moves)')).onChange(save);
  fArms.add(s.arms, 'minVisibility', 0.2, 0.95, 0.01).name(T('Visibility needed')).onChange(save);
  fArms.close();

  // ---- Animation
  const fAnim = gui.addFolder(T('Idle animation'));
  fAnim.add(s.animation, 'breathing', 0, 3, 0.05).name(T('Breathing')).onChange(save);
  fAnim.add(s.animation, 'idleSway', 0, 3, 0.05).name(T('Arm sway')).onChange(save);
  fAnim.add(s.animation, 'talkBob', 0, 3, 0.05).name(T('Talking head bob')).onChange(save);
  fAnim.add(s.animation, 'elbowBend', 0, 120, 1).name(T('Resting elbow bend (°)')).onChange(save);
  fAnim.close();

  // ---- Lighting
  const fLight = gui.addFolder(T('Lighting'));
  fLight.add(s.lighting, 'exposure', 0.2, 2.5, 0.01).name(T('Exposure')).onChange(relight);
  fLight.addColor(s.lighting, 'ambientColor').name(T('Ambient colour')).onChange(relight);
  fLight.add(s.lighting, 'ambientIntensity', 0, 3, 0.01).name(T('Ambient intensity')).onChange(relight);
  fLight.addColor(s.lighting, 'skyColor').name(T('Sky colour')).onChange(relight);
  fLight.addColor(s.lighting, 'groundColor').name(T('Ground bounce colour')).onChange(relight);
  fLight.add(s.lighting, 'hemiIntensity', 0, 3, 0.01).name(T('Sky/ground intensity')).onChange(relight);
  fLight.add(s.lighting, 'shadows').name(T('Shadows')).onChange(relight);
  fLight.add(s.lighting, 'showHelpers').name(T('Show light positions')).onChange(relight);
  fLight.add({ add: () => addLight('directional') }, 'add').name(T('＋ Add directional light'));
  fLight.add({ add: () => addLight('point') }, 'add').name(T('＋ Add point light'));
  const lightFolders = [];
  function addLight(type) {
    if (s.lighting.lights.length >= MAX_LIGHTS) { app.hud?.toast?.(T('At most {n} lights.', { n: MAX_LIGHTS })); return; }
    const nameOf = (n) => (type === 'point' ? T('Point light {n}', { n }) : T('Directional light {n}', { n }));
    const names = new Set(s.lighting.lights.map((l) => l.name));
    let n = s.lighting.lights.length + 1;
    while (names.has(nameOf(n))) n++;
    s.lighting.lights.push({ name: nameOf(n), type, color: '#ffffff', intensity: type === 'point' ? 1.5 : 1, x: 20, y: 30, z: 30, castShadow: false, range: 0 });
    relight(); renderLights();
  }
  function renderLights() {
    while (lightFolders.length) lightFolders.pop().destroy();
    s.lighting.lights.forEach((l, i) => {
      if (l.enabled === undefined) l.enabled = true;
      const f = fLight.addFolder(`💡 ${T(l.name)}`);   // i18n-dynamic: default light names are translated, custom ones kept
      lightFolders.push(f);
      f.add(l, 'enabled').name(T('On')).onChange(relight);
      f.addColor(l, 'color').name(T('Colour')).onChange(relight);
      f.add(l, 'intensity', 0, 6, 0.01).name(T('Intensity')).onChange(relight);
      f.add(l, 'x', -100, 100, 0.5).name(T('Position X (left/right)')).onChange(relight);
      f.add(l, 'y', -20, 120, 0.5).name(T('Position Y (height)')).onChange(relight);
      f.add(l, 'z', -100, 100, 0.5).name(T('Position Z (front/back)')).onChange(relight);
      f.add(l, 'castShadow').name(T('Casts shadows')).onChange(relight);
      if (l.type === 'point') f.add(l, 'range', 0, 200, 1).name(T('Range (0 = infinite)')).onChange(relight);
      f.add({ rm: () => { s.lighting.lights.splice(i, 1); relight(); renderLights(); } }, 'rm').name(T('🗑 Remove light'));
      f.close();
    });
  }
  app.renderLights = renderLights;
  renderLights();
  fLight.close();

  // ---- Scene
  const fScene = gui.addFolder(T('Scene & camera'));
  fScene.add(s.scene, 'background', opts({ 'Solid colour': 'color', 'Image / video': 'image', 'Green screen': 'green', 'Transparent': 'transparent' })).name(T('Background')).onChange((v) => { rescene(); if (v === 'image' && !app.bg.hasSource(s.scene)) app.pickBackgroundFile(); });
  fScene.addColor(s.scene, 'bgColor').name(T('Background colour')).onChange(rescene);
  fScene.add({ up: () => app.pickBackgroundFile() }, 'up').name(T('🖼 Upload background image / video…'));
  fScene.add(s.scene, 'bgUrl').name(T('…or image URL')).onFinishChange(save);
  fScene.add({ go: () => app.useBackgroundUrl() }, 'go').name(T('Use image URL'));
  fScene.add(s.scene, 'bgFit', opts({ 'Fill (crop)': 'cover', 'Fit (letterbox)': 'contain', 'Stretch': 'stretch', 'Centre (original size)': 'center', 'Tile': 'tile' })).name(T('Image fit')).onChange(rescene);
  fScene.add(s.scene, 'bgBlur', 0, 30, 0.5).name(T('Image blur')).onChange(rescene);
  fScene.add(s.scene, 'bgDim', 0, 0.9, 0.01).name(T('Image darken')).onChange(rescene);
  fScene.add({ rm: () => app.removeBackground() }, 'rm').name(T('✕ Remove background image'));
  fScene.add(s.scene, 'floor').name(T('Floor shadow')).onChange(rescene);
  fScene.add(s.scene, 'fov', 10, 70, 1).name(T('Field of view')).onChange(rescene);
  fScene.add({ v: () => app.setView('head') }, 'v').name(T('📷 Head close-up'));
  fScene.add({ v: () => app.setView('upper') }, 'v').name(T('📷 Upper body'));
  fScene.add({ v: () => app.setView('full') }, 'v').name(T('📷 Full body'));
  fScene.add(s.scene, 'lockCamera').name(T('Lock camera (no drag)')).onChange(rescene);
  fScene.close();

  // ---- OBS
  const fObs = gui.addFolder(T('OBS (Browser Source)'));
  const obsInfo = { status: T('not connected'), url: app.overlayUrl };
  const statusCtrl = fObs.add(obsInfo, 'status').name(T('Overlays in OBS')).disable();
  app.obsStatus = () => {
    obsInfo.status = !app.link?.connected ? T('server not reachable') : app.overlays ? T('{n} connected ✔', { n: app.overlays }) : T('none connected');
    statusCtrl.updateDisplay();
  };
  fObs.add(obsInfo, 'url').name(T('Browser Source URL')).disable();
  fObs.add({ copy: () => app.copyOverlayUrl() }, 'copy').name(T('📋 Copy overlay URL'));
  fObs.add(s.obs, 'transparent').name(T('Transparent background in OBS')).onChange(save);

  // ---- Performance
  const fPerf = gui.addFolder(T('Performance'));
  const restartCam = () => { save(); if (app.tracker.running) app.startCamera(); };
  const perf = () => { app.applyPerf(); save(); };
  fPerf.add(s.perf, 'showFps').name(T('Show FPS counter')).onChange(perf);
  fPerf.add({ go: () => app.fastPreset() }, 'go').name(T('⚡ Fast preset (slower PCs)'));
  fPerf.add(s.perf, 'cameraFps', opts({ '30 fps': 30, '60 fps (if your webcam supports it)': 60 })).name(T('Webcam frame rate')).onChange(restartCam);
  fPerf.add(s.perf, 'cameraRes', opts({ '640×480 (faster)': '480p', '1280×720': '720p' })).name(T('Webcam resolution')).onChange(restartCam);
  fPerf.add(s.perf, 'bodyEvery', opts({ 'Every frame': 1, 'Every 2nd frame': 2, 'Every 3rd frame': 3 })).name(T('Arm tracking runs')).onChange(perf);
  fPerf.add(s.perf, 'renderScale', 0.25, 1, 0.05).name(T('Render resolution')).onChange(perf);
  fPerf.add(s.perf, 'maxFps', opts({ 'Match display': 0, '60 fps': 60, '30 fps': 30 })).name(T('Max render FPS')).onChange(perf);
  fPerf.add(s.perf, 'shadowSize', opts({ 'Low (512)': 512, 'Medium (1024)': 1024, 'High (2048)': 2048, 'Ultra (4096)': 4096 })).name(T('Shadow quality')).onChange(relight);
  fPerf.close();

  // ---- Presets
  const fPre = gui.addFolder(T('Save / load settings'));
  fPre.add({ x: () => app.exportSettings() }, 'x').name(T('💾 Export settings file'));
  fPre.add({ x: () => app.importSettings() }, 'x').name(T('📂 Import settings file'));
  fPre.add({ x: () => app.resetAll() }, 'x').name(T('↺ Reset everything'));
  fPre.close();

  return gui;
}
