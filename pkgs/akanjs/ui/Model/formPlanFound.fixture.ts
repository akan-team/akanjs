import type { FormPlan } from "./formPlan.fixture";

/** The smallest plan of each fault the random ones have found, by what a person does in it. */
export const foundPlans: { [person: string]: FormPlan } = {
  "leaves a page with a new form open, and comes to the next one that could open it": {
    opensOn: "book",
    signedIn: false,
    moves: [
      { after: 900, does: "new", by: "plain" },
      { after: 900, does: "visit", page: "away" },
      { after: 900, does: "visit", page: "book" },
    ],
  },
  "goes from the edit page of a record to the list that can edit it too": {
    opensOn: "b",
    signedIn: false,
    moves: [{ after: 900, does: "visit", page: "book" }],
  },
  "goes back to an edit page that another one of the model was opened over": {
    opensOn: "a",
    signedIn: false,
    keepsPages: true,
    moves: [
      { after: 900, does: "visit", page: "b" },
      { after: 900, does: "visit", page: "a" },
    ],
  },
  "goes back to a new form that another new form was opened over": {
    opensOn: "dayNew",
    signedIn: false,
    keepsPages: true,
    moves: [
      { after: 900, does: "visit", page: "new" },
      { after: 900, does: "visit", page: "dayNew" },
    ],
  },
  "goes back to a form of the stack with a secret typed, which no draft keeps": {
    opensOn: "a",
    signedIn: false,
    keepsPages: true,
    moves: [
      { after: 900, does: "type", field: "pin", to: 1 },
      { after: 900, does: "visit", page: "away" },
      { after: 900, does: "visit", page: "a" },
    ],
  },
  "types a secret again beside a draft on offer, and restores the draft": {
    opensOn: "b",
    signedIn: false,
    moves: [
      { after: 900, does: "type", field: "pin", to: 1 },
      { after: 900, does: "type", field: "title", to: 2 },
      { after: 900, does: "others", row: "b", field: "count", to: 4 },
      { after: 900, does: "refresh" },
      { after: 900, does: "type", field: "pin", to: 6 },
      { after: 900, does: "restore" },
    ],
  },
  "cancels a new form, presses edit and leaves before the record is there": {
    opensOn: "book",
    signedIn: false,
    keepsPages: true,
    moves: [
      { after: 900, does: "new", by: "plain" },
      { after: 900, does: "cancel" },
      { after: 900, does: "edit", row: "a", ms: 1300 },
      { after: 900, does: "visit", page: "away" },
      { after: 900, does: "visit", page: "book" },
    ],
  },
  "presses edit, leaves before the record is there and comes back": {
    opensOn: "book",
    signedIn: false,
    moves: [
      { after: 900, does: "edit", row: "a", ms: 1300 },
      { after: 900, does: "visit", page: "away" },
      { after: 900, does: "visit", page: "book" },
    ],
  },
  "goes back to an edit page while the record of a button pressed since is on its way": {
    opensOn: "a",
    signedIn: false,
    moves: [
      { after: 900, does: "visit", page: "book" },
      { after: 900, does: "edit", row: "b", ms: 60 },
      { after: 0, does: "visit", page: "a" },
    ],
  },
  "types into an optional text and empties it again": {
    opensOn: "dayNew",
    signedIn: false,
    moves: [
      { after: 900, does: "type", field: "memo", to: 3 },
      { after: 900, does: "type", field: "memo", to: "empty" },
    ],
  },
  "types beside a draft on offer and leaves before choosing": {
    opensOn: "a",
    signedIn: false,
    moves: [
      { after: 900, does: "type", field: "title", to: 1 },
      { after: 900, does: "others", row: "a", field: "count", to: 2 },
      { after: 900, does: "refresh" },
      { after: 900, does: "type", field: "memo", to: 4 },
      { after: 900, does: "reload" },
      { after: 900, does: "restore" },
    ],
  },
  "uploads a file, whose save nobody answers, and finds its draft on offer": {
    opensOn: "a",
    signedIn: false,
    moves: [
      { after: 900, does: "upload", field: "photo" },
      { after: 900, does: "save", answer: "lost" },
      { after: 900, does: "type", field: "title", to: 5 },
      { after: 900, does: "refresh" },
    ],
  },
  "takes a change back while the save of it is on its way, which is refused": {
    opensOn: "a",
    signedIn: false,
    moves: [
      { after: 900, does: "type", field: "title", to: 1 },
      { after: 900, does: "save", answer: "conflict", ms: 1300 },
      { after: 30, does: "type", field: "title", to: "own" },
    ],
  },
  "saves while another tab holds other words in the same form": {
    opensOn: "a",
    signedIn: false,
    moves: [
      { after: 900, does: "type", field: "count", to: 1 },
      { after: 900, does: "otherTab", to: 2 },
      { after: 900, does: "save", ms: 60 },
    ],
  },
};
