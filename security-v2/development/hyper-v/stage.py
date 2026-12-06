"""Stage only the verified Windows pilot artifacts and public trust material."""
import argparse
import hashlib
import json
import re
import shutil
import ssl
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SIGNER = "f11c8100409996fdb91494261cbd043e512a0ccb11aaafe37d359732f9883015"
WINDOWS_PILOTS = ("WPF 3.0.2", "Tauri 3.0.0-rc.4")


def file_hash(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--pusher-config", required=True, type=Path)
    parser.add_argument("--pilot-ca", required=True, type=Path)
    parser.add_argument("--evidence", required=True, type=Path)
    parser.add_argument("--signer", required=True, type=Path)
    args = parser.parse_args()

    test = json.loads(args.pusher_config.read_text())
    settings = (ROOT / "web/.env").read_text()
    for env, key in (
        ("PUSHER_APP_ID", "appId"), ("PUSHER_KEY", "key"),
        ("PUSHER_SECRET", "secret"), ("PUSHER_CLUSTER", "cluster"),
    ):
        prior = re.search(rf"^{env}\s*=\s*(.*?)\s*$", settings, re.M)
        if not prior or prior[1].strip("'\"") == test.get(key):
            raise SystemExit("The acceptance Pusher app and cluster must differ from production.")
    host = f"ws-{test['cluster']}.pusher.com"
    if not re.fullmatch(r"ws-[a-z0-9-]+\.pusher\.com", host):
        raise SystemExit("Invalid acceptance Pusher hostname.")

    evidence = json.loads(args.evidence.read_text())
    artifacts = []
    files = {}
    for label in WINDOWS_PILOTS:
        (item,) = (row for row in evidence["artifacts"] if row["artifact"] == label)
        source = ROOT / item["path"]
        if file_hash(source) != item["sha256"] or item["signingCertificateSha256"] != SIGNER:
            raise SystemExit(f"Unexpected artifact or signer for {label}.")
        files[source.name] = source
        artifacts.append({"name": source.name, "sha256": item["sha256"]})
    ca_hash = hashlib.sha256(ssl.PEM_cert_to_DER_cert(args.pilot_ca.read_text())).hexdigest()
    if file_hash(args.signer) != SIGNER:
        raise SystemExit("Unexpected public Authenticode certificate.")
    files["realtime-acceptance-ca.pem"] = args.pilot_ca
    files["Life-Security-V2-Pilot.cer"] = args.signer
    for script in ("configure-host.ps1", "setup-guest.ps1"):
        files[script] = Path(__file__).with_name(script)

    args.directory.mkdir(parents=True, exist_ok=True)
    for name, source in files.items():
        shutil.copyfile(source, args.directory / name)
    (args.directory / "lab.json").write_text(json.dumps({
        "sourceCommit": evidence["sourceCommit"],
        "pusherHost": host, "caSha256": ca_hash, "signerSha256": SIGNER, "artifacts": artifacts,
    }, indent=2) + "\n")
    print(f"Staged the pinned pilot bundle for {host}.")


if __name__ == "__main__":
    main()
