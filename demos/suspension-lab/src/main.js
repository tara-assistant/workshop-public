import { drawResponseChart } from './chart.js';
import { createSuspensionScene } from './scene.js';
import { equilibriumBodyOffset, MODEL, QuarterCarSimulation } from './simulation.js';

const RUN_SECONDS = 6;
const HISTORY_SECONDS = 4.2;
const MAX_FRAME_DELTA = 0.05;

const elements = {
  sceneCanvas: document.querySelector('#sceneCanvas'),
  chartCanvas: document.querySelector('#responseChart'),
  springInput: document.querySelector('#springInput'),
  damperInput: document.querySelector('#damperInput'),
  speedInput: document.querySelector('#speedInput'),
  springValue: document.querySelector('#springValue'),
  staticSag: document.querySelector('#staticSag'),
  damperValue: document.querySelector('#damperValue'),
  speedValue: document.querySelector('#speedValue'),
  speedMeters: document.querySelector('#speedMeters'),
  bodyMovement: document.querySelector('#bodyMovement'),
  wheelMovement: document.querySelector('#wheelMovement'),
  suspensionTravel: document.querySelector('#suspensionTravel'),
  simTime: document.querySelector('#simTime'),
  status: document.querySelector('.model-status'),
  statusText: document.querySelector('#statusText'),
  playButton: document.querySelector('#playButton'),
  playLabel: document.querySelector('#playLabel'),
  resetButton: document.querySelector('#resetButton'),
};

const simulation = new QuarterCarSimulation();
const history = [];
let scene;
let isRunning = false;
let accumulator = 0;
let lastMeasuredTime = -1;

function readParameters() {
  const speedKph = Number(elements.speedInput.value);
  return {
    springRate: Number(elements.springInput.value) * 1000,
    damperCoefficient: Number(elements.damperInput.value),
    speed: speedKph / 3.6,
    speedKph,
  };
}

function updateRangeFill(input) {
  const minimum = Number(input.min);
  const maximum = Number(input.max);
  const value = Number(input.value);
  const percentage = 100 * (value - minimum) / (maximum - minimum);
  input.style.setProperty('--fill', `${percentage}%`);
}

function updateControlReadouts() {
  const parameters = readParameters();
  const springKnPerMeter = parameters.springRate / 1000;
  const staticSag = MODEL.sprungMass * MODEL.gravity / parameters.springRate * 1000;
  const damperValue = new Intl.NumberFormat('en-US').format(parameters.damperCoefficient);
  elements.springValue.value = springKnPerMeter.toFixed(1);
  elements.springValue.textContent = springKnPerMeter.toFixed(1);
  elements.staticSag.textContent = `${staticSag.toFixed(1)} mm`;
  elements.damperValue.value = damperValue;
  elements.damperValue.textContent = damperValue;
  elements.speedValue.value = String(parameters.speedKph);
  elements.speedValue.textContent = String(parameters.speedKph);
  elements.speedMeters.textContent = `${parameters.speed.toFixed(1)} m/s`;
  updateRangeFill(elements.springInput);
  updateRangeFill(elements.damperInput);
  updateRangeFill(elements.speedInput);
}

function signedMillimetres(value) {
  const number = value * 1000;
  const stable = Math.abs(number) < 0.05 ? 0 : number;
  return `${stable > 0 ? '+' : ''}${stable.toFixed(1)}`;
}

function recordSample(output, springRate) {
  const previous = history.at(-1);
  if (!previous || output.time > previous.time) {
    const restHeight = equilibriumBodyOffset(springRate);
    history.push({ time: output.time, body: output.body - restHeight, wheel: output.wheel });
    const oldest = output.time - HISTORY_SECONDS;
    while (history.length > 2 && history[0].time < oldest) history.shift();
  }
}

function updateStatus(output) {
  elements.status.classList.toggle('is-active', isRunning);
  elements.status.classList.toggle('is-airborne', !output.tireInContact);

  if (!output.tireInContact) {
    elements.statusText.textContent = 'Tire unloaded · wheel airborne';
    return;
  }
  if (isRunning && output.distance < MODEL.bumpStart) {
    elements.statusText.textContent = `Approaching bump · ${(MODEL.bumpStart - output.distance).toFixed(1)} m ahead`;
    return;
  }
  if (isRunning && output.distance < MODEL.bumpStart + MODEL.bumpWidth) {
    elements.statusText.textContent = 'Wheel crossing the bump profile';
    return;
  }
  if (isRunning) {
    elements.statusText.textContent = 'Chassis settling after the bump';
    return;
  }
  if (output.time > 0 && output.time < RUN_SECONDS) {
    elements.statusText.textContent = `Paused · ${output.time.toFixed(2)} s`;
    return;
  }
  if (output.time >= RUN_SECONDS) {
    elements.statusText.textContent = 'Run complete · ready to replay';
    return;
  }
  elements.statusText.textContent = 'Resting at static ride height';
}

function updateButton() {
  let label = 'Run bump';
  if (isRunning) label = 'Pause';
  else if (simulation.time > 0 && simulation.time < RUN_SECONDS) label = 'Resume';
  else if (simulation.time >= RUN_SECONDS) label = 'Run again';
  elements.playLabel.textContent = label;
  elements.playButton.classList.toggle('is-running', isRunning);
  elements.playButton.setAttribute('aria-label', `${label} simulation`);
  elements.playButton.setAttribute('aria-pressed', String(isRunning));
}

function updateMeasurements(output, parameters) {
  const restHeight = equilibriumBodyOffset(parameters.springRate);
  elements.simTime.textContent = output.time.toFixed(2);
  elements.bodyMovement.textContent = signedMillimetres(output.body - restHeight);
  elements.wheelMovement.textContent = signedMillimetres(output.wheel);
  elements.suspensionTravel.textContent = signedMillimetres(output.suspensionTravel - restHeight);
}

function drawFrame(delta) {
  const parameters = readParameters();
  if (isRunning) {
    const boundedDelta = Math.min(delta, MAX_FRAME_DELTA);
    accumulator += boundedDelta;
    let steps = 0;
    while (accumulator >= simulation.fixedStep && steps < 24 && simulation.time < RUN_SECONDS) {
      simulation.advance(simulation.fixedStep, parameters, parameters.speed);
      accumulator -= simulation.fixedStep;
      steps += 1;
    }
    if (simulation.time >= RUN_SECONDS) {
      isRunning = false;
      accumulator = 0;
      updateButton();
    }
  }

  const output = simulation.snapshot();
  scene.update({
    body: output.body,
    wheel: output.wheel,
    roadTravel: output.distance,
    wheelRotation: -output.distance / 0.37,
  });
  if (isRunning || output.time === 0 || lastMeasuredTime !== output.time) {
    recordSample(output, parameters.springRate);
  }
  lastMeasuredTime = output.time;
  updateMeasurements(output, parameters);
  updateStatus(output);
  drawResponseChart(elements.chartCanvas, history, output.time);
}

function resetSimulation() {
  const parameters = readParameters();
  simulation.reset(parameters.springRate);
  isRunning = false;
  accumulator = 0;
  history.length = 0;
  lastMeasuredTime = -1;
  recordSample(simulation.snapshot(), parameters.springRate);
  updateButton();
  drawFrame(0);
}

function toggleRun() {
  if (isRunning) {
    isRunning = false;
    accumulator = 0;
    updateButton();
    return;
  }
  if (simulation.time >= RUN_SECONDS) resetSimulation();
  isRunning = true;
  updateButton();
}

function installControls() {
  for (const input of [elements.springInput, elements.damperInput, elements.speedInput]) {
    input.addEventListener('input', (event) => {
      updateControlReadouts();
      if (event.currentTarget === elements.springInput && !isRunning && simulation.time === 0) {
        resetSimulation();
      }
    });
  }
  elements.playButton.addEventListener('click', toggleRun);
  elements.resetButton.addEventListener('click', resetSimulation);
  document.addEventListener('keydown', (event) => {
    const target = event.target;
    const typing = target instanceof HTMLElement && target.matches('input, button, summary, textarea, select');
    if (typing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.code === 'Space') {
      event.preventDefault();
      toggleRun();
    }
    if (event.key.toLowerCase() === 'r') resetSimulation();
  });
}

function start() {
  updateControlReadouts();
  installControls();
  scene = createSuspensionScene(elements.sceneCanvas, { onFrame: drawFrame });
  const output = simulation.snapshot();
  const parameters = readParameters();
  recordSample(output, parameters.springRate);
  updateButton();
  updateMeasurements(output, parameters);
  drawResponseChart(elements.chartCanvas, history, 0);
}

try {
  start();
} catch (error) {
  console.error(error);
  const stage = document.querySelector('.scene-frame');
  const message = document.createElement('p');
  message.className = 'scene-error';
  message.textContent = '3D graphics could not start in this browser.';
  stage?.append(message);
}
