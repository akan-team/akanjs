const workerStartMs = 10_000;

/** `register()` answers before a browser's first worker is at work, and nothing is subscribed through one that is not. */
export const untilWorkerStarts = async ({ active, installing, waiting }: ServiceWorkerRegistration) => {
  const coming = installing ?? waiting;
  if (active || !coming) return;
  await new Promise<void>((resolve) => {
    const late = setTimeout(resolve, workerStartMs);
    coming.addEventListener("statechange", () => {
      if (coming.state !== "activated" && coming.state !== "redundant") return;
      clearTimeout(late);
      resolve();
    });
  });
};
