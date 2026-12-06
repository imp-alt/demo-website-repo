import * as THREE from "three";
import { createWorld } from "./sim/world.js";
import { advanceCitizen } from "./sim/movement.js";
import { createScene } from "./render/scene.js";
import { updateRenderer } from "./render/renderer.js";
import { FixedTickClock } from "./sim/clock/index.js";
import { makeTickRate } from "./sim/clock/index.js";

// Create the world with one citizen and two buildings.
const world = createWorld();

// Create the simulation clock at 10 ticks per second.
const tickRate = makeTickRate(10);
const clock = new FixedTickClock(tickRate);

// Subscribe to tick events to advance the citizen.
clock.onTick(() => {
  const dt = 1 / tickRate; // Time per tick in seconds.
  advanceCitizen(world.citizen, world.navGraph, dt);
});

// Create the Three.js scene and renderer.
const objects = createScene();
const renderer = new THREE.WebGLRenderer();
renderer.setSize(window.innerWidth, window.innerHeight);
document.body.appendChild(renderer.domElement);

// Start the simulation clock.
clock.resume();

// Animation loop: update simulation and render.
let lastTime = performance.now();

function animate(): void {
  requestAnimationFrame(animate);

  const currentTime = performance.now();
  const elapsed = (currentTime - lastTime) / 1000; // Convert to seconds.
  lastTime = currentTime;

  // Advance the simulation clock by the elapsed time.
  clock.update(elapsed);

  // Update the renderer to reflect the current simulation state.
  updateRenderer(objects, world);

  // Render the scene.
  renderer.render(objects.scene, objects.camera);
}

animate();
