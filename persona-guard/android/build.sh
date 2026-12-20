#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

if [[ -z "${JAVA_HOME:-}" ]]; then
  if [[ -d /opt/homebrew/opt/openjdk@17 ]]; then
    export JAVA_HOME=/opt/homebrew/opt/openjdk@17
  elif [[ -d /opt/homebrew/opt/openjdk ]]; then
    export JAVA_HOME=/opt/homebrew/opt/openjdk
  elif [[ -x /usr/libexec/java_home ]]; then
    export JAVA_HOME="$(/usr/libexec/java_home -v 17 2>/dev/null || true)"
  fi
fi
export PATH="${JAVA_HOME:+$JAVA_HOME/bin:}$PATH"

if [[ ! -f local.properties ]]; then
  SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}"
  echo "sdk.dir=$SDK" > local.properties
fi

if [[ ! -f keystore.properties || ! -f persona-guard-release.jks ]]; then
  echo "Missing Guard release keystore. Create keystore.properties and persona-guard-release.jks before building."
  exit 1
fi

./gradlew :app:assembleRelease "$@"
APK="$ROOT/app/build/outputs/apk/release/app-release.apk"
echo "APK: $APK"
if [[ -d "$ROOT/../../public/downloads" ]]; then
  cp -f "$APK" "$ROOT/../../public/downloads/persona-guard.apk"
  echo "Copied → public/downloads/persona-guard.apk"
fi
