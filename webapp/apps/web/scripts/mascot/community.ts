// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The brothers for the community: clemii, the little one with the headset, and his big brother, made
// in the hero's own workshop, stood up to face the viewer, posed and photographed at 1024 pixels on a
// clear background. scripts/generate-community-art.ts opens this page and saves what
// `window.picture` returns.
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { big, small } from "../../src/landing/hero/brothers";
import { figureWorkshop, type Mood } from "../../src/landing/hero/figure";

const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
renderer.setClearColor(0xffffff, 0);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
document.body.append(renderer.domElement);
const scene = new THREE.Scene();
const room = new RoomEnvironment(), pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(room, 0.04).texture;
scene.environmentIntensity = 0.55;
scene.add(new THREE.HemisphereLight(0xf8fcff, 0x4a5a8a, 0.7));
const light = new THREE.DirectionalLight(0xffffff, 1.9);
light.position.set(-3, 5, 6);
scene.add(light);

const materials: THREE.Material[] = [];
/** One brother, stood up as the mascot's portraits stand clemii: head up, face and chest to the viewer, cape behind. */
function standing(little: boolean) {
  const workshop = figureWorkshop({
    keep: (geometry) => geometry,
    material: (options) => { const made = new THREE.MeshPhysicalMaterial(options); materials.push(made); return made; },
    materials,
  });
  const figure = little
    ? workshop.hero(1, 27, { stops: [[0, 0x45c8f2], [0.3, 0x2f9fe6], [0.7, 0x3460d6], [1, 0x4a3fc0]], wears: 0xffb23a, glow: 0x59c8ff, assistant: true, eyes: small.eyes })
    : workshop.hero(1.1, 30, { stops: [[0, 0xffab24], [0.3, 0xff7a30], [0.7, 0xf0406a], [1, 0xa02aa0]], wears: 0x3b6cf0, glow: 0xff9a4a, assistant: false, eyes: big.eyes });
  const stand = new THREE.Group();
  workshop.ring.rotation.set(0, 0, 0);
  stand.rotation.set(0, Math.PI, Math.PI);
  stand.position.x = -workshop.orbit;
  stand.add(workshop.ring);
  figure.neck.position.z = -0.04;
  figure.cloak.position.z = 0.3;
  figure.cloak.rotation.z = -0.35;
  figure.blow(0, 0, 0);
  for (const { thigh, shin, side } of figure.legs) { thigh.rotation.set(0, Math.PI, side * 0.12); shin.rotation.y = 0; }
  const holder = new THREE.Group();
  holder.add(stand);
  scene.add(holder);
  return { figure, holder };
}
const brothers = { clemii: standing(true), big: standing(false) };

/** Each arm as [how far it swings out from pointing up, how far it comes forward, how far the forearm bends]. */
type Arm = [number, number, number];
type Pose = { arms: [Arm, Arm]; nod: [number, number, number]; mood: Mood };
const down: Arm = [2.62, 0.15, 0.3];
const poses: Record<string, Pose> = {
  // One hand up and bent at the elbow, waving hello.
  waving: { arms: [down, [1.05, 0.5, 1.0]], nod: [0, 0, 0.12], mood: { open: 1, cross: 0, fond: 1 } },
  // Both arms up: something shipped.
  cheering: { arms: [[1.0, 0.45, 0.35], [1.0, 0.45, 0.35]], nod: [0.12, 0, 0], mood: { open: 1, cross: 0, fond: 1 } },
  // A hand at his chin: an idea, a question.
  thinking: { arms: [down, [2.35, 1.25, 2.05]], nod: [0.18, 0.2, -0.16], mood: { open: 0.85, cross: 0, fond: 0 } },
  // One arm straight out to the side: look there.
  pointing: { arms: [down, [1.5, 0.15, 0.05]], nod: [0, -0.2, 0.06], mood: { open: 1, cross: 0, fond: 0 } },
  // Turned to whoever stands beside him, pointing, eyes a little narrowed: "is this one real?".
  // (A hand at the chin cannot read with these figures: their big heads hide any fist at chin height.)
  examining: { arms: [down, [1.75, -0.3, 0.1]], nod: [0.12, 0.4, -0.12], mood: { open: 0.85, cross: 0, fond: 0 } },
  // A hand at his headset: he listens.
  listening: { arms: [down, [1.8, 0.35, 1.7]], nod: [0, 0, -0.1], mood: { open: 1, cross: 0, fond: 0 } },
  // Arms down, a tear: something broke.
  sad: { arms: [[2.86, 0.1, 0.12], [2.86, 0.1, 0.12]], nod: [0.2, 0, 0.1], mood: { open: 0.9, cross: 0, fond: 0, sad: 1 } },
  // One arm held out low and open, showing something beside him.
  presenting: { arms: [down, [1.85, 0.7, 0.55]], nod: [0.04, -0.25, 0.08], mood: { open: 1, cross: 0, fond: 1 } },
  // Calm and open: a portrait.
  hello: { arms: [down, down], nod: [0, 0, 0], mood: { open: 1, cross: 0, fond: 0 } },
};
const facing = new THREE.Quaternion(), tilt = new THREE.Quaternion();
function pose({ figure }: (typeof brothers)["clemii"], { arms, nod, mood }: Pose, mirror = false) {
  figure.arms.forEach(({ upper, fore, side }, index) => {
    let [out, forward, bend] = arms[mirror ? 1 - index : index]!;
    // clemii's fists are his headset's colour: a raised hand goes wider, clear of the ear cups.
    if (figure.size === 1 && out < 1.5) { out += 0.35; bend *= 0.6; }
    upper.rotation.set(0, forward, side * out);
    fore.rotation.z = -side * bend;
  });
  figure.feel(mood);
  scene.updateMatrixWorld(true);
  figure.neck.getWorldQuaternion(facing).invert();
  figure.upright.quaternion.copy(facing).multiply(tilt.setFromEuler(new THREE.Euler(nod[0], mirror ? -nod[1] : nod[1], mirror ? -nod[2] : nod[2])));
}

declare global { interface Window { picture: (name: string) => string; pictures: string[] } }
/** `clemii-<pose>`, `big-<pose>`, `duo`: both side by side, waving, glad; and `question`: the big one examining clemii, who listens. */
window.pictures = [...Object.keys(poses).flatMap((name) => [`clemii-${name}`, `big-${name}`]), "duo", "question"];
window.picture = (name) => {
  const [who, what] = name.split("-") as [string, string];
  brothers.clemii.holder.visible = who !== "big";
  brothers.big.holder.visible = who !== "clemii";
  brothers.clemii.holder.position.x = brothers.big.holder.position.x = 0;
  let camera: THREE.OrthographicCamera;
  if (who === "question") {
    // "Is this a real person?": the big one turns and points at clemii, examining; clemii listens.
    brothers.big.holder.position.set(-0.6, 0.06, -0.2);
    brothers.clemii.holder.position.set(0.58, 0, 0);
    pose(brothers.big, poses.examining!);
    pose(brothers.clemii, poses.listening!);
    camera = new THREE.OrthographicCamera(-1.55, 1.55, 0.95, -1.05, 0.1, 20);
    renderer.setSize(1600, 1032, false);
  } else if (who === "duo") {
    // The big one on the left, a little behind; clemii on the right, each waving with his outer hand.
    brothers.big.holder.position.set(-0.62, 0.06, -0.2);
    brothers.clemii.holder.position.set(0.58, 0, 0);
    pose(brothers.big, poses.waving!, true);
    pose(brothers.clemii, poses.waving!);
    camera = new THREE.OrthographicCamera(-1.55, 1.55, 0.95, -1.05, 0.1, 20);
    renderer.setSize(1600, 1032, false);
  } else {
    pose(who === "big" ? brothers.big : brothers.clemii, poses[what]!, what === "pointing" && who === "big");
    const half = who === "big" ? 1.02 : 0.95;
    camera = new THREE.OrthographicCamera(-half, half, half - 0.12, -half - 0.12, 0.1, 20);
    renderer.setSize(1024, 1024, false);
  }
  camera.position.z = 7;
  renderer.render(scene, camera);
  return renderer.domElement.toDataURL("image/png");
};
