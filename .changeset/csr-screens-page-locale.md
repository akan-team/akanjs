---
"akanjs": patch
---

In a CSR app (native, desktop or a web CSR build), the not-found and render-failure screens, a stream's load-failed notice, the camera prompts and an action's error toast now use the page's locale. Before, they used the default locale. If the app ran in another language, they showed that locale's texts, or the raw key (`base.pageNotFound`) when its dictionary was never loaded.
