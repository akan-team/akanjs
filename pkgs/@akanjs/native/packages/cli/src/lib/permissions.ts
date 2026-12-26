// App-level permissions for web-standard APIs used without a plugin (plugins.md C8):
// getUserMedia needs the camera or microphone, navigator.geolocation the location, webkitSpeechRecognition the
// speech recognizer. Each maps to the usage description iOS and macOS show and to the Android permissions the WebView
// bridge may request (S6 only asks for permissions the manifest declares). Same idea as dioxus
// `[permissions]` (dioxus/packages/cli/src/config/manifest_mapper.rs:125-195), fewer kinds.

import { isOneOf } from "../../../core/src/args.ts";
import type { NativeValue } from "../config.ts";
import { CliError } from "./log.ts";

export const PERMISSION_NAMES = ["camera", "microphone", "location", "speech"] as const;
export type PermissionName = (typeof PERMISSION_NAMES)[number];
/** `true` uses a generic usage text; a string is the text iOS and macOS show. */
export type PermissionsConfig = Partial<Record<PermissionName, string | true>>;

/** Apple's Info.plist keys do not follow the description names (photo → NSPhotoLibrary…), so each one is spelled out. */
const USAGE_KEYS: Record<string, readonly string[]> = {
  bluetoothAlwaysUsageDescription: ["NSBluetoothAlwaysUsageDescription"],
  cameraUsageDescription: ["NSCameraUsageDescription"],
  photoAddUsageDescription: ["NSPhotoLibraryAddUsageDescription"],
  photoUsageDescription: ["NSPhotoLibraryUsageDescription"],
  contactsUsageDescription: ["NSContactsUsageDescription"],
  // iOS 11+ reads the AlwaysAndWhenInUse key; the Always key only serves iOS 10 and below.
  locationAlwaysUsageDescription: ["NSLocationAlwaysAndWhenInUseUsageDescription", "NSLocationAlwaysUsageDescription"],
  // macOS reads the second key only.
  locationWhenInUseUsageDescription: ["NSLocationWhenInUseUsageDescription", "NSLocationUsageDescription"],
  microphoneUsageDescription: ["NSMicrophoneUsageDescription"],
  speechRecognitionUsageDescription: ["NSSpeechRecognitionUsageDescription"],
  nfcReaderUsageDescription: ["NFCReaderUsageDescription"],
};

const capitalized = (name: string) => name.slice(0, 1).toUpperCase() + name.slice(1);

/** @internal */
export function usagePlistKeys(descriptions: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(descriptions).flatMap(([name, text]) =>
      (Object.hasOwn(USAGE_KEYS, name) ? (USAGE_KEYS[name] ?? []) : [`NS${capitalized(name)}`]).map((key) => [
        key,
        text,
      ]),
    ),
  );
}

const PRODUCT_NAME = "$(PRODUCT_NAME)";

interface AppPermission {
  plugins: readonly string[];
  usage: Readonly<Record<string, string>>;
  web: readonly PermissionName[];
}

// microphone and speech bring no plugin: the page's own getUserMedia and webkitSpeechRecognition use them. Speech
// recognition listens through the microphone, and WebKit refuses it without both usage texts.
/** @internal */
export const APP_PERMISSIONS = {
  barcode: {
    plugins: ["barcode"],
    usage: { cameraUsageDescription: "$(PRODUCT_NAME) requires access to the camera to scan codes." },
    web: ["camera"],
  },
  bluetooth: {
    plugins: ["bluetooth"],
    usage: {
      bluetoothAlwaysUsageDescription: "$(PRODUCT_NAME) requires access to Bluetooth to connect to your devices.",
    },
    web: [],
  },
  camera: {
    plugins: ["camera"],
    usage: {
      cameraUsageDescription: "$(PRODUCT_NAME) requires access to the camera to take photos.",
      photoAddUsageDescription: "$(PRODUCT_NAME) requires access to the photo library to take photos.",
      photoUsageDescription: "$(PRODUCT_NAME) requires access to the photo library to take photos.",
    },
    web: [],
  },
  contacts: {
    plugins: ["contacts"],
    usage: { contactsUsageDescription: "$(PRODUCT_NAME) requires access to the contacts to find people you know." },
    web: [],
  },
  location: {
    plugins: ["geolocation"],
    usage: {
      locationAlwaysUsageDescription: "$(PRODUCT_NAME) requires access to the location to get the user's location.",
      locationWhenInUseUsageDescription: "$(PRODUCT_NAME) requires access to the location to get the user's location.",
    },
    web: [],
  },
  microphone: {
    plugins: [],
    usage: {
      microphoneUsageDescription: "$(PRODUCT_NAME) requires access to the microphone for calls and recordings.",
    },
    web: ["microphone"],
  },
  nfc: {
    plugins: ["nfc"],
    usage: { nfcReaderUsageDescription: "$(PRODUCT_NAME) requires access to NFC to read and write tags." },
    web: [],
  },
  push: { plugins: ["push"], usage: {}, web: [] },
  speech: {
    plugins: [],
    usage: {
      microphoneUsageDescription: "$(PRODUCT_NAME) requires access to the microphone to recognize speech.",
      speechRecognitionUsageDescription: "$(PRODUCT_NAME) requires speech recognition to turn speech into text.",
    },
    web: ["microphone", "speech"],
  },
} as const satisfies Record<string, AppPermission>;
/** @internal */
export type AppPermissionName = keyof typeof APP_PERMISSIONS;

interface WebPermission {
  usageName: string;
  macos: boolean;
  android: readonly string[];
  /** Declaring CAMERA etc. makes Google Play assume the hardware is required unless a uses-feature says otherwise. */
  androidFeatures: readonly string[];
}

const WEB_PERMISSIONS: Record<PermissionName, WebPermission> = {
  camera: {
    usageName: "cameraUsageDescription",
    macos: true,
    android: ["android.permission.CAMERA"],
    androidFeatures: ["android.hardware.camera"],
  },
  microphone: {
    usageName: "microphoneUsageDescription",
    macos: true,
    // WebRTC audio also changes the audio mode (capacitor BridgeWebChromeClient.java:107-110).
    android: ["android.permission.RECORD_AUDIO", "android.permission.MODIFY_AUDIO_SETTINGS"],
    androidFeatures: ["android.hardware.microphone"],
  },
  location: {
    usageName: "locationWhenInUseUsageDescription",
    // macOS WKWebView has no geolocation permission hook before macOS 27: the geolocation plugin brings its own text.
    macos: false,
    android: ["android.permission.ACCESS_COARSE_LOCATION", "android.permission.ACCESS_FINE_LOCATION"],
    androidFeatures: ["android.hardware.location", "android.hardware.location.gps"],
  },
  //? Android's WebView has no speech recognition; the microphone permission is what a page can still use.
  speech: { usageName: "speechRecognitionUsageDescription", macos: true, android: [], androidFeatures: [] },
};

/** @internal */
export interface PermissionContribution {
  permission: AppPermissionName;
  plugins?: string[];
  usageDescriptions?: Record<string, string>;
  infoPlist?: Record<string, NativeValue>;
  entitlements?: Record<string, NativeValue>;
  androidPermissions?: string[];
  androidFeatures?: string[];
}

/** @internal */
export interface AppPermissionSettings {
  plugins: string[];
  usageDescriptions: Record<string, string>;
  permissions: PermissionsConfig;
  infoPlist: Record<string, NativeValue>;
  entitlements: Record<string, NativeValue>;
  androidManifest: string[];
  warnings: string[];
}

const builtinContribution = (permission: AppPermissionName): PermissionContribution => {
  const { plugins, usage }: AppPermission = APP_PERMISSIONS[permission];
  return { permission, plugins: [...plugins], usageDescriptions: { ...usage } };
};

/** @internal */
export function appPermissionSettings(input: {
  permissions: readonly AppPermissionName[];
  contributions: readonly PermissionContribution[];
  appName: string;
}): AppPermissionSettings {
  const warnings: string[] = [];
  const applied = input.permissions.flatMap((permission) => {
    const claimed = input.contributions.filter((contribution) => contribution.permission === permission);
    const used = claimed.length ? claimed : [builtinContribution(permission)];
    if (!used.some((contribution) => contribution.plugins?.length) && !APP_PERMISSIONS[permission].web.length)
      warnings.push(`Permission '${permission}' has no native plugin yet; the app ships without it.`);
    return used;
  });
  // Two permissions may use one device, and Apple asks that its text names every use.
  const descriptions: Record<string, string> = {};
  for (const [name, text] of applied.flatMap((c) => Object.entries(c.usageDescriptions ?? {}))) {
    const told = descriptions[name];
    if (!told?.includes(text)) descriptions[name] = told ? `${told} ${text}` : text;
  }
  const web = input.permissions.flatMap((permission): readonly PermissionName[] => APP_PERMISSIONS[permission].web);
  return {
    plugins: applied.flatMap((contribution) => contribution.plugins ?? []),
    usageDescriptions: Object.fromEntries(
      Object.entries(usagePlistKeys(descriptions)).map(([key, text]) => [
        key,
        text.replaceAll(PRODUCT_NAME, input.appName),
      ]),
    ),
    permissions: Object.fromEntries(web.map((name) => [name, true])),
    infoPlist: Object.assign({}, ...applied.map((c) => c.infoPlist)),
    entitlements: Object.assign({}, ...applied.map((c) => c.entitlements)),
    androidManifest: [
      ...[...new Set(applied.flatMap((c) => c.androidPermissions ?? []))].map(
        (name) => `<uses-permission android:name="android.permission.${name}" />`,
      ),
      ...[...new Set(applied.flatMap((c) => c.androidFeatures ?? []))].map(
        (name) => `<uses-feature android:name="${name}" android:required="false" />`,
      ),
    ],
    warnings,
  };
}

export function validatePermissions(raw: unknown): PermissionsConfig {
  if (raw === undefined) return {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new CliError(`permissions must be an object like { camera: "Scan documents." }`);
  const out: PermissionsConfig = {};
  for (const [name, value] of Object.entries(raw)) {
    if (!isOneOf(PERMISSION_NAMES, name)) {
      throw new CliError(
        `permissions.${name} is not supported (use ${PERMISSION_NAMES.join(", ")}; plugins declare their own)`,
      );
    }
    if (value !== true && (typeof value !== "string" || value.trim() === "")) {
      throw new CliError(`permissions.${name} must be true or the usage text shown to the user`);
    }
    out[name] = value;
  }
  return out;
}

const declared = (config: PermissionsConfig) => PERMISSION_NAMES.filter((name) => config[name] !== undefined);

const defaultText = (name: PermissionName, appName: string) => {
  const usage: Readonly<Record<string, string>> = APP_PERMISSIONS[name].usage;
  return (usage[WEB_PERMISSIONS[name].usageName] ?? "").replaceAll(PRODUCT_NAME, appName);
};

/** Info.plist usage descriptions for the declared permissions. */
export function permissionPlist(
  config: PermissionsConfig,
  platform: "ios" | "macos",
  appName: string,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of declared(config)) {
    const { usageName, macos } = WEB_PERMISSIONS[name];
    const key = platform === "ios" || macos ? USAGE_KEYS[usageName]?.[0] : undefined;
    const text = config[name];
    if (key && text !== undefined) out[key] = text === true ? defaultText(name, appName) : text;
  }
  return out;
}

export function androidPermissionsFor(config: PermissionsConfig): string[] {
  return declared(config).flatMap((name) => WEB_PERMISSIONS[name].android);
}

/** `<uses-feature … android:required="false"/>` lines for the declared permissions. */
export function androidFeaturesFor(config: PermissionsConfig): string[] {
  return declared(config).flatMap((name) =>
    WEB_PERMISSIONS[name].androidFeatures.map((f) => `<uses-feature android:name="${f}" android:required="false" />`),
  );
}
