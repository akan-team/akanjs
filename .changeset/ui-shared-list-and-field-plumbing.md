---
"akanjs": minor
---

`akanjs/ui` and `akanjs/webkit` drop API that nothing in the framework read, and the list and field components share
one implementation of paging, row actions and text input.

Removed. Each needs a change where an app uses it:

- `useDebounce(callback, states, wait)` is now `useDebounce(callback, wait)`. The `states` array was never read: the
  hook already runs the callback from the latest render. Drop the middle argument, so `useDebounce(fn, [], 300)`
  becomes `useDebounce(fn, 300)`. A call left unchanged passes its array as `wait` and fails to typecheck.
- `LegacyModal` and `Dialog.LegacyModal` are removed. Use `Modal` and `Dialog.Modal`: `Modal` takes the same `open`,
  `onCancel`, `title`, `action`, `bodyClassName` and `confirmClose`, and does not animate or drag to dismiss.
- `System.Root` is removed. It rendered its children and ignored `st`; render the children directly.
- `Link`'s `noCache` prop is removed. It had no effect; delete it from the call.
- `Pagination`'s `renderEmpty` prop is removed. Pass the same node as `empty`. `Load.Units` keeps its `renderEmpty`.
- `KeyboardAvoiding`'s `keyboardSticky` prop is removed. It was never read; `Layout.BottomInset` keeps its own.

Changed behaviour:

- `Model.View` draws `<Empty />` for a missing model and `<Loading.Spin />` while loading, in place of the fixed
  English "Empty" and "Loading". Both follow the page's language and an app's `_overrides.tsx`; the `empty` and
  `loading` props still replace them.
- `Field.Text`, `Field.TextArea`, `Field.Email`, `Field.Phone` and `Field.Password` all take `inputStyleType`, and
  `Input.TextArea` and `Input.Password` take it too. `Input.Email` now reads `"borderless"` and `"underline"` as
  `Input` does; before, `"underline"` only squared its corners.
- `Field.Phone` honours `minlength` (default `0`) and checks `maxlength` after its phone-number check.
- `Model.Remove` takes `trigger`, `typeNameToRemove`, `confirmLabel` and `irreversible`, and `children` is optional.
  `Model.SureToRemove` is now `Model.Remove` with `irreversible` set, with the same props as before; its confirm
  button shows the pending state while the removal runs.
- `Data.ListContainer` mounts one edit modal for the whole list instead of one per row. `Data.CardList` and
  `Data.TableList` used alone mount one edit modal when given `renderTemplate` and one view modal when given
  `renderView`, and they open for a record the loaded page does not hold; without `renderTemplate` they no longer
  mount an empty editor.
- `Load.Units`, `Load.Pagination` and `Data.Pagination` agree on the page, the last page and whether to draw a pager
  at all: only when the list has more than one page. `Data.Pagination` no longer draws a lone page 1, and
  `Load.Pagination` follows the store once the store holds the query args of its `init`.
- `Href.split(href)` is new in `akanjs/client` and returns `{ pathname, search, hash }` without the `?` and `#`. The
  router now keeps a second `?` in the search and a second `#` in the hash, as `URL` does; before, everything after
  them was dropped.
