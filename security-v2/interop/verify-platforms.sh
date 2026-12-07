#!/usr/bin/env bash
set -euo pipefail

lab_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
fixtures_dir=$(mktemp -d)
trap 'rm -rf -- "$fixtures_dir"' EXIT
cd "$lab_dir"

node interop/vectors.ts write "$fixtures_dir/input.txt"
bash ../mobile/gradlew -p kotlin --console=plain installDist
bash kotlin/build/install/security-v2-kotlin-lab/bin/security-v2-kotlin-lab "$fixtures_dir/input.txt" "$fixtures_dir/kotlin.txt"
node interop/vectors.ts verify "$fixtures_dir/input.txt" "$fixtures_dir/kotlin.txt"

dotnet_bin=${SECURITY_LAB_DOTNET:-dotnet}
project="$lab_dir/dotnet/SecurityLab.csproj"
dotnet_input="$fixtures_dir/input.txt"
dotnet_output="$fixtures_dir/dotnet.txt"
if [[ $dotnet_bin == *.exe ]]; then
  project=$(wslpath -w "$project")
  dotnet_input=$(wslpath -w "$dotnet_input")
  dotnet_output=$(wslpath -w "$dotnet_output")
fi
"$dotnet_bin" run --project "$project" -c Release -- "$dotnet_input" "$dotnet_output"
node interop/vectors.ts verify "$fixtures_dir/input.txt" "$fixtures_dir/dotnet.txt"

# Cross-read each native format in the other runtime and confirm it still opens in WebCrypto.
bash kotlin/build/install/security-v2-kotlin-lab/bin/security-v2-kotlin-lab \
  <(head -n 4 "$fixtures_dir/input.txt"; cat "$fixtures_dir/dotnet.txt") "$fixtures_dir/kotlin-cross.txt"
node interop/vectors.ts verify "$fixtures_dir/input.txt" "$fixtures_dir/kotlin-cross.txt"
{
  head -n 4 "$fixtures_dir/input.txt"
  cat "$fixtures_dir/kotlin.txt"
} > "$fixtures_dir/input.txt.next"
mv "$fixtures_dir/input.txt.next" "$fixtures_dir/input.txt"
"$dotnet_bin" run --no-build --project "$project" -c Release -- "$dotnet_input" "$dotnet_output"
node interop/vectors.ts verify "$fixtures_dir/input.txt" "$fixtures_dir/dotnet.txt"
printf '%s\n' 'Fictional vault vectors passed in WebCrypto, Kotlin/JVM and .NET.'
