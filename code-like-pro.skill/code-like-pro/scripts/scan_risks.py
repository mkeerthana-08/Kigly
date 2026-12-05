#!/usr/bin/env python3
"""Scan changed (or all) files for leaked secrets and risky code patterns.

Usage:
    python scan_risks.py --root /path/to/project [--all]

By default only files changed according to git (modified + untracked) are
scanned; without git, or with --all, every text file is scanned.

Findings are HINTS for a human or agent to review, not proof of a bug.
Put the text "scan:ignore" in a comment on a line to silence a reviewed
false positive. The exit code is 1 if any HIGH finding exists, else 0.
"""

from __future__ import annotations

import argparse
import re
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

IGNORED_DIRS = {
    ".git", "node_modules", ".venv", "venv", "__pycache__", "dist",
    "build", "target", ".terraform", ".mypy_cache", ".pytest_cache", ".ruff_cache",
}
MAX_FILE_BYTES = 1_000_000
MAX_LINE_CHARS = 2000
BINARY_SAMPLE_BYTES = 2048
SUPPRESS_MARKER = "scan:ignore"
SEVERITY_ORDER = {"HIGH": 0, "MEDIUM": 1, "LOW": 2}
GIT_CHANGED_FILE_COMMANDS = (
    ["git", "diff", "--name-only", "HEAD"],
    ["git", "diff", "--name-only"],
    ["git", "ls-files", "--others", "--exclude-standard"],
)

# What a SQL statement looks like, used to spot SQL built from strings.
SQL_SHAPE = r"(select\b[^\"'`]*\bfrom|insert\s+into|update\b[^\"'`]*\bset|delete\s+from)"
SQL_INJECTION_REGEX = (
    r"(?i)"
    # f"SELECT ... {value}"  (double-quoted f-string, may contain single quotes)
    r"(\bf\"[^\"]*\b" + SQL_SHAPE + r"\b[^\"]*\{)"
    # f'SELECT ... {value}'  (single-quoted f-string)
    r"|(\bf'[^']*\b" + SQL_SHAPE + r"\b[^']*\{)"
    # "SELECT ..." % value, + value, or .format(...)
    r"|(\b" + SQL_SHAPE + r"\b[^\"']*[\"']\s*(%\s*[\w(]|\+\s*\w|\.format\())"
    # `SELECT ... ${value}`  (JavaScript template literal)
    r"|(`[^`]*\b" + SQL_SHAPE + r"\b[^`]*\$\{)"
)
HARDCODED_CREDENTIAL_REGEX = (
    r"(?i)\b(password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)\b"
    r"""\s*[:=]\s*["'][^"'\s]{8,}["']"""
)
SERVICE_TOKEN_REGEX = (
    r"\b(ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}"
    r"|xox[baprs]-[A-Za-z0-9-]{10,}|sk_live_[A-Za-z0-9]{16,})\b"
)
WILDCARD_IAM_REGEX = (
    r"""["']Action["']\s*:\s*["']\*["']"""
    r"""|Action\s*=\s*\[?\s*["']\*["']"""
)


@dataclass(frozen=True)
class Rule:
    """One risky pattern to look for, with advice on how to fix it."""

    severity: str  # HIGH, MEDIUM or LOW
    name: str
    pattern: re.Pattern[str]
    advice: str


@dataclass(frozen=True)
class Finding:
    """One place in one file where a rule matched."""

    path: str
    line: int
    rule: Rule


def make_rule(severity: str, name: str, regex: str, advice: str) -> Rule:
    """Build a Rule, compiling its regular expression."""
    return Rule(severity, name, re.compile(regex), advice)


RULES: list[Rule] = [
    make_rule("HIGH", "AWS access key id", r"\b(AKIA|ASIA)[0-9A-Z]{16}\b",
              "Remove it, rotate the key, load from env/secret manager."),
    make_rule("HIGH", "Private key block",
              r"-----BEGIN (RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----",
              "Never commit private keys; rotate and use a secret store."),
    make_rule("HIGH", "Hardcoded credential", HARDCODED_CREDENTIAL_REGEX,
              "Load from environment or secret manager; keep only names in examples."),
    make_rule("HIGH", "GitHub/Slack/Stripe-style token", SERVICE_TOKEN_REGEX,
              "Revoke and rotate; never commit tokens."),
    make_rule("HIGH", "Shell injection risk (shell=True)",
              r"subprocess\.\w+\([^)]*shell\s*=\s*True",
              "Pass a list of args and shell=False; never interpolate user input."),
    make_rule("HIGH", "TLS verification disabled",
              r"verify\s*=\s*False|rejectUnauthorized\s*:\s*false|InsecureSkipVerify\s*:\s*true",
              "Keep certificate verification on; fix the trust store instead."),
    make_rule("MEDIUM", "eval/exec on dynamic code", r"(?<![\w.])(eval|exec)\s*\(",
              "Avoid; use safe parsers (ast.literal_eval, json)."),
    make_rule("MEDIUM", "Unsafe deserialization",
              r"pickle\.loads?\(|yaml\.load\((?![^)]*SafeLoader)",
              "Use json or yaml.safe_load on untrusted data."),
    make_rule("MEDIUM", "SQL built with string formatting", SQL_INJECTION_REGEX,
              "Use parameterized queries (placeholders), never string building."),
    make_rule("MEDIUM", "Bare or swallowed exception",
              r"except\s*:\s*(#.*)?$|except\s+Exception\s*:\s*(pass|\.\.\.)\s*$",
              "Catch specific exceptions and handle or log them."),
    make_rule("MEDIUM", "Docker image uses :latest",
              r"(?i)^\s*FROM\s+\S+:latest\b|image:\s*\S+:latest\b",
              "Pin a specific version tag or digest."),
    make_rule("MEDIUM", "Wildcard IAM permission", WILDCARD_IAM_REGEX,
              "Grant least-privilege actions and resources."),
    make_rule("LOW", "Debug print/console.log", r"^\s*(print\(|console\.log\()",
              "Remove or replace with logging if it is leftover debugging."),
    make_rule("LOW", "Open to all interfaces",
              r"0\.0\.0\.0/0|host\s*=\s*[\"']0\.0\.0\.0[\"']",
              "Confirm exposure is intended; restrict where possible."),
    make_rule("LOW", "TODO/FIXME/HACK marker", r"\b(TODO|FIXME|HACK|XXX)\b",
              "Resolve it or report it to the user."),
]


def is_inside_ignored_folder(path: Path, root: Path) -> bool:
    """Say whether the path lives in a folder we never scan (venv, build, ...)."""
    return any(part in IGNORED_DIRS for part in path.relative_to(root).parts)


def list_changed_files(root: Path) -> list[Path] | None:
    """Return files git sees as modified or untracked, or None without git."""
    try:
        inside_repo = subprocess.run(
            ["git", "rev-parse", "--is-inside-work-tree"],
            cwd=root, capture_output=True, text=True, check=False,
        )
    except FileNotFoundError:
        return None
    if inside_repo.returncode != 0:
        return None

    changed_names: set[str] = set()
    for command in GIT_CHANGED_FILE_COMMANDS:
        output = subprocess.run(command, cwd=root, capture_output=True, text=True, check=False)
        if output.returncode == 0:
            changed_names.update(name for name in output.stdout.splitlines() if name)

    existing_files = [root / name for name in changed_names if (root / name).is_file()]
    return sorted(existing_files)


def list_all_files(root: Path) -> list[Path]:
    """Return every file under root, skipping vendored and build folders."""
    all_files = []
    for path in root.rglob("*"):
        if path.is_file() and not is_inside_ignored_folder(path, root):
            all_files.append(path)
    return sorted(all_files)


def is_text_file(path: Path) -> bool:
    """Say whether the file is small enough and looks like text (not binary)."""
    try:
        if path.stat().st_size > MAX_FILE_BYTES:
            return False
        with path.open("rb") as opened_file:
            return b"\0" not in opened_file.read(BINARY_SAMPLE_BYTES)
    except OSError:
        return False


def scan_file(path: Path, root: Path) -> list[Finding]:
    """Check every line of one file against every rule."""
    if path.name == "scan_risks.py":
        return []  # This file contains the patterns themselves.
    display_path = str(path.relative_to(root))
    try:
        lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return []

    findings = []
    for line_number, line_text in enumerate(lines, start=1):
        if len(line_text) > MAX_LINE_CHARS or SUPPRESS_MARKER in line_text:
            continue
        for rule in RULES:
            if rule.pattern.search(line_text):
                findings.append(Finding(display_path, line_number, rule))
    return findings


def choose_files_to_scan(root: Path, scan_everything: bool) -> tuple[list[Path], str]:
    """Pick the files to scan and describe the choice for the report."""
    changed_files = None if scan_everything else list_changed_files(root)
    if changed_files is not None:
        files, description = changed_files, "changed files (git)"
    else:
        files, description = list_all_files(root), "all files"

    text_files = []
    for path in files:
        if is_text_file(path) and not is_inside_ignored_folder(path, root):
            text_files.append(path)
    return text_files, description


def print_report(findings: list[Finding], file_count: int, scope: str) -> int:
    """Print findings, most severe first, and return the number of HIGH ones."""
    findings.sort(key=lambda finding: (SEVERITY_ORDER[finding.rule.severity],
                                       finding.path, finding.line))
    print(f"Scanned {file_count} file(s) [{scope}]")
    for finding in findings:
        print(f"[{finding.rule.severity:<6}] {finding.path}:{finding.line}  {finding.rule.name}")
        print(f"           -> {finding.rule.advice}")
    high_count = sum(1 for finding in findings if finding.rule.severity == "HIGH")
    print(f"\n{len(findings)} finding(s), {high_count} high. These are hints: review each one.")
    return high_count


def main() -> int:
    """Scan the project and return 1 if any HIGH finding exists."""
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description="Scan for secrets and risky patterns.")
    parser.add_argument("--root", default=".", help="Project root directory.")
    parser.add_argument("--all", action="store_true",
                        help="Scan all files, not just git changes.")
    args = parser.parse_args()

    root = Path(args.root).resolve()
    if not root.is_dir():
        print(f"error: {root} is not a directory", file=sys.stderr)
        return 2

    files, scope = choose_files_to_scan(root, args.all)
    findings = []
    for path in files:
        findings.extend(scan_file(path, root))

    high_count = print_report(findings, len(files), scope)
    return 1 if high_count else 0


if __name__ == "__main__":
    sys.exit(main())
