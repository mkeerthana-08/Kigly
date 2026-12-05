from __future__ import annotations

import json
import os
import platform
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

AGENT_SRC = Path(__file__).resolve().parent.parent / "src"
REPO_ROOT = Path(__file__).resolve().parents[3]
if str(AGENT_SRC) not in sys.path:
    sys.path.insert(0, str(AGENT_SRC))

from kigly_agent.agent import KiglyBackgroundAgent
from kigly_agent.api_client import KiglyAgentApiClient
from kigly_agent.config import AgentConfig
from kigly_agent.credentials import (
    DeviceCredentials,
    InMemoryCredentialStore,
    WindowsDpapiCredentialStore,
)
from kigly_agent.local_store import LocalInboxStore
from kigly_agent.notifier import NotificationPolicy, RecordingNotifier, format_notification


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _http_json(
    url: str,
    method: str = "GET",
    body: dict | None = None,
    token: str | None = None,
) -> tuple[int, dict]:
    headers: dict[str, str] = {}
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode("utf-8")
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(req, timeout=5.0) as resp:
        return resp.status, json.loads(resp.read().decode("utf-8"))


class WindowsAgentUnitTests(unittest.TestCase):
    @unittest.skipUnless(platform.system() == "Windows", "Windows DPAPI test")
    def test_dpapi_credentials_encrypts_on_disk_and_roundtrips(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            cred_path = Path(td) / "credentials.dpapi"
            store = WindowsDpapiCredentialStore(cred_path)
            creds = DeviceCredentials(
                user_id="u-1",
                device_id="d-1",
                device_name="Test Laptop",
                access_token="secret-access-token-xyz",
                refresh_token="secret-refresh-token-xyz",
            )
            store.save(creds)
            raw_disk = cred_path.read_text(encoding="utf-8")
            self.assertNotIn("secret-access-token-xyz", raw_disk)
            self.assertNotIn("secret-refresh-token-xyz", raw_disk)

            loaded = store.load()
            self.assertEqual(loaded, creds)

            store.clear()
            self.assertIsNone(store.load())

    def test_notification_policy_quiet_hours_and_preview(self) -> None:
        policy = NotificationPolicy(
            enabled=True,
            show_preview=False,
            quiet_hours_enabled=True,
            quiet_start="22:00",
            quiet_end="07:00",
            timezone_name="UTC",
        )
        # 23:30 UTC is inside overnight quiet hours
        self.assertFalse(policy.should_notify(now_utc=datetime(2026, 12, 5, 23, 30, tzinfo=timezone.utc)))
        # 12:00 UTC is outside quiet hours
        self.assertTrue(policy.should_notify(now_utc=datetime(2026, 12, 5, 12, 0, tzinfo=timezone.utc)))
        # Paused suppresses notifications
        self.assertFalse(policy.should_notify(paused=True, now_utc=datetime(2026, 12, 5, 12, 0, tzinfo=timezone.utc)))

        title, body = format_notification({"messageType": "text", "textContent": "Private secret"}, show_preview=False)
        self.assertEqual(title, "KIGLY")
        self.assertEqual(body, "You have a new message.")

    def test_sqlite_inbox_deduplicates_and_sanitizes_attachments(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            inbox = LocalInboxStore(Path(td) / "inbox.sqlite3", Path(td) / "downloads")
            msg = {
                "id": "m-1",
                "conversationId": "c-1",
                "senderUserId": "u-1",
                "clientMessageId": "cm-1",
                "seq": 1,
                "messageType": "text",
                "textContent": "Hello",
                "createdAt": "2026-12-05T00:00:00Z",
            }
            self.assertTrue(inbox.save_incoming_message(msg))
            self.assertFalse(inbox.save_incoming_message(msg))
            self.assertEqual(len(inbox.list_recent_messages()), 1)

            saved = inbox.save_attachment_bytes("att-1", "../../evil/pic.png", b"pngbytes")
            self.assertEqual(saved.parent, (Path(td) / "downloads").resolve())
            self.assertEqual(saved.read_bytes(), b"pngbytes")


class WindowsAgentLiveApiE2ETest(unittest.TestCase):
    def test_milestone_1_live_pairing_offline_sync_ws_image_and_revocation(self) -> None:
        port = _free_port()
        with tempfile.TemporaryDirectory() as td:
            td_path = Path(td)
            api_env = dict(os.environ)
            api_env["NODE_ENV"] = "test"
            api_env["API_HOST"] = "127.0.0.1"
            api_env["API_PORT"] = str(port)
            api_env["KIGLY_DATA_FILE"] = str(td_path / "api-db.json")
            api_env["KIGLY_BLOB_DIR"] = str(td_path / "api-blobs")

            proc = subprocess.Popen(
                ["node", "apps/api/src/server.ts"],
                cwd=str(REPO_ROOT),
                env=api_env,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
            )
            base_url = f"http://127.0.0.1:{port}"
            try:
                # Wait for API ready
                for _ in range(40):
                    if proc.poll() is not None:
                        err_out = proc.stderr.read() if proc.stderr else ""
                        self.fail(f"Node API exited early ({proc.returncode}): {err_out}")
                    try:
                        status, health = _http_json(f"{base_url}/health/ready")
                        if status == 200 and health.get("status") == "ready":
                            break
                    except OSError:
                        time.sleep(0.1)
                else:
                    self.fail("Node API server failed to start")

                # 1. Owner registers, verifies, and logs in
                _, reg = _http_json(
                    f"{base_url}/api/auth/register",
                    "POST",
                    {
                        "displayName": "WinOwner",
                        "email": "winowner@example.com",
                        "password": "win-agent-test-password-1",
                    },
                )
                _http_json(
                    f"{base_url}/api/auth/verify-email",
                    "POST",
                    {"token": reg["devVerificationToken"]},
                )
                _, login = _http_json(
                    f"{base_url}/api/auth/login",
                    "POST",
                    {"email": "winowner@example.com", "password": "win-agent-test-password-1"},
                )
                owner_token = login["accessToken"]

                # 2. Create pairing code and pair Python Windows agent
                _, pairing = _http_json(f"{base_url}/api/pairing/create", "POST", {}, owner_token)
                cfg = AgentConfig(api_base_url=base_url, data_dir=str(td_path / "agent"))
                api_client = KiglyAgentApiClient(base_url)
                cred_store = InMemoryCredentialStore()
                inbox = LocalInboxStore(cfg.db_file, cfg.downloads_dir)
                notifier = RecordingNotifier()
                agent = KiglyBackgroundAgent(cfg, api_client, cred_store, inbox, notifier)

                pair_result: dict[str, object] = {}

                def run_pair() -> None:
                    pair_result["creds"] = agent.pair_with_code(
                        code=pairing["pairingCode"],
                        device_name="Win11 Test Laptop",
                        timeout_seconds=10.0,
                        poll_interval=0.1,
                    )

                pair_thread = threading.Thread(target=run_pair, daemon=True)
                pair_thread.start()

                # Wait for redeem -> pending approval, then owner approves
                pending_id = None
                for _ in range(30):
                    _, pend = _http_json(f"{base_url}/api/pairing/pending", "GET", token=owner_token)
                    approvals = [p for p in pend["pending"] if p["status"] == "pending_approval"]
                    if approvals:
                        pending_id = approvals[0]["id"]
                        break
                    time.sleep(0.1)
                self.assertIsNotNone(pending_id)
                _http_json(
                    f"{base_url}/api/pairing/approve",
                    "POST",
                    {"pairingSessionId": pending_id},
                    owner_token,
                )
                pair_thread.join(timeout=5.0)
                creds = cred_store.load()
                self.assertIsNotNone(creds)

                # 3. Offline catch-up: Owner sends text while agent is disconnected
                _, conv = _http_json(f"{base_url}/api/conversations", "POST", {}, owner_token)
                conv_id = conv["conversation"]["id"]
                _http_json(
                    f"{base_url}/api/messages",
                    "POST",
                    {
                        "conversationId": conv_id,
                        "clientMessageId": "win-offline-1",
                        "textContent": "Offline hello to Windows!",
                    },
                    owner_token,
                )
                synced = agent.sync_pending_once()
                self.assertEqual(synced, 1)
                self.assertEqual(len(notifier.events), 1)
                self.assertEqual(notifier.events[0][1], "Offline hello to Windows!")

                # 4. Live WebSocket receiving (no browser window open): text + private PNG image + revocation
                ws_thread = threading.Thread(
                    target=lambda: agent.run_once_connected(duration_seconds=5.0),
                    daemon=True,
                )
                ws_thread.start()
                for _ in range(30):
                    if agent.status == "connected":
                        break
                    time.sleep(0.05)
                self.assertEqual(agent.status, "connected")

                # Send live text message
                _http_json(
                    f"{base_url}/api/messages",
                    "POST",
                    {
                        "conversationId": conv_id,
                        "clientMessageId": "win-live-1",
                        "textContent": "Live while UI closed!",
                    },
                    owner_token,
                )

                # Send live PNG image attachment
                png_bytes = bytes([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00])
                _, up_auth = _http_json(
                    f"{base_url}/api/attachments/upload-authorisation",
                    "POST",
                    {
                        "conversationId": conv_id,
                        "fileName": "heart.png",
                        "mimeType": "image/png",
                        "fileSize": len(png_bytes),
                    },
                    owner_token,
                )
                put_req = urllib.request.Request(
                    f"{base_url}{up_auth['uploadUrl']}",
                    data=png_bytes,
                    headers={"Content-Type": "image/png"},
                    method="PUT",
                )
                opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
                with opener.open(put_req, timeout=5.0) as put_resp:
                    self.assertEqual(put_resp.status, 200)

                _http_json(
                    f"{base_url}/api/attachments/complete",
                    "POST",
                    {
                        "attachmentId": up_auth["attachmentId"],
                        "clientMessageId": "win-live-img-1",
                        "caption": "Heart photo",
                    },
                    owner_token,
                )

                for _ in range(40):
                    if len(inbox.list_recent_messages()) >= 3:
                        break
                    time.sleep(0.1)

                cached = inbox.list_recent_messages()
                self.assertEqual(len(cached), 3)
                img_rows = [m for m in cached if m["message_type"] == "image"]
                self.assertEqual(len(img_rows), 1)
                self.assertTrue(Path(img_rows[0]["local_file_path"]).read_bytes() == png_bytes)

                # Verify server shows delivered state for all 3 messages
                _, history = _http_json(
                    f"{base_url}/api/conversations/{conv_id}/messages",
                    "GET",
                    token=owner_token,
                )
                self.assertTrue(all(m["deliveryState"] == "delivered" for m in history["messages"]))

                # 5. Revoke device -> Python agent disconnects immediately & clears credentials
                _http_json(
                    f"{base_url}/api/devices/{creds.device_id}",
                    "DELETE",
                    token=owner_token,
                )
                ws_thread.join(timeout=4.0)
                self.assertTrue(agent.revoked)
                self.assertIsNone(cred_store.load())
            finally:
                proc.terminate()
                if proc.stderr:
                    proc.stderr.close()
                proc.wait(timeout=5.0)


if __name__ == "__main__":
    unittest.main()
