from __future__ import annotations

import base64
import ctypes
import ctypes.wintypes as wintypes
import json
import os
import platform
from dataclasses import asdict, dataclass
from pathlib import Path


@dataclass
class DeviceCredentials:
    user_id: str
    device_id: str
    device_name: str
    access_token: str
    refresh_token: str


class CredentialStore:
    def save(self, creds: DeviceCredentials) -> None:
        raise NotImplementedError

    def load(self) -> DeviceCredentials | None:
        raise NotImplementedError

    def clear(self) -> None:
        raise NotImplementedError


class InMemoryCredentialStore(CredentialStore):
    def __init__(self) -> None:
        self._creds: DeviceCredentials | None = None

    def save(self, creds: DeviceCredentials) -> None:
        self._creds = creds

    def load(self) -> DeviceCredentials | None:
        return self._creds

    def clear(self) -> None:
        self._creds = None


class _DataBlob(ctypes.Structure):
    _fields_ = [
        ("cbData", wintypes.DWORD),
        ("pbData", ctypes.POINTER(ctypes.c_byte)),
    ]


def _dpapi_protect(raw: bytes) -> bytes:
    if platform.system() != "Windows":
        raise RuntimeError("Windows DPAPI is only available on Windows")
    crypt32 = ctypes.windll.crypt32
    kernel32 = ctypes.windll.kernel32
    in_buf = ctypes.create_string_buffer(raw, len(raw))
    in_blob = _DataBlob(len(raw), ctypes.cast(in_buf, ctypes.POINTER(ctypes.c_byte)))
    out_blob = _DataBlob()
    if not crypt32.CryptProtectData(
        ctypes.byref(in_blob),
        "KIGLY Device Credentials",
        None,
        None,
        None,
        0x01,  # CRYPTPROTECT_UI_FORBIDDEN
        ctypes.byref(out_blob),
    ):
        raise OSError("CryptProtectData failed")
    try:
        return ctypes.string_at(out_blob.pbData, out_blob.cbData)
    finally:
        kernel32.LocalFree(out_blob.pbData)


def _dpapi_unprotect(cipher: bytes) -> bytes:
    if platform.system() != "Windows":
        raise RuntimeError("Windows DPAPI is only available on Windows")
    crypt32 = ctypes.windll.crypt32
    kernel32 = ctypes.windll.kernel32
    in_buf = ctypes.create_string_buffer(cipher, len(cipher))
    in_blob = _DataBlob(len(cipher), ctypes.cast(in_buf, ctypes.POINTER(ctypes.c_byte)))
    out_blob = _DataBlob()
    if not crypt32.CryptUnprotectData(
        ctypes.byref(in_blob),
        None,
        None,
        None,
        None,
        0x01,
        ctypes.byref(out_blob),
    ):
        raise OSError("CryptUnprotectData failed")
    try:
        return ctypes.string_at(out_blob.pbData, out_blob.cbData)
    finally:
        kernel32.LocalFree(out_blob.pbData)


class WindowsDpapiCredentialStore(CredentialStore):
    """Stores device credentials protected by Windows DPAPI (current user scope only)."""

    def __init__(self, path: Path) -> None:
        self.path = path

    def save(self, creds: DeviceCredentials) -> None:
        """Encrypt and atomically persist device credentials with DPAPI."""
        self.path.parent.mkdir(parents=True, exist_ok=True)
        payload = json.dumps(asdict(creds)).encode("utf-8")
        protected = _dpapi_protect(payload)
        encoded = base64.b64encode(protected).decode("ascii")
        temp_file = self.path.with_suffix(".tmp")
        temp_file.write_text(encoded, encoding="utf-8")
        os.replace(temp_file, self.path)

    def load(self) -> DeviceCredentials | None:
        """Decrypt and load stored DPAPI credentials, or return None if absent."""
        if not self.path.exists():
            return None
        encoded = self.path.read_text(encoding="utf-8").strip()
        if not encoded:
            return None
        raw = _dpapi_unprotect(base64.b64decode(encoded))
        data = json.loads(raw.decode("utf-8"))
        return DeviceCredentials(**data)

    def clear(self) -> None:
        if self.path.exists():
            self.path.unlink()
