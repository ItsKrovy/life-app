"""Read the Play release inventory and publish Life only to Internal Testing."""
from contextlib import contextmanager
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import sys
import time
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import Request

from release import APK_LIMIT, CODE_LIMIT, VERSION, http


ORIGIN = "https://androidpublisher.googleapis.com"
APP = "/androidpublisher/v3/applications/life.android"


def play_request(method, path, body=None, *, binary=False):
    headers = {"Authorization": f"Bearer {os.environ['PLAY_ACCESS_TOKEN']}"}
    if isinstance(body, bytes):
        headers["Content-Type"] = "application/octet-stream"
    elif body is not None:
        headers["Content-Type"] = "application/json"
        body = json.dumps(body).encode()
    try:
        with http.open(Request(ORIGIN + path, data=body, headers=headers, method=method), timeout=180) as response:
            if binary:
                data = response.read(APK_LIMIT + 1)
                if not 1 <= len(data) <= APK_LIMIT:
                    raise ValueError("Play-generated APK size is out of range")
                return data
            data = response.read()
            return json.loads(data) if data else {}
    except HTTPError as error:
        raise ValueError(f"Google Play {method} failed with HTTP {error.code}: "
                         f"{error.read(4096).decode(errors='replace')}") from None


@contextmanager
def play_edit(request):
    edit = request("POST", f"{APP}/edits", {})
    path = f"{APP}/edits/{quote(edit['id'], safe='')}"
    committed = False

    def commit():
        nonlocal committed
        request("POST", f"{path}:commit")
        committed = True

    try:
        yield path, commit
    finally:
        if not committed:
            try:
                request("DELETE", path)
            except (OSError, ValueError) as error:
                print(f"Could not discard the temporary Play edit: {error}", file=sys.stderr)


def read_inventory(path, request):
    tracks = request("GET", f"{path}/tracks").get("tracks", [])
    bundles = request("GET", f"{path}/bundles").get("bundles", [])
    apks = request("GET", f"{path}/apks").get("apks", [])
    releases = [release for track in tracks for release in track.get("releases", [])]
    codes = [int(code) for release in releases for code in release.get("versionCodes", [])]
    codes.extend(int(item["versionCode"]) for item in bundles + apks)
    names = []
    for release in releases:
        match = re.fullmatch(r"(?:[0-9]+ \()?(?P<version>" + VERSION + r")\)?", release.get("name", ""))
        if match:
            names.append(match["version"])
    name = max(names, key=lambda version: tuple(map(int, version.split("."))), default="")
    return tracks, bundles, max(codes, default=0), name


def inventory(request=play_request):
    with play_edit(request) as (path, _):
        _, _, code, name = read_inventory(path, request)
    with Path(os.environ["GITHUB_OUTPUT"]).open("a") as output:
        output.write(f"code={code}\nname={name}\n")
    print(f"Google Play inventory: highest code {code}, highest recognized version name {name or 'unavailable'}.")


def internal_track(tracks):
    matches = [track for track in tracks if track["track"] in {"qa", "internal"}]
    if len(matches) != 1:
        raise ValueError("Could not identify exactly one Google Play Internal Testing track")
    return matches[0]


def publish(bundle, version_code, version_name, request=play_request):
    if not 1 <= version_code <= CODE_LIMIT or not re.fullmatch(VERSION, version_name):
        raise ValueError("Invalid Play release version")
    digest = sha256(bundle).hexdigest()
    with play_edit(request) as (path, commit):
        tracks, bundles, highest, _ = read_inventory(path, request)
        internal = internal_track(tracks)
        releases = internal.get("releases", [])
        internal_codes = [int(code) for release in releases for code in release.get("versionCodes", [])]
        existing = next((entry for entry in bundles if entry["versionCode"] == version_code), None)
        already_live = any(release["status"] == "completed" and str(version_code) in release.get("versionCodes", [])
                           for release in releases)
        if existing and existing["sha256"].lower() != digest:
            raise ValueError("Play already has a different bundle for this version code")
        if existing and already_live and version_code == max(internal_codes):
            print(f"Life {version_code} is already on Google Play Internal Testing.")
            return
        if version_code < highest or (version_code == highest and not existing):
            raise ValueError("A newer release exists or this version code is already used in Google Play")
        if not existing:
            uploaded = request("POST", f"/upload{path}/bundles?uploadType=media", bundle)
            if uploaded["versionCode"] != version_code or uploaded["sha256"].lower() != digest:
                raise ValueError("Google Play returned an unexpected version code or bundle SHA-256")
        track = internal["track"]
        release = {"name": version_name, "versionCodes": [str(version_code)], "status": "completed"}
        request("PUT", f"{path}/tracks/{track}", {"track": track, "releases": [release]})
        commit()
    with play_edit(request) as (path, _):
        tracks = request("GET", f"{path}/tracks").get("tracks", [])
        releases = internal_track(tracks).get("releases", [])
        if not any(release["status"] == "completed" and str(version_code) in release.get("versionCodes", [])
                   for release in releases):
            raise ValueError("Play accepted the edit, but Internal Testing did not report the completed release. Retry to verify.")
    print(f"Verified Life {version_name} ({version_code}) on Google Play Internal Testing.")


def generated_apk(version_code, signer, destination, request=play_request, pause=time.sleep):
    signer = signer.replace(":", "").lower()
    if not 1 <= version_code <= CODE_LIMIT or not re.fullmatch(r"[0-9a-f]{64}", signer):
        raise ValueError("Invalid version or Direct APK signing certificate")
    path = f"{APP}/generatedApks/{version_code}"
    groups = []
    for attempt in range(10):
        try:
            groups = request("GET", path).get("generatedApks", [])
        except ValueError as error:
            if not re.match(r"Google Play GET failed with HTTP (404|409|429|5[0-9]{2}):", str(error)):
                raise
        if groups:
            break
        if attempt < 9:
            pause(20)
    hashes = [group["certificateSha256Hash"].replace(":", "").lower() for group in groups]
    if not hashes:
        raise ValueError("Play has not generated signed APKs for this release yet")
    if signer not in hashes:
        raise ValueError(f"No Play-generated APK uses the Direct signing certificate. Play certificates: {', '.join(hashes)}")
    matching = groups[hashes.index(signer)]
    download_id = matching.get("generatedUniversalApk", {}).get("downloadId")
    if not download_id:
        print("Play reports a matching certificate. There is no universal APK available for installation testing.")
        return
    apk = request("GET", f"{path}/downloads/{quote(download_id, safe='')}:download?alt=media", binary=True)
    destination.write_bytes(apk)
    print(f"Downloaded the Play-generated universal APK for {version_code}.")


if __name__ == "__main__":
    try:
        if sys.argv[1] == "inventory":
            inventory()
        elif sys.argv[1] == "generated-apk":
            generated_apk(int(sys.argv[2]), sys.argv[3], Path(sys.argv[4]))
        else:
            publish(Path(sys.argv[1]).read_bytes(), int(sys.argv[2]), sys.argv[3])
    except (KeyError, OSError, ValueError) as error:
        sys.exit(str(error))
