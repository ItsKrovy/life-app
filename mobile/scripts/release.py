"""Publish the signed Android APK before promoting and announcing its R2 release."""
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import uuid4


BUCKET = "software-releases"
ORIGIN = "https://download.glpzghoo.space/"
MANIFEST = "android/latest.json"
WEBHOOK = "https://glpzghoo.vercel.app/api/releases/notify"
VERSION = r"(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})"
APK_LIMIT = 100_000_000
CODE_LIMIT = 2_100_000_000
USER_AGENT = "Life-Android-Release/1.0"
PLAY_BASELINE = {"versionName": "2.0.63", "versionCode": 17003}
RESERVATION_PREFIX = "android-reservation-v"
STORAGE_CLI = Path(__file__).resolve().parents[2] / "desktop-v2/release/storage-cli.mjs"


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


http = build_opener(NoRedirects())


def choose_version(tags, current, manual, additional=()):
    versions = [tuple(map(int, match.groups())) for tag in tags
                if (match := re.fullmatch("android-v" + VERSION, tag))]
    if current:
        versions.append(tuple(map(int, current["versionName"].split("."))))
    versions.extend(tuple(map(int, name.split("."))) for name in additional if name)
    previous = max(versions, default=(1, 2, 1))
    selected = (*previous[:2], previous[2] + 1)
    if manual:
        if not re.fullmatch(VERSION, manual):
            raise ValueError("Version must use MAJOR.MINOR.PATCH")
        selected = tuple(map(int, manual.split(".")))
        if selected <= previous:
            raise ValueError("Manual version must be greater than the latest Android release")
    name = ".".join(map(str, selected))
    if not re.fullmatch(VERSION, name):
        raise ValueError("Choose a higher minor or major version")
    return name


def apk_key(release):
    return f'android/packages/{release["versionCode"]}/{release["sha256"]}/Life-{release["versionName"]}.apk'


def valid_apk_reference(reference):
    return (isinstance(reference, dict) and
            isinstance(reference.get("versionName"), str) and re.fullmatch(VERSION, reference["versionName"]) and
            isinstance(reference.get("sha256"), str) and re.fullmatch(r"[0-9a-f]{64}", reference["sha256"]) and
            type(reference.get("versionCode")) is int and 1 <= reference["versionCode"] <= CODE_LIMIT)


def validate_manifest(data):
    release = json.loads(data)
    if (not valid_apk_reference(release) or release.get("schema") != 1 or
            not re.fullmatch(r"[1-9][0-9]{0,23}", release.get("runId", "")) or
            not re.fullmatch(r"[0-9a-f]{40}", release.get("commit", "")) or
            type(release.get("runNumber")) is not int or release["runNumber"] < 1 or
            type(release.get("size")) is not int or not 1 <= release["size"] <= APK_LIMIT):
        raise ValueError("Invalid R2 Android release manifest")
    previous = release.get("previous")
    if previous is not None and (not valid_apk_reference(previous) or
            previous["versionCode"] >= release["versionCode"] or
            tuple(map(int, previous["versionName"].split("."))) >= tuple(map(int, release["versionName"].split(".")))):
        raise ValueError("Invalid previous Android release in the R2 manifest")
    return release


def r2(operation, key, *args):
    account = os.environ["CLOUDFLARE_ACCOUNT_ID"]
    if not re.fullmatch(r"[a-f0-9]{32}", account):
        raise ValueError("Invalid R2 account ID")
    return subprocess.run(
        ["aws", "s3api", operation, "--bucket", BUCKET, "--key", key,
         "--endpoint-url", f"https://{account}.r2.cloudflarestorage.com", "--region", "auto",
         "--output", "json", "--no-cli-pager", *map(str, args)],
        capture_output=True, text=True, check=True,
    ).stdout


def current_release(directory):
    manifest = directory / "r2-latest.json"
    try:
        result = json.loads(r2("get-object", MANIFEST, manifest))
    except subprocess.CalledProcessError as error:
        if "(NoSuchKey)" in error.stderr:
            return None, None, None
        raise
    with manifest.open("rb") as stream:
        data = stream.read(4097)
    if len(data) > 4096:
        raise ValueError("Android manifest exceeds its size limit")
    if not result.get("ETag"):
        raise ValueError("Missing R2 Android manifest ETag")
    return validate_manifest(data), result["ETag"], data


def configured_code(key):
    value = os.getenv(key, "")
    if not value:
        return 0
    if not re.fullmatch(r"[0-9]{1,10}", value) or int(value) > CODE_LIMIT:
        raise ValueError(f"{key} must be between 0 and {CODE_LIMIT}")
    return int(value)


def public_release():
    try:
        request = Request(ORIGIN + MANIFEST, headers={"Cache-Control": "no-cache", "User-Agent": USER_AGENT})
        with http.open(request, timeout=25) as response:
            data = response.read(4097)
    except HTTPError as error:
        if error.code == 404:
            return None
        raise
    if len(data) > 4096:
        raise ValueError("Android manifest exceeds its size limit")
    return validate_manifest(data)


def git_reservations():
    tags = subprocess.check_output(["git", "tag", "--list", RESERVATION_PREFIX + "*"], text=True).splitlines()
    reserved = []
    for tag in tags:
        version = tag.removeprefix(RESERVATION_PREFIX)
        raw = subprocess.check_output(["git", "for-each-ref", "--format=%(contents:subject)", f"refs/tags/{tag}"], text=True)
        data = json.loads(raw)
        if (not re.fullmatch(VERSION, version) or data["versionName"] != version or
                not 1 <= int(data["versionCode"]) <= CODE_LIMIT or int(data["runNumber"]) <= 0):
            raise ValueError(f"Invalid version reservation {tag}")
        reserved.append(data)
    return reserved


def allocate(run, tags, current, reservations, play_code, play_name, manual, attempt):
    original = next((entry for entry in reservations if entry["runId"] == run["runId"]), None)
    if original:
        if any(original[field] != value for field, value in run.items()):
            raise ValueError("Android version reservation belongs to a different commit")
        return "resume", original
    if current and current["runNumber"] >= run["runNumber"]:
        action = "resume" if current["runId"] == run["runId"] and current["commit"] == run["commit"] else "skip"
        return action, current
    if any(entry["runNumber"] > run["runNumber"] for entry in reservations):
        return "skip", max(reservations, key=lambda entry: entry["runNumber"])
    releases = [PLAY_BASELINE, *reservations]
    if current:
        releases.append(current)
    name = choose_version(tags, current, manual, [play_name, *(item["versionName"] for item in releases)])
    code = max(10_000 + run["runNumber"] * 100 + attempt,
               max(play_code, *(item["versionCode"] for item in releases)) + 1)
    if not 1 <= code <= CODE_LIMIT:
        raise ValueError("Android version code is out of range")
    return "publish", dict(versionName=name, versionCode=code, **run)


def plan(directory, run):
    require_live_inventory = os.getenv("REQUIRE_LIVE_INVENTORY") == "true"
    live_play_code = configured_code("PLAY_INVENTORY_CODE")
    if require_live_inventory and not live_play_code:
        raise ValueError("A live Google Play inventory is required for the coordinated release")
    try:
        current, _, _ = current_release(directory)
    except (KeyError, subprocess.CalledProcessError):
        if require_live_inventory:
            raise
        print("Private R2 inventory unavailable; reading the public release manifest.")
        current = public_release()
    play_name = os.environ.get("PLAY_INVENTORY_NAME", "")
    if play_name and not re.fullmatch(VERSION, play_name):
        raise ValueError("Unrecognized Play version name")
    tags = subprocess.check_output(["git", "tag", "--list", "android-v*"], text=True).splitlines()
    action, release = allocate(
        run, tags, current, git_reservations(),
        max(configured_code("ANDROID_PLAY_LAST_VERSION_CODE"), live_play_code),
        play_name, os.getenv("MANUAL_VERSION_NAME", ""), int(os.environ["GITHUB_RUN_ATTEMPT"]),
    )
    name, code = release["versionName"], release["versionCode"]
    if action == "publish":
        ref = RESERVATION_PREFIX + name
        subprocess.run(["git", "-c", "user.name=github-actions[bot]",
                        "-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com",
                        "tag", "-a", ref, run["commit"], "-m", json.dumps(release, separators=(",", ":"))], check=True)
        subprocess.run(["git", "push", "origin", f"refs/tags/{ref}"], check=True)
    with Path(os.environ["GITHUB_OUTPUT"]).open("a") as output:
        output.write(f"action={action}\nname={name}\ncode={code}\n")
    print(f"Android {name} ({code}): {action}")


def retry(operation, attempts=6):
    for attempt in range(attempts):
        try:
            return operation()
        except HTTPError as error:
            if error.code not in (400, 404, 408, 429) and error.code < 500:
                raise
            if attempt == attempts - 1:
                raise
        except OSError:
            if attempt == attempts - 1:
                raise
        time.sleep(min(30, 3 * (2 ** attempt)))


def verify_public(key, size, sha256):
    def check():
        request = Request(f"{ORIGIN}{key}?verify={uuid4()}", headers={
            "Cache-Control": "no-cache", "User-Agent": USER_AGENT,
        })
        with http.open(request, timeout=30) as response:
            digest = hashlib.sha256()
            remaining = size
            while chunk := response.read(min(remaining + 1, 64 * 1024)):
                remaining -= len(chunk)
                if remaining < 0:
                    break
                digest.update(chunk)
            if remaining != 0 or digest.hexdigest() != sha256:
                raise OSError(f"R2 download did not match the published {key}")
    retry(check)


def publish(directory, run, apk):
    planned = dict(name=os.environ["VERSION_NAME"], code=int(os.environ["VERSION_CODE"]))
    current, etag, _ = current_release(directory)
    if current and current["runId"] == run["runId"] and current["commit"] == run["commit"]:
        if current["versionCode"] != planned["code"] or current["versionName"] != planned["name"]:
            raise ValueError("The R2 release for this run has a different version")
        return
    if current and (current["runNumber"] >= run["runNumber"] or
                    current["versionCode"] >= planned["code"] or
                    tuple(map(int, current["versionName"].split("."))) >= tuple(map(int, planned["name"].split(".")))):
        raise ValueError("R2 already has an equal or newer Android release")

    size = apk.stat().st_size
    if not 1 <= size <= APK_LIMIT:
        raise ValueError("Android APK size is out of range")
    with apk.open("rb") as stream:
        sha256 = hashlib.file_digest(stream, "sha256").hexdigest()
    release = dict(schema=1, versionName=planned["name"], versionCode=planned["code"],
                   size=size, sha256=sha256, **run)
    # Record the verified predecessor in the same conditional write as the new live release.
    release["previous"] = ({field: current[field] for field in ("versionCode", "versionName", "sha256")}
                           if current else None)
    key = apk_key(release)
    data = json.dumps(release, separators=(",", ":")).encode()
    validate_manifest(data)
    subprocess.run(["node", str(STORAGE_CLI), "preflight"], check=True, text=True, input=json.dumps([
        {"key": MANIFEST, "size": len(data)},
        {"key": key, "size": size},
    ]))
    try:
        r2("put-object", key, "--body", apk, "--if-none-match", "*",
           "--content-type", "application/vnd.android.package-archive",
           "--storage-class", "STANDARD",
           "--content-disposition", f'attachment; filename="Life-{release["versionName"]}.apk"',
           "--cache-control", "public, max-age=604800, immutable")
    except subprocess.CalledProcessError as error:
        if "(PreconditionFailed)" not in error.stderr:
            raise
    verify_public(key, size, sha256)

    manifest = directory / "latest.json"
    manifest.write_bytes(data)
    condition = ["--if-match", etag] if etag else ["--if-none-match", "*"]
    try:
        r2("put-object", MANIFEST, "--body", manifest, *condition,
           "--content-type", "application/json", "--cache-control", "no-store", "--storage-class", "STANDARD")
    except subprocess.CalledProcessError:
        if current_release(directory)[2] != data:
            raise
    verify_public(MANIFEST, len(data), hashlib.sha256(data).hexdigest())


def notify(directory, run):
    release, _, data = current_release(directory)
    if not release or any(release[field] != value for field, value in run.items()):
        raise ValueError("The current Android release does not belong to this run")
    verify_public(MANIFEST, len(data), hashlib.sha256(data).hexdigest())
    with Path(os.environ["GITHUB_STEP_SUMMARY"]).open("a") as summary:
        summary.write(f'Published [Life Android {release["versionName"]}]({ORIGIN}{apk_key(release)}).\n')

    announce("android", run["runId"], release["versionCode"])


def announce(platform, run_id, version_code):
    secret = os.environ["RELEASE_WEBHOOK_SECRET"].strip().encode()
    if len(secret) < 32:
        raise ValueError("RELEASE_WEBHOOK_SECRET must be at least 32 characters")
    body = json.dumps(dict(platform=platform, runId=run_id, versionCode=version_code)).encode()

    def send():
        timestamp = str(int(time.time()))
        signature = hmac.digest(secret, timestamp.encode() + b"." + body, "sha256").hex()
        request = Request(WEBHOOK, method="POST", data=body, headers={
            "Content-Type": "application/json", "X-Life-Release-Timestamp": timestamp,
            "X-Life-Release-Signature": signature, "User-Agent": USER_AGENT,
        })
        with http.open(request, timeout=25) as response:
            result = json.loads(response.read(4096))
            if result != {"status": "sent", "versionCode": version_code}:
                raise OSError("Unexpected Android release notification response")
    retry(send, attempts=8)
    print("Android update announced through Pusher.")


def main():
    run = dict(runId=os.environ["GITHUB_RUN_ID"], runNumber=int(os.environ["GITHUB_RUN_NUMBER"]),
               commit=os.environ["GITHUB_SHA"])
    directory = Path(tempfile.gettempdir()) / "life-android-release"
    directory.mkdir(exist_ok=True)
    command = sys.argv[1]
    if command == "plan":
        plan(directory, run)
    elif command == "publish":
        publish(directory, run, Path(sys.argv[2]))
    elif command == "notify":
        notify(directory, run)
    elif command == "notify-play":
        announce("android-play", run["runId"], int(sys.argv[2]))
    else:
        raise ValueError(f"Unknown release command: {command}")


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as error:
        sys.exit(error.stderr or str(error))
    except (KeyError, OSError, ValueError) as error:
        sys.exit(str(error))
