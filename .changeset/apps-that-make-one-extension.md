---
"akanjs": patch
---

Apps that share one Postgres database, each in a schema of its own, can start for the first time together. Text search
needs an extension that belongs to the whole database, and two apps that made it at the same moment got in each other's
way: one did not start, and said that its role may not create the extension. Where each app has a database role of its
own, make the extension in the schema `public` beforehand, as until now.

API-compatible: a search engine may have one more method, the optional `prepare`, so existing code keeps compiling.
