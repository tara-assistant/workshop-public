"""Generate a sine signal and display its time and frequency domains."""

from __future__ import annotations

import argparse
from pathlib import Path
from typing import Sequence

import matplotlib.pyplot as plt
import numpy as np


DEFAULT_AMPLITUDE = 1.0
DEFAULT_SAMPLING_FREQUENCY = 1_000.0
DEFAULT_LENGTH = 1.0
DEFAULT_SIGNAL_FREQUENCY = 5.0
DEFAULT_NOISE_STD = 0.0
MAX_SAMPLE_COUNT = 10_000_000


def validate_inputs(
    amplitude: float,
    sampling_frequency: float,
    length: float,
    signal_frequency: float,
    noise_std: float,
) -> None:
    """Validate signal parameters before allocating sample arrays."""
    values = {
        "amplitude": amplitude,
        "sampling frequency": sampling_frequency,
        "length": length,
        "signal frequency": signal_frequency,
        "noise standard deviation": noise_std,
    }
    for name, value in values.items():
        if not np.isfinite(value):
            raise ValueError(f"{name} must be finite")

    if amplitude <= 0:
        raise ValueError("amplitude must be greater than 0")
    if sampling_frequency <= 0:
        raise ValueError("sampling frequency must be greater than 0")
    if length <= 0:
        raise ValueError("length must be greater than 0")
    if signal_frequency <= 0:
        raise ValueError("signal frequency must be greater than 0")
    if signal_frequency >= sampling_frequency / 2.0:
        raise ValueError("signal frequency must be below the Nyquist frequency")
    if noise_std < 0:
        raise ValueError("noise standard deviation cannot be negative")

    sample_count = int(round(sampling_frequency * length))
    if sample_count < 2:
        raise ValueError("sampling frequency and length must produce at least 2 samples")
    if sample_count > MAX_SAMPLE_COUNT:
        raise ValueError(f"the requested signal is too large; use at most {MAX_SAMPLE_COUNT:,} samples")


def generate_signal(
    amplitude: float,
    sampling_frequency: float,
    length: float | None = None,
    signal_frequency: float = DEFAULT_SIGNAL_FREQUENCY,
    noise_std: float = DEFAULT_NOISE_STD,
    seed: int | None = None,
    *,
    time_span: float | None = None,
) -> tuple[np.ndarray, np.ndarray]:
    """Return evenly sampled time values and a sine signal with optional noise.

    ``time_span`` is retained as a keyword alias for callers of the first prototype.
    Noise is Gaussian with the requested standard deviation and is reproducible when
    ``seed`` is supplied.
    """
    if length is None:
        length = time_span
    elif time_span is not None and not np.isclose(length, time_span):
        raise ValueError("length and time_span cannot specify different durations")
    if length is None:
        raise ValueError("length is required")

    validate_inputs(
        amplitude,
        sampling_frequency,
        length,
        signal_frequency,
        noise_std,
    )

    sample_count = int(round(sampling_frequency * length))
    time = np.arange(sample_count, dtype=float) / sampling_frequency
    clean_signal = amplitude * np.sin(2.0 * np.pi * signal_frequency * time)
    if noise_std == 0:
        return time, clean_signal

    rng = np.random.default_rng(seed)
    return time, clean_signal + rng.normal(0.0, noise_std, size=sample_count)


def calculate_fft(
    signal: np.ndarray,
    sampling_frequency: float,
) -> tuple[np.ndarray, np.ndarray]:
    """Return one-sided FFT frequencies and amplitude magnitudes."""
    signal = np.asarray(signal, dtype=float)
    if signal.ndim != 1 or signal.size < 2:
        raise ValueError("signal must be a one-dimensional array with at least 2 samples")
    if not np.all(np.isfinite(signal)):
        raise ValueError("signal samples must be finite")
    if not np.isfinite(sampling_frequency) or sampling_frequency <= 0:
        raise ValueError("sampling frequency must be finite and greater than 0")

    sample_count = signal.size
    spectrum = np.fft.rfft(signal)
    frequencies = np.fft.rfftfreq(sample_count, d=1.0 / sampling_frequency)
    magnitude = np.abs(spectrum) / sample_count
    if sample_count % 2 == 0:
        magnitude[1:-1] *= 2.0
    else:
        magnitude[1:] *= 2.0
    return frequencies, magnitude


def plot_signal(
    time: np.ndarray,
    signal: np.ndarray,
    sampling_frequency: float,
    figure_title: str = "Signal analysis",
) -> plt.Figure:
    """Create a figure containing time-domain and one-sided FFT plots."""
    time = np.asarray(time, dtype=float)
    signal = np.asarray(signal, dtype=float)
    if time.ndim != 1 or signal.ndim != 1 or time.size != signal.size:
        raise ValueError("time and signal must be one-dimensional arrays of equal length")
    if time.size < 2:
        raise ValueError("time and signal must contain at least 2 samples")

    frequencies, magnitude = calculate_fft(signal, sampling_frequency)
    figure, axes = plt.subplots(2, 1, figsize=(11, 7), constrained_layout=True)
    figure.suptitle(figure_title)

    axes[0].plot(time, signal, linewidth=0.9)
    axes[0].set_title("Time domain")
    axes[0].set_xlabel("Time (s)")
    axes[0].set_ylabel("Amplitude")
    axes[0].grid(True, alpha=0.3)

    axes[1].plot(frequencies, magnitude, linewidth=0.9)
    axes[1].set_title("Frequency domain")
    axes[1].set_xlabel("Frequency (Hz)")
    axes[1].set_ylabel("Amplitude")
    axes[1].set_xlim(0, sampling_frequency / 2.0)
    axes[1].grid(True, alpha=0.3)

    return figure


def build_parser() -> argparse.ArgumentParser:
    """Build the command-line parser."""
    parser = argparse.ArgumentParser(
        description="Generate a sine signal and plot its time and frequency domains."
    )
    parser.add_argument(
        "--amplitude",
        type=float,
        default=DEFAULT_AMPLITUDE,
        help=f"sine amplitude (default: {DEFAULT_AMPLITUDE:g})",
    )
    parser.add_argument(
        "--length",
        "--time-span",
        dest="length",
        type=float,
        default=DEFAULT_LENGTH,
        help=f"signal duration in seconds (default: {DEFAULT_LENGTH:g})",
    )
    parser.add_argument(
        "--fs",
        "--sampling-freq",
        dest="sampling_frequency",
        type=float,
        default=DEFAULT_SAMPLING_FREQUENCY,
        help=f"sampling frequency in Hz (default: {DEFAULT_SAMPLING_FREQUENCY:g})",
    )
    parser.add_argument(
        "--signal-freq",
        type=float,
        default=DEFAULT_SIGNAL_FREQUENCY,
        help=f"sine frequency in Hz (default: {DEFAULT_SIGNAL_FREQUENCY:g})",
    )
    parser.add_argument(
        "--noise-std",
        "--noise-level",
        "--noise",
        dest="noise_std",
        type=float,
        default=DEFAULT_NOISE_STD,
        help=f"Gaussian noise standard deviation (default: {DEFAULT_NOISE_STD:g})",
    )
    parser.add_argument(
        "--seed",
        type=int,
        default=None,
        help="random seed for reproducible noise (default: random)",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=None,
        help="save the figure to this path",
    )
    parser.add_argument(
        "--no-show",
        action="store_true",
        help="save or build the figure without opening a plot window",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    """Parse arguments, generate the signal, and display or save its plots."""
    parser = build_parser()
    arguments = parser.parse_args(argv)
    try:
        time, signal = generate_signal(
            amplitude=arguments.amplitude,
            sampling_frequency=arguments.sampling_frequency,
            length=arguments.length,
            signal_frequency=arguments.signal_freq,
            noise_std=arguments.noise_std,
            seed=arguments.seed,
        )
        figure = plot_signal(
            time,
            signal,
            arguments.sampling_frequency,
            figure_title=(
                f"Sine: {arguments.signal_freq:g} Hz, "
                f"length={arguments.length:g} s, "
                f"noise σ={arguments.noise_std:g}"
            ),
        )
    except ValueError as error:
        parser.error(str(error))

    if arguments.output is not None:
        arguments.output.parent.mkdir(parents=True, exist_ok=True)
        figure.savefig(arguments.output, dpi=150, bbox_inches="tight")
    if not arguments.no_show:
        plt.show()
    plt.close(figure)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
