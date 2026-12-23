import importlib.util
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch
from http.server import ThreadingHTTPServer
from urllib.request import Request, urlopen
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
import friends_chat
spec = importlib.util.spec_from_file_location("astra_chat_service_test", ROOT / "chat-service" / "app.py")
relay = importlib.util.module_from_spec(spec)
spec.loader.exec_module(relay)


class ChatRelayTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        relay.DB_PATH = Path(self.temp.name) / "chat-test.sqlite3"
        self.http = ThreadingHTTPServer(("127.0.0.1", 0), relay.Handler)
        self.thread = threading.Thread(target=self.http.serve_forever, daemon=True)
        self.thread.start()
        self.url = f"http://127.0.0.1:{self.http.server_port}"

    def tearDown(self):
        self.http.shutdown()
        self.http.server_close()
        self.thread.join(timeout=2)
        self.temp.cleanup()

    def test_two_profiles_exchange_messages(self):
        alice = {"uuid": "11111111111141118111111111111111", "name": "PurpleCat1k"}
        bob = {"uuid": "22222222222242228222222222222222", "name": "NightFox"}
        active = {"user": alice}
        response = type("R", (), {"status_code": 200, "json": lambda self: {"id": bob["uuid"], "name": bob["name"]}, "raise_for_status": lambda self: None})()
        with patch.object(friends_chat, "_active", side_effect=lambda: active["user"]), \
             patch.object(friends_chat, "CHAT_RELAY", self.url), \
             patch.object(friends_chat.requests, "get", return_value=response):
            friends_chat.add_contact(bob["name"])
            friends_chat.send_message(bob["uuid"], "Hello from Alice")
            active["user"] = bob
            self.assertEqual(friends_chat.contacts()[0]["uuid"], alice["uuid"])
            self.assertEqual(friends_chat.thread(alice["uuid"])[0]["body"], "Hello from Alice")
            friends_chat.send_message(alice["uuid"], "Reply from Bob")
            active["user"] = alice
            self.assertEqual([m["body"] for m in friends_chat.thread(bob["uuid"])], ["Hello from Alice", "Reply from Bob"])

    def test_web_client_preflight_and_profile_lookup(self):
        request = Request(self.url + "/v1/contacts", method="OPTIONS", headers={
            "Origin": "https://astralauncher.com",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
        })
        with urlopen(request, timeout=3) as response:
            self.assertEqual(response.status, 204)
            self.assertEqual(response.headers.get("Access-Control-Allow-Origin"), "https://astralauncher.com")

        class FakeProfileResponse:
            def __enter__(self): return self
            def __exit__(self, *args): return False
            def read(self, _limit): return b'{"id":"11111111111141118111111111111111","name":"PurpleCat1k"}'

        with patch.object(relay.urllib.request, "urlopen", return_value=FakeProfileResponse()):
            request = Request(self.url + "/v1/profile?name=PurpleCat1k", headers={"Origin": "https://astralauncher.com"})
            with urlopen(request, timeout=3) as response:
                self.assertEqual(response.headers.get("Access-Control-Allow-Origin"), "https://astralauncher.com")
                self.assertEqual(response.read(), b'{"uuid": "11111111111141118111111111111111", "name": "PurpleCat1k"}')


if __name__ == "__main__":
    unittest.main()
