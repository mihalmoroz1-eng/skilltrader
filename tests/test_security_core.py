from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from security_core.scanner import MAX_FILE_BYTES, scan


class SecurityCoreTests(unittest.TestCase):
    def test_detects_hardcoded_secret(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "app.py").write_text('API_KEY = "not-a-real-secret-1234567890"\\n', encoding="utf-8")
            self.assertIn("ST-03", {item.rule_id for item in scan(root)})

    def test_ignores_placeholder_secret(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "app.py").write_text('API_KEY = "your-key-placeholder"\\n', encoding="utf-8")
            self.assertNotIn("ST-03", {item.rule_id for item in scan(root)})

    def test_ignores_common_placeholder_secret_values(self) -> None:
        placeholders = ("your-key-placeholder", "change-me-now-123456", "example-token-value", "test-secret-value")
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for index, value in enumerate(placeholders):
                (root / f"app_{index}.py").write_text(f'API_KEY = "{value}"\\n', encoding="utf-8")
            self.assertNotIn("ST-03", {item.rule_id for item in scan(root)})

    def test_detects_payment_and_xss_patterns(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "app.js").write_text(
                "const paid = req.body.paid;\\nnode.innerHTML = userInput;\\n",
                encoding="utf-8",
            )
            ids = {item.rule_id for item in scan(root)}
            self.assertIn("ST-05", ids)
            self.assertIn("ST-09", ids)

    def test_scans_env_and_native_mobile_sources_without_leaking_secret(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            secret = "env-secret-value-123456"
            (root / ".env").write_text(f"API_KEY={secret}\\n", encoding="utf-8")
            (root / "AndroidConfig.kt").write_text(
                'val password = "mobile-secret-value-12345"\\n',
                encoding="utf-8",
            )
            findings = scan(root)
            secret_findings = [item for item in findings if item.rule_id == "ST-03"]
            self.assertEqual({item.path for item in secret_findings}, {".env", "AndroidConfig.kt"})
            self.assertTrue(all(secret not in item.evidence for item in secret_findings))
            self.assertTrue(all("[REDACTED]" in item.evidence for item in secret_findings))

    def test_skips_dependency_directories(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            nested = root / "node_modules" / "pkg"
            nested.mkdir(parents=True)
            (nested / "index.js").write_text('API_KEY = "not-a-real-secret-1234567890"\\n', encoding="utf-8")
            self.assertEqual(scan(root), [])

    def test_skips_oversized_files(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "large.py").write_text(
                'API_KEY = "not-a-real-secret-1234567890"\\n' + ("#" * MAX_FILE_BYTES),
                encoding="utf-8",
            )
            self.assertEqual(scan(root), [])

    def test_does_not_follow_symlink_files_outside_scan_root(self) -> None:
        with tempfile.TemporaryDirectory() as directory, tempfile.TemporaryDirectory() as outside:
            root = Path(directory)
            external_file = Path(outside) / "external.py"
            external_file.write_text('API_KEY = "not-a-real-secret-1234567890"\\n', encoding="utf-8")
            link = root / "external.py"
            try:
                link.symlink_to(external_file)
            except (OSError, NotImplementedError):
                self.skipTest("Symlink creation is not permitted in this environment")
            self.assertEqual(scan(root), [])


if __name__ == "__main__":
    unittest.main()
