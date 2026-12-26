import { PacedClock } from "./PacedClock";
import type { LoadSeen, RequestPlan } from "./speedCases";

export class RequestLoad {
  static async run({ url, headers, ...shape }: RequestPlan): Promise<LoadSeen> {
    const latencies: number[] = [];
    const asked: Promise<void>[] = [];
    let count = 0;
    let failed = 0;
    await PacedClock.run(shape, (due, isMeasured) => {
      const ask = async () => {
        const answer = await fetch(url, { headers });
        await answer.arrayBuffer();
        if (!answer.ok) throw new Error(`${url} answered ${answer.status}`);
        count += 1;
        if (isMeasured) latencies.push(performance.now() - due);
      };
      asked.push(
        ask().catch((error: unknown) => {
          failed += 1;
          if (failed === 1) console.error(error);
        }),
      );
    });
    await Promise.all(asked);
    return { count, failed, ...PacedClock.percentiles(latencies) };
  }
}
