---
"akanjs": minor
"@akanjs/code": minor
---

feat(code): the `session` frame says whether the model sees images

A host on the `--rpc` wire learned the session's model only as provider, id and name, so it could not tell that an
image it handed over would reach a text-only model as a placeholder line, and the agent would answer that it cannot
open the picture. `CodeAgentSessionInfo` now carries `canSeeImages`, sent with every `session` frame, a model switch
included. A host can then tell the person, or send the image down another path.

`akan code` no longer keeps its own list of models the catalogue wrongly declares text-only. Its one entry,
`deepseek/deepseek-v4-flash`, is no longer in the catalogue; the default `deepseek/deepseek-flash` is declared to see
images there. `deepseek/deepseek-v4-pro` stays text-only. A host that knows a model sees images corrects the entry
with a `modelOverrides` `input` in `$AKAN_CODE_HOME/models.json` (`~/.akan/code/models.json` by default):

```json
{ "providers": { "<provider>": { "modelOverrides": { "<id>": { "input": ["text", "image"] } } } } }
```

Upgrade: no step is needed. `canSeeImages` is optional on the type, and absent from an older engine, which says
nothing either way.
