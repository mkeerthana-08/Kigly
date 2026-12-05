#!/usr/bin/env python3
"""Auto-detect a project's type and run the checks that apply to it.

Usage:
    python verify.py --root /path/to/project [--timeout 300] [--skip-tests]

Each check is reported as PASS, FAIL or SKIPPED (tool not installed or not
applicable). The exit code is 1 if any check FAILS, otherwise 0.
A missing tool is never counted as a pass: it is reported as SKIPPED.
"""

from __future__ import annotations

import argparse
import ast
import importlib.util
import json
import shutil
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

IGNORED_DIRS = {
    ".git", "node_modules", ".venv", "venv", "env", "__pycache__",
    "dist", "build", ".tox", ".mypy_cache", ".pytest_cache", "target",
    ".terraform", ".ruff_cache",
}
OUTPUT_TAIL_LINES = 40
DEFAULT_TIMEOUT_SECONDS = 300
MAX_FILES_PER_KIND = 200
INDENT = " " * 10

PASS = "PASS"
FAIL = "FAIL"
SKIPPED = "SKIPPED"


@dataclass
class Result:
    """The outcome of one check."""

    name: str
    status: str  # PASS, FAIL or SKIPPED
    detail: str = ""


# ---------------------------------------------------------------- helpers

def find_files(root: Path, patterns: list[str]) -> list[Path]:
    """Return files matching the patterns, skipping vendored and build folders."""
    found: set[Path] = set()
    for pattern in patterns:
        for path in root.rglob(pattern):
            folder_names = path.relative_to(root).parts
            is_ignored = any(name in IGNORED_DIRS for name in folder_names)
            if path.is_file() and not is_ignored:
                found.add(path)
    return sorted(found)[:MAX_FILES_PER_KIND]


def read_text_or_empty(path: Path) -> str:
    """Read a text file, returning an empty string if it cannot be read."""
    try:
        return path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""


def keep_last_lines(text: str) -> str:
    """Keep only the last lines of long tool output."""
    lines = text.strip().splitlines()
    return "\n".join(lines[-OUTPUT_TAIL_LINES:])


def run_check(name: str, command: list[str], working_dir: Path, timeout: int) -> Result:
    """Run one command; report SKIPPED if the program is not installed."""
    program_path = shutil.which(command[0])  # Full path also makes npm work on Windows.
    if program_path is None:
        return Result(name, SKIPPED, f"'{command[0]}' not installed")
    try:
        completed = subprocess.run(
            [program_path, *command[1:]], cwd=working_dir, capture_output=True,
            text=True, timeout=timeout, check=False,
        )
    except subprocess.TimeoutExpired:
        return Result(name, FAIL, f"timed out after {timeout}s")

    if completed.returncode == 0:
        return Result(name, PASS)
    output = keep_last_lines((completed.stdout or "") + "\n" + (completed.stderr or ""))
    return Result(name, FAIL, f"exit code {completed.returncode}\n{output}")


# ----------------------------------------------------------------- Python

def check_python_syntax(root: Path, python_files: list[Path]) -> Result:
    """Parse every Python file without running it or writing bytecode files."""
    errors = []
    for path in python_files:
        relative_name = path.relative_to(root)
        try:
            ast.parse(path.read_bytes(), filename=str(path))
        except SyntaxError as error:
            errors.append(f"{relative_name}:{error.lineno}: {error.msg}")
        except (OSError, ValueError) as error:
            errors.append(f"{relative_name}: {error}")
    if errors:
        return Result("python syntax", FAIL, "\n".join(errors))
    return Result("python syntax", PASS)


def project_has_mypy_config(root: Path) -> bool:
    """Say whether the project configures mypy (so running it makes sense)."""
    has_config_file = (root / "mypy.ini").exists() or (root / ".mypy.ini").exists()
    in_pyproject = "[tool.mypy]" in read_text_or_empty(root / "pyproject.toml")
    in_setup_cfg = "[mypy]" in read_text_or_empty(root / "setup.cfg")
    return has_config_file or in_pyproject or in_setup_cfg


def project_has_python_tests(root: Path) -> bool:
    """Say whether the project has Python test files."""
    has_test_files = bool(find_files(root, ["test_*.py", "*_test.py"]))
    return has_test_files or (root / "tests").is_dir()


def check_python_lint(root: Path, timeout: int) -> Result:
    """Run ruff, or flake8 if ruff is missing."""
    if shutil.which("ruff"):
        return run_check("ruff check", ["ruff", "check", "."], root, timeout)
    if shutil.which("flake8"):
        return run_check("flake8", ["flake8", "."], root, timeout)
    return Result("lint", SKIPPED, "neither ruff nor flake8 installed")


def check_python_tests(root: Path, timeout: int) -> Result:
    """Run pytest if it is installed."""
    if importlib.util.find_spec("pytest") is None:
        return Result("pytest", SKIPPED, "pytest not installed (pip install pytest)")
    return run_check("pytest", [sys.executable, "-m", "pytest", "-q"], root, timeout)


def check_python(root: Path, timeout: int, skip_tests: bool) -> list[Result]:
    """Run syntax, lint, type and test checks for a Python project."""
    python_files = find_files(root, ["*.py"])
    if not python_files:
        return []

    results = [check_python_syntax(root, python_files), check_python_lint(root, timeout)]
    if project_has_mypy_config(root):
        results.append(run_check("mypy", ["mypy", "."], root, timeout))
    if not project_has_python_tests(root):
        results.append(Result("pytest", SKIPPED, "no tests found"))
    elif not skip_tests:
        results.append(check_python_tests(root, timeout))
    return results


# ------------------------------------------------------------- JavaScript

def read_npm_scripts(root: Path) -> dict[str, str]:
    """Return the 'scripts' section of package.json (empty if unreadable)."""
    try:
        package_data = json.loads(read_text_or_empty(root / "package.json") or "{}")
    except json.JSONDecodeError:
        return {}
    scripts = package_data.get("scripts", {})
    return scripts if isinstance(scripts, dict) else {}


def check_node(root: Path, timeout: int, skip_tests: bool) -> list[Result]:
    """Run type-check, lint, build and test scripts of a Node project."""
    if not (root / "package.json").exists():
        return []
    if not (root / "node_modules").is_dir():
        return [Result("npm scripts", SKIPPED, "node_modules missing; run 'npm ci' first")]

    scripts = read_npm_scripts(root)
    results = []
    if (root / "tsconfig.json").exists():
        typescript_command = ["npx", "--no-install", "tsc", "--noEmit"]
        results.append(run_check("tsc --noEmit", typescript_command, root, timeout))
    if "lint" in scripts:
        results.append(run_check("npm run lint", ["npm", "run", "lint", "--silent"], root, timeout))
    if "build" in scripts:
        build_command = ["npm", "run", "build", "--silent"]
        results.append(run_check("npm run build", build_command, root, timeout))
    if "test" in scripts and not skip_tests:
        results.append(run_check("npm test", ["npm", "test", "--silent"], root, timeout))
    return results


# ---------------------------------------------------- Go, Rust, shell, ...

def check_go(root: Path, timeout: int, skip_tests: bool) -> list[Result]:
    """Run vet, build and tests for a Go project."""
    if not (root / "go.mod").exists():
        return []
    results = [
        run_check("go vet", ["go", "vet", "./..."], root, timeout),
        run_check("go build", ["go", "build", "./..."], root, timeout),
    ]
    if not skip_tests:
        results.append(run_check("go test", ["go", "test", "./..."], root, timeout))
    return results


def check_rust(root: Path, timeout: int, skip_tests: bool) -> list[Result]:
    """Run check and tests for a Rust project."""
    if not (root / "Cargo.toml").exists():
        return []
    results = [run_check("cargo check", ["cargo", "check"], root, timeout)]
    if not skip_tests:
        results.append(run_check("cargo test", ["cargo", "test"], root, timeout))
    return results


def check_shell(root: Path, timeout: int) -> list[Result]:
    """Syntax-check and lint every shell script."""
    results = []
    for script in find_files(root, ["*.sh"]):
        script_name = str(script.relative_to(root))
        syntax_command = ["bash", "-n", script_name]
        lint_command = ["shellcheck", script_name]
        results.append(run_check(f"bash -n {script_name}", syntax_command, root, timeout))
        results.append(run_check(f"shellcheck {script_name}", lint_command, root, timeout))
    return results


def check_docker(root: Path, timeout: int) -> list[Result]:
    """Lint every Dockerfile with hadolint."""
    results = []
    for dockerfile in find_files(root, ["Dockerfile", "Dockerfile.*"]):
        dockerfile_name = str(dockerfile.relative_to(root))
        results.append(
            run_check(f"hadolint {dockerfile_name}", ["hadolint", dockerfile_name], root, timeout)
        )
    return results


def check_terraform(root: Path, timeout: int) -> list[Result]:
    """Check Terraform formatting and, once initialized, validity."""
    if not find_files(root, ["*.tf"]):
        return []
    format_command = ["terraform", "fmt", "-check", "-recursive"]
    results = [run_check("terraform fmt -check", format_command, root, timeout)]
    if (root / ".terraform").is_dir():
        results.append(run_check("terraform validate", ["terraform", "validate"], root, timeout))
    else:
        results.append(Result(
            "terraform validate", SKIPPED,
            "needs init; run: terraform init -backend=false && terraform validate",
        ))
    return results


def check_github_workflows(root: Path, timeout: int) -> list[Result]:
    """Lint GitHub Actions workflow files with actionlint."""
    if not (root / ".github" / "workflows").is_dir():
        return []
    return [run_check("actionlint", ["actionlint"], root, timeout)]


def check_kubernetes_manifests(root: Path, timeout: int) -> list[Result]:
    """Validate Kubernetes-looking YAML files with kubeconform."""
    manifests = []
    for path in find_files(root, ["*.yaml", "*.yml"]):
        if ".github" in path.parts:
            continue
        text = read_text_or_empty(path)
        if "apiVersion:" in text and "kind:" in text:
            manifests.append(str(path.relative_to(root)))
    if not manifests:
        return []
    return [run_check("kubeconform", ["kubeconform", "-summary", *manifests], root, timeout)]


# -------------------------------------------------------------- reporting

def collect_results(root: Path, timeout: int, skip_tests: bool) -> list[Result]:
    """Run every check that applies to this project."""
    results: list[Result] = []
    results += check_python(root, timeout, skip_tests)
    results += check_node(root, timeout, skip_tests)
    results += check_go(root, timeout, skip_tests)
    results += check_rust(root, timeout, skip_tests)
    results += check_shell(root, timeout)
    results += check_docker(root, timeout)
    results += check_terraform(root, timeout)
    results += check_github_workflows(root, timeout)
    results += check_kubernetes_manifests(root, timeout)
    return results


def print_results(results: list[Result]) -> int:
    """Print each result and a summary; return the number of failed checks."""
    for result in results:
        print(f"[{result.status:<7}] {result.name}")
        for detail_line in result.detail.splitlines():
            print(f"{INDENT}{detail_line}")

    failed_count = sum(1 for result in results if result.status == FAIL)
    passed_count = sum(1 for result in results if result.status == PASS)
    skipped_count = sum(1 for result in results if result.status == SKIPPED)
    print(f"\nSummary: {passed_count} passed, {failed_count} failed, {skipped_count} skipped")
    if skipped_count:
        print("Skipped checks were NOT verified. Say so in the final report.")
    return failed_count


def parse_arguments() -> argparse.Namespace:
    """Read the command-line options."""
    parser = argparse.ArgumentParser(description="Run applicable project checks.")
    parser.add_argument("--root", default=".", help="Project root directory.")
    parser.add_argument("--timeout", type=int, default=DEFAULT_TIMEOUT_SECONDS,
                        help="Per-check timeout in seconds.")
    parser.add_argument("--skip-tests", action="store_true",
                        help="Skip test suites (run lint/type/build only).")
    return parser.parse_args()


def main() -> int:
    """Run the checks and return 1 if any failed."""
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    args = parse_arguments()

    root = Path(args.root).resolve()
    if not root.is_dir():
        print(f"error: {root} is not a directory", file=sys.stderr)
        return 2

    results = collect_results(root, args.timeout, args.skip_tests)
    if not results:
        print("No recognized project files found. Verify manually and say so in the report.")
        return 0
    return 1 if print_results(results) else 0


if __name__ == "__main__":
    sys.exit(main())
