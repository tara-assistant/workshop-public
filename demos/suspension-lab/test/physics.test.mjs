import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_PARAMETERS,
  equilibriumBodyOffset,
  MODEL,
  QuarterCarSimulation,
  halfCosineBump,
  quarterCarDerivative,
  rk4Step,
  tireNormalForce,
} from '../src/simulation.js';

const STATIC_TIRE_LOAD = (MODEL.sprungMass + MODEL.unsprungMass) * MODEL.gravity;

function complexMagnitude(real, imaginary) {
  return Math.hypot(real, imaginary);
}

function steadyStateAmplitudeAtOneHertz({ sampleStep = MODEL.fixedStep, simulateSeconds = 30 } = {}) {
  const parameters = { springRate: 25000, damperCoefficient: 1500 };
  const roadAmplitude = 0.0005;
  const angularFrequency = 2 * Math.PI;
  const sampleCount = Math.round(simulateSeconds / sampleStep);
  const measurementStart = simulateSeconds - 5;
  let state = [0, 0, 0, 0];
  let time = 0;
  let bodySin = 0;
  let bodyCos = 0;
  let wheelSin = 0;
  let wheelCos = 0;
  let measured = 0;

  for (let index = 0; index < sampleCount; index += 1) {
    state = rk4Step(state, sampleStep, parameters, (offset) => (
      roadAmplitude * Math.sin(angularFrequency * (time + offset))
    ));
    time += sampleStep;
    if (time < measurementStart) continue;
    const sine = Math.sin(angularFrequency * time);
    const cosine = Math.cos(angularFrequency * time);
    bodySin += state[0] * sine;
    bodyCos += state[0] * cosine;
    wheelSin += state[1] * sine;
    wheelCos += state[1] * cosine;
    measured += 1;
  }

  const scale = 2 / measured;
  const bodyAmplitude = scale * Math.hypot(bodySin, bodyCos);
  const wheelAmplitude = scale * Math.hypot(wheelSin, wheelCos);
  const omega = angularFrequency;
  const m1 = MODEL.sprungMass;
  const m2 = MODEL.unsprungMass;
  const k = parameters.springRate;
  const c = parameters.damperCoefficient;
  const kt = MODEL.tireStiffness;
  const a11r = k - m1 * omega ** 2;
  const a11i = omega * c;
  const a12r = -k;
  const a12i = -omega * c;
  const a22r = k + kt - m2 * omega ** 2;
  const a22i = omega * c;
  const detReal = a11r * a22r - a11i * a22i - (a12r ** 2 - a12i ** 2);
  const detImaginary = a11r * a22i + a11i * a22r - 2 * a12r * a12i;
  const determinantMagnitude = complexMagnitude(detReal, detImaginary);
  const offDiagonalMagnitude = complexMagnitude(a12r, a12i);
  const diagonalMagnitude = complexMagnitude(a11r, a11i);
  const expectedBodyAmplitude = offDiagonalMagnitude * kt * roadAmplitude / determinantMagnitude;
  const expectedWheelAmplitude = diagonalMagnitude * kt * roadAmplitude / determinantMagnitude;

  return {
    bodyAmplitude,
    wheelAmplitude,
    expectedBodyAmplitude,
    expectedWheelAmplitude,
  };
}

function runBump({ fixedStep, speed = 25, seconds = 1 }) {
  const simulation = new QuarterCarSimulation({ fixedStep });
  const parameters = { springRate: 25000, damperCoefficient: 1500 };
  let peakBody = 0;
  let peakWheel = 0;
  const steps = Math.round(seconds / fixedStep);
  for (let index = 0; index < steps; index += 1) {
    const result = simulation.advance(fixedStep, parameters, speed);
    peakBody = Math.max(peakBody, Math.abs(result.body));
    peakWheel = Math.max(peakWheel, Math.abs(result.wheel));
  }
  return { state: simulation.state, peakBody, peakWheel };
}

test('the static equilibrium carries the correct tire preload with zero acceleration', () => {
  const state = [0, 0, 0, 0];
  const derivative = quarterCarDerivative(state, DEFAULT_PARAMETERS, 0);
  const tireForce = tireNormalForce(state, 0);

  assert.equal(tireForce, STATIC_TIRE_LOAD);
  assert.ok(derivative.every((value) => Math.abs(value) < 1e-12));
  assert.ok(Math.abs(MODEL.staticTireDeflection - STATIC_TIRE_LOAD / MODEL.tireStiffness) < 1e-15);
});

test('changing the spring rate shifts the static equilibrium without residual force', () => {
  for (const springRate of [10000, 15000, 25000, 45000]) {
    const state = [equilibriumBodyOffset(springRate), 0, 0, 0];
    const derivative = quarterCarDerivative(state, { springRate, damperCoefficient: 1500 }, 0);
    assert.ok(derivative.every((value) => Math.abs(value) < 1e-11));
  }
  assert.ok(equilibriumBodyOffset(10000) < 0);
  assert.ok(equilibriumBodyOffset(45000) > 0);
});

test('changing spring rate during a run changes force without teleporting either mass', () => {
  const initialRate = 25000;
  const changedRate = 45000;
  const initialParameters = { springRate: initialRate, damperCoefficient: 1500 };
  const changedParameters = { ...initialParameters, springRate: changedRate };
  const simulation = new QuarterCarSimulation();
  simulation.reset(initialRate);
  for (let index = 0; index < 12; index += 1) {
    simulation.advance(MODEL.fixedStep, initialParameters, 5);
  }
  assert.ok(simulation.time > 0);
  const stateBefore = simulation.state.slice();
  const derivativeBefore = quarterCarDerivative(stateBefore, initialParameters, 0);
  const derivativeAfter = quarterCarDerivative(stateBefore, changedParameters, 0);
  const springCompression = MODEL.referenceSpringDeflection - (stateBefore[0] - stateBefore[1]);
  const forceChange = (changedRate - initialRate) * springCompression;

  assert.deepEqual(simulation.state, stateBefore);
  assert.ok(Math.abs(derivativeAfter[2] - derivativeBefore[2] - forceChange / MODEL.sprungMass) < 1e-12);
  assert.ok(Math.abs(derivativeAfter[3] - derivativeBefore[3] + forceChange / MODEL.unsprungMass) < 1e-12);

  const result = simulation.advance(MODEL.fixedStep, changedParameters, 0);
  assert.ok(Math.abs(result.body - stateBefore[0]) < 0.001);
  assert.ok(Math.abs(result.wheel - stateBefore[1]) < 0.001);
  assert.notEqual(result.body, stateBefore[0]);
  assert.notEqual(result.wheel, stateBefore[1]);
});

test('the smooth bump starts and ends at zero and reaches the requested height', () => {
  assert.equal(halfCosineBump(MODEL.bumpStart), 0);
  assert.ok(Math.abs(halfCosineBump(MODEL.bumpStart + MODEL.bumpWidth / 2) - MODEL.bumpHeight) < 1e-15);
  assert.equal(halfCosineBump(MODEL.bumpStart + MODEL.bumpWidth), 0);
});

test('a lifted tire cannot pull on the road, and free flight is gravity', () => {
  const liftedState = [MODEL.sprungMass * MODEL.gravity / DEFAULT_PARAMETERS.springRate + MODEL.staticTireDeflection, MODEL.staticTireDeflection, 0, 0];
  const derivative = quarterCarDerivative(liftedState, DEFAULT_PARAMETERS, 0);
  assert.equal(tireNormalForce(liftedState, 0), 0);
  assert.ok(Math.abs(derivative[2] + MODEL.gravity) < 1e-12);
  assert.ok(Math.abs(derivative[3] + MODEL.gravity) < 1e-12);
});

test('the no-road damped free response does not gain mechanical energy', () => {
  let state = [0.002, 0.001, 0, 0];
  const energy = (sample) => (
    0.5 * MODEL.sprungMass * sample[2] ** 2
    + 0.5 * MODEL.unsprungMass * sample[3] ** 2
    + 0.5 * DEFAULT_PARAMETERS.springRate * (sample[0] - sample[1]) ** 2
    + 0.5 * MODEL.tireStiffness * sample[1] ** 2
  );
  let previousEnergy = energy(state);
  for (let index = 0; index < 2400; index += 1) {
    state = rk4Step(state, MODEL.fixedStep, DEFAULT_PARAMETERS, () => 0);
    const currentEnergy = energy(state);
    assert.ok(currentEnergy <= previousEnergy + 1e-13);
    previousEnergy = currentEnergy;
  }
});

test('the 1 Hz in-contact response matches the analytical frequency-domain solution', () => {
  const response = steadyStateAmplitudeAtOneHertz();
  assert.ok(Math.abs(response.bodyAmplitude - response.expectedBodyAmplitude) / response.expectedBodyAmplitude < 0.002);
  assert.ok(Math.abs(response.wheelAmplitude - response.expectedWheelAmplitude) / response.expectedWheelAmplitude < 0.002);
});

test('halving the fixed step converges through the bump transient', () => {
  const coarse = runBump({ fixedStep: 1 / 480 });
  const fine = runBump({ fixedStep: 1 / 960 });
  assert.ok(Math.abs(coarse.peakBody - fine.peakBody) < 0.0005);
  assert.ok(Math.abs(coarse.peakWheel - fine.peakWheel) < 0.001);
  assert.ok(Math.abs(coarse.state[0] - fine.state[0]) < 0.0005);
  assert.ok(Math.abs(coarse.state[1] - fine.state[1]) < 0.001);
});

console.log(`Static tire load: ${STATIC_TIRE_LOAD.toFixed(1)} N; step: ${MODEL.fixedStep.toFixed(6)} s.`);
