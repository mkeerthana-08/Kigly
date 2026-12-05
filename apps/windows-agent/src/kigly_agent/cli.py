from __future__ import annotations

import argparse
import json
import platform
import sys
from pathlib import Path

from .agent import KiglyBackgroundAgent
from .api_client import ApiError, KiglyAgentApiClient
from .config import AgentConfig
from .credentials import WindowsDpapiCredentialStore
from .local_store import LocalInboxStore
from .notifier import WindowsToastNotifier
from .startup import (
    disable_startup,
    enable_startup,
    get_startup_status,
    is_startup_enabled,
)
from .tray import run_visible_agent_ui, uninstall_agent_data


def _build_agent(data_dir: Path | None, api_url: str | None) -> KiglyBackgroundAgent:
    cfg = AgentConfig.load_or_create(data_dir=data_dir, api_base_url=api_url)
    api = KiglyAgentApiClient(cfg.api_base_url)
    creds = WindowsDpapiCredentialStore(cfg.credentials_file)
    inbox = LocalInboxStore(cfg.db_file, cfg.downloads_dir)
    notifier = WindowsToastNotifier()
    return KiglyBackgroundAgent(cfg, api, creds, inbox, notifier)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="kigly-agent", description="KIGLY Windows Background Agent")
    ap.add_argument("--data-dir", type=Path, default=None, help="Override agent data directory")
    ap.add_argument("--api-url", default=None, help="Override KIGLY API base URL")
    sub = ap.add_subparsers(dest="cmd", required=True)

    p_pair = sub.add_parser("pair", help="Pair this Windows device using a 6-digit code")
    p_pair.add_argument("--code", required=True, help="6-digit pairing code")
    p_pair.add_argument("--name", default=platform.node() or "Windows PC", help="Device display name")

    p_run = sub.add_parser("run", help="Start background receiving agent")
    p_run.add_argument("--headless", action="store_true", help="Run in terminal without tray/window UI")

    sub.add_parser("pause", help="Pause background receiving")
    sub.add_parser("resume", help="Resume background receiving")
    sub.add_parser("status", help="Show pairing, pause, startup, and local message counts")
    sub.add_parser("startup-enable", help="Enable opt-in Windows sign-in startup (HKCU)")
    sub.add_parser("startup-disable", help="Disable Windows sign-in startup")

    p_un = sub.add_parser("uninstall", help="Clear credentials, remove startup entry, and clean up")
    p_un.add_argument("--purge-data", action="store_true", help="Also delete local SQLite & downloads")

    sub.add_parser("doctor", help="Verify local Windows agent environment and API reachability")

    args = ap.parse_args(argv)
    agent = _build_agent(args.data_dir, args.api_url)

    if args.cmd == "doctor":
        info = {
            "platform": platform.platform(),
            "python": platform.python_version(),
            "data_dir": agent.config.data_dir,
            "paired": agent.cred_store.load() is not None,
            "startup_status": get_startup_status(),
            "api_url": agent.config.api_base_url,
        }
        try:
            info["api_health"] = agent.api.health_ready()
        except (ApiError, OSError, ValueError) as exc:
            info["api_health_error"] = str(exc)
        print(json.dumps(info, indent=2))
        return 0

    if args.cmd == "pair":
        creds = agent.pair_with_code(code=args.code, device_name=args.name)
        print(f"Paired device '{creds.device_name}' (id={creds.device_id})")
        return 0

    if args.cmd == "pause":
        agent.pause()
        print("KIGLY background receiving paused.")
        return 0

    if args.cmd == "resume":
        agent.resume()
        print("KIGLY background receiving resumed.")
        return 0

    if args.cmd == "status":
        creds = agent.cred_store.load()
        recent = agent.inbox.list_recent_messages(limit=10)
        print(
            json.dumps(
                {
                    "paired": creds is not None,
                    "device_id": creds.device_id if creds else None,
                    "device_name": creds.device_name if creds else None,
                    "paused": agent.inbox.is_paused(),
                    "startup_enabled": is_startup_enabled(),
                    "cached_messages": len(recent),
                },
                indent=2,
            )
        )
        return 0

    if args.cmd == "startup-enable":
        enable_startup()
        print("Enabled Windows sign-in startup (HKCU).")
        return 0

    if args.cmd == "startup-disable":
        disable_startup()
        print("Disabled Windows sign-in startup.")
        return 0

    if args.cmd == "uninstall":
        uninstall_agent_data(agent.cred_store.clear, agent.config.data_dir, purge_data=args.purge_data)
        print("KIGLY agent disconnected and cleaned up.")
        return 0

    if args.cmd == "run":
        if args.headless:
            try:
                agent.run_forever()
            except KeyboardInterrupt:
                agent.stop()
        else:
            run_visible_agent_ui(
                agent,
                on_uninstall=lambda: uninstall_agent_data(
                    agent.cred_store.clear, agent.config.data_dir, purge_data=False
                ),
            )
        return 0

    return 2


if __name__ == "__main__":
    sys.exit(main())
