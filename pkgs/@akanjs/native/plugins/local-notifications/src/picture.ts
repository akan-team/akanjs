// A notification's picture. The page loads it and draws a small copy, which goes over the bridge as a data: address: no
// host opens a file from outside or loads an address, and the picture is there when the notification comes, offline too.
// A browser shows an address by itself.
import { AkanNativeError } from "../../../packages/core/src/index.ts";
import type { NotificationPicture } from "./index.ts";
import type { ScheduledNotification } from "./schedule.ts";

/** As large as a push shows one. */
const LONGEST_PX = 1_024;
const MOST_BYTES = 25 * 1024 * 1024;
const WAIT_MS = 20_000;
//? A photo as a PNG has many times the bytes of its JPEG, and the system keeps them until the notification is gone.
const MOST_PNG = 1024 * 1024;
const QUALITY = 0.85;

/** What a host in JS takes: the types the page draws and no other. */
const DRAWN = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/;

const failed = (message: string) => new AkanNativeError("INTERNAL", message);

async function load(url: string): Promise<Blob> {
  const response = await fetch(url, { signal: AbortSignal.timeout(WAIT_MS) });
  if (!response.ok) throw failed(`${url} answered ${response.status}`);
  const isTooLarge = (bytes: number) => bytes > MOST_BYTES;
  if (isTooLarge(Number(response.headers.get("content-length")))) throw failed(`${url} is too large`);
  const file = await response.blob();
  if (isTooLarge(file.size)) throw failed(`${url} is too large`);
  return file;
}

function draw(picture: ImageBitmap, isPhoto: boolean): string {
  const scale = Math.min(1, LONGEST_PX / Math.max(picture.width, picture.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(picture.width * scale));
  canvas.height = Math.max(1, Math.round(picture.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw failed("this web view draws no picture");
  context.imageSmoothingQuality = "high";
  if (!isPhoto) {
    context.drawImage(picture, 0, 0, canvas.width, canvas.height);
    const png = canvas.toDataURL("image/png");
    if (png.length <= MOST_PNG) return png;
  }
  // JPEG has no alpha channel: a transparent pixel left unfilled encodes as black.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(picture, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", QUALITY);
}

/** The small copy of a picture, as a data: address. */
async function smallPicture(picture: NotificationPicture): Promise<string> {
  const file = picture instanceof Blob ? picture : await load(picture.url);
  const bitmap = await createImageBitmap(file);
  try {
    return draw(bitmap, file.type.startsWith("image/jpeg"));
  } finally {
    bitmap.close();
  }
}

/** One whose picture cannot be read is shown without it, as a push is. */
export const withPictures = async (
  notifications: ScheduledNotification[],
  pictures: ReadonlyMap<number, NotificationPicture>,
  isBrowser: boolean,
): Promise<ScheduledNotification[]> =>
  await Promise.all(
    notifications.map(async (notification) => {
      const picture = pictures.get(notification.id);
      if (!picture) return notification;
      if (isBrowser && !(picture instanceof Blob)) return { ...notification, imageUrl: picture.url };
      try {
        return { ...notification, imageUrl: await smallPicture(picture) };
      } catch (error) {
        console.warn(`[akan-native] local-notifications: ${notification.id} is shown without its picture`, error);
        return notification;
      }
    }),
  );

/** The file a data: address of the page's holds, or null. */
export function drawnFile(address: string): { extension: "png" | "jpg"; base64: string } | null {
  const [, type, base64] = DRAWN.exec(address) ?? [];
  return type && base64 ? { extension: type === "png" ? "png" : "jpg", base64 } : null;
}
