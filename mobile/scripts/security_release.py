"""Require an explicit review of sensitive changes since the previous Android release."""

from __future__ import annotations

import argparse
import re
import subprocess

SENSITIVE_PREFIXES = (
    ".github/",
    "security-v2/",
    "shared/",
    "mobile/scripts/",
    "mobile/gradle/",
    "web/src/routes/api/",
    "web/src/lib/auth",
    "web/src/lib/session",
    "web/src/lib/blob",
    "web/src/lib/offline",
    "web/src/lib/db/",
    "desktop-v2/release/",
    "storage-coordinator/src/",
    "storage-coordinator/migrations/",
)
SENSITIVE_SEGMENTS = {
    "security",
    "cryptography",
    "auth",
    "authentication",
    "desktop",
    "quickcommand",
    "realtime",
    "sms",
    "work",
}
SENSITIVE_FILES = {
    ".gitignore", ".vercelignore", "mobile/gradlew", "mobile/gradlew.bat",
    "mobile/gradle.properties", "mobile/settings.gradle.kts", "mobile/build.gradle.kts",
    "mobile/app/build.gradle.kts", "mobile/app/proguard-rules.pro",
    "package.json", "pnpm-lock.yaml", "web/package.json", "web/package-lock.json",
    "web/vercel.json", "web/vite.config.ts", "web/src/routes/login.tsx",
    "web/src/components/shell/background-sync.tsx", "web/src/lib/document-events.ts",
    "web/src/lib/pusher.ts", "web/src/lib/realtime-auth.server.ts", "web/src/lib/storage-effects.ts",
    "web/src/modules/spend/lib/realtime.ts",
    "storage-coordinator/package.json", "storage-coordinator/package-lock.json",
    "SecretStore.kt", "PrefsStore.kt", "LifeApi.kt", "LifeRepository.kt", "SnapshotCache.kt",
    "FinanceReportApi.kt", "MainActivity.kt", "LifeApp.kt", "AppContainer.kt",
    "AndroidManifest.xml", "network_security_config.xml", "AGENTS.md",
}


def is_sensitive(path: str, channel: str = "android") -> bool:
    if path.startswith(SENSITIVE_PREFIXES) or path in SENSITIVE_FILES:
        return True
    if path.startswith("mobile/"):
        parts = path.split("/")
        return parts[-1] in SENSITIVE_FILES or any(part in SENSITIVE_SEGMENTS for part in parts)
    if channel == "wpf" and path.startswith("desktop-v2/"):
        return path.startswith(("desktop-v2/Windows/", "desktop-v2/Core/", "desktop-v2/installer/")) or path.endswith(
            (".csproj", "/App.xaml.cs", "/MainWindow.xaml.cs", "/LifeViewModel.cs", ".manifest")
        )
    if channel == "tauri" and path.startswith("desktop/"):
        return path.startswith(("desktop/src-tauri/src/native/", "desktop/src-tauri/capabilities/", "desktop/scripts/")) or path.endswith(
            ("Cargo.toml", "Cargo.lock", "tauri.conf.json", "package.json", "package-lock.json", "settings.js", "index.html")
        )
    return False


def git(*args: str) -> bytes:
    return subprocess.check_output(("git", *args))


def touching_paths(commit: str, channel: str, base: str) -> list[str]:
    if base:
        git("merge-base", "--is-ancestor", base, commit)
    elif channel != "wpf":
        prefix = "android" if channel == "android" else "desktop"
        tags = git("tag", "--merged", commit, "--list", f"{prefix}-v*", "--sort=-version:refname").splitlines()
        pattern = re.compile(fr"{prefix}-v\d+\.\d+\.\d+".encode())
        base = next((tag.decode("ascii") for tag in tags if pattern.fullmatch(tag)), "")
    changes = git("diff", "--name-only", "--no-renames", "-z", base, commit) if base else git(
        "ls-tree", "-r", "--name-only", "-z", commit
    )
    return [path.decode("utf-8", errors="surrogateescape") for path in changes.split(b"\0") if path]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--commit", required=True)
    parser.add_argument("--reviewed-commit", default="")
    parser.add_argument("--channel", choices=("android", "wpf", "tauri"), default="android")
    parser.add_argument("--baseline", default="")
    parser.add_argument("--manual", action="store_true")
    arguments = parser.parse_args()
    if not re.fullmatch("[0-9a-f]{40}", arguments.commit):
        parser.error("Expected the full release commit SHA")
    if arguments.baseline and not re.fullmatch("[0-9a-f]{40}", arguments.baseline):
        parser.error("Expected a full reviewed baseline SHA")
    sensitive = any(is_sensitive(path, arguments.channel)
                    for path in touching_paths(arguments.commit, arguments.channel, arguments.baseline))
    if sensitive and not (arguments.manual and arguments.reviewed_commit == arguments.commit):
        parser.error("Sensitive release. Manually dispatch the exact reviewed commit SHA.")
    protection = "sensitive" if sensitive else "standard"
    print(f"environment={arguments.channel}-{protection}-release")


if __name__ == "__main__":
    main()
