"""Select the next Android release version from durable release tags."""
import os
import re
import subprocess
from pathlib import Path


def choose_version(tags, manual=""):
    versions = [tuple(map(int, match.groups())) for tag in tags
                if (match := re.fullmatch(r"android-v(\d+)\.(\d+)\.(\d+)", tag))]
    previous = max(versions, default=(1, 2, 1))
    if manual:
        if not re.fullmatch(r"\d+\.\d+\.\d+", manual):
            raise ValueError("Version must use MAJOR.MINOR.PATCH")
        selected = tuple(map(int, manual.split(".")))
        if selected <= previous:
            raise ValueError("Manual version must be greater than the latest Android tag")
    else:
        selected = (*previous[:2], previous[2] + 1)
    return ".".join(map(str, selected))


if __name__ == "__main__":
    tags = subprocess.check_output(["git", "tag", "--list", "android-v*"], text=True).splitlines()
    name = choose_version(tags, os.environ.get("MANUAL_VERSION_NAME", ""))
    # Preserve the existing CI numbering scheme so installed APKs can upgrade.
    code = 10000 + int(os.environ["GITHUB_RUN_NUMBER"]) * 100 + int(os.environ["GITHUB_RUN_ATTEMPT"])
    with Path(os.environ["GITHUB_OUTPUT"]).open("a") as output:
        output.write(f"code={code}\nname={name}\n")
    print(f"Android version: {name} ({code})")
