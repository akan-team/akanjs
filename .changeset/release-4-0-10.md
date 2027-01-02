---
"akanjs": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

Akan.js 4.0.10, a patch. An open form no longer hands one person's words to the next, a save on a bad line makes one record, and a page in an app shows its place from its first frame.

**Upgrade notes**

Run `akan update`, `akan agent install` and `akan verify <app>`. Servers of 4.0.9 and 4.0.10 can run over one database and one Redis, and the tables stay the same: to go back, `git revert` the commit of the update, run `bun install` and build again. Nothing in the native code of an installed app changed, so installed phone apps take it as a web update.

Two things a test of your app may notice: uploads go by `XMLHttpRequest`, no longer by `fetch`, and the ends of `Pagination` and `Data.RefPicker` are `[aria-disabled="true"]`, no longer `:disabled`. If your app signs somebody out with a plain `resetAuth()` where a session ended by itself, its open forms are emptied now. Write `resetAuth({ sessionEnded: true })` there: the forms and the drafts stay for the same person coming back. A page that counted on its form going away after a save with `onSubmit="reset"` leaves `onSubmit` out.

**Forms, when the person who is signed in changes**

- **An open form goes back to what it opened with once its person has left the page**, by a sign-in in this tab or another, or by a sign-out. What had been typed stayed in the form, and the next one could save it under their own name. A dialog somebody opened closes, a form that the page brings stays on screen, and what the page brings for the next person wins.
- **Nothing is emptied when a visitor signs in**, when a session is renewed, gains a role or ends by itself and the same person comes back. A visitor whose token carries an id of its own counts as a person: an app that wants to keep their words reads the form before `setAuth` and sets it again right after.
- **From the sign-in on, a form that a visitor began is the signed-in person's, and so is its draft**: offered to them on the next open, also after a reload, and cleared with their other drafts as they sign out.
- **A token that holds the records `user` and `admin` names both people**, as one with `self` and `me` does.
- State that an app keeps in its stores beside the forms is still its own to clear on `akan:auth`.

**Forms and dialogs**

- **A dialog opens when somebody presses for it, and no longer by itself after a form page.** Left for the list, a page with `Load.Edit` had that list open its own `Model.New` or `Model.Edit` dialog, with nothing pressed.
- **In an app, a form page comes back with its own form and what was typed in it**, from under another form page, a detail page or a list of the same model. It came back empty, or with the words of the other form. A form that was closed stays closed, and a record saved on a page over its form is read again.
- **An edit page reached from the detail page of its record opens its form**, where it could stay empty. Where a page has a form of its own and a dialog of the same model, the page's form shows.
- **`onSubmit="reset"` opens the form of a page again.** With `type="form"` the form was gone after the save, and the page stayed empty until somebody left it. Now a new form is there at once with the values the page gave it, and the next save makes a record of its own; a record is there as it was saved. The save button keeps the focus, and words typed during a slow save stay. A dialog closes as before.
- **In an app, a detail page keeps its own record under the pages over it.** Going on from a `Load.View` page to another record of the same model, or to a new form, made the page below take that record over or go blank. It stayed so after going back, and its buttons changed the other record.

**Before a page has come to life**

- **A form with `action={fn}` that is sent early is answered.** React kept such a press itself, and now and then it was lost: no request, no message, as if the sign-in button had not been pressed.

**On a line that drops**

- **A new form saved again after its answer was lost makes one record.** The record was often stored while the form said that the server cannot be reached, and every further press stored it once more; Chrome sends a request again by itself there, so one press could store several. It holds for a signed-in person's `create<Model>InForm` and `submit<Model>`; a form edited in between is saved as a new one.
- **A page whose first load was cut in the middle gets the rest as the line comes back.** Its menu stood there and worked, while the list below kept its loading placeholder until a reload.
- **An upload on a silent line ends, and the form is usable again.** A file field went on loading and Save stayed disabled for good. An upload ends now once nothing of the page's uploads has gone out for a minute; a slow one goes on for as long as it takes. A page sends files by `XMLHttpRequest` for that, so an app that wraps `fetch`, or replaces it in its tests, no longer sees its uploads there.
- **A live page notices within about 70 seconds that its connection is silent**, where it took up to three minutes, and connects anew only if the server answers.
- **A stylesheet that failed is asked for again.** The page stayed plain text until a reload.

**Pages in an app**

- **A page shows its place from its first frame.** A list scrolled half way down, left with Back and opened again by its link, was drawn at its top for a moment and then jumped to where it was left. A page opened at a `#section` did the same.
- **A list whose rows come late is where it was left, too**, opened again by its link, or gone back to from five or more pages on. It stood at its top: the place was set once, before the rows were there. It is waited for, up to four seconds, unless the person scrolls, presses or types first.
- **A chat goes back to being short once its reader is back at its end.** Whoever had loaded older messages once, in a live list inside `<InfiniteScroll reverse>`, kept every message from then on; after 5,000 of them the page held 5,160 rows, and now 30.

**Lists**

- **A page of a list fills again after its last row was removed.** It stood empty, as if there were no more, while others waited behind it. An emptied last page gives way to the page before it; its pager had named no page, or was gone. A page number that the route gives stays.
- **The count of a live list no longer falls too low** while many rows come and go.
- **A live list makes the read it still owes.** A new row stayed missing when your own refresh cut that read off and then failed.
- **Your own change of a page's last row brings the row that belongs there**, in a live list whose order its `.live()` does not name.
- **A live list is told the id alone of a row that leaves it.** It was sent the whole row as it had just been saved, which it had no use for.
- **A read refused while its page is being left no longer counts as an uncaught error** in an app's error reports.

**A page left open over a deploy**

- **A page of an older build offers a refresh when the server no longer has what it calls.** It said "That did not work. Please try again.", which no number of tries mends. It never reloads by itself, so what is typed stays until the person refreshes.

**By keyboard, by ear and with large text**

- **The keyboard stays where it was after an action.** Removing a row, reaching the last page of a list or pressing "Edit" in a dialog threw the focus back to the top of the page.
- **Enter in a `Select` that searches picks the first match.** It picked nothing, and the words were gone.
- **A screen reader hears what a search, a filter, another page or a removal left behind**, and a refused button no longer ends with "Processing...".
- **In high contrast, the focus and what is chosen are seen**, and with text at 200 % the buttons of a dialog keep their words.

**An assistant in your app**

- **The card that asks before a tool runs shows all of what it will send.** A long value ran out of it on one line.
- **The chat notices a line that goes silent without closing**, as when a phone changes networks. It kept its turn running until the person pressed Stop; after about 45 seconds without a sign of the server it says now that the server cannot be reached.
- **A value that is no id is refused as the assistant fills a form**, such as a customer's name in an `ID` field. It was told that it had worked, and only the save was refused.
- **A `confirm` of a tool that gives no words asks the plain question**. It ran the tool without asking; only `false` does that.
- **Of two chats that show one session, the one somebody answered in keeps the focus.**
- **A message that waits behind a running answer is sent when its writer signs in.** It went out between two conversations, and the model was asked nothing.

**Data and files**

- **On Postgres behind PgBouncer, a server gives the lock of an index back** also where the connection that holds it is busy for some seconds, and an index that is built counts as built whatever happens to that connection. The next server that wanted an index of that table waited half a minute.
- **A small picture in a form is ready after about 0.3 s**, not three.

**Packages and commands**

- **An iPhone app with a widget, a Live Activity, a share sheet entry or pictures in its pushes can be uploaded to App Store Connect.** The upload was refused with 90362 and 90502.
- **`akan agent install --check` takes the `AGENTS.md` of a repository that has another name**, such as a fork.

API-compatible: the `base` dictionary gains the keys `listFound` and `pageOf`, and classes that the framework alone uses have gained members. Nothing is removed or renamed, and existing code keeps compiling.
