#!/usr/bin/env bash
set -euo pipefail
umask 077

lab=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
cd "$lab"
: "${ANDROID_NDK_HOME:?Set ANDROID_NDK_HOME to an Android NDK installation}"
: "${ANDROID_HOME:?Set ANDROID_HOME to your Android SDK}"
: "${JAVA_HOME:?Set JAVA_HOME to JDK 21}"
tools="$ANDROID_HOME/build-tools/35.0.0"
llvm="$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/bin"

for pair in aarch64-linux-android:arm64-v8a x86_64-linux-android:x86_64; do
  target=${pair%:*}
  abi=${pair#*:}
  upper=${target^^}
  env "CARGO_TARGET_${upper//-/_}_LINKER=$llvm/${target}26-clang" \
    cargo build --locked --manifest-path rust/Cargo.toml --release --lib --target "$target"
  install -Dm755 "rust/target/$target/release/liblife_security_pake.so" \
    "android/build/staging-jni/$abi/liblife_security_pake.so"
done

bash ../mobile/gradlew -p android --console=plain assembleRelease

mkdir -p .staging/signing dist
keystore="$lab/.staging/signing/android-staging.p12"
passfile="$lab/.staging/signing/android-staging-password"
if [[ ! -f $keystore ]]; then
  if [[ ! -f $passfile ]]; then
    (set -o noclobber; openssl rand -hex 32 > "$passfile")
  fi
  LIFE_STAGING_SIGNING_PASSWORD=$(<"$passfile") "$JAVA_HOME/bin/keytool" -genkeypair -noprompt \
    -storetype PKCS12 -keystore "$keystore" -storepass:env LIFE_STAGING_SIGNING_PASSWORD \
    -alias life-staging -keyalg RSA -keysize 3072 -validity 3650 -dname "CN=Life Security Staging"
fi

destination="$lab/dist/Life-Security-Staging.apk"
unsigned="$lab/android/build/outputs/apk/release/life-security-staging-release-unsigned.apk"
LIFE_STAGING_SIGNING_PASSWORD=$(<"$passfile") "$tools/apksigner" sign --ks "$keystore" \
  --ks-pass env:LIFE_STAGING_SIGNING_PASSWORD --ks-key-alias life-staging --out "$destination" "$unsigned"
"$tools/apksigner" verify --print-certs "$destination" > "$lab/dist/android-signing.txt"
"$tools/zipalign" -c -P 16 4 "$destination"
"$tools/aapt" dump badging "$destination" | sed -n '1p' | grep -F "package: name='life.android.security.staging'"
(cd dist && sha256sum Life-Security-Staging.apk > Life-Security-Staging.apk.sha256)
printf 'Staging APK written to %s\n' "$destination"
