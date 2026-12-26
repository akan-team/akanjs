import type { NativeBuildApiModule } from "./nativeApi";

type ReleaseOptions = Parameters<NativeBuildApiModule["release"]>[0];
export type AndroidSigning = Extract<ReleaseOptions, { platform: "android" }>["signing"];

export class AndroidUploadKey {
  //* The names the Gradle build read, so a CI that already holds these secrets keeps working.
  static of(env: Record<string, string | undefined>): AndroidSigning {
    const keystore = env.MYAPP_RELEASE_STORE_FILE;
    const storePassword = env.MYAPP_RELEASE_STORE_PASSWORD;
    const alias = env.MYAPP_RELEASE_KEY_ALIAS;
    const keyPassword = env.MYAPP_RELEASE_KEY_PASSWORD;
    if (!keystore || !storePassword || !alias) {
      const missing = Object.entries({
        MYAPP_RELEASE_STORE_FILE: keystore,
        MYAPP_RELEASE_STORE_PASSWORD: storePassword,
        MYAPP_RELEASE_KEY_ALIAS: alias,
      }).flatMap(([key, value]) => (value ? [] : [key]));
      throw new Error(
        `An Android release is signed with the upload key; set ${missing.join(", ")} in the environment.`,
      );
    }
    return { keystore, storePassword, alias, ...(keyPassword ? { keyPassword } : {}) };
  }
}
