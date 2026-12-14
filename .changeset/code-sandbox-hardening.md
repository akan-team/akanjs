---
"@akanjs/code": patch
---

A sandboxed session (`read-only` or `workspace-write`) runs `akan verify`, from the `akan_verify` tool and from the
end-of-turn check, under the same OS sandbox as bash: verify builds the app, which loads `akan.config.ts` and whatever
the model wrote into it, and it ran on the host with the full environment and network. `apply_workflow`,
`run_validation`, `repair_generated` and `repair_imports` run inside the agent's own process, so they cannot be
sandboxed; they now ask for approval under `commands`, `writes` and `all`.

The sandbox passes an allowlisted environment (PATH, HOME, USER, LOGNAME, SHELL, TERM, COLORTERM, LANG, LANGUAGE,
`LC_*`, TZ, NO_COLOR, FORCE_COLOR, CI and the engine's `PI_*` session variables) instead of every variable, so provider
keys and tokens no longer reach a sandboxed command, and it runs bash as `bash -c` rather than a login shell that
re-reads `~/.profile`. It hides every `~/` entry of the deny list, the profile's own included, not only `~/.ssh`,
`~/.aws`, `~/.kube` and `~/.akan/code`; the deny list adds `~/.npmrc`, `~/.gnupg`, `~/.config/gh` and `~/.config/gcloud`.

bwrap runs with `--unshare-pid`, and bash and `akan` children start in their own process group, which a timeout or an
abort kills whole. A command that left a background process holding its output open (`cmd &`, `nohup`, a dev server)
no longer keeps the call waiting after its timeout or abort. Under bwrap a background process now ends with the call
that started it.
