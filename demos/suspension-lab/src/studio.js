// Light, shadow, colour and framing for a Three.js scene, sized to its subject.
// Needs `three` and `three/addons/` in the page's import map, with
// environments/RoomEnvironment.js kept beside the library.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

/**
 * Set up `renderer` and light `scene` for a subject `size` units across at
 * `centre`. Returns the lights, so the scene can recolour or move them, and
 * `dispose`. `filmic` softens bright colours; leave it off to keep colours
 * as they were chosen.
 */
export function studio(renderer, scene, {
  size = 4, centre = [0, 0, 0], exposure = 1, surround = 0.22,
  keyColour = 0xfff1dd, rimColour = 0xbfd8ff, filmic = false,
} = {}) {
  renderer.toneMapping = filmic ? THREE.AgXToneMapping : THREE.NeutralToneMapping;
  renderer.toneMappingExposure = exposure;
  renderer.shadowMap.enabled = true;

  const maker = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const surroundings = maker.fromScene(room, 0.04);
  scene.environment = surroundings.texture;
  scene.environmentIntensity = surround;

  const middle = new THREE.Vector3(...centre);
  const lamp = (colour, strength, x, y, z) => {
    const light = new THREE.DirectionalLight(colour, strength);
    light.position.set(x, y, z).multiplyScalar(size).add(middle);
    light.target.position.copy(middle);
    scene.add(light, light.target);
    return light;
  };
  const key = lamp(keyColour, 2.1, 1.1, 1.7, 1.2);
  const rim = lamp(rimColour, 0.5, -1.2, 0.7, -1.4);

  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, {
    left: -size, right: size, top: size, bottom: -size, near: size * 0.1, far: size * 5,
  });
  key.shadow.normalBias = size * 0.004;
  key.shadow.radius = 4;

  return {
    key, rim,
    dispose() {
      scene.remove(key, key.target, rim, rim.target);
      if (scene.environment === surroundings.texture) scene.environment = null;
      key.dispose(); rim.dispose(); surroundings.dispose(); maker.dispose(); room.dispose();
    },
  };
}

/** Every mesh under `object` casts and receives shadow. Call it once the subject is built. */
export function shadows(object) {
  object.traverse((part) => { if (part.isMesh) part.castShadow = part.receiveShadow = true; });
}

/**
 * Stand the camera back until all of `object` is in view, from `direction`,
 * in the window as it is now. Call it in the `resized` of `run`, so it holds
 * in every window. `margin` 1 touches the edges. Returns the centre: give it
 * to the orbit controls as their target.
 */
export function frame(camera, object, { direction = [1, 0.6, 1.4], margin = 1.15 } = {}) {
  const ball = new THREE.Box3().setFromObject(object).getBoundingSphere(new THREE.Sphere());
  const tall = THREE.MathUtils.degToRad(camera.fov) / 2;
  const wide = Math.atan(Math.tan(tall) * camera.aspect);
  const away = (ball.radius * margin) / Math.sin(Math.min(tall, wide));
  camera.position.copy(ball.center).addScaledVector(new THREE.Vector3(...direction).normalize(), away);
  camera.near = away / 100;
  camera.far = away * 20;
  camera.lookAt(ball.center);
  camera.updateProjectionMatrix();
  return ball.center;
}

/**
 * Run `draw(seconds, step)` every frame. The canvas fills the box it is in,
 * so give that box its size. `resized(width, height)` runs before the first
 * frame and after every change: frame the subject there, and size a finishing
 * chain there. A hidden page does not run, and a slow frame never makes a
 * jump: `step` is a twentieth of a second at most. Returns `stop`.
 */
export function run(renderer, camera, draw, resized = () => {}) {
  const canvas = renderer.domElement;
  Object.assign(canvas.style, { display: 'block', width: '100%', height: '100%' });
  let seconds = 0, before = null;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setAnimationLoop((now) => {
    const w = canvas.clientWidth, h = canvas.clientHeight, ratio = renderer.getPixelRatio();
    if (w && h && (canvas.width !== Math.floor(w * ratio) || canvas.height !== Math.floor(h * ratio))) {
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      resized(w, h);
    }
    const step = before === null ? 0 : Math.min((now - before) / 1000, 0.05);
    before = now;
    seconds += step;
    draw(seconds, step);
  });
  return () => renderer.setAnimationLoop(null);
}
