// Renderer, camera, background, floor and the configurable light rig.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export const CAMERA_PRESETS = {
  head:  { pos: [0, 28, 40],  target: [0, 28, 0] },
  upper: { pos: [0, 23, 62],  target: [0, 21, 0] },
  full:  { pos: [0, 18, 100], target: [0, 16, 0] },
};

export class Stage {
  constructor(canvas) {
    // preserveDrawingBuffer stays off: nothing reads the canvas back, and keeping the
    // buffer costs a copy every frame. (OBS Window Capture grabs the composited window.)
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    // The GPU can drop the WebGL context (driver update/crash, GPU reset, too many tabs).
    // preventDefault() asks the browser to give it back; three.js restores its state.
    this.contextLost = false;
    this.onContextChange = null;
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.contextLost = true; this.onContextChange?.(true); });
    canvas.addEventListener('webglcontextrestored', () => { this.contextLost = false; this._sig = null; this.onContextChange?.(false); });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(30, 1, 0.5, 1000);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;

    this.ambient = new THREE.AmbientLight('#ffffff', 0.5);
    this.hemi = new THREE.HemisphereLight('#cfe3ff', '#3b2f2a', 0.6);
    this.scene.add(this.ambient, this.hemi);

    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.ShadowMaterial({ opacity: 0.35 }));
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.receiveShadow = true;
    this.scene.add(this.floor);

    /** @type {{ light: THREE.PointLight | THREE.DirectionalLight, gizmo: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial> }[]} */
    this.lightObjs = [];
    this._sig = null;
    this.gizmoGeo = new THREE.SphereGeometry(1.2, 12, 8);
    this.bgColor = new THREE.Color();
    this.helpers = new THREE.Group();
    this.scene.add(this.helpers);
    this.renderScale = 1;
    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.watchPixelRatio();
  }

  /**
   * Moving the window to a screen with another pixel density (or changing the zoom)
   * changes devicePixelRatio without always firing a resize: re-apply the render scale.
   */
  watchPixelRatio() {
    if (typeof matchMedia !== 'function') return;
    const mq = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    mq.addEventListener?.('change', () => { this.setRenderScale(this.renderScale); this.resize(); this.watchPixelRatio(); }, { once: true });
  }

  /** scale: 0.25..1 of the display's pixel density (capped at 2x). */
  setRenderScale(scale) {
    this.renderScale = scale;
    const ratio = Math.min(window.devicePixelRatio, 2) * scale;
    if (ratio !== this.renderer.getPixelRatio()) this.renderer.setPixelRatio(ratio);
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Move the camera to a saved view. Anything malformed is ignored. @returns {boolean} */
  setCamera(view) {
    const vec3 = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
    if (!view || !vec3(view.pos) || !vec3(view.target)) return false;
    // A camera exactly on its target has no viewing direction (OrbitControls would produce NaN).
    if (view.pos.every((v, i) => Math.abs(v - view.target[i]) < 1e-6)) return false;
    this.camera.position.fromArray(view.pos);
    this.controls.target.fromArray(view.target);
    this.controls.update();
    return true;
  }

  getCamera() {
    return { pos: this.camera.position.toArray().map((v) => +v.toFixed(2)), target: this.controls.target.toArray().map((v) => +v.toFixed(2)) };
  }

  applyScene(s) {
    const sc = s.scene;
    // 'image': the page draws the picture behind a transparent canvas.
    if (sc.background === 'transparent' || sc.background === 'image') { this.scene.background = null; this.renderer.setClearColor(0x000000, 0); }
    else {
      // One Color object, updated in place (applyScene runs on every slider move).
      this.bgColor.set(sc.background === 'green' ? '#00ff00' : sc.bgColor);
      this.scene.background = this.bgColor;
    }
    this.floor.visible = sc.floor;
    this.controls.enabled = !sc.lockCamera;
    if (this.camera.fov !== sc.fov) { this.camera.fov = sc.fov; this.camera.updateProjectionMatrix(); }
  }

  applyLighting(s) {
    const L = s.lighting;
    this.renderer.toneMappingExposure = L.exposure;
    this.ambient.color.set(L.ambientColor); this.ambient.intensity = L.ambientIntensity;
    this.hemi.color.set(L.skyColor); this.hemi.groundColor.set(L.groundColor); this.hemi.intensity = L.hemiIntensity;

    // Rebuild light objects only when the count/type changes; otherwise update in place.
    const sig = L.lights.map((l) => l.type).join(',');
    if (sig !== this._sig) {
      for (const o of this.lightObjs) {
        this.scene.remove(o.light);
        if (o.light instanceof THREE.DirectionalLight) this.scene.remove(o.light.target);
        o.light.dispose();
        o.gizmo.material.dispose();   // the sphere geometry is shared and kept
      }
      this.helpers.clear();
      this.lightObjs = L.lights.map((cfg) => {
        /** @type {THREE.PointLight | THREE.DirectionalLight} */
        let light;
        if (cfg.type === 'point') {
          const p = new THREE.PointLight();
          p.decay = 0;   // Minecraft-style: no physical falloff (range does the limiting)
          p.shadow.camera.near = 0.5; p.shadow.camera.far = 300;
          light = p;
        } else {
          const d = new THREE.DirectionalLight();
          d.target.position.set(0, 18, 0);
          this.scene.add(d.target);
          d.shadow.camera.near = 1; d.shadow.camera.far = 300;
          light = d;
        }
        light.shadow.mapSize.set(2048, 2048);
        light.shadow.bias = -0.0004;
        light.shadow.normalBias = 0.05;
        const gizmo = new THREE.Mesh(this.gizmoGeo, new THREE.MeshBasicMaterial({ color: '#ffffff' }));
        this.helpers.add(gizmo);
        this.scene.add(light);
        return { light, gizmo };
      });
      this._sig = sig;
    }
    L.lights.forEach((cfg, i) => {
      const { light, gizmo } = this.lightObjs[i];
      light.color.set(cfg.color);
      light.intensity = cfg.enabled === false ? 0 : cfg.intensity;
      light.position.set(cfg.x, cfg.y, cfg.z);
      light.castShadow = L.shadows && !!cfg.castShadow;
      // A point light renders 6 shadow maps (a cube): half the size costs the same as one directional map.
      const size = light instanceof THREE.PointLight ? Math.max(256, s.perf.shadowSize / 2) : s.perf.shadowSize;
      if (light.shadow.mapSize.x !== size) {
        light.shadow.mapSize.set(size, size);
        light.shadow.map?.dispose();
        light.shadow.map = null;   // re-created at the new size on the next render
      }
      if (light instanceof THREE.PointLight) {
        light.distance = cfg.range || 0;
        // Shadows only need to reach as far as the light does.
        const far = cfg.range ? Math.max(10, cfg.range) : 300;
        if (light.shadow.camera.far !== far) { light.shadow.camera.far = far; light.shadow.camera.updateProjectionMatrix(); }
      }
      else this.fitShadow(light, s.model?.scale ?? 1);
      gizmo.position.copy(light.position);
      gizmo.material.color.set(cfg.color);
    });
    this.helpers.visible = L.showHelpers;
  }

  /** Directional shadow box sized to the model, so a scaled-up model isn't cut off. */
  fitShadow(light, scale) {
    const k = Math.max(1, scale);
    const cam = light.shadow.camera;
    if (cam.right === 30 * k && cam.top === 40 * k) return;
    Object.assign(cam, { left: -30 * k, right: 30 * k, top: 40 * k, bottom: -10 * k });
    cam.updateProjectionMatrix();
  }

  render() {
    if (this.contextLost) return;
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
