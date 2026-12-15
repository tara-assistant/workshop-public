"""Serve the signal generator to the browser frontend over a local HTTP API."""

from __future__ import annotations

import argparse
import json
import math
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from sig_fft import calculate_fft, generate_signal


PROJECT_DIR = Path(__file__).resolve().parent
INDEX_FILE = PROJECT_DIR / "index.html"
MAX_RENDER_SAMPLES = 65_536


def _number(payload: dict[str, Any], name: str) -> float:
    value = payload.get(name)
    if isinstance(value, bool) or value is None:
        raise ValueError(f"{name} must be a number")
    try:
        return float(value)
    except (TypeError, ValueError) as error:
        raise ValueError(f"{name} must be a number") from error


def analyze(payload: dict[str, Any]) -> dict[str, Any]:
    """Generate one analysis response by calling the shared Python functions."""
    amplitude = _number(payload, "amplitude")
    length = _number(payload, "length")
    sampling_frequency = _number(payload, "fs")
    signal_frequency = _number(payload, "frequency")
    noise = _number(payload, "noise")
    noise_enabled = payload.get("noise_enabled", False)
    if not isinstance(noise_enabled, bool):
        raise ValueError("noise_enabled must be a boolean")
    seed_value = payload.get("seed")

    if seed_value in (None, ""):
        seed = None
    else:
        try:
            seed = int(seed_value)
        except (TypeError, ValueError, OverflowError) as error:
            raise ValueError("seed must be an integer") from error

    sample_product = sampling_frequency * length
    if not math.isfinite(sample_product):
        raise ValueError("fs and length must produce a finite sample count")
    sample_count = round(sample_product)
    if sample_count > MAX_RENDER_SAMPLES:
        raise ValueError(f"the renderer supports at most {MAX_RENDER_SAMPLES:,} samples")

    time, signal = generate_signal(
        amplitude=amplitude,
        sampling_frequency=sampling_frequency,
        length=length,
        signal_frequency=signal_frequency,
        noise_std=noise if noise_enabled else 0.0,
        seed=seed,
    )
    frequencies, magnitude = calculate_fft(signal, sampling_frequency)
    peak_index = int(magnitude[1:].argmax()) + 1
    return {
        "time": time.tolist(),
        "signal": signal.tolist(),
        "frequencies": frequencies.tolist(),
        "magnitude": magnitude.tolist(),
        "sample_count": int(signal.size),
        "duration": float(length),
        "peak_frequency": float(frequencies[peak_index]),
        "rms": float((signal @ signal / signal.size) ** 0.5),
        "parameters": {
            "amplitude": amplitude,
            "length": length,
            "fs": sampling_frequency,
            "frequency": signal_frequency,
            "noise": noise if noise_enabled else 0.0,
            "noise_enabled": noise_enabled,
            "seed": seed,
        },
    }


class SignalHandler(BaseHTTPRequestHandler):
    """Handle the static frontend and the signal-analysis endpoint."""

    server_version = "SignalFFT/1.0"

    def _send(self, status: int, content_type: str, body: bytes) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _json(self, status: int, value: dict[str, Any]) -> None:
        body = json.dumps(value, separators=(",", ":")).encode("utf-8")
        self._send(status, "application/json; charset=utf-8", body)

    def _local_host(self) -> bool:
        """Reject DNS rebinding and requests addressed to another service."""
        host = self.headers.get("Host", "")
        try:
            parsed = urlsplit("http://" + host)
            return (parsed.hostname in {"127.0.0.1", "localhost"}
                    and (parsed.port or 80) == self.server.server_address[1]
                    and not parsed.username and not parsed.password
                    and not parsed.path and not parsed.query and not parsed.fragment)
        except ValueError:
            return False

    def do_OPTIONS(self) -> None:
        self._send(405, "text/plain; charset=utf-8", b"")

    def do_GET(self) -> None:
        if not self._local_host():
            self._json(403, {"error": "local host required"})
            return
        if self.path in ("/", "/index.html"):
            try:
                self._send(200, "text/html; charset=utf-8", INDEX_FILE.read_bytes())
            except OSError:
                self._json(500, {"error": "index.html is not available"})
            return
        if self.path == "/api/health":
            self._json(200, {"ok": True, "service": "sig_fft"})
            return
        self._json(404, {"error": "not found"})

    def do_POST(self) -> None:
        if not self._local_host():
            self._json(403, {"error": "local host required"})
            return
        origin = self.headers.get("Origin")
        if origin is not None and origin != "http://" + self.headers["Host"]:
            self._json(403, {"error": "cross-origin requests are not allowed"})
            return
        if self.headers.get_content_type() != "application/json":
            self._json(415, {"error": "application/json required"})
            return
        if self.path != "/api/analyze":
            self._json(404, {"error": "not found"})
            return

        try:
            content_length = int(self.headers.get("Content-Length", "0"))
            if content_length <= 0 or content_length > 16_384:
                raise ValueError("request body is missing or too large")
            payload = json.loads(self.rfile.read(content_length))
            if not isinstance(payload, dict):
                raise ValueError("request body must be a JSON object")
            self._json(200, analyze(payload))
        except (ValueError, json.JSONDecodeError) as error:
            self._json(400, {"error": str(error)})

    def log_message(self, format: str, *args: object) -> None:
        print(f"[server] {self.address_string()} - {format % args}")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Serve the Signal FFT frontend and local API.")
    parser.add_argument("--host", choices=["127.0.0.1"], default="127.0.0.1", help="loopback bind address")
    parser.add_argument("--port", type=int, default=8765, help="HTTP port (default: 8765)")
    return parser


def main() -> None:
    arguments = build_parser().parse_args()
    server = ThreadingHTTPServer((arguments.host, arguments.port), SignalHandler)
    print(f"Signal FFT renderer running at http://{arguments.host}:{arguments.port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping server")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
