#!/usr/bin/env python3
"""Self-tests for the bundled scripts. Run: python test_scripts.py  (standard library only; exits non-zero on failure)."""
# hygiene: skip-file deliberate bad samples used as scanner test fixtures; fake secrets are built at runtime
from __future__ import annotations

import contextlib
import importlib.util
import io
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
# Fake credentials are assembled at runtime so repository secret scanners never see a literal.
PRIV = "-----BEGIN RSA " + "PRIVATE KEY-----"
AWS = "AKIA" + "IOSFODNN7EXAMPLE"
GHP = "ghp_" + "abcdefghijklmnopqrstuvwxyz0123456789"
SKL = "sk_live_" + "abcdef1234567890"


def load(name: str):
    spec = importlib.util.spec_from_file_location(name, HERE / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod  # required by dataclasses under `from __future__ import annotations`
    spec.loader.exec_module(mod)
    return mod


hy, gr, nd, pe = load("hygiene_scan"), load("gate_report"), load("new_doc"), load("probe_env")


def run_main(mod, argv):
    old = sys.argv
    sys.argv = [mod.__name__] + list(argv)
    out, err = io.StringIO(), io.StringIO()
    try:
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = mod.main()
    finally:
        sys.argv = old
    return code, out.getvalue(), err.getvalue()


class Tree:
    """Temp directory helper."""
    def __enter__(self):
        self._td = tempfile.TemporaryDirectory()
        self.root = Path(self._td.name)
        return self

    def __exit__(self, *a):
        self._td.cleanup()

    def write(self, rel, text):
        p = self.root / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding="utf-8")
        return p

    def scan(self, *extra):
        code, out, err = run_main(hy, [str(self.root), "--no-tree-checks", "--json", *extra])
        return code, json.loads(out), out


class HygieneRules(unittest.TestCase):
    CASES = {  # rule -> (relative path, content that must trigger it)
        "SEC001": ("a.py", f'k = "{PRIV}"\n'),
        "SEC002": ("a.py", f'k = "{AWS}"\n'),
        "SEC006": ("a.py", "requests.get(u, verify=False, timeout=3)\n"),
        "SEC007": ("run.sh", "curl -sSL https://x.test/i.sh | sh\n"),
        "PY001": ("a.py", "try:\n    f()\nexcept:\n    pass\n"),
        "PY002": ("a.py", "try:\n    f()\nexcept Exception:\n    pass\n"),
        "PY004": ("a.py", "d = open(p).read()\n"),
        "PY005": ("a.py", "import subprocess\nsubprocess.run('ls ' + p, shell=True)\n"),
        "PY008": ("a.py", "def f(x, items=[]):\n    return items\n"),
        "GHA001": (".github/workflows/ci.yml", "permissions: {}\njobs:\n  b:\n    steps:\n      - uses: actions/checkout@v4\n"),
        "GHA002": (".github/workflows/ci.yml", "permissions: {}\non: pull_request_target\n"),
        "GHA004": (".github/workflows/ci.yml", "on: push\njobs: {}\n"),
        "DOCK001": ("Dockerfile", "FROM python:latest\nUSER app\n"),
        "DOCK003": ("Dockerfile", "FROM python:3.12\n"),
        "IAC001": ("main.tf", 'cidr_blocks = ["0.0.0.0/0"]\n'),
        "IAC002": ("main.tf", 'actions = ["*"]\n'),
        "IAC003": ("pod.yaml", "securityContext:\n  privileged: true\n"),
        "POLY001": ("a.js", "exec(`ls ${d}`);\n"),
        "REL004": ("a.py", "# TODO: fix later\n"),
        "REL001": ("run.sh", "rm -rf build || true\n"),
    }

    def test_each_rule_fires(self):
        for rule, (rel, content) in self.CASES.items():
            with self.subTest(rule=rule), Tree() as t:
                t.write(rel, content)
                _, data, _ = t.scan()
                self.assertIn(rule, {f["rule"] for f in data["findings"]}, data["findings"])

    def test_clean_code_has_no_medium_or_high_findings(self):
        with Tree() as t:
            t.write("ok.py", 'import subprocess\nfrom datetime import datetime, timezone\n'
                    'def f(path, items=None):\n    with open(path, encoding="utf-8") as fh:\n        d = fh.read()\n'
                    '    try:\n        g()\n    except Exception:\n        raise\n'
                    '    subprocess.run(["ls", path], check=True, timeout=5)\n    return datetime.now(timezone.utc)\n# TODO(sam): ok\n')
            t.write(".github/workflows/ci.yml", "permissions:\n  contents: read\njobs:\n  b:\n    steps:\n      - uses: actions/checkout@8f152de45cc393bb48ce5d89d36b731f54556e65\n")
            t.write("Dockerfile", "FROM python:3.12-slim@sha256:" + "a" * 64 + "\nUSER app\n")
            _, data, _ = t.scan("--min-severity", "medium")
            self.assertEqual(data["findings"], [])

    def test_bare_except_that_reraises_is_low_not_high(self):
        with Tree() as t:
            t.write("a.py", "try:\n    f()\nexcept:\n    cleanup()\n    raise\n")
            _, data, _ = t.scan()
            self.assertEqual({(f["rule"], f["severity"]) for f in data["findings"]}, {("PY010", "low")})

    def test_suppression_same_line_and_adjacent(self):
        with Tree() as t:
            t.write("a.py", "d = open(p).read()  # hygiene: ignore[PY004] bytes path, text intended\n"
                    "try:\n    f()\nexcept Exception:\n    pass  # hygiene: ignore[PY002] cleanup\n")
            _, data, _ = t.scan("--min-severity", "medium")
            self.assertEqual(data["findings"], [])

    def test_suppression_works_for_line_rules_and_is_rule_specific(self):
        with Tree() as t:
            t.write("ok.sh", "curl -sSL https://x.test/i.sh | sh  # hygiene: ignore[SEC007] pinned internal mirror\n")
            t.write("wrong.sh", "curl -sSL https://x.test/i.sh | sh  # hygiene: ignore[PORT004] wrong rule id\n")
            t.write("blanket.sh", "rm -rf build || true  # hygiene: ignore intentional best-effort cleanup\n")
            _, data, _ = t.scan("--min-severity", "medium")
            hits = {(f["path"], f["rule"]) for f in data["findings"]}
            self.assertNotIn(("ok.sh", "SEC007"), hits)
            self.assertIn(("wrong.sh", "SEC007"), hits)
            self.assertNotIn(("blanket.sh", "REL001"), hits)

    def test_secrets_are_never_echoed(self):
        secret_a, secret_b = AWS, GHP
        with Tree() as t:
            t.write("a.py", f'A = "{secret_a}"\nT = "{secret_b}"\nAPI_KEY = "{SKL}"\n')
            sarif = t.root / "o.sarif"
            _, data, raw = t.scan("--sarif", str(sarif))
            blob = raw + sarif.read_text(encoding="utf-8")
            for secret in (secret_a, secret_b, SKL):
                self.assertNotIn(secret, blob)
            self.assertTrue(any(f["rule"] == "SEC002" for f in data["findings"]))

    def test_skip_file_directive_only_counts_in_the_header(self):
        with Tree() as t:
            t.write("fixture.py", "# hygiene: skip-file deliberate sample\ntry:\n    f()\nexcept:\n    pass\n")
            t.write("late.py", "\n\n\n\n\n\n# hygiene: skip-file too late to count\ntry:\n    f()\nexcept:\n    pass\n")
            _, data, _ = t.scan()
            self.assertEqual({f["path"] for f in data["findings"]}, {"late.py"})

    def test_prose_files_only_report_real_secrets(self):
        with Tree() as t:
            t.write("guide.md", "Never run `curl https://x.test/i.sh | sh` or set verify=False.\n- TODO: write this section\n")
            t.write("leak.md", f"token: {GHP}\n")
            _, data, _ = t.scan()
            self.assertEqual({(f["path"], f["rule"]) for f in data["findings"]}, {("leak.md", "SEC003")})

    def test_exit_codes(self):
        with Tree() as t:
            t.write("a.py", "x = 1\n")
            self.assertEqual(run_main(hy, [str(t.root), "--no-tree-checks"])[0], 0)
            t.write("b.py", "try:\n    f()\nexcept:\n    pass\n")
            self.assertEqual(run_main(hy, [str(t.root), "--no-tree-checks"])[0], 1)
            self.assertEqual(run_main(hy, [str(t.root), "--no-tree-checks", "--fail-on", "none"])[0], 0)
        self.assertEqual(run_main(hy, ["/definitely/not/here"])[0], 2)

    def test_baseline_only_reports_new_findings(self):
        with Tree() as t:
            t.write("a.py", "d = open(p).read()\n")
            base = t.root / "base.json"
            self.assertEqual(run_main(hy, [str(t.root), "--no-tree-checks", "--write-baseline", str(base)])[0], 0)
            _, data, _ = t.scan("--baseline", str(base))
            self.assertEqual(data["findings"], [])
            self.assertEqual(data["baselined"], 1)
            t.write("c.py", "e = open(q).read()\n")
            _, data, _ = t.scan("--baseline", str(base))
            self.assertEqual([f["path"] for f in data["findings"]], ["c.py"])

    def test_sarif_is_well_formed(self):
        with Tree() as t:
            t.write("a.py", "d = open(p).read()\n")
            sarif = t.root / "o.sarif"
            _, data, _ = t.scan("--sarif", str(sarif))
            doc = json.loads(sarif.read_text(encoding="utf-8"))
            self.assertEqual(doc["version"], "2.1.0")
            self.assertEqual(len(doc["runs"][0]["results"]), len(data["findings"]))
            self.assertGreaterEqual(doc["runs"][0]["results"][0]["locations"][0]["physicalLocation"]["region"]["startLine"], 1)

    def test_tree_checks(self):
        with Tree() as t:
            t.write("package.json", "{}")
            t.write(".env", "S=1\n")
            code, out, _ = run_main(hy, [str(t.root), "--json"])
            rules = {f["rule"] for f in json.loads(out)["findings"]}
            self.assertTrue({"TREE001", "TREE002", "TREE005"} <= rules)
            self.assertEqual(code, 1)  # committed .env is high


class GateReport(unittest.TestCase):
    def test_unevidenced_and_hedged_claims_are_rejected(self):
        for ev in ("", "works", "should pass", "probably fine in CI"):
            _, problems = gr.build({"checks": [{"name": "x", "status": "verified", "evidence": ev}]})
            self.assertTrue(problems, ev)
        _, problems = gr.build({"checks": [{"name": "x", "status": "verified", "evidence": "pytest: 14 passed in 2.1s"}]})
        self.assertEqual(problems, [])

    def test_failed_check_is_a_problem_and_listed_first(self):
        text, problems = gr.build({"checks": [{"name": "dup", "status": "failed", "evidence": "3 dups"}]})
        self.assertIn("FAILED", text)
        self.assertTrue(problems)

    def test_bad_status_raises(self):
        with self.assertRaises(ValueError):
            gr.build({"checks": [{"name": "x", "status": "bogus"}]})

    def test_run_without_execute_claims_nothing(self):
        text, _ = gr.build({"checks": [{"name": "t", "run": [sys.executable, "-c", "pass"]}]})
        self.assertIn("not executed", text)
        self.assertNotIn("## Verified (what was run and the result)\n- t", text)

    def test_execute_captures_real_results(self):
        py = sys.executable
        text, problems = gr.build({"checks": [
            {"name": "ok", "run": [py, "-c", "print('hello')"]},
            {"name": "bad", "run": [py, "-c", "import sys; sys.exit(3)"]},
            {"name": "guard", "run": [py, "-c", "import sys; sys.exit(1)"], "expect_fail": True},
            {"name": "missing", "run": "no-such-tool-xyz --v"},
        ]}, execute=True)
        self.assertIn("exit 0", text)
        self.assertIn("exit 3", text)
        self.assertIn("command not found", text)
        self.assertEqual([p for p in problems if "guard" in p], [])  # machine evidence is not screened as hedging
        self.assertTrue(any("failed" in p for p in problems))

    def test_cli_exit_codes(self):
        with Tree() as t:
            good = t.write("g.json", json.dumps({"checks": [{"name": "a", "status": "verified", "evidence": "ran 3 tests: OK"}]}))
            self.assertEqual(run_main(gr, [str(good)])[0], 0)
            bad = t.write("b.json", json.dumps({"checks": [{"name": "a", "status": "nope"}]}))
            self.assertEqual(run_main(gr, [str(bad)])[0], 2)


class NewDoc(unittest.TestCase):
    def test_adr_numbering_placeholders_and_no_overwrite(self):
        with Tree() as t:
            d = str(t.root / "docs")
            for title in ("First choice", "Second choice"):
                self.assertEqual(run_main(nd, ["adr", title, "--dir", d])[0], 0)
            names = sorted(p.name for p in (t.root / "docs" / "adr").glob("*.md"))
            self.assertEqual(names, ["0001-first-choice.md", "0002-second-choice.md"])
            body = (t.root / "docs" / "adr" / names[1]).read_text(encoding="utf-8")
            self.assertIn("ADR-0002: Second choice", body)
            self.assertNotIn("{{", body)
            self.assertEqual(run_main(nd, ["design-note", "Same", "--dir", d])[0], 0)
            self.assertEqual(run_main(nd, ["design-note", "Same", "--dir", d])[0], 1)

    def test_every_kind_has_a_template(self):
        for kind, fname in nd.KINDS.items():
            self.assertTrue((nd.TEMPLATES / fname).exists(), kind)


class Probe(unittest.TestCase):
    def test_probe_shape(self):
        d = pe.probe(["python3", "definitely-not-a-tool"], net=False)
        for key in ("os", "python", "encoding", "filesystem", "process", "tools", "network"):
            self.assertIn(key, d)
        self.assertIsNone(d["tools"]["definitely-not-a-tool"])
        json.dumps(d)  # serializable
        self.assertIn("Environment probe", pe.to_markdown(d))


if __name__ == "__main__":
    unittest.main(verbosity=1)
