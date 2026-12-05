from __future__ import annotations

import json
import urllib.error
import urllib.request
from typing import Any
from urllib.parse import urlparse


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(f"{status} {code}: {message}")
        self.status = status
        self.code = code
        self.message = message


class KiglyAgentApiClient:
    """HTTP JSON + binary client for KIGLY API using Python standard library."""

    def __init__(self, base_url: str, timeout: float = 10.0) -> None:
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        host = urlparse(self.base_url).hostname or ""
        if host in ("127.0.0.1", "localhost", "::1"):
            self._opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        else:
            self._opener = urllib.request.build_opener()

    def _request_json(
        self,
        method: str,
        path: str,
        body: dict[str, Any] | None = None,
        token: str | None = None,
    ) -> dict[str, Any]:
        headers: dict[str, str] = {}
        data: bytes | None = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            data = json.dumps(body).encode("utf-8")
        if token:
            headers["Authorization"] = f"Bearer {token}"

        req = urllib.request.Request(
            f"{self.base_url}{path}",
            data=data,
            headers=headers,
            method=method,
        )
        try:
            with self._opener.open(req, timeout=self.timeout) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            raw = exc.read().decode("utf-8", errors="replace")
            try:
                err_obj = json.loads(raw).get("error", {})
                raise ApiError(
                    exc.code,
                    str(err_obj.get("code", "HTTP_ERROR")),
                    str(err_obj.get("message", raw)),
                ) from exc
            except json.JSONDecodeError as parse_exc:
                raise ApiError(exc.code, "HTTP_ERROR", raw) from parse_exc

    def health_ready(self) -> dict[str, Any]:
        return self._request_json("GET", "/health/ready")

    def redeem_pairing(self, code: str, device_name: str) -> dict[str, Any]:
        return self._request_json(
            "POST",
            "/api/pairing/redeem",
            body={
                "code": code,
                "deviceName": device_name,
                "platform": "windows-agent",
                "deviceType": "windows-desktop",
            },
        )

    def claim_pairing(self, pairing_session_id: str, claim_secret: str) -> dict[str, Any]:
        return self._request_json(
            "POST",
            "/api/pairing/claim",
            body={"pairingSessionId": pairing_session_id, "claimSecret": claim_secret},
        )

    def refresh_session(self, refresh_token: str) -> dict[str, Any]:
        return self._request_json(
            "POST",
            "/api/auth/refresh",
            body={"refreshToken": refresh_token},
        )

    def list_pending_messages(self, access_token: str) -> list[dict[str, Any]]:
        res = self._request_json("GET", "/api/messages/pending", token=access_token)
        return list(res.get("messages", []))

    def ack_delivered(self, access_token: str, message_id: str) -> dict[str, Any]:
        return self._request_json(
            "POST",
            f"/api/messages/{message_id}/ack-delivered",
            body={},
            token=access_token,
        )

    def heartbeat(self, access_token: str) -> dict[str, Any]:
        return self._request_json("POST", "/api/devices/heartbeat", body={}, token=access_token)

    def get_notification_settings(self, access_token: str) -> dict[str, Any]:
        res = self._request_json("GET", "/api/settings/notifications", token=access_token)
        return dict(res.get("settings", {}))

    def download_attachment(self, access_token: str, attachment_id: str) -> tuple[str, bytes]:
        meta = self._request_json(
            "GET",
            f"/api/attachments/{attachment_id}/download-authorisation",
            token=access_token,
        )
        dl_url = str(meta["downloadUrl"])
        full_url = dl_url if dl_url.startswith("http") else f"{self.base_url}{dl_url}"
        req = urllib.request.Request(full_url, method="GET")
        with self._opener.open(req, timeout=20.0) as resp:
            return str(meta.get("originalFileName", "image.bin")), resp.read()
