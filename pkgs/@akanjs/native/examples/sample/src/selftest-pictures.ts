import { env, isAkanNativeError } from "@akanjs/native/core";
import { camera } from "@akanjs/native/plugins/camera";

const assert = (ok: boolean, message: string) => {
  if (!ok) throw new Error(message);
};

const drawing = () =>
  new Promise<Blob>((resolve, reject) => {
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [40, 30];
    const context = canvas.getContext("2d");
    if (!context) return reject(new Error("no canvas"));
    context.fillStyle = "#0a7";
    context.fillRect(0, 0, 40, 30);
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("no picture"))), "image/png");
  });

export async function checkSaveToGallery(): Promise<string> {
  if (!camera.isSupported("saveToGallery")) return "UNSUPPORTED";
  const foreign = await camera.saveToGallery({ url: "https://example.com/x.jpg" }).then(
    () => null,
    (error: unknown) => error,
  );
  assert(isAkanNativeError(foreign, "INVALID_ARGS"), `a foreign URL: ${foreign}`);
  // Saves only where a hosted runner's fixture asks: elsewhere it would leave a picture in the user's own folder.
  if (env.PUBLIC_SELFTEST_PICTURES !== "1") return camera.implementation("saveToGallery");
  const url = URL.createObjectURL(await drawing());
  try {
    await camera.saveToGallery({ url });
    await camera.saveToGallery({ url });
  } finally {
    URL.revokeObjectURL(url);
  }
  return `saved two (${camera.implementation("saveToGallery")})`;
}
