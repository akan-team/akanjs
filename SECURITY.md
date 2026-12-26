# Security

## Reporting a vulnerability

Report it privately with GitHub's form: [Report a vulnerability](https://github.com/akan-team/akanjs/security/advisories/new),
also under the repository's **Security** tab. Only the maintainers can read it. Please open no public issue or pull
request for it.

What helps:

- the version of `akanjs`, or the commit;
- who can do what: which caller, against which part of a running app;
- the smallest steps or code that show it.

The form covers this repository: the framework and its CLI, `libs/shared` and `libs/util`, the native shells, the editor
extension and the files under `infra/`.

## Which versions get fixes

Today fixes, security fixes included, go into the newest 4.x release line only, which npm tags `latest`. An app on an
older version gets a fix by upgrading; the [upgrade page](https://akanjs.com/docs/intro/upgrade) lists what changes.
