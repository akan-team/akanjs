---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

`akan workflow` add-field writes into a model that extends a library's model. Such an input names no builder (`via(() => ({}), ...user.inputs)`), so the field went in as `field(String)` with nothing declaring `field`, and the post-apply check failed with "via builder parameter was not found". The builder now gets its `field` parameter when the field is written. An input whose `via()` has no builder function at all is still refused, and the message now says to give it a `(field) => ({ … })` argument or add the field by hand.
