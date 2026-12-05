#!/usr/bin/env python3
"""Fast triage scan for hygiene, portability, security and supply-chain smells in a source tree.

This is a *triage* tool, not a verdict: it finds candidates quickly so you can read them. Every finding must be fixed,
suppressed with a reason, or explained. It never replaces real static analysis (Semgrep, CodeQL, Bandit, ShellCheck,
gitleaks) -- run those too when available.

Usage:
    python hygiene_scan.py [PATH] [--json] [--fail-on high|medium|low|none] [--min-severity low|medium|high]
                           [--no-tree-checks] [--exclude DIR ...] [--sarif FILE]
                           [--write-baseline FILE | --baseline FILE]

Adopting it in a legacy repo: run once with --write-baseline, commit the file, then CI uses --baseline so only NEW
findings fail the build while the old ones are paid down deliberately.

Suppress a finding on a line with a trailing comment:  # hygiene: ignore[RULE_ID] reason
Skip a fixture file entirely with `hygiene: skip-file <reason>` in its first 5 lines (use sparingly).
Exit code: 1 if any finding at or above --fail-on (default high), else 0. Standard library only.
"""
from __future__ import annotations

import argparse
import ast
import hashlib
import json
import os
import re
import sys
from dataclasses import dataclass, asdict
from pathlib import Path

SEV = {"low": 1, "medium": 2, "high": 3}
SKIP_DIRS = {".git", ".hg", ".svn", "node_modules", "venv", ".venv", "env", "__pycache__", "dist", "build", "target",
             ".tox", ".mypy_cache", ".pytest_cache", ".ruff_cache", "vendor", ".next", ".idea", ".vscode", "coverage"}
TEXT_EXT = {".py", ".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".go", ".rs", ".java", ".kt", ".rb", ".php", ".cs",
            ".sh", ".bash", ".zsh", ".ps1", ".bat", ".cmd", ".yml", ".yaml", ".json", ".toml", ".ini", ".cfg", ".env",
            ".tf", ".sql", ".md", ".txt", ".dockerfile", ".c", ".h", ".cpp", ".hpp", ".gradle", ".properties", ".xml"}
MAX_BYTES = 1_500_000


@dataclass
class Finding:
    rule: str
    severity: str
    path: str
    line: int
    message: str
    snippet: str = ""


# (rule id, severity, regex, message, file-filter regex or None)
LINE_RULES: list[tuple[str, str, str, str, str | None]] = [
    ("SEC001", "high", r"-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----", "Private key material in source", None),
    ("SEC002", "high", r"\bAKIA[0-9A-Z]{16}\b", "Looks like an AWS access key ID", None),
    ("SEC003", "high", r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{50,}\b", "Looks like a GitHub token", None),
    ("SEC004", "high", r"\bxox[abprs]-[A-Za-z0-9-]{10,}\b", "Looks like a Slack token", None),
    ("SEC005", "medium", r"""(?i)\b(?:api[_-]?key|secret|passw(?:or)?d|token|auth)\w*\s*[:=]\s*["'][^"'\s${}<>]{8,}["']""",
     "Possible hard-coded credential (verify; use env/secret manager)", r"(?i)\.(py|js|jsx|ts|tsx|go|rs|java|kt|rb|php|cs|sh|ps1|yml|yaml|json|toml|ini|cfg|env|tf|properties)$"),
    ("SEC006", "high", r"verify\s*=\s*False|rejectUnauthorized\s*:\s*false|InsecureSkipVerify\s*:\s*true|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['\"]?0|curl\s[^\n|]*\s(?:-k|--insecure)\b|CURLOPT_SSL_VERIFYPEER\s*,\s*(?:false|0)", "TLS verification disabled", None),
    ("SEC007", "high", r"\b(?:curl|wget)\b[^\n|]*\|\s*(?:sudo\s+)?(?:ba|z)?sh\b", "Pipes a download straight into a shell", None),
    ("SEC008", "medium", r"\bchmod\s+(?:-R\s+)?(?:0?777|a\+rwx)\b", "World-writable permissions", None),
    ("SEC009", "medium", r"\b(?:pickle|cPickle|marshal|dill)\.loads?\(|\byaml\.load\((?![^)\n]*Loader\s*=\s*(?:yaml\.)?(?:Safe|CSafe)Loader)", "Unsafe deserialization if input is untrusted", r"\.py$"),
    ("SEC010", "medium", r"\b(?:eval|exec)\s*\(|\bnew Function\s*\(|\bvm\.runIn(?:New|This)Context\s*\(", "Dynamic code execution", r"\.(py|js|jsx|ts|tsx|mjs|cjs)$"),
    ("SEC011", "medium", r"""(?i)(?:execute|query|raw)\s*\(\s*(?:f["']|["'][^"'\n]*["']\s*(?:%|\+|\.format\())""", "SQL built with string formatting (use parameters)", r"\.(py|js|ts|rb|php|java|kt|cs|go)$"),
    ("SEC012", "low", r"\b(?:md5|sha1)\b\s*\(", "Weak hash (fine for checksums, never for security)", r"\.(py|js|ts|go|java|kt|rb|php|cs)$"),
    ("SEC013", "medium", r"dangerouslySetInnerHTML|\.innerHTML\s*=|\bv-html\b", "Raw HTML sink: ensure content is sanitized", r"\.(js|jsx|ts|tsx|vue|html)$"),
    ("SEC014", "medium", r"(?i)\bnpm\s+(?:install|i)\b(?![^\n]*--ignore-scripts)|\byarn\s+install\b(?![^\n]*--ignore-scripts)", "CI/automation installs run package install scripts (prefer `npm ci --ignore-scripts`)", r"(?i)(\.github/workflows/.*\.ya?ml|Dockerfile|\.gitlab-ci\.yml|\.sh)$"),
    ("PORT001", "medium", r"""(?<![\w./-])/tmp/[\w.*-]+""", "Hard-coded /tmp path (use tempfile / os.tmpdir)", r"\.(py|js|ts|go|rs|java|kt|rb)$"),
    ("PORT002", "medium", r"""["'][A-Za-z]:\\\\?[\w\\ .-]+""", "Hard-coded Windows drive path", r"\.(py|js|ts|go|rs|java|kt|rb|cs)$"),
    ("PORT003", "low", r"""["']/(?:home|Users)/[\w.-]+/""", "Hard-coded home directory path", r"\.(py|js|ts|go|rs|java|kt|rb|sh|yml|yaml|json|toml)$"),
    ("PORT004", "low", r"""#!\s*/bin/bash\b""", "Hard-coded /bin/bash (use `#!/usr/bin/env bash`, or POSIX sh if portable)", r"\.sh$"),
    ("PORT005", "medium", r"\bsed\s+-i\s+['\"]", "`sed -i` differs on macOS/BSD (needs `-i ''`); avoid or use a portable approach", r"\.(sh|bash|yml|yaml|mk)$|Makefile$"),
    ("REL001", "high", r"\|\|\s*true\b", "`|| true` swallows failures", r"\.(sh|bash|yml|yaml|mk|Dockerfile)$|Makefile$|Dockerfile$"),
    ("REL002", "medium", r"\bcatch\s*\([^)]*\)\s*\{\s*\}|\.catch\(\s*\(\s*\)\s*=>\s*\{\s*\}\s*\)", "Empty catch block swallows errors", r"\.(js|jsx|ts|tsx|java|kt|cs|php)$"),
    ("REL003", "medium", r"""(?i)\brequests\.(?:get|post|put|delete|patch|head|request)\((?![^)\n]*timeout)""", "HTTP call without timeout (defaults to waiting forever)", r"\.py$"),
    ("REL004", "low", r"\b(?:TODO|FIXME|HACK|XXX)\b(?![(\[@])", "TODO without owner or ticket, e.g. TODO(name): ... or TODO(#123)", r"\.(py|js|jsx|ts|tsx|go|rs|java|kt|rb|php|cs|sh|c|h|cpp|hpp)$"),
    ("DOCK001", "medium", r"(?im)^\s*FROM\s+[^\s@]+:latest\b|^\s*FROM\s+[^\s:@]+\s*(?:AS\s+\w+)?\s*$", "Docker base image unpinned (`latest` or no tag); pin tag and ideally digest", r"(?i)Dockerfile[\w.-]*$|\.dockerfile$"),
    ("DOCK002", "low", r"(?im)^\s*ADD\s+https?://", "Docker ADD from URL (use curl with checksum verification)", r"(?i)Dockerfile[\w.-]*$|\.dockerfile$"),
    ("GHA001", "medium", r"""(?m)^\s*-?\s*uses:\s*(?!\./|docker://)[\w./-]+@(?![0-9a-f]{40}\b)[^\s#]+""", "GitHub Action not pinned to a full commit SHA", r"\.github/(workflows|actions)/.*\.ya?ml$"),
    ("GHA002", "high", r"\bpull_request_target\b", "pull_request_target runs with secrets in the base context: never check out or run untrusted PR code under it", r"\.github/workflows/.*\.ya?ml$"),
    ("IAC001", "medium", r"0\.0\.0\.0/0|(?<![\w:])::/0", "Open to the entire internet: confirm the port and purpose (SSH, databases and admin ports must never be)", r"\.(tf|tfvars|ya?ml|json|template|bicep)$"),
    ("IAC002", "high", r"""(?i)["']?actions?["']?\s*[:=]\s*(?:\[\s*)?["']\*["']""", "IAM policy grants all actions (`*`); scope to the specific actions and resources", r"\.(tf|ya?ml|json|template|bicep)$"),
    ("IAC003", "high", r"\bprivileged\s*:\s*true\b", "Privileged container: full host access", r"\.ya?ml$"),
    ("IAC004", "medium", r"\b(?:hostNetwork|hostPID|hostIPC)\s*:\s*true\b|allowPrivilegeEscalation\s*:\s*true|runAsUser\s*:\s*0\b|runAsNonRoot\s*:\s*false", "Pod weakens isolation (host namespace, privilege escalation or root)", r"\.ya?ml$"),
    ("IAC005", "medium", r"^\s*-?\s*image\s*:\s*\S+:latest\b", "Kubernetes/compose image uses :latest; pin tag and digest", r"\.ya?ml$"),
    ("IAC006", "medium", r"""(?i)\b(?:publicly_accessible|map_public_ip_on_launch)\s*=\s*true|\bacl\s*=\s*"public-read(?:-write)?\"""", "Publicly accessible resource: confirm it is intentional", r"\.tf$"),
    ("IAC007", "medium", r"(?i)\b(?:storage_encrypted|encrypted|enable_key_rotation)\s*=\s*false\b", "Encryption or key rotation disabled", r"\.tf$"),
    ("POLY001", "medium", r"""\b(?:exec|execSync)\s*\(\s*(?:`[^`]*\$\{|["'][^"']*["']\s*\+)""", "Shell command built from variables (command injection); use execFile/spawn with an argument array", r"\.(js|jsx|ts|tsx|mjs|cjs)$"),
    ("POLY002", "medium", r"(?i)(?:token|secret|password|nonce|session|api[_-]?key)[^\n]{0,40}Math\.random\(\)|Math\.random\(\)[^\n]{0,40}(?:token|secret|password|nonce|session)", "Math.random() is not cryptographically secure; use crypto.randomBytes / crypto.getRandomValues", r"\.(js|jsx|ts|tsx|mjs|cjs)$"),
    ("POLY003", "medium", r"""exec\.Command(?:Context)?\(\s*(?:ctx\s*,\s*)?["'](?:sh|bash)["']\s*,\s*["']-c["']|Runtime\.getRuntime\(\)\.exec\(""", "Shell or runtime exec: avoid building commands from input; pass argument arrays", r"\.(go|java|kt)$"),
    ("POLY004", "medium", r"\bunserialize\s*\(|\bMarshal\.load\(|\bnew\s+ObjectInputStream\(", "Deserialization of possibly untrusted data", r"\.(php|rb|java|kt)$"),
    ("GHA003", "medium", r"\$\{\{\s*github\.(?:event\.(?:issue|pull_request|comment|review|head_commit|commits)[\w.\[\]*]*|head_ref)\s*\}\}", "Untrusted event data interpolated in a workflow (script-injection risk if used in `run:`; pass via env)", r"\.github/workflows/.*\.ya?ml$"),
]
LINE_RULES_C = [(r, s, re.compile(p), m, re.compile(f) if f else None) for r, s, p, m, f in LINE_RULES]
SKIP_FILE = re.compile(r"hygiene:\s*skip-file", re.I)  # in the first 5 lines: skip the whole file (fixtures only; say why)
SUPPRESS = re.compile(r"hygiene:\s*ignore(?:\[([A-Z0-9, ]+)\])?", re.I)


SECRET_RULES = {"SEC001", "SEC002", "SEC003", "SEC004", "SEC005"}
_QUOTED = re.compile(r"""(["'])([^"'\n]{8,})\1""")


def redact(line: str, rule: str, rx: "re.Pattern[str]") -> str:
    """Never echo a credential into a report, log or chat transcript: mask the matched value."""
    if rule == "SEC005":
        return _QUOTED.sub(lambda m: f"{m.group(1)}{m.group(2)[:3]}...[REDACTED]{m.group(1)}", line)
    m = rx.search(line)
    if not m:
        return line
    return line[: m.start()] + m.group(0)[:4] + "...[REDACTED]" + line[m.end():]


def iter_files(root: Path, excludes: set[str]):
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS and d not in excludes)
        for fn in sorted(filenames):
            p = Path(dirpath, fn)
            ext = p.suffix.lower()
            if ext in TEXT_EXT or fn in {"Dockerfile", "Makefile", ".env", ".gitignore"} or fn.startswith("Dockerfile"):
                try:
                    if p.stat().st_size <= MAX_BYTES:
                        yield p
                except OSError:
                    continue


def suppressed(line: str, rule: str) -> bool:
    m = SUPPRESS.search(line)
    if not m:
        return False
    return m.group(1) is None or rule in {x.strip().upper() for x in m.group(1).split(",")}


def suppressed_near(lines: list[str], ln: int, rule: str) -> bool:
    """Suppression comment may sit on the finding's line, the line above, or the line below (e.g. an except body)."""
    return any(0 < i <= len(lines) and suppressed(lines[i - 1], rule) for i in (ln, ln - 1, ln + 1))


def scan_lines(path: Path, rel: str, text: str) -> list[Finding]:
    out: list[Finding] = []
    all_lines = text.splitlines()
    prose = path.suffix.lower() in {".md", ".txt", ".rst"}   # docs discuss anti-patterns: only look for real secrets there
    for ln, line in enumerate(all_lines, 1):
        if len(line) > 2000:
            continue
        specific_secret = False
        for rule, sev, rx, msg, ff in LINE_RULES_C:
            if ff and not ff.search(rel.replace(os.sep, "/")):
                continue
            if prose and rule not in {"SEC001", "SEC002", "SEC003", "SEC004"}:
                continue
            if rx.search(line) and not suppressed_near(all_lines, ln, rule):
                # skip obvious doc/example/test placeholders for credential-ish rules
                if rule == "SEC005" and (specific_secret or re.search(r"(?i)example|placeholder|changeme|your[_-]|dummy|xxxx|<[^>]+>|\$\{|os\.environ|getenv", line)):
                    continue
                if rule in {"SEC001", "SEC002", "SEC003", "SEC004"}:
                    specific_secret = True
                shown = redact(line, rule, rx) if rule in SECRET_RULES else line
                out.append(Finding(rule, sev, rel, ln, msg, shown.strip()[:160]))
    return out


class PyVisitor(ast.NodeVisitor):
    def __init__(self, rel: str, lines: list[str]):
        self.rel, self.lines, self.findings = rel, lines, []

    def add(self, rule: str, sev: str, node: ast.AST, msg: str):
        ln = getattr(node, "lineno", 1)
        src = self.lines[ln - 1] if 0 < ln <= len(self.lines) else ""
        if not suppressed_near(self.lines, ln, rule):
            self.findings.append(Finding(rule, sev, self.rel, ln, msg, src.strip()[:160]))

    def visit_ExceptHandler(self, node: ast.ExceptHandler):
        broad = node.type is None or (isinstance(node.type, ast.Name) and node.type.id in {"Exception", "BaseException"})
        body_trivial = all(isinstance(b, (ast.Pass, ast.Continue)) or (isinstance(b, ast.Expr) and isinstance(getattr(b, "value", None), ast.Constant)) for b in node.body)
        reraises = any(isinstance(n, ast.Raise) for n in ast.walk(node))
        if node.type is None and reraises:
            self.add("PY010", "low", node, "Bare `except:` that re-raises (acceptable cleanup idiom; `try/finally` or `except BaseException` is clearer)")
        elif node.type is None:
            self.add("PY001", "high", node, "Bare `except:` (also catches KeyboardInterrupt/SystemExit)")
        elif broad and body_trivial:
            self.add("PY002", "high", node, "`except Exception: pass` swallows errors silently")
        elif broad and not any(isinstance(n, ast.Raise) for n in ast.walk(node)):
            self.add("PY003", "low", node, "Broad `except Exception` without re-raise: confirm it logs with context and is intentional")
        self.generic_visit(node)

    def visit_Call(self, node: ast.Call):
        name = ast.unparse(node.func) if hasattr(ast, "unparse") else ""
        if name in {"open", "io.open", "codecs.open"} or name.endswith(".read_text") or name.endswith(".write_text"):
            mode = None
            if name.endswith("open") and len(node.args) >= 2 and isinstance(node.args[1], ast.Constant):
                mode = node.args[1].value
            for kw in node.keywords:
                if kw.arg == "mode" and isinstance(kw.value, ast.Constant):
                    mode = kw.value.value
            binary = isinstance(mode, str) and "b" in mode
            has_enc = any(kw.arg == "encoding" for kw in node.keywords) or (name.endswith("_text") and len(node.args) >= (1 if name.endswith("read_text") else 2))
            if not binary and not has_enc and not any(kw.arg is None for kw in node.keywords):
                self.add("PY004", "medium", node, "Text-mode file access without explicit encoding (locale default differs per OS)")
        if name.startswith("subprocess.") or name in {"os.system", "os.popen"}:
            if name in {"os.system", "os.popen"}:
                self.add("PY005", "high", node, f"{name} runs a shell string; use subprocess with an argument list")
            for kw in node.keywords:
                if kw.arg == "shell" and isinstance(kw.value, ast.Constant) and kw.value.value is True:
                    self.add("PY005", "high", node, "subprocess with shell=True (injection and portability risk)")
        if name in {"datetime.now", "datetime.datetime.now", "datetime.utcnow", "datetime.datetime.utcnow"}:
            if name.endswith("utcnow"):
                self.add("PY006", "medium", node, "datetime.utcnow() is naive and deprecated; use datetime.now(timezone.utc)")
            elif not node.args and not node.keywords:
                self.add("PY006", "low", node, "datetime.now() without tz is naive; prefer timezone-aware UTC")
        if name in {"hashlib.md5", "hashlib.sha1"}:
            self.add("PY007", "low", node, f"{name}: fine for checksums, not for security (use usedforsecurity=False to document)")
        if name == "random.seed" or (name.startswith("random.") and name.split(".")[-1] in {"random", "randint", "choice"}):
            pass
        self.generic_visit(node)

    def visit_FunctionDef(self, node):
        for d in list(node.args.defaults) + [d for d in node.args.kw_defaults if d is not None]:
            if isinstance(d, (ast.List, ast.Dict, ast.Set)) or (isinstance(d, ast.Call) and isinstance(d.func, ast.Name) and d.func.id in {"list", "dict", "set"}):
                self.add("PY008", "medium", d, f"Mutable default argument in `{node.name}`")
        self.generic_visit(node)

    visit_AsyncFunctionDef = visit_FunctionDef

    def visit_Assert(self, node: ast.Assert):
        if "test" not in self.rel.lower():
            self.add("PY009", "low", node, "assert in non-test code is stripped under `python -O`; do not use for validation")
        self.generic_visit(node)


def scan_python(rel: str, text: str) -> list[Finding]:
    try:
        tree = ast.parse(text)
    except (SyntaxError, ValueError):
        return [Finding("PY000", "low", rel, 1, "File does not parse as Python (syntax error or other version)")]
    v = PyVisitor(rel, text.splitlines())
    v.visit(tree)
    return v.findings


def file_checks(rel: str, text: str) -> list[Finding]:
    out: list[Finding] = []
    r = rel.replace(os.sep, "/")
    name = r.rsplit("/", 1)[-1]
    if re.search(r"\.github/workflows/[^/]+\.ya?ml$", r) and not re.search(r"(?m)^\s*permissions\s*:", text):
        out.append(Finding("GHA004", "medium", rel, 1, "Workflow sets no `permissions:`; the default token may be read-write. Declare least privilege per workflow/job"))
    if (name.startswith("Dockerfile") or name.endswith(".dockerfile")) and re.search(r"(?im)^\s*FROM\s", text) and not re.search(r"(?im)^\s*USER\s+(?!root\b)\S+", text):
        out.append(Finding("DOCK003", "low", rel, 1, "Dockerfile never switches to a non-root USER"))
    if re.search(r"\.github/dependabot\.ya?ml$", r) and not re.search(r"(?m)^\s*cooldown\s*:", text):
        out.append(Finding("DEP001", "low", rel, 1, "Dependabot config has no `cooldown:` (delay adopting brand-new releases; see security.md H.7)"))
    return out


def tree_checks(root: Path) -> list[Finding]:
    out: list[Finding] = []
    names = {p.name for p in root.iterdir()} if root.is_dir() else set()
    lower = {n.lower() for n in names}

    def add(rule, sev, msg):
        out.append(Finding(rule, sev, ".", 0, msg))

    has_code = any(n in names for n in ("pyproject.toml", "setup.py", "package.json", "go.mod", "Cargo.toml", "pom.xml", "build.gradle", "build.gradle.kts", "requirements.txt"))
    if not has_code:
        return out
    if not any(n.startswith("readme") for n in lower):
        add("TREE001", "medium", "No README at repository root")
    lock_ok = any(n in names for n in ("package-lock.json", "pnpm-lock.yaml", "yarn.lock", "poetry.lock", "uv.lock", "Pipfile.lock", "Cargo.lock", "go.sum", "pylock.toml", "bun.lockb", "gradle.lockfile")) or (
        "requirements.txt" in names and "--hash=" in (root / "requirements.txt").read_text(encoding="utf-8", errors="ignore"))
    if not lock_ok and not ("go.mod" in names and "go.sum" in names):
        add("TREE002", "medium", "No lockfile found (pin and lock dependencies; commit the lockfile for applications)")
    if not any((root / d).is_dir() for d in ("tests", "test", "spec", "__tests__")) and not any(root.glob("test_*.py")) and not any(root.glob("*_test.go")):
        add("TREE003", "medium", "No tests directory found")
    if not (root / ".github" / "workflows").is_dir() and not any(n in names for n in (".gitlab-ci.yml", "Jenkinsfile", ".circleci", "azure-pipelines.yml", "buildkite.yml", ".buildkite")):
        add("TREE004", "low", "No CI configuration found")
    if ".env" in names:
        gi = (root / ".gitignore").read_text(encoding="utf-8", errors="ignore") if ".gitignore" in names else ""
        if not re.search(r"(?m)^\s*/?\.env\s*$", gi):
            add("TREE005", "high", ".env exists and is not in .gitignore (secrets may be committed)")
    if ".gitignore" not in names:
        add("TREE006", "low", "No .gitignore")
    if not any((root / ".github" / n).exists() for n in ("dependabot.yml", "dependabot.yaml")) and not any(n in names for n in ("renovate.json", "renovate.json5", ".renovaterc", ".renovaterc.json")):
        add("TREE009", "low", "No automated dependency update config (Dependabot/Renovate), so security patches rely on someone remembering")
    if "SECURITY.md" not in names and not (root / ".github" / "SECURITY.md").exists():
        add("TREE007", "low", "No SECURITY.md (add a private reporting channel for anything others will use)")
    if not any(n in names for n in (".gitattributes", ".editorconfig")):
        add("TREE008", "low", "No .gitattributes/.editorconfig (line endings and encoding drift across OSes)")
    return out


def fingerprint(f: Finding) -> str:
    """Stable across line-number shifts: rule + path + normalized (redacted) snippet."""
    norm = re.sub(r"\s+", " ", f.snippet).strip()
    return hashlib.sha1(f"{f.rule}|{f.path.replace(os.sep, '/')}|{norm}".encode("utf-8")).hexdigest()[:16]


def to_sarif(findings: list[Finding]) -> dict:
    level = {"high": "error", "medium": "warning", "low": "note"}
    rules = {}
    for f in findings:
        rules.setdefault(f.rule, {"id": f.rule, "shortDescription": {"text": f.message}, "defaultConfiguration": {"level": level[f.severity]}})
    results = [{"ruleId": f.rule, "level": level[f.severity], "message": {"text": f.message},
                "partialFingerprints": {"hygieneFingerprint/v1": fingerprint(f)},
                "locations": [{"physicalLocation": {"artifactLocation": {"uri": f.path.replace(os.sep, "/")},
                                                    "region": {"startLine": max(f.line, 1)}}}]} for f in findings]
    return {"version": "2.1.0", "$schema": "https://json.schemastore.org/sarif-2.1.0.json",
            "runs": [{"tool": {"driver": {"name": "engineer-hygiene-scan", "rules": list(rules.values())}}, "results": results}]}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("path", nargs="?", default=".")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--fail-on", choices=["high", "medium", "low", "none"], default="high")
    ap.add_argument("--min-severity", choices=["low", "medium", "high"], default="low")
    ap.add_argument("--no-tree-checks", action="store_true")
    ap.add_argument("--exclude", nargs="*", default=[], help="extra directory names to skip")
    ap.add_argument("--sarif", metavar="FILE", help="also write SARIF 2.1.0 results (GitHub code scanning, IDEs)")
    ap.add_argument("--write-baseline", metavar="FILE", help="record current findings as accepted legacy debt and exit 0")
    ap.add_argument("--baseline", metavar="FILE", help="ignore findings recorded in this baseline; report only new ones")
    args = ap.parse_args()
    root = Path(args.path).resolve()
    if not root.exists():
        print(f"error: {root} does not exist", file=sys.stderr)
        return 2
    findings: list[Finding] = []
    files = [root] if root.is_file() else list(iter_files(root, set(args.exclude)))
    base = root.parent if root.is_file() else root
    for p in files:
        rel = str(p.relative_to(base))
        try:
            text = p.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        if SKIP_FILE.search("\n".join(text.splitlines()[:5])):
            continue  # test fixtures and rule definitions may contain deliberate bad samples
        findings += scan_lines(p, rel, text)
        findings += file_checks(rel, text)
        if p.suffix == ".py":
            findings += scan_python(rel, text)
    if root.is_dir() and not args.no_tree_checks:
        findings += tree_checks(root)
    # de-duplicate (line-rule and AST rule can overlap) and filter
    seen, uniq = set(), []
    for f in findings:
        key = (f.rule, f.path, f.line)
        if key not in seen and SEV[f.severity] >= SEV[args.min_severity]:
            seen.add(key)
            uniq.append(f)
    uniq.sort(key=lambda f: (-SEV[f.severity], f.path, f.line))
    if args.write_baseline:
        with open(args.write_baseline, "w", encoding="utf-8", newline="\n") as fh:
            json.dump(sorted({fingerprint(f) for f in uniq}), fh, indent=1)
        print(f"baseline written: {len({fingerprint(f) for f in uniq})} fingerprints -> {args.write_baseline}")
        return 0
    baselined = 0
    if args.baseline:
        try:
            with open(args.baseline, encoding="utf-8") as fh:
                known = set(json.load(fh))
        except (OSError, ValueError) as exc:
            print(f"error: cannot read baseline: {exc}", file=sys.stderr)
            return 2
        kept = [f for f in uniq if fingerprint(f) not in known]
        baselined, uniq = len(uniq) - len(kept), kept
    if args.sarif:
        with open(args.sarif, "w", encoding="utf-8", newline="\n") as fh:
            json.dump(to_sarif(uniq), fh, indent=1)
    counts = {s: sum(1 for f in uniq if f.severity == s) for s in ("high", "medium", "low")}
    if args.json:
        print(json.dumps({"root": str(root), "files_scanned": len(files), "counts": counts, "baselined": baselined, "findings": [asdict(f) for f in uniq]}, indent=2))
    else:
        for f in uniq:
            loc = f"{f.path}:{f.line}" if f.line else f.path
            print(f"[{f.severity.upper():6}] {f.rule:8} {loc}  {f.message}" + (f"\n           {f.snippet}" if f.snippet else ""))
        print(f"\nscanned {len(files)} files: {counts['high']} high, {counts['medium']} medium, {counts['low']} low" + (f" ({baselined} baselined, not shown)" if baselined else ""))
    if args.fail_on != "none" and any(SEV[f.severity] >= SEV[args.fail_on] for f in uniq):
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
