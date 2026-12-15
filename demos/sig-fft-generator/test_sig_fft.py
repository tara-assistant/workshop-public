from __future__ import annotations

import http.client
import json
import threading
from http.server import ThreadingHTTPServer

import matplotlib
import numpy as np
import pytest

matplotlib.use("Agg")

from server import SignalHandler, analyze
from sig_fft import calculate_fft, generate_signal, main


def test_generate_signal_uses_length_and_is_clean_by_default() -> None:
    time, signal = generate_signal(
        amplitude=2.0,
        sampling_frequency=1_000.0,
        length=1.0,
        signal_frequency=12.0,
    )

    assert len(time) == 1_000
    assert time[0] == 0.0
    assert time[-1] == pytest.approx(0.999)
    assert np.max(np.abs(signal)) <= 2.0
    assert np.max(np.abs(signal)) > 1.99


def test_noise_is_reproducible_with_a_seed() -> None:
    arguments = {
        "amplitude": 1.0,
        "sampling_frequency": 500.0,
        "length": 1.0,
        "signal_frequency": 10.0,
        "noise_std": 0.25,
        "seed": 42,
    }

    _, first = generate_signal(**arguments)
    _, second = generate_signal(**arguments)

    assert np.array_equal(first, second)


def test_fft_peak_matches_the_sine_frequency() -> None:
    _, signal = generate_signal(
        amplitude=3.0,
        sampling_frequency=1_000.0,
        length=1.0,
        signal_frequency=25.0,
    )

    frequencies, magnitude = calculate_fft(signal, 1_000.0)

    peak_index = int(np.argmax(magnitude[1:])) + 1
    assert frequencies[peak_index] == pytest.approx(25.0)
    assert magnitude[peak_index] == pytest.approx(3.0)


def test_api_calls_shared_python_analysis() -> None:
    result = analyze(
        {
            "amplitude": 2,
            "length": 1,
            "fs": 1000,
            "frequency": 20,
            "noise": 0.1,
            "noise_enabled": False,
            "seed": 7,
        }
    )

    assert result["sample_count"] == 1_000
    assert result["parameters"]["noise"] == 0.0
    assert result["peak_frequency"] == pytest.approx(20.0)
    assert len(result["time"]) == len(result["signal"]) == 1_000


def test_cli_aliases_can_save_without_showing(tmp_path) -> None:
    output = tmp_path / "nested" / "fft.png"

    result = main(
        [
            "--amplitude",
            "2",
            "--time-span",
            "0.5",
            "--sampling-freq",
            "1000",
            "--signal-freq",
            "20",
            "--noise",
            "0.1",
            "--seed",
            "3",
            "--output",
            str(output),
            "--no-show",
        ]
    )

    assert result == 0
    assert output.exists()
    assert output.stat().st_size > 0


@pytest.mark.parametrize(
    "overrides",
    [
        {"length": 0.0},
        {"sampling_frequency": float("nan")},
        {"signal_frequency": 500.0},
        {"noise_std": -0.1},
    ],
)
def test_invalid_inputs_are_rejected(overrides) -> None:
    arguments = {
        "amplitude": 1.0,
        "sampling_frequency": 1_000.0,
        "length": 1.0,
        "signal_frequency": 5.0,
        "noise_std": 0.0,
    }
    arguments.update(overrides)

    with pytest.raises(ValueError):
        generate_signal(**arguments)


def test_local_server_rejects_cross_origin_and_rebinding() -> None:
    server = ThreadingHTTPServer(('127.0.0.1', 0), SignalHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    port = server.server_address[1]
    host = f'127.0.0.1:{port}'
    body = json.dumps({'amplitude': 1, 'length': 1, 'fs': 1000, 'frequency': 12, 'noise': 0})

    def send(headers: dict[str, str]) -> int:
        connection = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
        connection.request('POST', '/api/analyze', body, headers)
        response = connection.getresponse()
        response.read()
        connection.close()
        return response.status

    try:
        assert send({'Host': host, 'Origin': f'http://{host}', 'Content-Type': 'application/json'}) == 200
        assert send({'Host': host, 'Origin': 'https://example.com', 'Content-Type': 'application/json'}) == 403
        assert send({'Host': f'attacker.example:{port}', 'Content-Type': 'application/json'}) == 403
        assert send({'Host': host, 'Content-Type': 'text/plain'}) == 415
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)
