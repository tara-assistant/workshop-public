import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeSignal, calculateSpectrum } from './fft-core.mjs';

function directSpectrum(signal, fs) {
  const n = signal.length, bins = Math.floor(n / 2) + 1;
  const frequencies = [], magnitude = [];
  for (let k = 0; k < bins; k++) {
    let real = 0, imag = 0;
    for (let sample = 0; sample < n; sample++) {
      const phase = 2 * Math.PI * k * sample / n;
      real += signal[sample] * Math.cos(phase);
      imag -= signal[sample] * Math.sin(phase);
    }
    let value = Math.hypot(real, imag) / n;
    if (k !== 0 && !(n % 2 === 0 && k === n / 2)) value *= 2;
    frequencies.push(k * fs / n); magnitude.push(value);
  }
  return { frequencies, magnitude };
}

const base = { amplitude: 1, length: 1, fs: 1000, frequency: 12, noise: 0, noise_enabled: false, seed: '' };

test('browser FFT preserves the generator defaults, exact peak and one-sided amplitude', () => {
  const result = analyzeSignal(base);
  assert.equal(result.sample_count, 1000);
  assert.equal(result.peak_frequency, 12);
  assert.ok(Math.abs(result.magnitude[12] - 1) < 1e-10);
  assert.ok(Math.abs(result.rms - Math.SQRT1_2) < 1e-10);
  assert.equal(result.frequencies.length, 501);
});

test('radix-2 and Bluestein spectra agree with a direct DFT on odd and composite lengths', () => {
  for (const n of [3, 5, 8, 10, 17, 25, 31]) {
    const signal = Float64Array.from({ length: n }, (_, i) => Math.sin(i * 0.73) + 0.2 * Math.cos(i * 0.19));
    const actual = calculateSpectrum(signal, 123);
    const expected = directSpectrum(signal, 123);
    assert.equal(actual.magnitude.length, expected.magnitude.length);
    for (let k = 0; k < expected.magnitude.length; k++) {
      assert.ok(Math.abs(actual.frequencies[k] - expected.frequencies[k]) < 1e-12, `frequency mismatch n=${n} k=${k}`);
      assert.ok(Math.abs(actual.magnitude[k] - expected.magnitude[k]) < 1e-10, `magnitude mismatch n=${n} k=${k}: ${actual.magnitude[k]} vs ${expected.magnitude[k]}`);
    }
  }
});

test('odd sample count keeps the one-sided amplitude normalization', () => {
  const result = analyzeSignal({ ...base, fs: 1001, length: 1, frequency: 123, amplitude: 2.5 });
  assert.equal(result.sample_count, 1001);
  assert.equal(result.peak_frequency, 123);
  assert.ok(Math.abs(result.magnitude[123] - 2.5) < 1e-9);
});

test('seeded Gaussian noise is repeatable and the result reports effective parameters', () => {
  const input = { ...base, fs: 2048, frequency: 31, noise_enabled: true, noise: 0.25, seed: '42' };
  const first = analyzeSignal(input), second = analyzeSignal(input), other = analyzeSignal({ ...input, seed: '43' });
  assert.deepEqual(first.signal, second.signal);
  assert.notDeepEqual(first.signal, other.signal);
  assert.equal(first.parameters.noise, 0.25);
  assert.equal(first.parameters.seed, 42);
});

test('invalid values, Nyquist violations, tiny records and oversized records fail before allocation', () => {
  for (const input of [
    { ...base, amplitude: 0 },
    { ...base, fs: 0 },
    { ...base, frequency: 500 },
    { ...base, noise: -1 },
    { ...base, noise_enabled: 'yes' },
    { ...base, fs: 1, length: 1 },
    { ...base, fs: 65537, length: 1 },
    { ...base, seed: '1.5' }
  ]) assert.throws(() => analyzeSignal(input));
});

test('maximum supported power-of-two record returns finite, correctly sized output', () => {
  const result = analyzeSignal({ ...base, fs: 65_536, frequency: 1024 });
  assert.equal(result.sample_count, 65_536);
  assert.equal(result.magnitude.length, 32_769);
  assert.equal(result.peak_frequency, 1024);
  assert.ok(result.magnitude.every(Number.isFinite));
});
