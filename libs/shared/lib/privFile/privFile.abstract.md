# privFile Abstract
Owns files that are reached by their private storage path alone and have no public address.

## Rules
- A private file is stored at `private/<purpose>/<group>/<id>`. purpose and group keep only letters, digits, `_` and `-`, so the
  path does not leave that folder.
- privatePath is set as the row is made. A failed upload removes the row, and the stored object with it, and throws the original
  error again. A storage that cannot issue an upload address makes no row.
- A row that is still uploading after a day is deleted by an hourly job: the instance that received it is gone, or its presigned
  address expired unused.
- Without a privatePath, nothing is read or saved.
- Removing the document removes its data from private storage too, once the removal is committed.
- `erasePrivFile` deletes the object first and the row for good once it is gone, a removed row included, so nothing still says
  whose file it was; a storage that fails leaves the row to try again. `eraseGroup` deletes every file of one purpose and group, removed rows included, object and row, and answers how
  many are left: one still uploading or one the storage did not delete is finished by calling it again.
- A row keeps the purpose and group as its uploader named them, and these decide what `eraseGroup` deletes: a folder drops
  letters, so "a.b" and "ab", or two names in Korean, share one. A row from before these were kept is deleted only under a group
  that is a document id, which no other name is cut down to. Under any other group it stays, counts as left and is told in the log:
  erase it by id (`erasePrivFile`), or write its `purpose` and `group`. An empty purpose or group is refused.
- An upload by stream settles privatePath like one from a local file, and records the size and active once it is done.
- An upload target (`createUploadTarget`) sets privatePath first and gives a presigned address that can only PUT to it, so the
  uploader holds no storage credentials. The file becomes active only after `finishUploadTarget` has seen the object's size in
  storage. The size is read from a listing: R2 leaves Content-Length out of a HEAD for a type it can compress.

## Workflow
- Upload a local file to private storage, then settle active and privatePath.
- Upload a stream the server received to private storage without a public address; from then on only server services read it, by
  its privatePath.
