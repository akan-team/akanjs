import { CodeProcessGroup } from "./CodeProcessGroup";

const keepHandler = process.argv[2] === "handled";
if (keepHandler) process.on("SIGTERM", () => process.exit(143));
void CodeProcessGroup.run(["bash", "-c", "sleep 30 & echo $!; wait"], {
  cwd: process.cwd(),
  env: process.env,
  onData: (chunk) => process.stdout.write(chunk),
});
setInterval(() => undefined, 1_000);
