#!/bin/bash
# Runs as root in a clean Debian or Ubuntu container (infra/test/runDebPackage.ts): installs /app.deb, runs the app's
# self-test from it as a person would start it, and removes it again.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
APP_ID=$1
SCHEME=$2

fail() {
  echo "deb-package: $*" >&2
  exit 1
}

apt-get update -qq
if dpkg-query -W libwebkit2gtk-4.1-0 > /dev/null 2>&1; then fail "this image already has WebKitGTK, so it proves nothing"; fi
# Without what the package only recommends, and before the tools below bring libraries of their own.
apt-get install -y -qq --no-install-recommends /app.deb > /dev/null
missing=$(find "/opt/$APP_ID" -type f \( -name '*.so' -o -name sample \) -exec ldd {} + | grep 'not found' || true)
[ -z "$missing" ] || fail "a library the package does not ask for: $missing"
[ "$(stat -c '%U:%G' "/opt/$APP_ID/sample")" = root:root ] || fail "the app's files are not root's"
grep -q "x-scheme-handler/$SCHEME=$APP_ID.desktop" /usr/share/applications/mimeinfo.cache || fail "no app opens $SCHEME links"

# What a desktop session has beside the app.
apt-get install -y -qq --no-install-recommends \
  xvfb xauth dbus-x11 gnome-keyring at-spi2-core dunst fonts-dejavu-core xdg-utils procps > /dev/null
useradd -m -s /bin/bash person
cat > /home/person/session.sh << 'SESSION'
export DISPLAY=:99 NO_AT_BRIDGE=1 LANG=C.UTF-8
Xvfb :99 -screen 0 1440x900x24 -nolisten tcp > /dev/null 2>&1 &
eval "$(dbus-launch --sh-syntax)"
printf '\n' | gnome-keyring-daemon --unlock --components=secrets > /dev/null 2>&1 || true
mkdir -p ~/.local/share/applications ~/.config
printf '[Desktop Entry]\nType=Application\nName=Test browser\nExec=true %%u\nNoDisplay=true\nMimeType=x-scheme-handler/http;x-scheme-handler/https;\n' > ~/.local/share/applications/test-browser.desktop
printf '[Default Applications]\nx-scheme-handler/http=test-browser.desktop;\nx-scheme-handler/https=test-browser.desktop;\n' > ~/.config/mimeapps.list
export AKAN_NATIVE_PUBLIC_SELFTEST=1 AKAN_NATIVE_TEST_PANELS=auto AKAN_NATIVE_TEST_NO_THROTTLING=1
"$1" > ~/app.log 2>&1 &
app=$!
for _ in $(seq 1 300); do
  if grep -Eq 'AKAN_NATIVE_SELFTEST_PART ([0-9]+)/\1 ' ~/app.log || ! kill -0 "$app" 2> /dev/null; then break; fi
  sleep 1
done
kill -TERM "$app" 2> /dev/null || true
wait "$app" || true
cat ~/app.log
SESSION
su - person -c "bash /home/person/session.sh /opt/$APP_ID/sample"

[ ! -e "/home/person/.local/share/applications/$APP_ID.desktop" ] || fail "the app wrote a launcher entry over the package's"
apt-get remove -y -qq "$APP_ID" > /dev/null
[ ! -e "/opt/$APP_ID" ] || fail "a removal leaves /opt/$APP_ID"
[ ! -e "/usr/share/applications/$APP_ID.desktop" ] || fail "a removal leaves the launcher entry"
[ -d "/home/person/.local/share/$APP_ID" ] || fail "a removal took the person's data"
echo "deb-package: installed, run and removed"
