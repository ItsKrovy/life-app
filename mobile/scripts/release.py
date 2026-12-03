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
STORAGE_CLI = Path(__file__).resolve().parents[2] / "desktop-v2/release/storage-cli.mjs"


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


http = build_opener(NoRedirects())


def choose_version(tags, current, manual):
    versions = [tuple(map(int, match.groups())) for tag in tags
                if (match := re.fullmatch("android-v" + VERSION, tag))]
    if current:
        versions.append(tuple(map(int, current["versionName"].split("."))))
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


def plan(directory, run):
    current, etag, _ = current_release(directory)
    if current and current["runNumber"] >= run["runNumber"]:
        action = "skip"
        if current["runId"] == run["runId"] and current["commit"] == run["commit"]:
            action = "resume"
        name, code = current["versionName"], current["versionCode"]
    else:
        action = "publish"
        tags = subprocess.check_output(["git", "tag", "--list", "android-v*"], text=True).splitlines()
        name = choose_version(tags, current, os.getenv("MANUAL_VERSION_NAME", ""))
        # Keep the existing workflow path and numbering to upgrade installed Firebase APKs.
        code = 10_000 + run["runNumber"] * 100 + int(os.environ["GITHUB_RUN_ATTEMPT"])
        if current:
            code = max(code, current["versionCode"] + 1)
        if not 1 <= code <= CODE_LIMIT:
            raise ValueError("Android version code is out of range")
    (directory / "plan.json").write_text(json.dumps(dict(action=action, name=name, code=code, etag=etag)))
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
    planned = json.loads((directory / "plan.json").read_text())
    current, etag, _ = current_release(directory)
    if current and current["runId"] == run["runId"]:
        return
    if planned["action"] != "publish" or etag != planned["etag"]:
        raise ValueError("Android release changed after planning. Retry the workflow.")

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

    secret = os.environ["RELEASE_WEBHOOK_SECRET"].strip().encode()
    if len(secret) < 32:
        raise ValueError("RELEASE_WEBHOOK_SECRET must be at least 32 characters")
    body = json.dumps(dict(platform="android", runId=run["runId"], versionCode=release["versionCode"])).encode()

    def send():
        timestamp = str(int(time.time()))
        signature = hmac.digest(secret, timestamp.encode() + b"." + body, "sha256").hex()
        request = Request(WEBHOOK, method="POST", data=body, headers={
            "Content-Type": "application/json", "X-Life-Release-Timestamp": timestamp,
            "X-Life-Release-Signature": signature, "User-Agent": USER_AGENT,
        })
        with http.open(request, timeout=25) as response:
            result = json.loads(response.read(4096))
            if result != {"status": "sent", "versionCode": release["versionCode"]}:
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
    else:
        raise ValueError(f"Unknown release command: {command}")


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as error:
        sys.exit(error.stderr or str(error))
