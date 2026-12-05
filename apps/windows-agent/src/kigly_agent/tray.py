"""Visible Windows system-tray and fallback control-window UI."""

from __future__ import annotations

import shutil
import threading
import webbrowser
from pathlib import Path
from typing import Callable

from .agent import KiglyBackgroundAgent
from .startup import disable_startup, enable_startup, is_startup_enabled


def _run_pystray_tray(
    agent: KiglyBackgroundAgent,
    on_uninstall: Callable[[], None],
    pystray_mod: object,
    pil_image: object,
    pil_draw: object,
) -> None:
    """Launch system tray icon using the exact KIGLY logo image when present."""
    logo_path = Path(__file__).resolve().parent / "assets" / "kigly-logo.png"
    if logo_path.exists():
        icon_img = pil_image.open(logo_path)  # type: ignore[attr-defined]
    else:
        icon_img = pil_image.new("RGB", (64, 64), color=(184, 169, 232))  # type: ignore[attr-defined]
        drawer = pil_draw.Draw(icon_img)  # type: ignore[attr-defined]
        drawer.ellipse((12, 16, 36, 40), fill=(255, 255, 255))
        drawer.ellipse((28, 16, 52, 40), fill=(245, 198, 214))

    def toggle_pause(icon: object, _item: object) -> None:
        if agent.inbox.is_paused():
            agent.resume()
        else:
            agent.pause()
        icon.update_menu()  # type: ignore[attr-defined]

    def toggle_startup(icon: object, _item: object) -> None:
        if is_startup_enabled():
            disable_startup()
        else:
            enable_startup()
        icon.update_menu()  # type: ignore[attr-defined]

    def do_exit(icon: object, _item: object) -> None:
        agent.stop()
        icon.stop()  # type: ignore[attr-defined]

    def do_uninstall(icon: object, _item: object) -> None:
        agent.stop()
        on_uninstall()
        icon.stop()  # type: ignore[attr-defined]

    pause_label = (
        lambda _item: "Resume Receiving" if agent.inbox.is_paused() else "Pause Receiving"
    )
    startup_label = (
        lambda _item: "Disable Start at Sign-in"
        if is_startup_enabled()
        else "Start at Sign-in"
    )
    menu = pystray_mod.Menu(  # type: ignore[attr-defined]
        pystray_mod.MenuItem(lambda _i: f"Status: {agent.status}", None, enabled=False),  # type: ignore[attr-defined]
        pystray_mod.MenuItem(  # type: ignore[attr-defined]
            "Open KIGLY Dashboard",
            lambda _i, _m: webbrowser.open(agent.config.web_dashboard_url),
        ),
        pystray_mod.MenuItem(pause_label, toggle_pause),  # type: ignore[attr-defined]
        pystray_mod.MenuItem(startup_label, toggle_startup),  # type: ignore[attr-defined]
        pystray_mod.MenuItem("Disconnect & Uninstall", do_uninstall),  # type: ignore[attr-defined]
        pystray_mod.MenuItem("Exit KIGLY Agent", do_exit),  # type: ignore[attr-defined]
    )
    tray_icon = pystray_mod.Icon(  # type: ignore[attr-defined]
        "KIGLY", icon_img, "KIGLY Background Agent", menu
    )
    tray_icon.run()


def _run_tkinter_window(
    agent: KiglyBackgroundAgent,
    on_uninstall: Callable[[], None],
) -> None:
    """Show standard-library tkinter status and control window when pystray is absent."""
    import tkinter as tk

    root = tk.Tk()
    root.title("KIGLY Background Agent")
    root.geometry("340x240")
    status_var = tk.StringVar(value=f"Status: {agent.status}")

    tk.Label(root, text="KIGLY — Background Receiver", font=("Segoe UI", 11, "bold")).pack(pady=8)
    tk.Label(root, textvariable=status_var).pack(pady=4)

    def refresh_label() -> None:
        status_var.set(f"Status: {agent.status}")
        root.after(1000, refresh_label)

    tk.Button(
        root,
        text="Open KIGLY Dashboard",
        command=lambda: webbrowser.open(agent.config.web_dashboard_url),
    ).pack(fill="x", padx=24, pady=3)
    tk.Button(
        root,
        text="Pause / Resume Receiving",
        command=lambda: agent.resume() if agent.inbox.is_paused() else agent.pause(),
    ).pack(fill="x", padx=24, pady=3)
    tk.Button(
        root,
        text="Disconnect & Uninstall",
        command=lambda: (agent.stop(), on_uninstall(), root.destroy()),
    ).pack(fill="x", padx=24, pady=3)
    tk.Button(
        root,
        text="Exit Agent",
        command=lambda: (agent.stop(), root.destroy()),
    ).pack(fill="x", padx=24, pady=3)

    root.protocol("WM_DELETE_WINDOW", lambda: (agent.stop(), root.destroy()))
    root.after(500, refresh_label)
    root.mainloop()


def run_visible_agent_ui(
    agent: KiglyBackgroundAgent,
    on_uninstall: Callable[[], None],
) -> None:
    """Start the background receiver worker and display a visible tray or window control."""
    worker = threading.Thread(target=agent.run_forever, daemon=True)
    worker.start()

    try:
        import pystray
        from PIL import Image, ImageDraw
    except ImportError:
        _run_tkinter_window(agent, on_uninstall)
        return

    _run_pystray_tray(agent, on_uninstall, pystray, Image, ImageDraw)


def uninstall_agent_data(
    cred_clear: Callable[[], None],
    data_dir: str,
    purge_data: bool = False,
) -> None:
    """Remove sign-in startup entry, clear DPAPI credentials, and optionally purge cache."""
    disable_startup()
    cred_clear()
    if purge_data:
        shutil.rmtree(data_dir, ignore_errors=True)
