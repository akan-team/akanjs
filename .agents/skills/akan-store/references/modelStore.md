<!-- akan:generated -->

# model.store.ts Guideline

## Purpose
Generate client state coordination for a module. Store connects generated fetch calls to form state, list state, detail state, toast messages, and UI-facing actions.

## Ownership
- Create the store with the current `stateOf(fetch.model, customState)` pattern used by nearby modules.
- Use generated `st.use.*` selectors in UI and generated `st.do.*` actions for state changes.
- Keep temporary UI state, selected IDs, query args, and form state in store when shared across components.
- Call generated fetch endpoints from store actions rather than directly inside presentation components.

## Current Akan Patterns
- Use store actions for submit, refresh, pagination, filter changes, dialog-confirmed actions, and optimistic UI updates.
- Use generated field setters for Template form inputs where available.
- Keep server invariants in service; store should coordinate user interaction and client state.
- Use user-facing messages consistently with dictionary terms.

## Codegen Rules
- Do not duplicate server data shape as independent client interfaces.
- Do not store derived values that can be computed cheaply from existing state.
- Do not perform persistence logic in React components when a store action can own it.
- Do not call private or internal signal operations from UI state.
- Do not read the clock or a random value in the first state (`dayjs()`, `Date.now()`, `crypto.randomUUID()`): a server
  makes it once, so it stays at the server's start. Write `null` and read the clock in an action, an effect or the
  component that shows it (`no-clock-in-store-state`).

## Form Saves And Drafts
- A form save writes only the fields that changed since the form opened, so it undoes nobody else's change: do not read
  the record again before a save, or write a patch endpoint for that. `submit<Model>({ refuseOverwrite: true })` refuses
  once, with `base.error.changedWhileEditing`, when another changed the same field.
- `Load.Edit`, `Model.EditModal` and `Model.New` save the `<model>Form` as the user types and offer it back on the next
  open. The scope is the record id for an edit and the seed plus the route for a new form, both keyed to the signed-in
  user.
- A new form's draft is applied on open with a "start over" chip; an edit whose record moved in the meantime is
  *not* applied, and asks. Turn it off with `draft={false}`, or name the scope yourself with `draft="<scope>"` when
  the context is in neither the id nor the seed.
- The old per-field `cache` / `cacheKey` props are gone.
- `<model>FormDraft`, `restore<Model>FormDraft`, `discard<Model>FormDraft` and `load<Model>FormDraft` are
  generated. Do not hand-write a draft action, and do not write `<model>Form` to browser storage yourself.
- The draft key carries the signed-in user: a hash of the auth token's payload without `iat`, `exp`, `nbf`, `jti` and
  the session ids (`sid`, `selfSid`, `meSid`), where a claim with an `id` (`self`, `me`) counts by it alone. **Do not
  put another claim that changes on every issue into the JWT.** Each silent token refresh would rotate the key, and a
  form would never recover anything.
- Signing out clears a person's drafts. End a session nobody signed out of with `resetAuth({ sessionEnded: true })`.
- `field.secret` and `field.hidden` values are never written to a draft, so they come back empty, by intent.
- A model whose form holds a large `field.visual` body can pass the 256KB per-draft cap, and a draft over it is
  dropped with a warning rather than truncated.

## File Uploads
- `upload<Field>On<Model>(fileList, idx?)` is generated for every `File` field. `Field.Img` / `Imgs` / `File` /
  `Files` handed the generated `set<Field>On<Model>` upload through it, so do not write an upload action.
- `<model>FormUploading` holds the uploads in flight per field (`{}` when idle). The generated submit paths save
  nothing until it is empty; a hand-written submit reads `Object.keys(st.use.<model>FormUploading()).length`. Full
  contract: `fieldRule`.
