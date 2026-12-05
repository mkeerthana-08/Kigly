#!/usr/bin/env python3
"""
quick_scan.py — seed a bug/security review by flagging candidate lines.

This does NOT decide what is or isn't a bug. It's a fast, dependency-free
grep-style pass over a directory that surfaces lines worth a human (or
Claude's) judgment, grouped by category, so Pass 5 (and parts of Pass 2/3)
don't start from a blank page on a large codebase.

Usage:
    python3 quick_scan.py <path> [--ext .py,.js,.ts,.go,...]

Every hit is a *candidate*, not a verdict — many will be false positives
(e.g. shell=True with a hardcoded, non-user-controlled command is fine).
Claude must read the surrounding code for each hit before reporting it as
a finding, and must silently drop the ones that aren't real on inspection
rather than reporting every match found here.
"""
import argparse
import os
import re
import sys

# (category, CWE, regex, note)
PATTERNS = [
    ("SQL Injection", "CWE-89",
     r'(execute|cursor\.execute|query)\s*\(\s*(f["\']|["\'].*%s.*["\']\s*%|["\'].*\+)',
     "String-built/concatenated/f-string query — check if any part comes from user input."),
    ("Command Injection", "CWE-78",
     r'(os\.system|subprocess\.(run|call|Popen)\([^)]*shell\s*=\s*True|exec\(|`[^`]+`)',
     "Shell execution — check whether any argument is attacker-influenced."),
    ("Command Injection (Node)", "CWE-78",
     r'child_process\.exec\(',
     "exec() runs through a shell; prefer execFile with an argument array if input is dynamic."),
    ("Unsafe Eval", "CWE-95",
     r'\b(eval|exec)\s*\(',
     "Dynamic code execution — check the argument's data flow back to any external input."),
    ("Unsafe Deserialization", "CWE-502",
     r'(pickle\.loads?|yaml\.load\s*\((?!.*Loader=yaml\.SafeLoader)|unserialize\(|readObject\()',
     "Deserializing untrusted data can lead to RCE depending on the library."),
    ("Hardcoded Secret", "CWE-798",
     r'(api[_-]?key|secret|password|passwd|token)\s*=\s*["\'][A-Za-z0-9+/_\-]{8,}["\']',
     "Possible hardcoded credential — verify it isn't a placeholder/example and isn't committed live."),
    ("Weak Hash for Passwords", "CWE-916",
     r'(md5|sha1)\s*\(.*(password|passwd|pwd)',
     "MD5/SHA1 are fast hashes, unsuitable for password storage (need bcrypt/scrypt/Argon2)."),
    ("Insecure Randomness", "CWE-338",
     r'(Math\.random\(\)|random\.random\(\)|random\.randint\()',
     "Check whether this value is used for a token, password-reset code, or session ID."),
    ("Path Traversal", "CWE-22",
     r'(open|readFile|sendFile)\s*\(\s*[^)]*\+',
     "File path built by concatenation — check it's normalized/contained before use."),
    ("SSRF Candidate", "CWE-918",
     r'(requests\.get|requests\.post|urlopen|fetch\(|axios\.get)\s*\(\s*[^)]*\+',
     "URL built from a variable — check if any part is user-controlled and unvalidated."),
    ("Bare Except / Swallowed Error", "—",
     r'(except\s*:\s*$|except\s*:\s*pass|catch\s*\(\s*\w*\s*\)\s*\{\s*\})',
     "Error silently discarded — check whether a real failure gets hidden."),
    ("TODO/FIXME/HACK", "—",
     r'\b(TODO|FIXME|HACK|XXX)\b',
     "Author-flagged incomplete or risky code — worth a look even though not a pattern bug."),
]

DEFAULT_EXTS = {".py", ".js", ".ts", ".jsx", ".tsx", ".go", ".java", ".rb",
                ".php", ".c", ".cpp", ".cs", ".rs"}

SKIP_DIRS = {".git", "node_modules", "vendor", "dist", "build", "__pycache__",
             ".venv", "venv", "target"}


def scan(root, exts):
    compiled = [(name, cwe, re.compile(pat), note) for name, cwe, pat, note in PATTERNS]
    hits = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        for fname in filenames:
            if os.path.splitext(fname)[1] not in exts:
                continue
            fpath = os.path.join(dirpath, fname)
            try:
                with open(fpath, "r", errors="ignore") as f:
                    for lineno, line in enumerate(f, 1):
                        for name, cwe, pat, note in compiled:
                            if pat.search(line):
                                hits.append((fpath, lineno, name, cwe, line.strip(), note))
            except (OSError, UnicodeDecodeError):
                continue
    return hits


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("path")
    ap.add_argument("--ext", default=None,
                     help="comma-separated extensions, e.g. .py,.js (default: common languages)")
    args = ap.parse_args()

    exts = set(args.ext.split(",")) if args.ext else DEFAULT_EXTS
    hits = scan(args.path, exts)

    if not hits:
        print("No candidate patterns found by quick_scan. This does not mean the code is clean —")
        print("it only means this pattern list found nothing; continue with the full manual passes.")
        return

    by_cat = {}
    for fpath, lineno, name, cwe, line, note in hits:
        by_cat.setdefault((name, cwe, note), []).append((fpath, lineno, line))

    for (name, cwe, note), entries in sorted(by_cat.items()):
        print(f"\n## {name} ({cwe}) — {len(entries)} candidate(s)")
        print(f"   {note}")
        for fpath, lineno, line in entries[:50]:
            print(f"   {fpath}:{lineno}: {line}")
        if len(entries) > 50:
            print(f"   ... and {len(entries) - 50} more")

    print(f"\n{len(hits)} total candidates across {len(by_cat)} categories.")
    print("Remember: every one of these needs manual verification before it goes in the report.")


if __name__ == "__main__":
    sys.exit(main())
