import { isNativeApp, storage } from "akanjs/client";

const deniedKey = "akan:camera-denied";

export const forgetCameraDenial = async () => {
  if (isNativeApp()) await storage.removeItem(deniedKey);
};

//? App Review 5.1.1(iv) rejects a way to Settings right after "Don't Allow", so only a denial from an earlier time has it.
export const isDeniedAgain = async () => {
  if (!isNativeApp()) return false;
  const wasDenied = !!(await storage.getItem(deniedKey));
  await storage.setItem(deniedKey, "1");
  return wasDenied;
};
