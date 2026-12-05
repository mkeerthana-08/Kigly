from __future__ import annotations

import base64
import hashlib
import json
import os
import socket
import ssl
import struct
from typing import Any
from urllib.parse import urlparse

_WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
_MAX_FRAME_BYTES = 128 * 1024


class WebSocketClosedError(Exception):
    def __init__(self, code: int, reason: str) -> None:
        super().__init__(f"WebSocket closed ({code}: {reason})")
        self.code = code
        self.reason = reason


class SimpleWebSocketClient:
    """Zero-dependency RFC 6455 client supporting ws:// and wss:// with TLS verification."""

    def __init__(self, sock: socket.socket) -> None:
        self._sock = sock
        self._buf = bytearray()

    @classmethod
    def connect(
        cls,
        ws_url: str,
        bearer_token: str,
        timeout: float = 10.0,
    ) -> SimpleWebSocketClient:
        parsed = urlparse(ws_url)
        if parsed.scheme not in ("ws", "wss") or not parsed.hostname:
            raise ValueError(f"Unsupported WebSocket URL: {ws_url!r}")

        port = parsed.port or (443 if parsed.scheme == "wss" else 80)
        path = parsed.path or "/"
        if parsed.query:
            path = f"{path}?{parsed.query}"

        raw_sock = socket.create_connection((parsed.hostname, port), timeout=timeout)
        if parsed.scheme == "wss":
            ctx = ssl.create_default_context()
            sock: socket.socket = ctx.wrap_socket(raw_sock, server_hostname=parsed.hostname)
        else:
            sock = raw_sock

        sock.settimeout(timeout)
        key = base64.b64encode(os.urandom(16)).decode("ascii")
        host_header = f"{parsed.hostname}:{port}"
        req_lines = [
            f"GET {path} HTTP/1.1",
            f"Host: {host_header}",
            "Upgrade: websocket",
            "Connection: Upgrade",
            f"Sec-WebSocket-Key: {key}",
            "Sec-WebSocket-Version: 13",
            f"Authorization: Bearer {bearer_token}",
            "",
            "",
        ]
        sock.sendall("\r\n".join(req_lines).encode("utf-8"))

        client = cls(sock)
        header_bytes = client._read_until(b"\r\n\r\n")
        header_text = header_bytes.decode("utf-8", errors="replace")
        status_line = header_text.splitlines()[0] if header_text else ""
        if " 101 " not in status_line:
            sock.close()
            raise ConnectionError(f"WebSocket handshake failed: {status_line}")

        expected_accept = base64.b64encode(
            hashlib.sha1((key + _WS_GUID).encode("ascii"), usedforsecurity=False).digest()
        ).decode("ascii")
        if expected_accept not in header_text:
            sock.close()
            raise ConnectionError("Invalid Sec-WebSocket-Accept from server")
        return client

    def _read_until(self, marker: bytes) -> bytes:
        while True:
            idx = self._buf.find(marker)
            if idx != -1:
                end = idx + len(marker)
                out = bytes(self._buf[:end])
                del self._buf[:end]
                return out
            chunk = self._sock.recv(4096)
            if not chunk:
                raise ConnectionError("Socket closed during handshake")
            self._buf.extend(chunk)
            if len(self._buf) > 32768:
                raise ConnectionError("Oversized handshake response")

    def _read_exact(self, byte_count: int) -> bytes:
        """Read exactly byte_count bytes from the socket buffer."""
        while len(self._buf) < byte_count:
            chunk = self._sock.recv(max(4096, byte_count - len(self._buf)))
            if not chunk:
                raise ConnectionError("Socket closed unexpectedly")
            self._buf.extend(chunk)
        out = bytes(self._buf[:byte_count])
        del self._buf[:byte_count]
        return out

    def _send_frame(self, opcode: int, payload: bytes) -> None:
        mask_key = os.urandom(4)
        length = len(payload)
        header = bytearray([0x80 | (opcode & 0x0F)])
        if length < 126:
            header.append(0x80 | length)
        elif length < 65536:
            header.append(0x80 | 126)
            header.extend(struct.pack("!H", length))
        else:
            header.append(0x80 | 127)
            header.extend(struct.pack("!Q", length))
        header.extend(mask_key)
        masked = bytes(byte_val ^ mask_key[i % 4] for i, byte_val in enumerate(payload))
        self._sock.sendall(bytes(header) + masked)

    def send_json(self, obj: dict[str, Any]) -> None:
        self._send_frame(0x1, json.dumps(obj).encode("utf-8"))

    def recv_event(self, timeout: float = 5.0) -> dict[str, Any] | None:
        """Receive and parse the next JSON text frame, handling ping/pong and close frames."""
        self._sock.settimeout(timeout)
        while True:
            try:
                head = self._read_exact(2)
            except TimeoutError:
                return None

            opcode = head[0] & 0x0F
            masked = (head[1] & 0x80) != 0
            length = head[1] & 0x7F
            if length == 126:
                length = struct.unpack("!H", self._read_exact(2))[0]
            elif length == 127:
                length = struct.unpack("!Q", self._read_exact(8))[0]
            if length > _MAX_FRAME_BYTES:
                raise ConnectionError("Incoming WebSocket frame exceeds limit")
            mask_key = self._read_exact(4) if masked else b""
            payload = self._read_exact(length)
            if masked:
                payload = bytes(
                    byte_val ^ mask_key[i % 4] for i, byte_val in enumerate(payload)
                )

            if opcode == 0x8:
                code = struct.unpack("!H", payload[:2])[0] if len(payload) >= 2 else 1000
                reason = payload[2:].decode("utf-8", errors="replace") if len(payload) > 2 else ""
                raise WebSocketClosedError(code, reason)
            if opcode == 0x9:
                self._send_frame(0xA, payload)
                continue
            if opcode == 0xA:
                continue
            if opcode == 0x1:
                return json.loads(payload.decode("utf-8"))

    def close(self) -> None:
        """Send a WebSocket close frame and close the underlying socket."""
        try:
            self._send_frame(0x8, struct.pack("!H", 1000))
        except OSError:
            pass
        finally:
            try:
                self._sock.close()
            except OSError:
                pass
