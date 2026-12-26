// PUBLIC_UPGRADE_CHECK=1, for the suites that upgrade the installed package while the app is open
// (infra/test/desktop/debSession.sh): the app says which version runs, and restarts once another took its place.
import { app } from "@akanjs/native/plugins/app";

export async function restartOnceReplaced(): Promise<void> {
  const { version } = await app.getInfo();
  console.info(`AKAN_NATIVE_UPGRADE started ${version}`);
  for (;;) {
    const { replacedBy } = await app.getInfo();
    if (replacedBy) {
      console.info(`AKAN_NATIVE_UPGRADE ${version} replaced by ${replacedBy.version}`);
      await app.relaunch();
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}
