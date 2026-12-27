const today = dayjs();
export const weekAgo = today.subtract(7, "day");
const dayBefore = new Date(Date.now() - 86_400_000);
const draftKey = `draft-${crypto.randomUUID()}`;

export class AStore extends store(sig.a, () => ({ to: dayjs() })) {} // @warn
export class BStore extends store(sig.b, () => ({ from: dayjs().subtract(7, "day") })) {} // @warn
export class CStore extends store(sig.c, () => ({ at: new Date() })) {} // @warn
export class DStore extends store(sig.d, () => ({ at: Date() })) {} // @warn
export class EStore extends store(sig.e, () => ({ at: Date.now() })) {} // @warn
export class FStore extends store(sig.f, () => ({ at: performance.now() })) {} // @warn
export class GStore extends store(sig.g, () => ({ key: Math.random().toString(36).slice(2) })) {} // @warn
export class HStore extends store(sig.h, () => ({ key: crypto.randomUUID() })) {} // @warn
export class IStore extends store(sig.i, () => ({ key: crypto.getRandomValues(new Uint8Array(8)) })) {} // @warn
export class JStore extends store(sig.j, () => ({ from: dayjs(Date.now() - 1000) })) {} // @warn
export class KStore extends store(sig.k, () => ({ range: { to: dayjs() as Dayjs | null } })) {} // @warn
export class LStore extends store("clock" as const, () => ({ to: dayjs() })) {} // @warn
export class MStore extends store(sig.m, ({ session }) => ({ to: session(Date, { default: dayjs() }) })) {} // @warn
export class NStore extends store(sig.n, () => ({}), ({ search }) => ({ to: search("to", Date, { default: dayjs() }) })) {} // @warn
export class OStore extends store(sig.o, () => { const now = dayjs(); return { to: now }; }) {} // @warn
export class PStore extends store(sig.p, () => ({ today })) {} // @warn
export class QStore extends store(sig.q, () => ({ from: weekAgo.startOf("day") })) {} // @warn
export class RStore extends store(sig.r, () => ({ from: dayBefore })) {} // @warn
export class SStore extends store(sig.s, () => ({ key: draftKey })) {} // @warn
