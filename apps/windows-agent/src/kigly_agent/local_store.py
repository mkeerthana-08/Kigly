from __future__ import annotations

import os
import re
import sqlite3
from contextlib import closing
from pathlib import Path
from typing import Any


def _sanitize_filename(name: str) -> str:
    base = Path(name).name or "image.bin"
    cleaned = re.sub(r"[^\w.\- ()]", "_", base).strip()
    return cleaned[:100] or "image.bin"


class LocalInboxStore:
    """Atomic SQLite cache for received messages and downloaded image attachments."""

    def __init__(self, db_path: Path, downloads_dir: Path) -> None:
        self.db_path = db_path
        self.downloads_dir = downloads_dir.resolve()
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.downloads_dir.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path, timeout=10.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        return conn

    def _init_schema(self) -> None:
        with closing(self._connect()) as conn:
            with conn:
                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS messages (
                        id TEXT PRIMARY KEY,
                        conversation_id TEXT NOT NULL,
                        sender_user_id TEXT NOT NULL,
                        client_message_id TEXT NOT NULL UNIQUE,
                        seq INTEGER NOT NULL,
                        message_type TEXT NOT NULL,
                        text_content TEXT,
                        attachment_id TEXT,
                        local_file_path TEXT,
                        created_at TEXT NOT NULL
                    )
                    """
                )
                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS agent_state (
                        key TEXT PRIMARY KEY,
                        value TEXT NOT NULL
                    )
                    """
                )

    def save_incoming_message(
        self,
        msg: dict[str, Any],
        local_file_path: str | None = None,
    ) -> bool:
        """Inserts message idempotently. Returns True if new, False if already stored."""
        with closing(self._connect()) as conn:
            with conn:
                cur = conn.execute(
                    """
                    INSERT OR IGNORE INTO messages (
                        id, conversation_id, sender_user_id, client_message_id,
                        seq, message_type, text_content, attachment_id,
                        local_file_path, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        str(msg["id"]),
                        str(msg["conversationId"]),
                        str(msg["senderUserId"]),
                        str(msg["clientMessageId"]),
                        int(msg.get("seq", 0)),
                        str(msg.get("messageType", "text")),
                        msg.get("textContent"),
                        msg.get("attachmentId"),
                        local_file_path,
                        str(msg["createdAt"]),
                    ),
                )
                return cur.rowcount > 0

    def save_attachment_bytes(
        self,
        attachment_id: str,
        original_name: str,
        data: bytes,
    ) -> Path:
        """Atomically save downloaded image bytes inside downloads_dir."""
        safe_name = _sanitize_filename(original_name)
        safe_id = re.sub(r"[^\w\-]", "_", attachment_id)
        target = (self.downloads_dir / f"{safe_id}_{safe_name}").resolve()
        if not str(target).startswith(str(self.downloads_dir) + os.sep):
            raise ValueError("Path traversal blocked while saving attachment")
        temp_file = target.with_suffix(target.suffix + ".tmp")
        temp_file.write_bytes(data)
        os.replace(temp_file, target)
        return target

    def list_recent_messages(self, limit: int = 50) -> list[dict[str, Any]]:
        """Return recent locally cached messages ordered newest-first."""
        with closing(self._connect()) as conn:
            rows = conn.execute(
                "SELECT * FROM messages ORDER BY seq DESC, created_at DESC LIMIT ?",
                (max(1, min(limit, 200)),),
            ).fetchall()
            return [dict(row) for row in rows]

    def is_paused(self) -> bool:
        """Return True when background receiving has been paused by the user."""
        with closing(self._connect()) as conn:
            row = conn.execute(
                "SELECT value FROM agent_state WHERE key = 'paused'"
            ).fetchone()
            return row is not None and row["value"] == "1"

    def set_paused(self, paused: bool) -> None:
        """Persist paused state in local SQLite agent_state."""
        with closing(self._connect()) as conn:
            with conn:
                conn.execute(
                    """
                    INSERT INTO agent_state (key, value) VALUES ('paused', ?)
                    ON CONFLICT(key) DO UPDATE SET value = excluded.value
                    """,
                    ("1" if paused else "0",),
                )
