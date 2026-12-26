import "./loadBuildEnv";
import { dayjs } from "../../base";

const at = new Date("2026-03-08T07:00:00Z");
const worker = new Worker(
  URL.createObjectURL(new Blob(["postMessage(Intl.DateTimeFormat().resolvedOptions().timeZone)"])),
);
worker.onmessage = ({ data }) => {
  worker.terminate();
  process.stdout.write(
    JSON.stringify({
      midnight: dayjs(at).startOf("day").toISOString(),
      written: dayjs(at).format("YYYY-MM-DD HH:mm Z"),
      daily: Bun.cron.parse("0 4 * * *", at)?.toISOString(),
      worker: data,
    }),
  );
};
