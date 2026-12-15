import hashlib
import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import download_model


class ModelDownloadTests(unittest.TestCase):
    def test_verified_cached_model_skips_network(self):
        payload = b"known-good-model"
        digest = hashlib.sha256(payload).hexdigest()
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "hand_landmarker.task"
            target.write_bytes(payload)
            with (
                patch.object(download_model, "TARGET", target),
                patch.object(download_model, "MINIMUM_BYTES", 1),
                patch.object(download_model, "EXPECTED_SHA256", digest),
                patch.object(download_model.urllib.request, "urlopen") as urlopen,
            ):
                self.assertEqual(download_model.main(), 0)
                urlopen.assert_not_called()

    def test_bad_download_is_rejected_without_replacing_existing_file(self):
        expected = b"expected-model"
        existing = b"previous-file"
        downloaded = b"corrupt-download"
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "hand_landmarker.task"
            target.write_bytes(existing)
            with (
                patch.object(download_model, "TARGET", target),
                patch.object(download_model, "MINIMUM_BYTES", 1),
                patch.object(download_model, "EXPECTED_SHA256", hashlib.sha256(expected).hexdigest()),
                patch.object(
                    download_model.urllib.request,
                    "urlopen",
                    return_value=io.BytesIO(downloaded),
                ),
            ):
                self.assertEqual(download_model.main(), 1)
            self.assertEqual(target.read_bytes(), existing)
            self.assertFalse(target.with_suffix(".task.download").exists())

    def test_verified_download_replaces_invalid_cached_file(self):
        payload = b"verified-new-model"
        digest = hashlib.sha256(payload).hexdigest()
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "hand_landmarker.task"
            target.write_bytes(b"old-invalid-model")
            with (
                patch.object(download_model, "TARGET", target),
                patch.object(download_model, "MINIMUM_BYTES", 1),
                patch.object(download_model, "EXPECTED_SHA256", digest),
                patch.object(
                    download_model.urllib.request,
                    "urlopen",
                    return_value=io.BytesIO(payload),
                ),
            ):
                self.assertEqual(download_model.main(), 0)
            self.assertEqual(target.read_bytes(), payload)
            self.assertFalse(target.with_suffix(".task.download").exists())


if __name__ == "__main__":
    unittest.main()
