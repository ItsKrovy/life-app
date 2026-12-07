#!/usr/bin/env bash
set -euo pipefail
script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
lab=$(cd -- "$script_dir/../.." && pwd)
: "${ANDROID_HOME:?Set ANDROID_HOME}"
: "${JAVA_HOME:?Set JAVA_HOME}"
adb=${STAGING_ADB:-"$ANDROID_HOME/platform-tools/adb"}
serial=${1:?Pass the dedicated staging emulator serial}
port=${STAGING_ADB_PORT:-}
client=("$adb")
if [[ -n $port ]]; then client+=(-P "$port"); fi
[[ $serial =~ ^(emulator-|127\.0\.0\.1:)[0-9]+$ ]]
[[ $("${client[@]}" -s "$serial" shell getprop ro.kernel.qemu | tr -d '\r') == 1 ]]
[[ $("${client[@]}" -s "$serial" shell getprop ro.product.cpu.abi | tr -d '\r') == x86_64 ]]
[[ $("${client[@]}" -s "$serial" shell getprop ro.boot.qemu.avd_name | tr -d '\r') == Life_Security_V2_Stage ]]

temporary=$(mktemp -d)
remote=/data/local/tmp/life-auth-probe-${temporary##*.}
cleanup() {
  "${client[@]}" -s "$serial" shell rm -rf "$remote" >/dev/null || true
  rm -rf -- "$temporary"
}
trap cleanup EXIT
mkdir "$temporary/classes"
"$JAVA_HOME/bin/javac" --release 17 -d "$temporary/classes" "$script_dir/NativePake.java"
"$ANDROID_HOME/build-tools/35.0.0/d8" --lib "$ANDROID_HOME/platforms/android-36/android.jar" --min-api 26 \
  --output "$temporary/probe.jar" "$temporary/classes/life/security/stage/NativePake.class"
probe="$temporary/probe.jar"
library="$lab/android/build/staging-jni/x86_64/liblife_security_pake.so"
if [[ $adb == *.exe ]]; then
  probe=$(wslpath -w "$probe")
  library=$(wslpath -w "$library")
fi
"${client[@]}" -s "$serial" shell mkdir "$remote"
"${client[@]}" -s "$serial" push "$probe" "$remote/probe.jar"
"${client[@]}" -s "$serial" push "$library" "$remote/liblife_security_pake.so"
node "$script_dir/exchange.ts" "$adb" "$serial" "$remote" "$port"
