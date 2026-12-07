#!/usr/bin/env bash
set -euo pipefail
umask 077

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
cd "$root"
: "${ANDROID_HOME:?Set ANDROID_HOME to the Android SDK}"
: "${JAVA_HOME:?Set JAVA_HOME to JDK 21}"
tools="$ANDROID_HOME/build-tools/35.0.0"
signing="${LIFE_ANDROID_PILOT_SIGNING_DIR:-$root/security-v2/.staging/signing/isolated-pilot}"
dist="${LIFE_ANDROID_PILOT_DIST:-$root/security-v2/dist}"
mkdir -p "$signing" "$dist"
chmod 700 "$signing"
version=()
if [[ -n "${LIFE_ANDROID_PILOT_VERSION_CODE:-}" ]]; then
  version+=("-PversionCode=$LIFE_ANDROID_PILOT_VERSION_CODE")
fi
if [[ -n "${LIFE_ANDROID_PILOT_VERSION_NAME:-}" ]]; then
  version+=("-PversionName=$LIFE_ANDROID_PILOT_VERSION_NAME")
fi

security-v2/production/build-android-native.sh "$root/mobile/app/build/security-v2-jni"
bash mobile/gradlew -p mobile --console=plain \
  "${version[@]}" \
  -PsecurityV2Issuer=https://localhost:8790 -PsecurityV2Hub=https://localhost:8791 \
  -PsecurityV2GoogleClientId=100000000000-fictionalpilot.apps.googleusercontent.com -PsecurityV2IsolatedPackage=true \
  :app:assembleDirectRelease :app:assemblePlayRelease :app:bundlePlayRelease

if [[ ! -s "$signing/pilot.p12" ]]; then
  if [[ ! -s "$signing/pass" ]]; then
    (set -o noclobber; openssl rand -hex 32 > "$signing/pass")
  fi
  LIFE_ANDROID_PILOT_PASSWORD=$(<"$signing/pass") "$JAVA_HOME/bin/keytool" -genkeypair -noprompt -storetype PKCS12 \
    -keystore "$signing/pilot.p12" -storepass:env LIFE_ANDROID_PILOT_PASSWORD -alias life-isolated-pilot \
    -keyalg RSA -keysize 3072 -validity 365 -dname 'CN=Life Security V2 Isolated Pilot'
fi

for channel in direct play; do
  source="mobile/app/build/outputs/apk/$channel/release/app-$channel-release-unsigned.apk"
  name="Life-Security-Pilot-$channel.apk"
  LIFE_ANDROID_PILOT_PASSWORD=$(<"$signing/pass") "$tools/apksigner" sign \
    --ks "$signing/pilot.p12" --ks-pass env:LIFE_ANDROID_PILOT_PASSWORD --ks-key-alias life-isolated-pilot \
    --out "$dist/$name" "$source"
  "$tools/apksigner" verify "$dist/$name"
  "$tools/zipalign" -c -P 16 4 "$dist/$name"
  "$tools/aapt" dump badging "$dist/$name" | sed -n '1p' | grep -F "package: name='life.android.security.pilot'"
  (cd "$dist" && sha256sum "$name" > "$name.sha256")
done
name=Life-Security-Pilot-play.aab
LIFE_ANDROID_PILOT_PASSWORD=$(<"$signing/pass") "$JAVA_HOME/bin/jarsigner" -keystore "$signing/pilot.p12" \
  -storepass:env LIFE_ANDROID_PILOT_PASSWORD -signedjar "$dist/$name" \
  mobile/app/build/outputs/bundle/playRelease/app-play-release.aab life-isolated-pilot
"$JAVA_HOME/bin/jarsigner" -verify "$dist/$name"
(cd "$dist" && sha256sum "$name" > "$name.sha256")
