import { askingToken, isOfFormerPerson } from "../client/sessionIdentity";

/** Whose words a form holds. */
export class FormPerson {
  #token = askingToken();

  /** Somebody else signed in, or they signed out; a session that ended by itself leaves the form with its person. */
  get isGone() {
    return isOfFormerPerson(this.#token);
  }

  /** What a visitor typed is theirs who sign in next. */
  join() {
    this.#token ??= askingToken();
  }
}
