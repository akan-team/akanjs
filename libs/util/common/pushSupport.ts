export type PushFailure = "needsHomeScreen" | "unsupported" | "notConfigured" | "denied" | "dismissed" | "failed";

export interface PushEnvironment {
  hasNotification: boolean;
  hasServiceWorker: boolean;
  hasPushManager: boolean;
  hasFirebaseConfig: boolean;
  isIos: boolean;
  isStandalone: boolean;
  permission: string | null;
}

export class PushSupport {
  //? iOS Safari tabs expose neither Notification nor PushManager; web push exists there only in an app added to the Home Screen (16.4+).
  static blockOf(env: PushEnvironment): PushFailure | null {
    const isMissing = !env.hasNotification || !env.hasPushManager;
    if (isMissing && env.isIos && !env.isStandalone) return "needsHomeScreen";
    if (isMissing || !env.hasServiceWorker) return "unsupported";
    if (!env.hasFirebaseConfig) return "notConfigured";
    if (env.permission === "denied") return "denied";
    return null;
  }

  static failureOfPermission(permission: string): PushFailure | null {
    if (permission === "granted") return null;
    return permission === "denied" ? "denied" : "dismissed";
  }

  static isIosDevice(userAgent: string, platform: string, touchPoints: number) {
    return /iPad|iPhone|iPod/.test(userAgent) || (platform === "MacIntel" && touchPoints > 1);
  }
}
