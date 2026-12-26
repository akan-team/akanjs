/**
 * What a desktop session has, as bash lines for a machine without one: an X server on :99, a session bus, an unlocked
 * keyring and a browser. The keyring's password is read as a line: without the newline gnome-keyring creates no login
 * keyring, so there is no "default" collection and storing a secret waits for a password prompt that never comes
 * (checked). The stand-in browser does nothing, so URL handler lookups answer as on a desktop with one.
 */
export const LINUX_SESSION = `
export DISPLAY=:99 NO_AT_BRIDGE=1
Xvfb :99 -screen 0 1440x900x24 -nolisten tcp >/dev/null 2>&1 &
eval "$(dbus-launch --sh-syntax)"
printf '\\n' | gnome-keyring-daemon --unlock --components=secrets >/dev/null 2>&1 || true
mkdir -p ~/.local/share/applications ~/.config
printf '[Desktop Entry]\\nType=Application\\nName=Test browser\\nExec=true %%u\\nNoDisplay=true\\nMimeType=x-scheme-handler/http;x-scheme-handler/https;\\n' > ~/.local/share/applications/akan-native-test-browser.desktop
printf '[Default Applications]\\nx-scheme-handler/http=akan-native-test-browser.desktop;\\nx-scheme-handler/https=akan-native-test-browser.desktop;\\n' > ~/.config/mimeapps.list
`;
