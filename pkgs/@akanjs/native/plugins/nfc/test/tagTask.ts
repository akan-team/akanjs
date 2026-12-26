export type TagForm = "none" | "blank" | "readOnly" | "writable";
export interface TagFailure {
  code: "CANCELLED" | "INTERNAL" | "TIMEOUT" | "NOT_FOUND";
  reason?: "off" | "notNdef" | "readOnly" | "tooSmall" | "unfinished";
}

export interface TagDriver {
  again(): void;
  open(): void;
  read(): void;
  write(): void;
  done(failure: TagFailure | null): void;
}

const TRIES = 3;

/** The same steps as ios/TagTask.swift and android/TagTask.kt, for the scripted tag. */
export class TagTask {
  #phase: "looking" | "opening" | "moving" | "over" = "looking";
  #form: TagForm = "none";
  #isNextThere = false;
  #refusals = 0;
  #isTorn = false;
  readonly #driver: TagDriver;
  readonly #needed: number | null;

  constructor(driver: TagDriver, needed: number | null) {
    this.#driver = driver;
    this.#needed = needed;
  }

  found(count = 1) {
    if (this.#phase !== "looking") this.#isNextThere = count === 1;
    else if (count === 1) this.#openFirst();
    else this.#driver.again();
  }

  opened(form: TagForm, capacity: number) {
    if (this.#phase !== "opening") return;
    this.#form = form;
    if (form === "none") return this.ended({ code: "NOT_FOUND", reason: "notNdef" });
    if (this.#needed === null) {
      if (form === "blank") return this.ended(null);
      this.#phase = "moving";
      return this.#driver.read();
    }
    if (form === "readOnly") return this.ended({ code: "NOT_FOUND", reason: "readOnly" });
    if (form === "writable" && capacity < this.#needed) return this.ended({ code: "NOT_FOUND", reason: "tooSmall" });
    this.#phase = "moving";
    this.#isTorn = true;
    this.#driver.write();
  }

  moved() {
    if (this.#phase === "moving") this.ended(null);
  }

  lost() {
    if (this.#phase !== "opening" && this.#phase !== "moving") return;
    if (this.#isNextThere) return this.#openFirst();
    this.#phase = "looking";
    this.#driver.again();
  }

  refused() {
    if (this.#phase !== "opening" && this.#phase !== "moving") return;
    this.#refusals++;
    if (this.#refusals < TRIES) return this.#open();
    const isLocked = this.#phase === "moving" && this.#needed !== null && this.#form === "writable";
    this.ended({ code: "NOT_FOUND", reason: isLocked ? "readOnly" : "notNdef" });
  }

  ended(failure: TagFailure | null) {
    if (this.#phase === "over") return;
    this.#phase = "over";
    const isUnfinished = failure && !failure.reason && this.#isTorn;
    this.#driver.done(isUnfinished ? { ...failure, reason: "unfinished" } : failure);
  }

  #openFirst() {
    this.#refusals = 0;
    this.#open();
  }

  #open() {
    this.#phase = "opening";
    this.#isNextThere = false;
    this.#driver.open();
  }
}
