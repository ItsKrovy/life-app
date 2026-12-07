"""Hold native publication until the approved Life App 3.0.0 cutover."""

import argparse
import re
import subprocess


CUTOVER_VERSION = "3.0.0"


def authorize_release(commit, requested_version, reviewed_commit, manual, cutover_published):
    if not re.fullmatch("[0-9a-f]{40}", commit):
        raise ValueError("Expected the full release commit SHA")
    if requested_version == CUTOVER_VERSION or not cutover_published:
        if not (manual and reviewed_commit == commit and requested_version == CUTOVER_VERSION):
            raise ValueError("Dispatch version 3.0.0 from the exact master commit approved for cutover.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--version", default="")
    parser.add_argument("--reviewed-commit", default="")
    parser.add_argument("--manual", action="store_true")
    args = parser.parse_args()

    # All release jobs fetch complete history before entering this check.
    tags = subprocess.check_output(["git", "tag", "--merged", args.commit, "--list", f"v{CUTOVER_VERSION}"], text=True)
    try:
        authorize_release(args.commit, args.version, args.reviewed_commit, args.manual, bool(tags.strip()))
    except ValueError as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
