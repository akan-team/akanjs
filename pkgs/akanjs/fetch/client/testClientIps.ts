export class TestClientIps {
  static enabled = false;
  static #seq = 0;

  static use(enabled: boolean) {
    TestClientIps.enabled = enabled;
    TestClientIps.#seq = 0;
  }

  static next() {
    const seq = ++TestClientIps.#seq;
    return `198.${18 + ((seq >> 16) & 1)}.${(seq >> 8) & 255}.${seq & 255}`;
  }
}
