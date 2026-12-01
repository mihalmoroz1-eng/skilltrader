from __future__ import annotations

import asyncio
import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from neural_core.ollama_provider import (
    OllamaAgentWorker,
    OllamaClient,
    OllamaError,
    OllamaSettings,
    build_ollama_supervisor,
)


class _Handler(BaseHTTPRequestHandler):
    response_body = b'{"message":{"content":"Local model answer"}}'
    received_payload: dict | None = None

    def do_POST(self) -> None:
        length = int(self.headers.get("Content-Length", "0"))
        type(self).received_payload = json.loads(self.rfile.read(length))
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(type(self).response_body)

    def log_message(self, format: str, *args: object) -> None:
        return


class OllamaProviderTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base_url = f"http://127.0.0.1:{cls.server.server_port}"

    @classmethod
    def tearDownClass(cls) -> None:
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=2)

    def setUp(self) -> None:
        _Handler.response_body = b'{"message":{"content":"Local model answer"}}'
        _Handler.received_payload = None
        self.client = OllamaClient(OllamaSettings(model="qwen2.5:3b", base_url=self.base_url))

    def test_chat_posts_non_streaming_request(self) -> None:
        answer = self.client.chat(system="You are a test agent.", prompt="Analyze this.")
        self.assertEqual(answer, "Local model answer")
        self.assertEqual(_Handler.received_payload["model"], "qwen2.5:3b")
        self.assertFalse(_Handler.received_payload["stream"])
        self.assertEqual(_Handler.received_payload["messages"][1]["content"], "Analyze this.")

    def test_worker_uses_expected_role_prompt_and_returns_report(self) -> None:
        worker = OllamaAgentWorker("bull", self.client)
        report = asyncio.run(worker.run("Review architecture", {"source": "fixture"}))
        self.assertEqual(report.agent_id, "bull")
        self.assertEqual(report.status, "complete")
        self.assertIn("Local model answer", report.summary)
        self.assertIn("UNTRUSTED CONTEXT", _Handler.received_payload["messages"][1]["content"])

    def test_worker_rejects_unknown_role(self) -> None:
        with self.assertRaises(ValueError):
            OllamaAgentWorker("executor", self.client)

    def test_supervisor_factory_uses_local_model_configuration(self) -> None:
        supervisor = build_ollama_supervisor("qwen2.5:3b", base_url=self.base_url)
        self.assertIsNotNone(supervisor)

    def test_provider_rejects_non_loopback_endpoint(self) -> None:
        with self.assertRaises(ValueError):
            OllamaSettings(model="qwen2.5:3b", base_url="http://example.com:11434")

    def test_provider_rejects_invalid_model_identifier(self) -> None:
        with self.assertRaises(ValueError):
            OllamaSettings(model="../outside")

    def test_invalid_provider_json_is_rejected(self) -> None:
        _Handler.response_body = b"not-json"
        with self.assertRaises(OllamaError):
            self.client.chat(system="System", prompt="Prompt")

    def test_missing_assistant_content_is_rejected(self) -> None:
        _Handler.response_body = b'{"message":{"role":"assistant","content":""}}'
        with self.assertRaises(OllamaError):
            self.client.chat(system="System", prompt="Prompt")

    def test_prompt_limit_is_enforced(self) -> None:
        with self.assertRaises(ValueError):
            self.client.chat(system="System", prompt="x" * 24_001)


if __name__ == "__main__":
    unittest.main()
