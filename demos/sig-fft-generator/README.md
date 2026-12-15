# Signal FFT generator

A local Python signal generator and FFT viewer. This source is not a standalone static website: the browser frontend calls a local Python API.

Requires Python 3.12, NumPy and Matplotlib. From this directory run `python server.py` and open `http://127.0.0.1:8765/`. The server binds to loopback by default; do not expose it to an untrusted network. Run `python sig_fft.py --help` for the command-line interface. `test_sig_fft.py` contains the numerical checks.

The generator supports amplitude, duration, sample frequency, signal frequency, optional Gaussian noise and an optional seed. It displays the signal, one-sided amplitude spectrum, peak frequency and RMS.
