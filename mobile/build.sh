#!/bin/sh
# Builds build/ame-music.apk, for phones with a 64-bit ARM processor. Needs Node.js, podman and the Android SDK.
set -eu
cd "$(dirname "$0")"
SDK=${ANDROID_HOME:-$HOME/Android/Sdk}
CACHE=${XDG_CACHE_HOME:-$HOME/.cache}/ame-android
# Android installs an update only when it is signed with the same key, so keep a copy of this folder.
KEYS=${XDG_CONFIG_HOME:-$HOME/.config}/ame-music-android
mkdir -p "$CACHE/gradle" "$CACHE/home" ../build; (umask 077; mkdir -p "$KEYS")

npm ci --no-audit --no-fund
npx expo prebuild --platform android --no-install --clean
podman build -q -t ame-android -f Containerfile .

inside() {
  podman run --rm --userns=keep-id -e HOME=/cache/home -e GRADLE_USER_HOME=/cache/gradle -e ANDROID_HOME=/sdk \
    -v "$PWD/..:$PWD/.." -v "$SDK:/sdk" -v "$CACHE:/cache" -v "$KEYS:/keys" -w "$PWD/android" ame-android "$@"
}
if [ ! -f "$KEYS/android.jks" ]; then
  (umask 077; od -An -N24 -tx1 /dev/urandom | tr -d ' \n' > "$KEYS/android.password")
  inside keytool -genkeypair -keystore /keys/android.jks -storepass:file /keys/android.password -alias ame -keyalg RSA -keysize 3072 -validity 20000 -dname "CN=AME Music"
fi
inside sh -c './gradlew --no-daemon --console=plain assembleRelease "$@" -Pandroid.injected.signing.store.file=/keys/android.jks -Pandroid.injected.signing.key.alias=ame \
  -Pandroid.injected.signing.store.password="$(cat /keys/android.password)" -Pandroid.injected.signing.key.password="$(cat /keys/android.password)"' sh \
  -PreactNativeArchitectures=arm64-v8a "$@"
cp android/app/build/outputs/apk/release/app-release.apk ../build/ame-music.apk
