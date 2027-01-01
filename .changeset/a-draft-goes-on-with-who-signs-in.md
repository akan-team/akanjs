---
"akanjs": patch
---

The unsaved draft of a form goes on with the person who signs in while the page still holds the form. It is kept with their other drafts: offered when they open the form again, also after a reload, and cleared when they sign out.

- If they already had an older draft of that form, what is on screen stays, and the older one is on offer. Both are kept until they restore or discard it, also after a reload, and the older one after a save too.
- A save or an upload under way during the sign-in ends up with the same draft.
- The draft of a form that the page still holds stays with its person when another claim of their token changes, such as a role.
- A session that ends by itself leaves the draft waiting for its person, as before.
