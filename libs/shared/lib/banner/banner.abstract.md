# banner Abstract
Owns the banners shown per category and where they lead.

## Rules
- The public list (`inPublic`) gives only banners in their period: `from` has passed, and `to` is unset or still ahead. It can be
  narrowed to a category.
- The period alone decides whether a banner shows. `status` is no input field, so nobody changes it.
- An administrator creates, edits and removes banners.
- A banner's picture is a document of the shared `file` module.
