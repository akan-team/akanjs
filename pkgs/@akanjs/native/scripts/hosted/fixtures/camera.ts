import { accessSync, constants } from "node:fs";
import { aptInstall, type Fixture, run } from "../fixture.ts";

const DEVICE = "/dev/video9";

/** Nothing opens the device before the picture is on it: a camera without one has no formats and is left out. */
async function waitForPicture(): Promise<void> {
  for (let i = 0; i < 30; i++) {
    const formats = await run(["v4l2-ctl", "--device", DEVICE, "--list-formats"]).catch(() => "");
    if (/\[\d+\]/.test(formats)) return;
    await Bun.sleep(1000);
  }
  throw new Error(`${DEVICE} shows no picture`);
}

/** A device of the kernel, like a camera on USB, that shows GStreamer's test picture. */
export default {
  platforms: ["linux"],
  async prepare() {
    const kernel = (await run(["uname", "-r"])).trim();
    await aptInstall(
      `linux-headers-${kernel}`,
      "v4l2loopback-dkms",
      "v4l-utils",
      "gstreamer1.0-tools",
      "gstreamer1.0-plugins-base",
      "gstreamer1.0-plugins-good",
      "gstreamer1.0-plugins-bad",
    );
    //? exclusive_caps: without it the device says it is an output as well, and WebKitGTK lists cameras only.
    await run(["sudo", "modprobe", "v4l2loopback", "video_nr=9", "card_label=akan-selftest", "exclusive_caps=1"]);
    //? udev sets the device to its own mode a moment after it appears, over one set before.
    await run(["sudo", "udevadm", "settle"]);
    await run(["sudo", "chmod", "666", DEVICE]);
    accessSync(DEVICE, constants.R_OK | constants.W_OK);
    //? JPEG, as webcams give: WebKitGTK before 2.54 never starts a raw camera of GStreamer 1.26+ (webkit.org/b/313928).
    const source = "videotestsrc is-live=true ! video/x-raw,width=640,height=480,framerate=30/1 ! jpegenc ! jpegparse";
    const pipeline = `${source} ! v4l2sink device=${DEVICE}`.split(" ");
    Bun.spawn(["gst-launch-1.0", ...pipeline], { stdio: ["ignore", "ignore", "ignore"] }).unref();
    await waitForPicture();
    return { AKAN_NATIVE_PUBLIC_SELFTEST_CAMERA: "1" };
  },
} satisfies Fixture;
