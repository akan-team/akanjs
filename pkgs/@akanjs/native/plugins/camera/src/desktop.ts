// Desktop: the permission state and saveToGallery are native (plugins.md Q9); capture stays on the web
// implementation (getUserMedia preview, <input type=file>): the manifest's desktop entry lists
// these methods with `web: true`. The shells answer camera.status / camera.request with an
// AVAuthorizationStatus number on every OS:
// - macOS: the real TCC state from AVCaptureDevice (native/desktop/src/camera.rs).
// - Windows: the capability consent store behind Settings › Privacy & security › Camera
//   (native/desktop/src/win/camera.rs): switched off is denied, else "prompt", because WebView2
//   asks the user itself at getUserMedia and a desktop app has no system prompt to show first.
// - Linux: no permission system for unsandboxed apps and the shell allows WebKitGTK's camera
//   requests (lib.rs permission handler), so "granted" (native/desktop/src/linux/camera.rs).
// The gallery of a desktop is the user's Pictures folder. The page sends the photo itself, as a data: URL (index.ts).
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { base64ToBytes, invalidArgs } from "../../../packages/core/src/args.ts";
import { errorCode, errorMessage } from "../../../packages/core/src/errors.ts";
import { AkanNativeError } from "../../../packages/core/src/index.ts";
import { defineDesktopPlugin, type DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import type { CameraApi, PermissionState } from "./index.ts";

const PHOTO = /^data:image\/([a-z0-9.+-]+);base64,/;
const EXTENSIONS: Readonly<Record<string, string>> = { jpeg: "jpg", "svg+xml": "svg" };

/** AVAuthorizationStatus: 0 notDetermined, 1 restricted, 2 denied, 3 authorized. */
export function permissionState(status: unknown): PermissionState {
  if (status === 3) return "granted";
  if (status === 1 || status === 2) return "denied";
  return "prompt";
}

const status = async (ctx: DesktopContext) => ((await ctx.shell("camera.status")) as { status: number }).status;

/** "<app> 2026-12-27 15.04.09": one name that every desktop's file system takes. */
export function photoName(app: string, at: Date): string {
  //? Windows refuses these characters in a name; a leading dot hides the file on macOS and Linux.
  const title =
    app
      .replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ")
      .replace(/^[\s.]+/, "")
      .trim() || "Photo";
  const two = (n: number) => String(n).padStart(2, "0");
  const day = [at.getFullYear(), two(at.getMonth() + 1), two(at.getDate())].join("-");
  return `${title} ${day} ${[at.getHours(), at.getMinutes(), at.getSeconds()].map(two).join(".")}`;
}

function saveFailure(error: unknown, ctx: DesktopContext): AkanNativeError {
  if (errorCode(error) !== "EPERM" && errorCode(error) !== "EACCES")
    return new AkanNativeError("INTERNAL", `could not save the photo: ${errorMessage(error)}`);
  const right = ctx.app.sandboxed
    ? ": a sandboxed app needs the com.apple.security.assets.pictures.read-write entitlement"
    : "";
  return new AkanNativeError("PERMISSION_DENIED", `the Pictures folder cannot be written${right}`);
}

export const createDesktopCamera = ({ platform = process.platform, home = homedir() } = {}) => {
  const picturesDir = async (ctx: DesktopContext) => {
    const named = platform === "darwin" ? null : ((await ctx.shell("camera.pictures")) as { path: string | null }).path;
    return named ?? join(home, "Pictures");
  };

  return defineDesktopPlugin<CameraApi>({
    id: "camera",
    methods: {
      async saveToGallery(args, ctx) {
        const url = args?.url;
        const type = typeof url === "string" ? PHOTO.exec(url) : null;
        if (!type?.[1]) throw invalidArgs("url must be a photo of this app");
        const bytes = base64ToBytes(url.slice(type[0].length));
        const extension = EXTENSIONS[type[1]] ?? type[1].replace(/[^a-z0-9]/g, "");
        const name = photoName(ctx.app.name, new Date());
        const dir = await picturesDir(ctx);
        try {
          await mkdir(dir, { recursive: true });
          for (let copy = 1; ; copy++) {
            const file = join(dir, `${name}${copy === 1 ? "" : ` ${copy}`}.${extension}`);
            try {
              return await writeFile(file, bytes, { flag: "wx" });
            } catch (error) {
              if (errorCode(error) !== "EEXIST") throw error;
            }
          }
        } catch (error) {
          throw saveFailure(error, ctx);
        }
      },
      checkPermission: async (_args, ctx) => ({ camera: permissionState(await status(ctx)) }),
      // The shell refuses when Info.plist has no NSCameraUsageDescription: TCC would kill the app.
      requestPermission: async (_args, ctx) => {
        const now = await status(ctx);
        if (now !== 0) return { camera: permissionState(now) };
        const after = (await ctx.shell("camera.request")) as { status: number };
        return { camera: permissionState(after.status) };
      },
    },
  });
};

export default createDesktopCamera();
