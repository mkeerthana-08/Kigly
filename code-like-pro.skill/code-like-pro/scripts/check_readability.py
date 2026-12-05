#!/usr/bin/env python3
"""Check Python files for hard-to-read code (the "beginner can read it" test).

Usage:
    python check_readability.py --root /path/to/project [--all]
    python check_readability.py --file path/to/file.py

By default only .py files changed according to git are checked; without
git, or with --all, every .py file under --root is checked.

Warnings are advice, not errors. The exit code is 0 unless --strict is
given and warnings exist. Put "readability:ignore" in a comment on a line
to silence a warning you have reviewed (for example math symbols).
"""

from __future__ import annotations

import argparse
import ast
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

IGNORED_DIRS = {
    ".git", "node_modules", ".venv", "venv", "env", "__pycache__", "dist",
    "build", "target", ".tox", ".mypy_cache", ".pytest_cache", ".ruff_cache",
}
SUPPRESS_MARKER = "readability:ignore"
MAX_FUNCTION_LINES = 40
MAX_NESTING_DEPTH = 3
MAX_PARAMETERS = 5
MAX_LINE_LENGTH = 100
MIN_LINES_NEEDING_DOCSTRING = 8
MIN_FUNCTION_NAME_LENGTH = 3
ALLOWED_SHORT_NAMES = {"i", "j", "k", "_", "e", "self", "cls"}
VAGUE_NAMES = {
    "tmp", "temp", "val", "res", "ret", "obj", "thing", "stuff", "foo",
    "bar", "flag", "lst", "arr", "cnt", "var", "data1", "data2",
}
FUNCTION_TYPES = (ast.FunctionDef, ast.AsyncFunctionDef)
NESTING_TYPES = (ast.If, ast.For, ast.While, ast.Try, ast.With, ast.AsyncFor, ast.AsyncWith)
COMPREHENSION_TYPES = (ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp)
GIT_CHANGED_FILE_COMMANDS = (
    ["git", "diff", "--name-only", "HEAD"],
    ["git", "diff", "--name-only"],
    ["git", "ls-files", "--others", "--exclude-standard"],
)


@dataclass
class ReadabilityWarning:
    """One readability problem found at a specific line of a file."""

    path: str
    line: int
    message: str


def is_inside_ignored_folder(path: Path, root: Path) -> bool:
    """Say whether the path lives in a folder we never check (venv, build, ...)."""
    return any(part in IGNORED_DIRS for part in path.relative_to(root).parts)


def list_changed_python_files(root: Path) -> list[Path] | None:
    """Return .py files git sees as changed, or None when git is unavailable."""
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
        if output.returncode != 0:
            continue
        for file_name in output.stdout.splitlines():
            if file_name.endswith(".py"):
                changed_names.add(file_name)

    existing_files = [root / name for name in changed_names if (root / name).is_file()]
    return sorted(existing_files)


def list_all_python_files(root: Path) -> list[Path]:
    """Return every .py file under root, skipping vendored and build folders."""
    python_files = []
    for path in root.rglob("*.py"):
        if not is_inside_ignored_folder(path, root):
            python_files.append(path)
    return sorted(python_files)


def find_deepest_nesting(node: ast.AST, depth: int = 0) -> int:
    """Return how many if/for/while/try/with blocks are stacked inside node."""
    deepest = depth
    for child in ast.iter_child_nodes(node):
        if isinstance(child, (*FUNCTION_TYPES, ast.ClassDef)):
            continue
        child_depth = depth + 1 if isinstance(child, NESTING_TYPES) else depth
        deepest = max(deepest, find_deepest_nesting(child, child_depth))
    return deepest


def is_hard_to_read_comprehension(node: ast.AST) -> bool:
    """Say whether a comprehension has several loops or contains another one."""
    if not isinstance(node, COMPREHENSION_TYPES):
        return False
    if len(node.generators) > 1:
        return True
    for inner_node in ast.walk(node):
        if inner_node is not node and isinstance(inner_node, COMPREHENSION_TYPES):
            return True
    return False


def check_parameter_names(function: ast.AST, path: str) -> list[ReadabilityWarning]:
    """Warn about single-letter parameter names of one function."""
    warnings = []
    for argument in function.args.args + function.args.kwonlyargs:
        is_single_letter = len(argument.arg) == 1
        if is_single_letter and argument.arg not in ALLOWED_SHORT_NAMES:
            warnings.append(ReadabilityWarning(
                path, function.lineno,
                f"parameter '{argument.arg}' is a single letter; use a descriptive name",
            ))
    return warnings


def check_function_names(tree: ast.AST, path: str) -> list[ReadabilityWarning]:
    """Warn about too-short function names and single-letter parameters."""
    warnings = []
    for node in ast.walk(tree):
        if not isinstance(node, FUNCTION_TYPES):
            continue
        is_private = node.name.startswith("_")
        if len(node.name) < MIN_FUNCTION_NAME_LENGTH and not is_private:
            warnings.append(ReadabilityWarning(
                path, node.lineno,
                f"function name '{node.name}' is too short; use verb + noun (e.g. 'send_email')",
            ))
        warnings.extend(check_parameter_names(node, path))
    return warnings


def check_variable_names(tree: ast.AST, path: str) -> list[ReadabilityWarning]:
    """Warn about single-letter or vague variable names."""
    warnings = []
    for node in ast.walk(tree):
        is_assignment = isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store)
        if not is_assignment:
            continue
        if len(node.id) == 1 and node.id not in ALLOWED_SHORT_NAMES:
            warnings.append(ReadabilityWarning(
                path, node.lineno, f"variable '{node.id}' is a single letter; say what it holds",
            ))
        elif node.id in VAGUE_NAMES:
            warnings.append(ReadabilityWarning(
                path, node.lineno,
                f"variable '{node.id}' is vague; name what it actually contains",
            ))
    return warnings


def check_one_function_shape(function: ast.AST, path: str) -> list[ReadabilityWarning]:
    """Warn when one function is too long, too nested, or has too many parameters."""
    warnings = []
    line_count = (function.end_lineno or function.lineno) - function.lineno + 1
    if line_count > MAX_FUNCTION_LINES:
        warnings.append(ReadabilityWarning(
            path, function.lineno,
            f"'{function.name}' is {line_count} lines; split it into smaller well-named steps",
        ))
    nesting_depth = find_deepest_nesting(function)
    if nesting_depth > MAX_NESTING_DEPTH:
        warnings.append(ReadabilityWarning(
            path, function.lineno,
            f"'{function.name}' nests {nesting_depth} levels deep; "
            "use early returns or helper functions",
        ))
    parameter_count = len(function.args.args) + len(function.args.kwonlyargs)
    if parameter_count > MAX_PARAMETERS:
        warnings.append(ReadabilityWarning(
            path, function.lineno,
            f"'{function.name}' takes {parameter_count} parameters; "
            "group related ones into an object",
        ))
    is_public = not function.name.startswith("_")
    needs_docstring = is_public and line_count >= MIN_LINES_NEEDING_DOCSTRING
    if needs_docstring and not ast.get_docstring(function):
        warnings.append(ReadabilityWarning(
            path, function.lineno,
            f"'{function.name}' has no docstring; add one plain-English sentence on what it does",
        ))
    return warnings


def check_function_shapes(tree: ast.AST, path: str) -> list[ReadabilityWarning]:
    """Run the shape checks (length, nesting, parameters, docstring) on every function."""
    warnings = []
    for node in ast.walk(tree):
        if isinstance(node, FUNCTION_TYPES):
            warnings.extend(check_one_function_shape(node, path))
    return warnings


def check_comprehensions(tree: ast.AST, path: str) -> list[ReadabilityWarning]:
    """Warn about nested or multi-loop comprehensions."""
    warnings = []
    for node in ast.walk(tree):
        if is_hard_to_read_comprehension(node):
            warnings.append(ReadabilityWarning(
                path, node.lineno,
                "nested/multi-loop comprehension is hard to read; use a plain loop",
            ))
    return warnings


def check_line_lengths(source: str, path: str) -> list[ReadabilityWarning]:
    """Warn about lines longer than the allowed length."""
    warnings = []
    for line_number, line_text in enumerate(source.splitlines(), start=1):
        if len(line_text) > MAX_LINE_LENGTH:
            warnings.append(ReadabilityWarning(
                path, line_number,
                f"line is {len(line_text)} characters; keep under {MAX_LINE_LENGTH}",
            ))
    return warnings


def remove_suppressed(
    warnings: list[ReadabilityWarning], lines: list[str]
) -> list[ReadabilityWarning]:
    """Drop warnings whose line contains the 'readability:ignore' marker."""
    kept = []
    for warning in warnings:
        line_exists = 0 < warning.line <= len(lines)
        if line_exists and SUPPRESS_MARKER in lines[warning.line - 1]:
            continue
        kept.append(warning)
    return kept


def check_file(path: Path, root: Path) -> list[ReadabilityWarning]:
    """Return all readability warnings for one Python file, sorted by line."""
    display_path = str(path.relative_to(root)) if root in path.parents else str(path)
    try:
        source = path.read_text(encoding="utf-8", errors="replace")
        tree = ast.parse(source, filename=str(path))
    except SyntaxError as error:
        return [ReadabilityWarning(display_path, error.lineno or 1, f"syntax error: {error.msg}")]
    except OSError as error:
        return [ReadabilityWarning(display_path, 1, f"cannot read file: {error}")]

    warnings = (
        check_function_names(tree, display_path)
        + check_variable_names(tree, display_path)
        + check_function_shapes(tree, display_path)
        + check_comprehensions(tree, display_path)
        + check_line_lengths(source, display_path)
    )
    warnings = remove_suppressed(warnings, source.splitlines())
    one_per_message = {(warning.line, warning.message): warning for warning in warnings}
    return sorted(one_per_message.values(), key=lambda warning: warning.line)


def parse_arguments() -> argparse.Namespace:
    """Read the command-line options."""
    parser = argparse.ArgumentParser(description="Check Python readability.")
    parser.add_argument("--root", default=".", help="Project root directory.")
    parser.add_argument("--file", help="Check a single file instead.")
    parser.add_argument("--all", action="store_true",
                        help="Check all .py files, not just git changes.")
    parser.add_argument("--strict", action="store_true",
                        help="Exit 1 if any warning is found.")
    return parser.parse_args()


def choose_files(args: argparse.Namespace) -> tuple[list[Path], Path] | None:
    """Decide which files to check; return (files, root) or None if root is invalid."""
    if args.file:
        single_file = Path(args.file).resolve()
        return [single_file], single_file.parent
    root = Path(args.root).resolve()
    if not root.is_dir():
        return None
    changed_files = None if args.all else list_changed_python_files(root)
    files = changed_files if changed_files is not None else list_all_python_files(root)
    return files, root


def main() -> int:
    """Check the chosen files, print warnings, and return the exit code."""
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    args = parse_arguments()

    selection = choose_files(args)
    if selection is None:
        print(f"error: {args.root} is not a directory", file=sys.stderr)
        return 2
    files, root = selection

    total_warnings = 0
    for path in files:
        for warning in check_file(path, root):
            print(f"{warning.path}:{warning.line}: {warning.message}")
            total_warnings += 1

    print(f"\nChecked {len(files)} Python file(s): "
          f"{total_warnings} readability warning(s).")
    if total_warnings:
        print("Fix these so a beginner can read the code, "
              "or add 'readability:ignore' if a warning is wrong.")
    return 1 if (args.strict and total_warnings) else 0


if __name__ == "__main__":
    sys.exit(main())
