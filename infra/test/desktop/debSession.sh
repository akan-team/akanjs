#!/bin/bash
# Runs as root in a clean Debian or Ubuntu container (infra/test/runDebPackage.ts): installs /app.deb, runs the app's
# self-test from it as a person would start it, upgrades the package while the app is open, and removes it again.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
APP_ID=$1
SCHEME=$2
ENTRY=$APP_ID.deb.desktop
NEXT=9.9.9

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
grep -q "x-scheme-handler/$SCHEME=$ENTRY" /usr/share/applications/mimeinfo.cache || fail "no app opens $SCHEME links"

# What a desktop session has beside the app.
apt-get install -y -qq --no-install-recommends \
  xvfb xauth dbus-x11 gnome-keyring at-spi2-core dunst fonts-dejavu-core xdg-utils procps > /dev/null
useradd -m -s /bin/bash person

# What an AppImage of the app leaves when a person ran it before the package came. A desktop takes a launcher entry in
# the person's folder over a package's of the same name, so the package's must have another.
cat > /home/person/before.sh << 'BEFORE'
mkdir -p ~/.local/share/applications ~/.config/autostart
printf '[Desktop Entry]\nType=Application\nName=Old\nExec="/home/person/old.AppImage" %%u\nStartupWMClass=%s\nTerminal=false\nNoDisplay=true\nMimeType=x-scheme-handler/%s;\n' "$1" "$2" > ~/.local/share/applications/"$1".desktop
printf '[Desktop Entry]\nType=Application\nName=Old\nExec="/home/person/old.AppImage"\nTerminal=false\nX-GNOME-Autostart-enabled=true\n' > ~/.config/autostart/"$1".desktop
printf '[Desktop Entry]\nType=Application\nName=Test browser\nExec=true %%u\nNoDisplay=true\nMimeType=x-scheme-handler/http;x-scheme-handler/https;\n' > ~/.local/share/applications/test-browser.desktop
printf '[Default Applications]\nx-scheme-handler/http=test-browser.desktop;\nx-scheme-handler/https=test-browser.desktop;\nx-scheme-handler/%s=%s.desktop;\n' "$2" "$1" > ~/.config/mimeapps.list
BEFORE
su - person -c "bash /home/person/before.sh $APP_ID $SCHEME"
[ ! -e "/home/person/.local/share/applications/$ENTRY" ] || fail "the person's folder hides the package's launcher entry"
if grep -q NoDisplay "/usr/share/applications/$ENTRY"; then fail "the package's launcher entry is hidden"; fi

cat > /home/person/session.sh << 'SESSION'
export DISPLAY=:99 NO_AT_BRIDGE=1 LANG=C.UTF-8
Xvfb :99 -screen 0 1440x900x24 -nolisten tcp > /dev/null 2>&1 &
eval "$(dbus-launch --sh-syntax)"
printf '\n' | gnome-keyring-daemon --unlock --components=secrets > /dev/null 2>&1 || true
AKAN_NATIVE_PUBLIC_SELFTEST=1 AKAN_NATIVE_TEST_PANELS=auto AKAN_NATIVE_TEST_NO_THROTTLING=1 "$1" > ~/app.log 2>&1 &
app=$!
for _ in $(seq 1 300); do
  if grep -Eq 'AKAN_NATIVE_SELFTEST_PART ([0-9]+)/\1 ' ~/app.log || ! kill -0 "$app" 2> /dev/null; then break; fi
  sleep 1
done
kill -TERM "$app" 2> /dev/null || true
wait "$app" || true
cat ~/app.log
xdg-mime query default "x-scheme-handler/$2" | tr -d ';' > ~/links.txt

# The app stays open for the upgrade root makes below, and restarts itself.
AKAN_NATIVE_PUBLIC_UPGRADE_CHECK=1 "$1" > ~/upgrade.log 2>&1 &
for _ in $(seq 1 180); do
  if [ -e ~/upgraded ]; then break; fi
  sleep 1
done
pkill -TERM -u person -f "^$1" || true
SESSION
su - person -c "bash /home/person/session.sh /opt/$APP_ID/sample $SCHEME" &
session=$!

# says <pattern>: waits for a line of the app that is open for the upgrade.
says() {
  for _ in $(seq 1 420); do
    if grep -q "AKAN_NATIVE_UPGRADE $1" /home/person/upgrade.log 2> /dev/null; then return 0; fi
    if ! kill -0 "$session" 2> /dev/null; then break; fi
    sleep 1
  done
  cat /home/person/upgrade.log >&2 || true
  fail "the app that is open for the upgrade never said \"$1\""
}

version=$(dpkg-query -W -f '${Version}' "$APP_ID")
dpkg-deb -R /app.deb /next
sed -i "s/^Version: .*/Version: $NEXT-1/" /next/DEBIAN/control
sed -i "s/\"version\":\"${version%-*}\"/\"version\":\"$NEXT\"/" "/next/opt/$APP_ID/resources/boot.json"
dpkg-deb -b --root-owner-group /next /next.deb > /dev/null
says "started ${version%-*}"
apt-get install -y -qq /next.deb > /dev/null
says "${version%-*} replaced by $NEXT"
says "started $NEXT"
touch /home/person/upgraded
wait "$session"

[ ! -e "/home/person/.local/share/applications/$APP_ID.desktop" ] || fail "the old AppImage's launcher entry is still there"
[ "$(cat /home/person/links.txt)" = "$ENTRY" ] || fail "$SCHEME links open $(cat /home/person/links.txt)"
grep -q "^Exec=\"/opt/$APP_ID/sample\"$" "/home/person/.config/autostart/$APP_ID.desktop" || fail "the login still starts the old AppImage"
apt-get remove -y -qq "$APP_ID" > /dev/null
[ ! -e "/opt/$APP_ID" ] || fail "a removal leaves /opt/$APP_ID"
[ ! -e "/usr/share/applications/$ENTRY" ] || fail "a removal leaves the launcher entry"
[ -d "/home/person/.local/share/$APP_ID" ] || fail "a removal took the person's data"
echo "deb-package: installed, run, upgraded while open and removed"
