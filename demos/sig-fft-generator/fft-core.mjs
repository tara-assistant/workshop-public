export const MAX_BROWSER_SAMPLES = 65_536;

function roundTiesToEven(value) {
  const floor = Math.floor(value);
  const fraction = value - floor;
  if (fraction < 0.5) return floor;
  if (fraction > 0.5) return floor + 1;
  return floor % 2 === 0 ? floor : floor + 1;
}

function normalizeParameters(input) {
  const amplitude = Number(input.amplitude);
  const length = Number(input.length);
  const fs = Number(input.fs);
  const frequency = Number(input.frequency);
  const noise = Number(input.noise ?? 0);
  const noise_enabled = input.noise_enabled ?? false;
  if (![amplitude, length, fs, frequency, noise].every(Number.isFinite)) {
    throw new Error('Enter finite numeric values for every signal setting.');
  }
  if (amplitude <= 0) throw new Error('Amplitude must be greater than 0.');
  if (length <= 0) throw new Error('Duration must be greater than 0.');
  if (fs <= 0) throw new Error('Sampling frequency must be greater than 0.');
  if (frequency <= 0 || frequency >= fs / 2) throw new Error('Signal frequency must be above 0 and below the Nyquist frequency.');
  if (noise < 0) throw new Error('Noise standard deviation cannot be negative.');
  if (typeof noise_enabled !== 'boolean') throw new Error('Noise toggle must be on or off.');

  const seedText = input.seed == null ? '' : String(input.seed).trim();
  let seed = null;
  if (seedText) {
    seed = Number(seedText);
    if (!Number.isSafeInteger(seed)) throw new Error('Seed must be a whole number within the safe integer range.');
  }
  const product = fs * length;
  if (!Number.isFinite(product)) throw new Error('Sampling frequency and duration must produce a finite sample count.');
  const sample_count = roundTiesToEven(product);
  if (sample_count < 2) throw new Error('Sampling frequency and duration must produce at least 2 samples.');
  if (sample_count > MAX_BROWSER_SAMPLES) throw new Error(`The browser tool supports at most ${MAX_BROWSER_SAMPLES.toLocaleString()} samples.`);
  return { amplitude, length, fs, frequency, noise, noise_enabled, seed, sample_count };
}

function mulberry32(seed) {
  let state = seed >>> 0;
  if (state === 0) state = 0x6d2b79f5;
  return () => {
    let value = state += 0x6d2b79f5;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function gaussian(random) {
  const u1 = 1 - random();
  const u2 = random();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function fftRadix2(real, imag, inverse = false) {
  const n = real.length;
  if (n !== imag.length || n < 1 || (n & (n - 1)) !== 0) throw new Error('Radix-2 FFT requires equal power-of-two arrays.');

  let reversed = 0;
  for (let index = 1; index < n; index++) {
    let bit = n >>> 1;
    while (reversed & bit) { reversed ^= bit; bit >>>= 1; }
    reversed ^= bit;
    if (index < reversed) {
      [real[index], real[reversed]] = [real[reversed], real[index]];
      [imag[index], imag[reversed]] = [imag[reversed], imag[index]];
    }
  }

  const direction = inverse ? 1 : -1;
  for (let size = 2; size <= n; size *= 2) {
    const half = size >>> 1;
    const stepAngle = direction * 2 * Math.PI / size;
    const stepReal = Math.cos(stepAngle), stepImag = Math.sin(stepAngle);
    for (let start = 0; start < n; start += size) {
      let twiddleReal = 1, twiddleImag = 0;
      for (let offset = 0; offset < half; offset++) {
        const even = start + offset, odd = even + half;
        const oddReal = real[odd] * twiddleReal - imag[odd] * twiddleImag;
        const oddImag = real[odd] * twiddleImag + imag[odd] * twiddleReal;
        const evenReal = real[even], evenImag = imag[even];
        real[even] = evenReal + oddReal; imag[even] = evenImag + oddImag;
        real[odd] = evenReal - oddReal; imag[odd] = evenImag - oddImag;
        const nextReal = twiddleReal * stepReal - twiddleImag * stepImag;
        twiddleImag = twiddleReal * stepImag + twiddleImag * stepReal;
        twiddleReal = nextReal;
      }
    }
  }

  if (inverse) for (let index = 0; index < n; index++) { real[index] /= n; imag[index] /= n; }
  return { real, imag };
}

function fftBluestein(realInput, imagInput) {
  const n = realInput.length;
  let size = 1;
  while (size < 2 * n - 1) size *= 2;
  const aReal = new Float64Array(size), aImag = new Float64Array(size);
  const bReal = new Float64Array(size), bImag = new Float64Array(size);

  for (let index = 0; index < n; index++) {
    const phase = Math.PI * ((index * index) % (2 * n)) / n;
    const cosine = Math.cos(phase), sine = Math.sin(phase);
    aReal[index] = realInput[index] * cosine + imagInput[index] * sine;
    aImag[index] = imagInput[index] * cosine - realInput[index] * sine;
    bReal[index] = cosine; bImag[index] = sine;
    if (index > 0) { bReal[size - index] = cosine; bImag[size - index] = sine; }
  }

  fftRadix2(aReal, aImag);
  fftRadix2(bReal, bImag);
  for (let index = 0; index < size; index++) {
    const real = aReal[index] * bReal[index] - aImag[index] * bImag[index];
    const imag = aReal[index] * bImag[index] + aImag[index] * bReal[index];
    aReal[index] = real; aImag[index] = imag;
  }
  fftRadix2(aReal, aImag, true);

  const outReal = new Float64Array(n), outImag = new Float64Array(n);
  for (let index = 0; index < n; index++) {
    const phase = Math.PI * ((index * index) % (2 * n)) / n;
    const cosine = Math.cos(phase), sine = Math.sin(phase);
    outReal[index] = aReal[index] * cosine + aImag[index] * sine;
    outImag[index] = aImag[index] * cosine - aReal[index] * sine;
  }
  return { real: outReal, imag: outImag };
}

function transform(realInput, imagInput) {
  const real = Float64Array.from(realInput);
  const imag = Float64Array.from(imagInput);
  const n = real.length;
  return (n & (n - 1)) === 0 ? fftRadix2(real, imag) : fftBluestein(real, imag);
}

export function generateSignal(input) {
  const parameters = normalizeParameters(input);
  const { amplitude, fs, frequency, noise, noise_enabled, seed, sample_count } = parameters;
  const time = new Float64Array(sample_count);
  const signal = new Float64Array(sample_count);
  const random = seed === null ? Math.random : mulberry32(seed);
  const noiseStd = noise_enabled ? noise : 0;
  for (let index = 0; index < sample_count; index++) {
    const t = index / fs;
    time[index] = t;
    signal[index] = amplitude * Math.sin(2 * Math.PI * frequency * t) + (noiseStd ? noiseStd * gaussian(random) : 0);
  }
  if (!signal.every(Number.isFinite)) throw new Error('These settings exceed the browser’s numeric range.');
  return { time, signal, sample_count };
}

export function calculateSpectrum(signalInput, samplingFrequency) {
  const signal = Float64Array.from(signalInput);
  const fs = Number(samplingFrequency);
  if (signal.length < 2 || !signal.every(Number.isFinite)) throw new Error('Signal must contain at least 2 finite samples.');
  if (!Number.isFinite(fs) || fs <= 0) throw new Error('Sampling frequency must be finite and greater than 0.');
  const n = signal.length;
  const transformed = transform(signal, new Float64Array(n));
  const bins = Math.floor(n / 2) + 1;
  const frequencies = new Float64Array(bins), magnitude = new Float64Array(bins);
  for (let index = 0; index < bins; index++) {
    frequencies[index] = index * fs / n;
    let value = Math.hypot(transformed.real[index], transformed.imag[index]) / n;
    if (index !== 0 && !(n % 2 === 0 && index === n / 2)) value *= 2;
    magnitude[index] = value;
  }
  return { frequencies, magnitude };
}

export function analyzeSignal(input) {
  const parameters = normalizeParameters(input);
  const generated = generateSignal(parameters);
  const { frequencies, magnitude } = calculateSpectrum(generated.signal, parameters.fs);
  let peakIndex = 1;
  for (let index = 2; index < magnitude.length; index++) if (magnitude[index] > magnitude[peakIndex]) peakIndex = index;
  let sumSquares = 0;
  for (const sample of generated.signal) sumSquares += sample * sample;
  const rms = Math.sqrt(sumSquares / generated.signal.length);
  if (!Number.isFinite(rms)) throw new Error('These settings exceed the browser’s numeric range.');
  return {
    time: generated.time,
    signal: generated.signal,
    frequencies,
    magnitude,
    sample_count: generated.sample_count,
    duration: parameters.length,
    peak_frequency: frequencies[peakIndex],
    rms,
    parameters: {
      amplitude: parameters.amplitude,
      length: parameters.length,
      fs: parameters.fs,
      frequency: parameters.frequency,
      noise: parameters.noise_enabled ? parameters.noise : 0,
      noise_enabled: parameters.noise_enabled,
      seed: parameters.seed
    }
  };
}
