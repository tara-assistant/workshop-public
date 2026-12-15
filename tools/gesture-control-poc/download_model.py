"""Download Google's Hand Landmarker task bundle over HTTPS."""

from __future__ import annotations

import hashlib
import shutil
import sys
import urllib.request
from pathlib import Path

URL = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task"
TARGET = Path(__file__).resolve().parent / "models" / "hand_landmarker.task"
MINIMUM_BYTES = 1_000_000
EXPECTED_SHA256 = "fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1"
CHUNK_BYTES = 1024 * 1024


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        while chunk := source.read(CHUNK_BYTES):
            digest.update(chunk)
    return digest.hexdigest()


def main() -> int:
    TARGET.parent.mkdir(parents=True, exist_ok=True)
    if TARGET.is_file() and TARGET.stat().st_size >= MINIMUM_BYTES:
        actual_hash = sha256_file(TARGET)
        if actual_hash == EXPECTED_SHA256:
            print(f"Model verified: {TARGET} ({TARGET.stat().st_size:,} bytes; SHA-256 {actual_hash})")
            return 0
        print("Existing model SHA-256 does not match the pinned model; downloading a verified copy.", file=sys.stderr)

    temporary = TARGET.with_suffix(".task.download")
    request = urllib.request.Request(URL, headers={"User-Agent": "GestureControlPOC/0.1"})
    try:
        with urllib.request.urlopen(request, timeout=60) as response, temporary.open("wb") as output:
            shutil.copyfileobj(response, output)
        size = temporary.stat().st_size
        if size < MINIMUM_BYTES:
            raise RuntimeError(f"Downloaded file is too small ({size:,} bytes); refusing to use it")
        actual_hash = sha256_file(temporary)
        if actual_hash != EXPECTED_SHA256:
            raise RuntimeError(
                f"Downloaded model SHA-256 mismatch: expected {EXPECTED_SHA256}, got {actual_hash}"
            )
        temporary.replace(TARGET)
        print(f"Downloaded and verified model: {TARGET} ({size:,} bytes; SHA-256 {actual_hash})")
        return 0
    except Exception as exc:
        temporary.unlink(missing_ok=True)
        print(f"Model download failed: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
