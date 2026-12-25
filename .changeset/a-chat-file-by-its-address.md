---
"akanjs": patch
---

A file in a chat that is sent by its address (`url` in place of `data` or `text`) reaches the model by it when the
address is this app's own, its storage's, or on a public host. Any other, a relative path or a `blob:` address among
them, becomes the note that a file was not read; before, the provider refused it and the turn ended. Bytes or text sent
beside an address go on as before.

A model whose `host` resolves to a private address, such as one you run yourself or reach over a private link, gets the
first two only. If your chat sends such a model files from elsewhere, a CDN or a bucket of your own that `libs/util`
does not know, name them: `option.setLlm({ fileOrigins: ["https://cdn.example.com"] })`. An entry may hold a path, and
`"*"` is every public host. The server log names an address that was left out.

An app with a request policy of its own needs nothing more: files are looked at after it. Messages your server puts
together for `agentService.loop` or `runTurn` are sent as they are.

`RestClient` sends the headers it was made with to the server of its `baseUrl` only. A call to an absolute address on
another host, or one that is redirected there, carries the headers named in that call. A service that spans hosts needs a
client for each, or the header in the call.

API-compatible: `LlmOption.fileOrigins`, `LlmAdaptor.fileSource`, `LlmFileSource` and `AgentRelayFiles` are new; an
adaptor of your own that leaves `fileSource` out is taken for a model on a public host.
