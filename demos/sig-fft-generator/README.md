# Signal FFT generator

A standalone browser-based signal generator and FFT viewer. Serve this directory as static files and open `index.html`; no API server or backend is required. Signal data stays in the browser.

The page generates a sine wave, optionally adds Gaussian noise, and displays the time-domain signal, one-sided amplitude spectrum, peak frequency and RMS. An integer seed makes noisy runs reproducible. The browser implementation supports up to 65,536 samples.

The numerical core is `fft-core.mjs`. Run its tests with `node --test test_fft_core.mjs`. The original Python command-line implementation remains available: it requires Python 3.12, NumPy and Matplotlib; run `python sig_fft.py --help` for options and `python -m unittest test_sig_fft.py` for its numerical checks. `server.py` serves the static page locally and exposes the Python API for legacy callers, but the page does not depend on it.
