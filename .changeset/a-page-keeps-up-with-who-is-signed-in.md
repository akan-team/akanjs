---
"akanjs": patch
---

fix: a page keeps up with who is signed in, also where the account changed while it was on its way

`setAuth` and `resetAuth` tell the open tabs of the browser. Two kinds of page heard nothing:

- A page that was still loading as another tab signed somebody else in or the person out, or that Back brings back
  from before that. It is now read once more as it starts, or as Back shows it.
- An open tab, where a redirect of the server signed somebody else in, as after a sign-in at an outside provider. The
  page that the redirect leads to tells the open tabs now, and each of them is read once more.

Such a page sends `akan:auth` with `fromTab: true`, as for any other move in another tab. Only people are compared here:
a renewed session, another role or nickname, or an admin who comes or goes beside a user has no page read again.

A sign-out on a page the server drew also counts up a cookie of its own, `akan.sign-outs.<app>`, until the browser is
closed. It holds a number and says nothing of who signed out.

What stays: a sign-out by a redirect alone looks like a session that ended by itself, so of the open tabs only those
hear of it that had followed a redirect to that person. A page that a shared cache may keep is not compared.

API-compatible: no export changed.
