from __future__ import annotations

import unittest

from unittest.mock import patch

from neural_core.hardware import build_hardware_profile


class HardwareProfileTests(unittest.TestCase):
    def test_16_gib_four_core_pc_uses_conservative_training_profile(self) -> None:
        profile = build_hardware_profile(
            logical_cpus=8,
            memory_mb=(16 * 1024, 10 * 1024),
        )
        self.assertEqual(profile.training_threads, 4)
        self.assertEqual(profile.batch_size, 1)
        self.assertEqual(profile.context_length, 256)
        self.assertEqual(profile.d_model, 128)
        self.assertEqual(profile.layers, 4)
        self.assertEqual(profile.heads, 4)

    def test_low_memory_profile_reduces_model_dimensions(self) -> None:
        profile = build_hardware_profile(
            logical_cpus=4,
            memory_mb=(6 * 1024, 3 * 1024),
        )
        self.assertEqual(profile.context_length, 128)
        self.assertEqual(profile.d_model, 96)
        self.assertEqual(profile.layers, 3)
        self.assertEqual(profile.training_threads, 3)

    def test_low_available_memory_reduces_model_further(self) -> None:
        profile = build_hardware_profile(
            logical_cpus=4,
            memory_mb=(16 * 1024, 1500),
        )
        self.assertEqual(profile.context_length, 128)
        self.assertEqual(profile.d_model, 96)
        self.assertEqual(profile.layers, 2)

    def test_unknown_memory_keeps_safe_defaults(self) -> None:
        with patch("neural_core.hardware.detect_memory_mb", return_value=None):
            profile = build_hardware_profile(logical_cpus=4)
        self.assertFalse(profile.memory_detected)
        self.assertEqual(profile.context_length, 256)
        self.assertEqual(profile.training_threads, 3)

    def test_invalid_cpu_count_is_rejected(self) -> None:
        with self.assertRaises(ValueError):
            build_hardware_profile(logical_cpus=0, memory_mb=(16 * 1024, 8 * 1024))


if __name__ == "__main__":
    unittest.main()
