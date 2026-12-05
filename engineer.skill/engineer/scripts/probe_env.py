#!/usr/bin/env python3
"""Probe the execution environment so you know what you can test and what you can only reason about.

Usage:
    python probe_env.py [--json] [--net] [--tools git,node,...]

Standard library only. Read-only except for one temp file in the OS temp dir (removed afterwards).
`--net` makes a few short outbound connection attempts; it is off by default.
"""
from __future__ import annotations

import argparse
import json
import locale
import os
import platform
import shutil
import socket
import subprocess
import sys
import tempfile
from pathlib import Path

DEFAULT_TOOLS = [
    "git", "python3", "python", "pip", "uv", "node", "npm", "pnpm", "yarn", "go", "cargo", "rustc",
    "java", "javac", "mvn", "gradle", "dotnet", "docker", "podman", "make", "sh", "bash", "dash",
    "pwsh", "powershell", "curl", "wget", "jq", "shellcheck", "semgrep", "gh", "kubectl", "terraform",
]
VERSION_FLAGS = {"go": ["version"], "java": ["-version"], "javac": ["-version"], "dotnet": ["--version"]}


def _run(cmd: list[str], timeout: float = 5.0) -> str:
    try:
        out = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, check=False)
        text = (out.stdout or out.stderr or "").strip().splitlines()
        return text[0][:120] if text else ""
    except (OSError, subprocess.SubprocessError):
        return ""


def fs_case_sensitive(directory: str) -> bool | None:
    try:
        with tempfile.TemporaryDirectory(dir=directory) as d:
            a = Path(d, "probe_a.tmp")
            a.write_text("x", encoding="utf-8")
            return not Path(d, "PROBE_A.TMP").exists()
    except OSError:
        return None


def container_limits() -> dict:
    info: dict = {}
    for name, path in (("cgroup_v2_memory_max", "/sys/fs/cgroup/memory.max"),
                       ("cgroup_v2_cpu_max", "/sys/fs/cgroup/cpu.max"),
                       ("cgroup_v1_memory_limit", "/sys/fs/cgroup/memory/memory.limit_in_bytes")):
        try:
            info[name] = Path(path).read_text(encoding="utf-8").strip()
        except OSError:
            pass
    info["dockerenv_present"] = Path("/.dockerenv").exists()
    return info


def net_check(timeout: float = 3.0) -> dict:
    results = {}
    for host, port in (("pypi.org", 443), ("registry.npmjs.org", 443), ("github.com", 443)):
        try:
            with socket.create_connection((host, port), timeout=timeout):
                results[host] = "reachable"
        except OSError as exc:
            results[host] = f"unreachable ({exc.__class__.__name__})"
    return results


def probe(tools: list[str], net: bool) -> dict:
    tmp = tempfile.gettempdir()
    data = {
        "os": {"system": platform.system(), "release": platform.release(), "version": platform.version()[:120],
               "machine": platform.machine(), "platform": platform.platform()},
        "python": {"version": platform.python_version(), "implementation": platform.python_implementation(),
                   "executable": sys.executable},
        "encoding": {"filesystem": sys.getfilesystemencoding(), "stdout": getattr(sys.stdout, "encoding", None),
                     "preferred": locale.getpreferredencoding(False), "utf8_mode": sys.flags.utf8_mode,
                     "lang": os.environ.get("LANG"), "lc_all": os.environ.get("LC_ALL")},
        "filesystem": {"cwd": os.getcwd(), "cwd_writable": os.access(os.getcwd(), os.W_OK), "temp_dir": tmp,
                       "temp_writable": os.access(tmp, os.W_OK),
                       "temp_case_sensitive": fs_case_sensitive(tmp),
                       "cwd_case_sensitive": fs_case_sensitive(os.getcwd()),
                       "disk_free_gb_cwd": round(shutil.disk_usage(os.getcwd()).free / 1e9, 2)},
        "process": {"cpu_count": os.cpu_count(), "is_root": (os.geteuid() == 0) if hasattr(os, "geteuid") else None,
                    "stdin_tty": sys.stdin.isatty(), "stdout_tty": sys.stdout.isatty(),
                    "ci": any(os.environ.get(k) for k in ("CI", "GITHUB_ACTIONS", "GITLAB_CI", "BUILDKITE", "JENKINS_URL")),
                    "no_color": "NO_COLOR" in os.environ},
        "container": container_limits(),
        "proxy": {k: os.environ[k] for k in ("HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy",
                                              "no_proxy", "SSL_CERT_FILE", "REQUESTS_CA_BUNDLE", "NODE_EXTRA_CA_CERTS")
                  if k in os.environ},
        "tools": {},
    }
    for t in tools:
        path = shutil.which(t)
        if path:
            data["tools"][t] = {"path": path, "version": _run([path] + VERSION_FLAGS.get(t, ["--version"]))}
        else:
            data["tools"][t] = None
    data["network"] = net_check() if net else "not checked (use --net)"
    return data


def to_markdown(d: dict) -> str:
    lines = ["# Environment probe", ""]
    o, p, e, f, pr = d["os"], d["python"], d["encoding"], d["filesystem"], d["process"]
    lines += [f"- OS: {o['platform']} ({o['machine']})", f"- Python: {p['version']} ({p['implementation']})",
              f"- Encodings: stdout={e['stdout']} preferred={e['preferred']} utf8_mode={e['utf8_mode']}",
              f"- Filesystem: temp={f['temp_dir']} case-sensitive={f['temp_case_sensitive']} free={f['disk_free_gb_cwd']} GB",
              f"- Process: cpus={pr['cpu_count']} root={pr['is_root']} tty={pr['stdin_tty']} ci={pr['ci']}",
              f"- Container hints: {d['container']}", f"- Proxy/CA env: {d['proxy'] or 'none'}",
              f"- Network: {d['network']}", "", "## Tools"]
    present = [f"{k} ({v['version']})" for k, v in d["tools"].items() if v]
    missing = [k for k, v in d["tools"].items() if not v]
    lines += [f"- Present: {', '.join(present) or 'none'}", f"- Missing: {', '.join(missing) or 'none'}"]
    return "\n".join(lines)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--json", action="store_true", help="emit JSON instead of markdown")
    ap.add_argument("--net", action="store_true", help="try short outbound connections (pypi, npm, github)")
    ap.add_argument("--tools", default=",".join(DEFAULT_TOOLS), help="comma-separated tools to look for")
    args = ap.parse_args()
    data = probe([t for t in args.tools.split(",") if t], args.net)
    print(json.dumps(data, indent=2, ensure_ascii=False) if args.json else to_markdown(data))
    return 0


if __name__ == "__main__":
    sys.exit(main())
