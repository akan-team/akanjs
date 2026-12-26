import { hkdfSync } from "node:crypto";
import { getEnv } from "akanjs/base";

/** A secret of its own for one purpose, out of the app's JWT secret: what it signs passes for nothing else, here or in another app. */
export const purposeSecret = (purpose: string, jwtSecret: string) => {
  const { appName, environment } = getEnv();
  const label = JSON.stringify([purpose, appName, environment]);
  return Buffer.from(hkdfSync("sha256", jwtSecret, "", label, 32)).toString("base64url");
};
