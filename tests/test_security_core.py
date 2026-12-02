from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from security_core.scanner import scan

class SecurityCoreTests(unittest.TestCase):
    def test_detects_hardcoded_secret(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            key_name = "API" + "_KEY"
            fake_value = "not-a-real-secret-1234567890"
            (root / "app.py").write_text(f'{key_name} = "{fake_value}"\n', encoding="utf-8")
            self.assertIn("ST-03", {item.rule_id for item in scan(root)})

    def test_ignores_placeholder_secret(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "app.py").write_text('API_KEY = "your-key-placeholder"\n', encoding="utf-8")
            self.assertNotIn("ST-03", {item.rule_id for item in scan(root)})

    def test_ignores_common_placeholder_secret_values(self) -> None:
        placeholders = ("your-key-placeholder", "change-me-now-123456", "example-token-value", "test-secret-value")
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for index, value in enumerate(placeholders):
                (root / f"app_{index}.py").write_text(f'API_KEY = "{value}"\n', encoding="utf-8")
            self.assertNotIn("ST-03", {item.rule_id for item in scan(root)})

    def test_detects_payment_and_xss_patterns(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "app.js").write_text("const paid = req.body.paid;\nnode.innerHTML = userInput;\n", encoding="utf-8")
            ids = {item.rule_id for item in scan(root)}
            self.assertIn("ST-05", ids)
            self.assertIn("ST-09", ids)

    def test_skips_dependency_directories(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            nested = root / "node_modules" / "pkg"
            nested.mkdir(parents=True)
            key_name = "API" + "_KEY"
            fake_value = "not-a-real-secret-1234567890"
            (nested / "index.js").write_text(f'{key_name} = "{fake_value}"\n', encoding="utf-8")
            self.assertEqual(scan(root), [])

if __name__ == "__main__":
    unittest.main()
