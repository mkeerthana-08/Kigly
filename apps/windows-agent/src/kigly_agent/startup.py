"""Opt-in Windows HKCU Run startup helper (non-admin)."""

from __future__ import annotations

import platform
import sys


_RUN_KEY_PATH = r"Software\Microsoft\Windows\CurrentVersion\Run"
_VALUE_NAME = "KIGLYBackgroundAgent"


def get_startup_status() -> str:
    """Return 'enabled', 'disabled', 'restricted', or 'unsupported' for HKCU startup."""
    if platform.system() != "Windows":
        return "unsupported"
    import winreg

    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, _RUN_KEY_PATH, 0, winreg.KEY_READ) as key:
            winreg.QueryValueEx(key, _VALUE_NAME)
            return "enabled"
    except FileNotFoundError:
        return "disabled"
    except PermissionError:
        return "restricted"


def is_startup_enabled() -> bool:
    """Return True if KIGLY agent HKCU sign-in startup entry exists."""
    return get_startup_status() == "enabled"


def enable_startup(command_line: str | None = None) -> None:
    """Register opt-in HKCU Run entry for the current Windows user."""
    if platform.system() != "Windows":
        return
    import winreg

    cmd = command_line or f'"{sys.executable}" -m kigly_agent run'
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, _RUN_KEY_PATH) as key:
        winreg.SetValueEx(key, _VALUE_NAME, 0, winreg.REG_SZ, cmd)


def disable_startup() -> bool:
    """Remove KIGLY agent HKCU Run startup entry if present."""
    if platform.system() != "Windows":
        return False
    import winreg

    try:
        with winreg.OpenKey(
            winreg.HKEY_CURRENT_USER, _RUN_KEY_PATH, 0, winreg.KEY_SET_VALUE
        ) as key:
            winreg.DeleteValue(key, _VALUE_NAME)
            return True
    except (FileNotFoundError, PermissionError):
        return False
