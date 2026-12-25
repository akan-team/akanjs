---
"akanjs": patch
---

A file in a chat that is sent by its address (`url` in place of `data` or `text`) reaches the model by it when this app
or its storage serves stored files under that address, or when it is on a public host. Any other, a relative path or a
`blob:` address among them, becomes the note that a file was not read. It used to be sent on as it came, and a provider
that could not open it ended the turn. Bytes or text sent beside an address go on as before.

A model whose `host` resolves to a private address, such as one you run yourself or reach over a private link, gets the
addresses of stored files only. If your chat sends such a model files from elsewhere, name where they are:
`option.setLlm({ fileOrigins: ["https://cdn.example.com"] })`. That goes for a CDN, for a bucket `libs/util` does not
know, for every bucket while your copy of `libs/util` is older than this version, and for files another route of your
app serves. An entry may hold a path and needs one on your app's own host; `"*"` is every public host. The server log
names the host of a file that was left out and says what to list.

An app with a request policy of its own needs nothing more: files are looked at after it. Messages your server puts
together for `agentService.loop` or `runTurn` are sent as they are.

A `RestClient` that calls several hosts with one shared key needs a client for each, or the header in the call: the
headers it was made with now go to the server of its `baseUrl`, or to the one called when it has none. A call to an
absolute address on another host carries only the headers named in that call. The same holds when your server follows
a redirect to another host, where `Authorization` and cookies are dropped too, as `fetch` does.

API-compatible: `LlmOption.fileOrigins`, `LlmAdaptor.fileSource`, `LlmFileSource`, `AgentRelayFiles` and `StoredFileUrl`
are new; an adaptor of your own that leaves `fileSource` out is taken for a model on a public host.
