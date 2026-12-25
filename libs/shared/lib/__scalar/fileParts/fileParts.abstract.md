# fileParts Abstract

What a file's row keeps while it arrives in parts. Embedded in `File.parts`, a hidden field: no answer carries it.

## Rules

- Only the hash of the upload key is stored.
- `path` holds the random token of the file's own address, so a part's place in storage cannot be guessed either.
