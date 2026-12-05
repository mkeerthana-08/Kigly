from __future__ import annotations

import json
import os
from dataclasses import asdict, dataclass
from pathlib import Path
from urllib.parse import urlparse


def default_data_dir() -> Path:
    local_app_data = os.environ.get("LOCALAPPDATA")
    if local_app_data:
        return Path(local_app_data) / "KIGLY" / "agent"
    return Path.home() / ".kigly" / "agent"


@dataclass
class AgentConfig:
    api_base_url: str = "http://127.0.0.1:4000"
    web_dashboard_url: str = "http://127.0.0.1:5173"
    data_dir: str = ""
    notifications_enabled: bool = True
    show_preview: bool = True
    sound_enabled: bool = True
    quiet_hours_enabled: bool = False
    quiet_start: str = "22:00"
    quiet_end: str = "07:00"
    timezone_name: str = "UTC"

    def __post_init__(self) -> None:
        parsed = urlparse(self.api_base_url)
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            raise ValueError(f"Invalid api_base_url: {self.api_base_url!r}")
        self.api_base_url = self.api_base_url.rstrip("/")
        if not self.data_dir:
            self.data_dir = str(default_data_dir())

    @property
    def data_path(self) -> Path:
        return Path(self.data_dir)

    @property
    def config_file(self) -> Path:
        return self.data_path / "config.json"

    @property
    def db_file(self) -> Path:
        return self.data_path / "inbox.sqlite3"

    @property
    def credentials_file(self) -> Path:
        return self.data_path / "credentials.dpapi"

    @property
    def downloads_dir(self) -> Path:
        return self.data_path / "downloads"

    def save(self) -> None:
        self.data_path.mkdir(parents=True, exist_ok=True)
        tmp_path = self.config_file.with_suffix(".tmp")
        tmp_path.write_text(json.dumps(asdict(self), indent=2), encoding="utf-8")
        os.replace(tmp_path, self.config_file)

    @classmethod
    def load_or_create(
        cls,
        data_dir: Path | None = None,
        api_base_url: str | None = None,
    ) -> AgentConfig:
        """Load agent configuration from disk or write default settings."""
        base_dir = data_dir or default_data_dir()
        cfg_path = base_dir / "config.json"
        if cfg_path.exists():
            raw = json.loads(cfg_path.read_text(encoding="utf-8"))
            if api_base_url:
                raw["api_base_url"] = api_base_url
            raw["data_dir"] = str(base_dir)
            return cls(**raw)
        cfg = cls(
            api_base_url=api_base_url or "http://127.0.0.1:4000",
            data_dir=str(base_dir),
        )
        cfg.save()
        return cfg
