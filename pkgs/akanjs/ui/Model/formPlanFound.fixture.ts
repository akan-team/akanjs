import type { FormPlan } from "./formPlan.fixture";

/** The smallest plan of each fault the random ones have found, or were shown to miss, by what a person does in it. */
export const foundPlans: { [person: string]: FormPlan } = {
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
  "types other words into a field that the draft on offer has too, and comes back": {
    opensOn: "a",
    signedIn: false,
    moves: [
      { after: 900, does: "type", field: "title", to: 1 },
      { after: 900, does: "others", row: "a", field: "count", to: 2 },
      { after: 900, does: "refresh" },
      { after: 900, does: "type", field: "title", to: 4 },
      { after: 900, does: "reload" },
      { after: 900, does: "restore" },
    ],
  },
  "types beside a draft on offer that is days old, and is told how old it is": {
    opensOn: "a",
    signedIn: false,
    moves: [
      { after: 900, does: "type", field: "title", to: 1 },
      { after: 900, does: "others", row: "a", field: "count", to: 2 },
      { after: 900, does: "reload", days: 4 },
      { after: 900, does: "type", field: "memo", to: 4 },
      { after: 900, does: "reload" },
    ],
  },
  "saves beside a draft on offer, and opens another record before the answer": {
    opensOn: "a",
    signedIn: false,
    moves: [
      { after: 900, does: "type", field: "title", to: 1 },
      { after: 900, does: "others", row: "a", field: "count", to: 2 },
      { after: 900, does: "refresh" },
      { after: 900, does: "type", field: "memo", to: 4 },
      { after: 900, does: "save", ms: 1300 },
      { after: 30, does: "visit", page: "b" },
    ],
  },
  "uploads a picture, and sets off for another form by an action right after it is ready": {
    opensOn: "new",
    signedIn: false,
    moves: [
      { after: 900, does: "upload", field: "photo" },
      { after: 600, does: "send", by: "plain" },
    ],
  },
  "clears an optional text, and reloads before the save of it is answered": {
    opensOn: "a",
    signedIn: false,
    moves: [
      { after: 900, does: "type", field: "memo", to: "empty" },
      { after: 900, does: "save", ms: 7 },
      { after: 0, does: "reload" },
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
  "types into an optional text and empties it again": {
    opensOn: "dayNew",
    signedIn: false,
    moves: [
      { after: 900, does: "type", field: "memo", to: 3 },
      { after: 900, does: "type", field: "memo", to: "empty" },
    ],
  },
  "saves a record after an optional text was typed and emptied again": {
    opensOn: "b",
    signedIn: false,
    moves: [
      { after: 900, does: "type", field: "title", to: 1 },
      { after: 900, does: "type", field: "memo", to: 2 },
      { after: 900, does: "type", field: "memo", to: "empty" },
      { after: 900, does: "save" },
    ],
  },
  "finds a new form again whose text with an empty default nobody touched": {
    opensOn: "new",
    signedIn: false,
    moves: [
      { after: 900, does: "type", field: "title", to: 1 },
      { after: 900, does: "reload" },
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
  "types during a save over what somebody else has written into the same field since the form opened": {
    opensOn: "a",
    signedIn: true,
    moves: [
      { after: 900, does: "others", row: "a", field: "memo", to: 1 },
      { after: 900, does: "type", field: "title", to: 2 },
      { after: 900, does: "save", ms: 330 },
      { after: 30, does: "type", field: "memo", to: 3 },
      { after: 1_400, does: "reload" },
    ],
  },
  "types as a visitor, signs in, and finds the draft again after a reload": {
    opensOn: "new",
    signedIn: false,
    moves: [
      { after: 900, does: "type", field: "title", to: 1 },
      { after: 900, does: "signIn", who: "ben" },
      { after: 900, does: "back" },
      { after: 900, does: "reload" },
    ],
  },
  "signs in over the form of a record, and types into it only then": {
    opensOn: "a",
    signedIn: false,
    keepsPages: "hidden",
    moves: [
      { after: 900, does: "signIn", who: "ann" },
      { after: 900, does: "back" },
      { after: 900, does: "type", field: "title", to: 1 },
      { after: 900, does: "reload" },
    ],
  },
  "comes back to a new form in a stack, over the page of another form": {
    opensOn: "new",
    signedIn: false,
    keepsPages: "live",
    moves: [
      { after: 900, does: "visit", page: "dayNew" },
      { after: 900, does: "visit", page: "a" },
      { after: 900, does: "save" },
      { after: 900, does: "back" },
    ],
  },
  "saves a new form in a stack and refreshes, over the page of another form": {
    opensOn: "new",
    signedIn: false,
    keepsPages: "live",
    moves: [
      { after: 900, does: "visit", page: "dayNew" },
      { after: 900, does: "type", field: "title", to: 6 },
      { after: 900, does: "save" },
      { after: 900, does: "refresh" },
    ],
  },
  "goes on typing while a record is saved, and opens it again to save the rest": {
    opensOn: "book",
    signedIn: false,
    moves: [
      { after: 900, does: "edit", row: "a" },
      { after: 900, does: "type", field: "title", to: 1 },
      { after: 900, does: "save", ms: 1300 },
      { after: 30, does: "type", field: "memo", to: 3 },
      { after: 1400, does: "edit", row: "a" },
      { after: 900, does: "save" },
    ],
  },
  "goes on typing while a record is saved, and is on another one's page by the answer": {
    opensOn: "a",
    signedIn: false,
    moves: [
      { after: 900, does: "type", field: "title", to: 1 },
      { after: 900, does: "save", ms: 1300 },
      { after: 30, does: "type", field: "memo", to: 3 },
      { after: 30, does: "visit", page: "b" },
      { after: 1400, does: "visit", page: "a" },
      { after: 900, does: "save" },
    ],
  },
  "takes back while a record is saved what was typed into it before": {
    opensOn: "a",
    signedIn: false,
    moves: [
      { after: 900, does: "type", field: "title", to: 1 },
      { after: 900, does: "save", ms: 1300 },
      { after: 30, does: "type", field: "title", to: "own" },
      { after: 1400, does: "reload" },
    ],
  },
  "throws a draft away while the save of it is on its way": {
    opensOn: "a",
    signedIn: false,
    moves: [
      { after: 900, does: "type", field: "title", to: 1 },
      { after: 900, does: "reload" },
      { after: 900, does: "save", ms: 1300 },
      { after: 30, does: "discard" },
      { after: 1400, does: "reload" },
    ],
  },
  "saves the form of a record that is still being read again": {
    opensOn: "a",
    signedIn: false,
    moves: [
      { after: 900, does: "visit", page: "book" },
      { after: 900, does: "edit", row: "a", ms: 1300 },
      { after: 900, does: "type", field: "title", to: 3 },
      { after: 0, does: "save", ms: 1300 },
      { after: 900, does: "type", field: "memo", to: 5 },
    ],
  },
  "goes on typing in a form that the save of its record brings again": {
    opensOn: "a",
    signedIn: false,
    resets: true,
    moves: [
      { after: 900, does: "type", field: "title", to: 1 },
      { after: 900, does: "save", ms: 1300 },
      { after: 30, does: "type", field: "memo", to: 3 },
      { after: 1400, does: "save" },
    ],
  },
  "signs in over words of their own and those of another tab": {
    opensOn: "dayNew",
    signedIn: false,
    moves: [
      { after: 900, does: "type", field: "title", to: 1 },
      { after: 900, does: "otherTab", to: 2 },
      { after: 900, does: "signIn", who: "ben" },
      { after: 900, does: "back" },
    ],
  },
  "types beside a draft on offer and leaves, both in the very moment of pressing save": {
    opensOn: "b",
    signedIn: false,
    moves: [
      { after: 900, does: "others", row: "b", field: "title", to: 2 },
      { after: 900, does: "type", field: "title", to: 4 },
      { after: 900, does: "reload" },
      { after: 900, does: "type", field: "title", to: 6 },
      { after: 110, does: "save", ms: 1300 },
      { after: 0, does: "type", field: "title", to: 8 },
      { after: 0, does: "visit", page: "new" },
    ],
  },
  "reads the page of a record again while the save of a photo is on its way": {
    opensOn: "b",
    signedIn: false,
    moves: [
      { after: 900, does: "upload", field: "photos" },
      { after: 110, does: "save", ms: 1300 },
      { after: 0, does: "refresh" },
    ],
  },
  "brings a draft back during a save, over what somebody else has written since": {
    opensOn: "b",
    signedIn: false,
    moves: [
      { after: 900, does: "type", field: "day", to: 2 },
      { after: 900, does: "others", row: "b", field: "title", to: 3 },
      { after: 900, does: "refresh" },
      { after: 900, does: "others", row: "b", field: "day", to: 5 },
      { after: 900, does: "save", ms: 1300 },
      { after: 900, does: "restore" },
      { after: 900, does: "reload" },
    ],
  },
  "opens the record that is being saved in the list, and adds a photo before it is read": {
    opensOn: "a",
    signedIn: false,
    moves: [
      { after: 900, does: "save", ms: 330 },
      { after: 3, does: "visit", page: "book" },
      { after: 3, does: "edit", row: "a", ms: 330 },
      { after: 110, does: "upload", field: "photo" },
    ],
  },
  "types into a new form after throwing its draft away during a save, and empties the one that comes again": {
    opensOn: "dayNew",
    signedIn: false,
    resets: true,
    moves: [
      { after: 900, does: "type", field: "title", to: 2 },
      { after: 900, does: "reload" },
      { after: 900, does: "save", ms: 1300 },
      { after: 900, does: "discard" },
      { after: 110, does: "type", field: "title", to: 8 },
      { after: 900, does: "type", field: "title", to: "empty" },
    ],
  },
  "takes a field back during a save whose answer gets lost, and reads the page again": {
    opensOn: "a",
    signedIn: false,
    moves: [
      { after: 900, does: "type", field: "photos", to: 1 },
      { after: 900, does: "type", field: "title", to: 2 },
      { after: 900, does: "save", answer: "lost", ms: 1300 },
      { after: 1070, does: "type", field: "photos", to: "empty" },
      { after: 900, does: "reload" },
    ],
  },
  "comes back to a new form that is still being saved, and presses save once more": {
    opensOn: "book",
    signedIn: true,
    keepsPages: "hidden",
    moves: [
      { after: 900, does: "visit", page: "dayNew" },
      { after: 900, does: "type", field: "title", to: 2 },
      { after: 900, does: "save", ms: 330 },
      { after: 0, does: "signIn", who: "ann" },
      { after: 110, does: "back" },
      { after: 30, does: "save" },
    ],
  },
};
