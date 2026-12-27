const today = dayjs();
const watch = new Stopwatch(Date.now());
const readClock = () => dayjs();
const epoch = dayjs(0);

export class AStore extends store(sig.a, () => ({ to: null as Dayjs | null })) { open() { this.set({ to: dayjs() }); } } // @ok
export class BStore extends store(sig.b, () => ({ fields: { at: field(Date, { default: () => dayjs() }) } })) {} // @ok
export class CStore extends store(sig.c, () => ({ nextKey() { return crypto.randomUUID(); } })) {} // @ok
export class DStore extends store(sig.d, () => ({ from: dayjs("2026-01-01") })) {} // @ok
export class EStore extends store(sig.e, () => ({ at: new Date(0) })) {} // @ok
export class FStore extends store(sig.f, () => ({ from: epoch })) {} // @ok
export class GStore extends store(sig.g, () => ({}), ({ computed }) => ({ isLate: computed(["to"], (to) => dayjs().isAfter(to)) })) {} // @ok
export class HStore extends store(sig.h, () => ({ today: null as typeof today | null })) { open() { this.set({ today }); } } // @ok
export class IStore extends store(sig.i, () => ({ first: calendar.today })) {} // @ok
export class JStore extends store(sig.j, () => { const today = null; return { today }; }) {} // @ok
export class KStore extends store(sig.k, () => ({ isRunning: watch.isRunning })) {} // @ok
export class LStore extends store(sig.l, () => ({ size: Math.max(1, 2), kind: Date })) {} // @ok
export const startedAt = remember(() => ({ at: dayjs() })); // @ok
