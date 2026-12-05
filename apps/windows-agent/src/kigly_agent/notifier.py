from __future__ import annotations

import os
import platform
import subprocess
from dataclasses import dataclass
from datetime import datetime, time, timezone
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


def _parse_hhmm(raw: str) -> time:
    parts = raw.strip().split(":")
    if len(parts) != 2:
        raise ValueError(f"Invalid HH:MM time: {raw!r}")
    return time(hour=int(parts[0]), minute=int(parts[1]))


@dataclass
class NotificationPolicy:
    enabled: bool = True
    show_preview: bool = True
    sound_enabled: bool = True
    quiet_hours_enabled: bool = False
    quiet_start: str = "22:00"
    quiet_end: str = "07:00"
    timezone_name: str = "UTC"

    def is_in_quiet_hours(self, now_utc: datetime | None = None) -> bool:
        if not self.quiet_hours_enabled:
            return False
        utc_dt = now_utc or datetime.now(timezone.utc)
        try:
            tz = ZoneInfo(self.timezone_name)
        except ZoneInfoNotFoundError:
            tz = ZoneInfo("UTC")
        local_t = utc_dt.astimezone(tz).time()
        start_t = _parse_hhmm(self.quiet_start)
        end_t = _parse_hhmm(self.quiet_end)
        if start_t == end_t:
            return False
        if start_t < end_t:
            return start_t <= local_t < end_t
        return local_t >= start_t or local_t < end_t

    def should_notify(self, paused: bool = False, now_utc: datetime | None = None) -> bool:
        if paused or not self.enabled:
            return False
        return not self.is_in_quiet_hours(now_utc)


def format_notification(msg: dict[str, Any], show_preview: bool) -> tuple[str, str]:
    title = "KIGLY"
    if not show_preview:
        return title, "You have a new message."
    msg_type = msg.get("messageType", "text")
    text = (msg.get("textContent") or "").strip()
    if msg_type == "image":
        body = f"Photo: {text}" if text else "Sent you a private image."
        return title, body[:160]
    return title, (text or "New message")[:160]


class Notifier:
    def notify(self, title: str, body: str, sound_enabled: bool = True) -> None:
        raise NotImplementedError


class RecordingNotifier(Notifier):
    def __init__(self) -> None:
        self.events: list[tuple[str, str, bool]] = []

    def notify(self, title: str, body: str, sound_enabled: bool = True) -> None:
        self.events.append((title, body, sound_enabled))


class WindowsToastNotifier(Notifier):
    """
    Dispatches a standard Windows user-session toast notification without bypassing
    Focus Assist / Do Not Disturb. Passes title & body via env vars to prevent injection.
    """

    _PS_SCRIPT = (
        "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null; "
        "[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null; "
        "$t = [System.Security.SecurityElement]::Escape($env:KIGLY_TOAST_TITLE); "
        "$b = [System.Security.SecurityElement]::Escape($env:KIGLY_TOAST_BODY); "
        "$s = if ($env:KIGLY_TOAST_SOUND -eq '0') { '<audio silent=\"true\"/>' } else { '' }; "
        "$xml = New-Object Windows.Data.Xml.Dom.XmlDocument; "
        "$xml.LoadXml('<toast><visual><binding template=\"ToastGeneric\"><text>' + $t + '</text><text>' + $b + '</text></binding></visual>' + $s + '</toast>'); "
        "$toast = [Windows.UI.Notifications.ToastNotification]::new($xml); "
        "[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('KIGLY.DesktopAgent').Show($toast)"
    )

    def notify(self, title: str, body: str, sound_enabled: bool = True) -> None:
        if platform.system() != "Windows":
            return
        env = dict(os.environ)
        env["KIGLY_TOAST_TITLE"] = title
        env["KIGLY_TOAST_BODY"] = body
        env["KIGLY_TOAST_SOUND"] = "1" if sound_enabled else "0"
        subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", self._PS_SCRIPT],
            env=env,
            capture_output=True,
            text=True,
            timeout=5.0,
            check=False,
        )
