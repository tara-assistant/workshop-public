const MODEL_INPUTS = Object.freeze({
  sprungMass: 300,
  unsprungMass: 40,
  gravity: 9.81,
  tireStiffness: 200000,
  referenceSpringRate: 25000,
  fixedStep: 1 / 480,
  bumpHeight: 0.08,
  bumpWidth: 1.8,
  bumpStart: 1.2,
});

const STATIC_TIRE_LOAD = (MODEL_INPUTS.sprungMass + MODEL_INPUTS.unsprungMass) * MODEL_INPUTS.gravity;

export const MODEL = Object.freeze({
  ...MODEL_INPUTS,
  staticTireLoad: STATIC_TIRE_LOAD,
  staticTireDeflection: STATIC_TIRE_LOAD / MODEL_INPUTS.tireStiffness,
  referenceSpringDeflection: MODEL_INPUTS.sprungMass * MODEL_INPUTS.gravity / MODEL_INPUTS.referenceSpringRate,
});

export const DEFAULT_PARAMETERS = Object.freeze({
  springRate: MODEL.referenceSpringRate,
  damperCoefficient: 1500,
});

export function halfCosineBump(distance, {
  start = MODEL.bumpStart,
  width = MODEL.bumpWidth,
  height = MODEL.bumpHeight,
} = {}) {
  const progress = (distance - start) / width;
  if (progress <= 0 || progress >= 1) return 0;
  return height * 0.5 * (1 - Math.cos(2 * Math.PI * progress));
}

export function tireCompression(state, roadHeight) {
  return MODEL.staticTireDeflection + roadHeight - state[1];
}

export function tireNormalForce(state, roadHeight) {
  return MODEL.tireStiffness * Math.max(0, tireCompression(state, roadHeight));
}

export function equilibriumBodyOffset(springRate) {
  return MODEL.referenceSpringDeflection - MODEL.sprungMass * MODEL.gravity / springRate;
}

export function quarterCarDerivative(state, parameters, roadHeight) {
  const [body, wheel, bodyVelocity, wheelVelocity] = state;
  const relativeTravel = body - wheel;
  const relativeVelocity = bodyVelocity - wheelVelocity;
  const springCompression = MODEL.referenceSpringDeflection - relativeTravel;
  const suspensionForceOnBody = parameters.springRate * springCompression
    - parameters.damperCoefficient * relativeVelocity;
  const tireForce = tireNormalForce(state, roadHeight);
  const bodyAcceleration = (
    suspensionForceOnBody - MODEL.sprungMass * MODEL.gravity
  ) / MODEL.sprungMass;
  const wheelAcceleration = (
    -suspensionForceOnBody + tireForce - MODEL.unsprungMass * MODEL.gravity
  ) / MODEL.unsprungMass;

  return [bodyVelocity, wheelVelocity, bodyAcceleration, wheelAcceleration];
}

function shiftedState(state, derivative, scale) {
  return state.map((value, index) => value + derivative[index] * scale);
}

export function rk4Step(state, step, parameters, roadAtOffset = () => 0) {
  const first = quarterCarDerivative(state, parameters, roadAtOffset(0));
  const secondState = shiftedState(state, first, step / 2);
  const second = quarterCarDerivative(secondState, parameters, roadAtOffset(step / 2));
  const thirdState = shiftedState(state, second, step / 2);
  const third = quarterCarDerivative(thirdState, parameters, roadAtOffset(step / 2));
  const fourthState = shiftedState(state, third, step);
  const fourth = quarterCarDerivative(fourthState, parameters, roadAtOffset(step));

  return state.map((value, index) => value + step / 6 * (
    first[index] + 2 * second[index] + 2 * third[index] + fourth[index]
  ));
}

export class QuarterCarSimulation {
  constructor({
    fixedStep = MODEL.fixedStep,
    bumpStart = MODEL.bumpStart,
    bumpWidth = MODEL.bumpWidth,
    bumpHeight = MODEL.bumpHeight,
  } = {}) {
    if (!(fixedStep > 0)) throw new RangeError('fixedStep must be positive');
    this.fixedStep = fixedStep;
    this.bump = { start: bumpStart, width: bumpWidth, height: bumpHeight };
    this.reset();
  }

  reset(springRate = DEFAULT_PARAMETERS.springRate) {
    this.state = [equilibriumBodyOffset(springRate), 0, 0, 0];
    this.time = 0;
    this.distance = 0;
  }

  advance(step, parameters, speed) {
    if (!(step > 0) || !Number.isFinite(step)) throw new RangeError('step must be finite and positive');
    if (!(speed >= 0) || !Number.isFinite(speed)) throw new RangeError('speed must be finite and nonnegative');
    const roadAtOffset = (offset) => halfCosineBump(this.distance + speed * offset, this.bump);
    this.state = rk4Step(this.state, step, parameters, roadAtOffset);
    this.time += step;
    this.distance += speed * step;
    return this.snapshot();
  }

  snapshot() {
    const roadHeight = halfCosineBump(this.distance, this.bump);
    const compression = tireCompression(this.state, roadHeight);
    return {
      time: this.time,
      distance: this.distance,
      body: this.state[0],
      wheel: this.state[1],
      bodyVelocity: this.state[2],
      wheelVelocity: this.state[3],
      suspensionTravel: this.state[0] - this.state[1],
      roadHeight,
      tireCompression: compression,
      tireForce: MODEL.tireStiffness * Math.max(0, compression),
      tireInContact: compression > 0,
    };
  }
}
