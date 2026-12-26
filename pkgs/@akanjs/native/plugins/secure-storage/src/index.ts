import { definePlugin } from "../../../packages/core/src/index.ts";

/**
 * Small secrets (tokens, keys, passwords) kept by the OS credential store, encrypted at rest.
 * Same shape as @akanjs/native/plugins/preferences; store JSON yourself for structured data.
 *
 * - iOS: Keychain generic passwords, readable after the first unlock, never synced or restored
 *   to another device. Keychain items survive uninstalling the app.
 * - Android: values encrypted with an AES-256-GCM key that never leaves AndroidKeyStore.
 *   Uninstalling deletes them; values whose key is gone (device transfer) read as null.
 * - macOS: values encrypted with a key kept in the login Keychain (see src/desktop.ts for
 *   what that protects against).
 * - Windows: the same, with the key in the Credential Manager (a generic credential).
 * - Linux: the same, with the key in the Secret Service (the login keyring of gnome-keyring,
 *   KWallet or KeePassXC). UNSUPPORTED in a session without one.
 * - Web: UNSUPPORTED. A browser has no secret store; do not fall back to localStorage.
 *
 * `setLocked` and `getLocked` keep a guarded secret: the system asks for the person before it hands the value out, so
 * whoever holds an unlocked phone or sits at an unlocked computer cannot read it. Ask `isSupported("setLocked")` first.
 * - iOS and Android 11 or later: in an app that lists the `biometric` plugin, which brings the Face ID text and the
 *   permission. A value ends when its device's passcode or screen lock is removed, and never moves to another device.
 * - macOS: in an app that carries a provisioning profile (`native.desktop.provisioningProfile`).
 *
 * No hook on purpose: secrets are read where they are used (an API client), not rendered.
 */
export interface SecureStorageApi {
  /** `{ value: null }` when the key is not stored. */
  get(args: { key: string }): Promise<{ value: string | null }>;
  set(args: { key: string; value: string }): Promise<void>;
  /** Removes the key's value, and its guarded one. Asks nobody. */
  remove(args: { key: string }): Promise<void>;
  /** Stored keys, sorted, without the guarded ones. */
  keys(): Promise<{ keys: string[] }>;
  /** Removes every key of this app, the guarded ones too. */
  clear(): Promise<void>;
  /**
   * Keeps a guarded secret, or replaces the one of this key; asks nobody. A key's guarded value and its plain one (`set`)
   * are two: neither call moves the other's. Rejects with PERMISSION_DENIED on a device without a passcode, a screen lock
   * or, on a Mac, a password.
   */
  setLocked(args: { key: string; value: string }): Promise<void>;
  /**
   * Shows the system's prompt (a face, a finger, or the device's passcode or password) and returns the value after it.
   * `{ value: null }`, without a prompt, when the key has none.
   *
   * `reason` is why the app asks. A phone shows it as it is; macOS makes it the end of a sentence: "<app> is trying to
   * <reason>."
   *
   * UNSUPPORTED in the background page (`background.ts`), where nobody is there to answer the prompt. Rejects with
   * CANCELLED when the person cancels or another prompt of these is open, and PERMISSION_DENIED when the
   * system cannot confirm them.
   */
  getLocked(args: { key: string; reason: string }): Promise<{ value: string | null }>;
}

export const secureStorage = definePlugin<SecureStorageApi>("secure-storage", {
  methods: ["get", "set", "remove", "keys", "clear", "setLocked", "getLocked"],
});
