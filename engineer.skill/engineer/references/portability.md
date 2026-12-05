# Part E: Portability and compatibility

Sections: E.1 Declare the matrix | E.2 Probe the environment | E.3 Operating-system differences | E.4 CPU architecture | E.5 Runtime and dependency compatibility | E.6 Containers and constrained targets | E.7 Verification | E.8 Convenience

"Runs on all systems" = portable by construction, then verified on a declared matrix. Where you cannot verify a target, say so instead of implying it works.

## E.1 Declare the matrix
Before designing: OS and versions, CPU architectures, runtime min and max, container or bare metal, network assumptions (offline, proxied), privilege level, locale. Put it in the README and package metadata (`requires-python`, `engines`, `rust-version`). "Everything" is not a matrix.

## E.2 Probe the environment
Record OS, architecture, runtime versions, default encodings, filesystem case sensitivity, temp directory, available tools, proxy hints: it tells you what you can test and what you must only reason about.

## E.3 Operating-system differences
**Paths and files:** never concatenate paths or hard-code separators (`pathlib`, `path.join`, `std::path`, `filepath.Join`); resolve resources relative to the script, not cwd; expand `~` explicitly. Windows: drive letters, UNC, 260-char limit, reserved names (`CON`, `NUL`, `COM1`), trailing dots and spaces, forbidden characters. Case sensitivity differs (Linux sensitive; Windows and default macOS insensitive; macOS decomposed Unicode names). Use `tempfile`, never hard-coded `/tmp`. Permissions, executable bit and symlinks mean little on Windows. **Open files cannot be deleted or renamed on Windows:** close handles first, retry briefly for antivirus locks, use `os.replace`. File locking differs (advisory POSIX, mandatory Windows, unreliable on network filesystems).
**Text:** `.gitattributes` (`* text=auto eol=lf`, `*.bat`/`*.cmd` as `crlf`) and `.editorconfig`; handle `\n` and `\r\n`; **always pass `encoding="utf-8"`** (never the locale default); handle a UTF-8 BOM from Windows tools; avoid non-ASCII console output unless UTF-8 is ensured.
**Shells and processes:** never build command strings; call programs with an argument list and no shell; resolve with `shutil.which`. Do not assume bash (`/bin/sh` may be dash; macOS has old bash and BSD tools whose `sed -i`, `date`, `readlink -f`, `grep -P`, `xargs -r` differ; Windows has cmd and PowerShell with different quoting). Ship POSIX `sh` plus shellcheck and a PowerShell or Python equivalent, or write tooling in the project's language. Windows lacks POSIX SIGTERM/SIGKILL semantics: use portable shutdown hooks and test Ctrl+C on each OS. Multiprocessing start method differs (`fork` vs `spawn`): guard entry points with `if __name__ == "__main__":`, keep arguments picklable. Detect no-TTY and CI; honour `NO_COLOR`.
**Time, locale, network:** `tzdata` may be missing on Windows; UTC internally; locale changes decimals, sort and case mapping (Turkish i), so never parse machine data with locale functions; `localhost` may resolve to IPv6 first; no hard-coded hosts, ports or proxies; respect `HTTP(S)_PROXY` and corporate CA bundles.

## E.4 CPU architecture
x86-64 and arm64 are both mainstream; native wheels may be missing for one, so prefer pure-language dependencies and verify both. Define byte order explicitly in binary formats; beware padding, alignment, integer widths, signed `char`. Guard SIMD behind runtime feature detection with a fallback. musl vs glibc differ. Respect container CPU and memory limits when sizing pools.

## E.5 Runtime and dependency compatibility
Test minimum **and** maximum supported runtime versions. **Feature-detect, don't version-sniff.** Treat deprecation warnings as errors in CI. Pin the toolchain (`.python-version`, `.nvmrc`, `rust-toolchain.toml`) and lock per platform where needed. Each native extension is a portability risk. Optional features degrade with a clear "install extra X to enable Y". Do not require preinstalled global tools.

## E.6 Containers and constrained targets
Containers: base images pinned by digest, non-root, read-only root filesystem support, small multi-stage images, explicit limits; they do not prove Windows or macOS support. Embedded: budget flash and RAM, no dynamic allocation after init, watchdogs, atomic versioned storage for power loss, short interrupt handlers, verify on hardware or emulator with the real cross-toolchain.

## E.7 Verification
CI matrix (OS x architecture x runtime min/max), failing on any cell. **Fresh-environment install test** following the README literally. Run from a directory with spaces and non-ASCII characters, with a different locale, with CRLF inputs. Emulation (QEMU, Rosetta, Docker multi-arch) for architectures you lack. When a target cannot be run, report "Unverified on <target>; risk: <what could differ>; how to verify: <steps or CI job>", still build portably, and supply the CI config that will verify it.

## E.8 Convenience
One command from clean checkout to working state, one to test; native tooling or a small cross-platform runner (do not require `make` on Windows unless documented). First run works with no configuration. A `doctor` command reporting missing tools, wrong versions, bad permissions, unreachable services, each with the fix. Error messages name OS-specific remedies. Lean artifact the audience actually installs (executable, wheel, image).
