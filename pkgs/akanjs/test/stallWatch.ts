/** Ends a wait on work that stands still. Work that is only slow, on a busy machine, keeps using the CPU it gets. */
export class StallWatch {
  //? Of one core. A booted server left alone averages 4%, its timers included; one that is booting takes all it is given.
  static readonly stillShare = 0.1;

  static async over<T>(name: string, work: Promise<T>, { ticks = 30, tickMs = 1_000 } = {}): Promise<T> {
    const stalled = Promise.withResolvers<never>();
    const stillMicros = StallWatch.stillShare * ticks * tickMs * 1_000;
    const spent: number[] = [];
    let used = process.cpuUsage();
    //? Ticks are counted, not the clock read, so a computer that slept or a process that got no turn is not "still".
    const timer = setInterval(() => {
      const { user, system } = process.cpuUsage(used);
      used = process.cpuUsage();
      spent.push(user + system);
      if (spent.length > ticks) spent.shift();
      if (spent.length === ticks && spent.reduce((sum, one) => sum + one, 0) < stillMicros)
        stalled.reject(new Error(`${name} stood still for ${(ticks * tickMs) / 1_000} s`));
    }, tickMs);
    try {
      return await Promise.race([work, stalled.promise]);
    } finally {
      clearInterval(timer);
    }
  }
}
