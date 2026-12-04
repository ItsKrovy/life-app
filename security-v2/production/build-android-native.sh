#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
: "${ANDROID_NDK_HOME:?Set ANDROID_NDK_HOME to the pinned Android NDK installation}"
destination=${1:?Provide the output directory}
llvm="$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/bin"
for pair in aarch64-linux-android:arm64-v8a x86_64-linux-android:x86_64; do
  target=${pair%:*}
  abi=${pair#*:}
  upper=${target^^}
  CARGO_TARGET_DIR="$root/security-v2/rust/target" env "CARGO_TARGET_${upper//-/_}_LINKER=$llvm/${target}26-clang" \
    cargo build --locked --manifest-path "$root/security-v2/rust/Cargo.toml" --release --lib --target "$target"
  install -Dm755 "$root/security-v2/rust/target/$target/release/liblife_security_pake.so" \
    "$destination/$abi/liblife_security_pake.so"
done
