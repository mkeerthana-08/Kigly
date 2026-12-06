from __future__ import annotations

import random
import threading
import time
from typing import Any

from .api_client import ApiError, KiglyAgentApiClient
from .config import AgentConfig
from .credentials import CredentialStore, DeviceCredentials
from .local_store import LocalInboxStore
from .notifier import NotificationPolicy, Notifier, format_notification
from .ws_client import SimpleWebSocketClient, WebSocketClosedError


class KiglyBackgroundAgent:
    """
    Least-privilege background receiver for KIGLY on Windows.
    Handles WebSocket live events, reconnect offline catch-up, token refresh,
    pause/resume, and immediate shutdown upon device revocation.
    """

    def __init__(
        self,
        config: AgentConfig,
        api: KiglyAgentApiClient,
        cred_store: CredentialStore,
        inbox: LocalInboxStore,
        notifier: Notifier,
    ) -> None:
        self.config = config
        self.api = api
        self.cred_store = cred_store
        self.inbox = inbox
        self.notifier = notifier
        self.status = "stopped"
        self.revoked = False
        self._stop_event = threading.Event()
        self._ws: SimpleWebSocketClient | None = None

    def policy(self) -> NotificationPolicy:
        return NotificationPolicy(
            enabled=self.config.notifications_enabled,
            show_preview=self.config.show_preview,
            sound_enabled=self.config.sound_enabled,
            quiet_hours_enabled=self.config.quiet_hours_enabled,
            quiet_start=self.config.quiet_start,
            quiet_end=self.config.quiet_end,
            timezone_name=self.config.timezone_name,
        )

    def pair_with_code(
        self,
        code: str,
        device_name: str,
        timeout_seconds: float = 125.0,
        poll_interval: float = 1.0,
    ) -> DeviceCredentials:
        redeemed = self.api.redeem_pairing(code=code, device_name=device_name)
        session_id = str(redeemed["pairingSessionId"])
        claim_secret = str(redeemed["claimSecret"])
        deadline = time.monotonic() + timeout_seconds

        while time.monotonic() < deadline and not self._stop_event.is_set():
            claimed = self.api.claim_pairing(session_id, claim_secret)
            if claimed.get("status") == "used":
                dev = claimed["device"]
                user = claimed["user"]
                creds = DeviceCredentials(
                    user_id=str(user["id"]),
                    device_id=str(dev["id"]),
                    device_name=str(dev["deviceName"]),
                    access_token=str(claimed["accessToken"]),
                    refresh_token=str(claimed["refreshToken"]),
                )
                self.cred_store.save(creds)
                self.revoked = False
                return creds
            time.sleep(poll_interval)
        raise TimeoutError("Timed out waiting for owner approval.")

    def _with_token_refresh(self, creds: DeviceCredentials, fn: Any) -> tuple[DeviceCredentials, Any]:
        try:
            return creds, fn(creds.access_token)
        except ApiError as exc:
            if exc.status != 401:
                raise
            if exc.code == "DEVICE_REVOKED":
                self._handle_revocation()
                raise
            refreshed = self.api.refresh_session(creds.refresh_token)
            next_creds = DeviceCredentials(
                user_id=creds.user_id,
                device_id=creds.device_id,
                device_name=creds.device_name,
                access_token=str(refreshed["accessToken"]),
                refresh_token=str(refreshed["refreshToken"]),
            )
            self.cred_store.save(next_creds)
            return next_creds, fn(next_creds.access_token)

    def _handle_revocation(self) -> None:
        self.revoked = True
        self.status = "revoked"
        self.cred_store.clear()
        self.stop()

    def process_incoming_message(
        self,
        creds: DeviceCredentials,
        msg: dict[str, Any],
    ) -> DeviceCredentials:
        local_path: str | None = None
        if msg.get("messageType") == "image" and msg.get("attachmentId"):
            aid = str(msg["attachmentId"])
            creds, (orig_name, raw_bytes) = self._with_token_refresh(
                creds,
                lambda tok: self.api.download_attachment(tok, aid),
            )
            saved = self.inbox.save_attachment_bytes(aid, orig_name, raw_bytes)
            local_path = str(saved)

        is_new = self.inbox.save_incoming_message(msg, local_file_path=local_path)
        creds, _ = self._with_token_refresh(
            creds,
            lambda tok: self.api.ack_delivered(tok, str(msg["id"])),
        )

        if is_new and self.policy().should_notify(paused=self.inbox.is_paused()):
            title, body = format_notification(msg, self.config.show_preview)
            self.notifier.notify(title, body, sound_enabled=self.config.sound_enabled)
        return creds

    def sync_notification_settings(self, creds: DeviceCredentials) -> DeviceCredentials:
        creds, settings = self._with_token_refresh(creds, self.api.get_notification_settings)
        if settings:
            self.config.notifications_enabled = bool(settings.get("enabled", True))
            self.config.show_preview = bool(settings.get("showPreview", True))
            self.config.sound_enabled = bool(settings.get("soundEnabled", True))
            qh = settings.get("quietHours") or {}
            if isinstance(qh, dict):
                self.config.quiet_hours_enabled = bool(qh.get("enabled", False))
                self.config.quiet_start = str(qh.get("startLocalTime", "22:00"))
                self.config.quiet_end = str(qh.get("endLocalTime", "07:00"))
                self.config.timezone_name = str(qh.get("timezone", "UTC"))
            self.config.save()
        return creds

    def sync_pending_once(self) -> int:
        creds = self.cred_store.load()
        if not creds or self.inbox.is_paused() or self.revoked:
            return 0
        creds, pending = self._with_token_refresh(creds, self.api.list_pending_messages)
        count = 0
        for msg in pending:
            creds = self.process_incoming_message(creds, msg)
            count += 1
        return count

    def run_once_connected(self, duration_seconds: float | None = None) -> None:
        creds = self.cred_store.load()
        if not creds:
            raise RuntimeError("Device is not paired yet.")
        if self.inbox.is_paused():
            self.status = "paused"
            return

        creds, _ = self._with_token_refresh(creds, self.api.heartbeat)
        ws_base = self.config.api_base_url.replace("http://", "ws://", 1).replace(
            "https://", "wss://", 1
        )
        ws = SimpleWebSocketClient.connect(f"{ws_base}/ws", creds.access_token, timeout=10.0)
        self._ws = ws
        self.status = "connected"
        try:
            self.sync_pending_once()
            deadline = (time.monotonic() + duration_seconds) if duration_seconds else None
            while not self._stop_event.is_set() and not self.inbox.is_paused():
                if deadline is not None and time.monotonic() >= deadline:
                    break
                ev = ws.recv_event(timeout=1.0)
                if ev is None:
                    continue
                event_name = ev.get("event")
                data = ev.get("data") or {}
                if event_name == "message:new" and isinstance(data.get("message"), dict):
                    fresh = self.cred_store.load() or creds
                    creds = self.process_incoming_message(fresh, data["message"])
                elif event_name == "notification:alert" and data.get("isTest"):
                    notif = data.get("notification")
                    if isinstance(notif, dict) and not notif.get("suppressedByPolicy") and self.policy().should_notify(paused=self.inbox.is_paused()):
                        self.notifier.notify(
                            str(notif.get("title") or "KIGLY"),
                            str(notif.get("body") or "Test pop-up notification"),
                            sound_enabled=bool(data.get("soundEnabled", self.config.sound_enabled)),
                        )
                elif event_name == "settings:notifications_updated":
                    fresh = self.cred_store.load() or creds
                    creds = self.sync_notification_settings(fresh)
                elif event_name == "device:revoked":
                    self._handle_revocation()
                    break
        except WebSocketClosedError as exc:
            if exc.code == 4001:
                self._handle_revocation()
            else:
                raise
        finally:
            self._ws = None
            ws.close()

    def run_forever(self) -> None:
        backoff = 1.0
        while not self._stop_event.is_set() and not self.revoked:
            if self.inbox.is_paused():
                self.status = "paused"
                self._stop_event.wait(1.0)
                continue
            try:
                self.run_once_connected()
                backoff = 1.0
            except ApiError as exc:
                if exc.code == "DEVICE_REVOKED":
                    self._handle_revocation()
                    break
                self.status = "reconnecting"
            except (OSError, ConnectionError, WebSocketClosedError):
                if self.revoked:
                    break
                self.status = "reconnecting"
            jitter = random.uniform(0.0, 0.5)
            self._stop_event.wait(min(60.0, backoff + jitter))
            backoff = min(60.0, backoff * 2)
        if not self.revoked:
            self.status = "stopped"

    def pause(self) -> None:
        self.inbox.set_paused(True)
        self.status = "paused"
        if self._ws:
            self._ws.close()

    def resume(self) -> None:
        self.inbox.set_paused(False)
        self.status = "reconnecting"

    def stop(self) -> None:
        self._stop_event.set()
        if self._ws:
            self._ws.close()
