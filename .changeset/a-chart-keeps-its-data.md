---
"akanjs": patch
---

The Helm chart in `infra/app` keeps a branch's data, and the pipeline in the `Jenkinsfile` waits for what it deploys.

- The claim `sqlite-data`, with the database, the queue and every upload, stays when a branch moves to cluster mode and
  when the release is uninstalled. Both deleted it. One `helm upgrade` with this chart has to come before the uninstall.
- **A single-mode deploy now has a short outage.** The old pod stops before the new one starts, where the two used to
  write one SQLite file together on one node, and on several nodes the new one could wait for the volume without end.
  The app is away while the old server stops (40 seconds at most), the image is pulled, and the new server boots (2
  minutes at most), and it stays away when the new build does not boot. A cluster of one node gets the overlap back with
  `strategy: { type: RollingUpdate }` under the branch's `app`. Cluster mode goes on rolling.
  A release first installed with helm 4 changes over in two deploys: the first stops the old pod without waiting for its
  end, and from the second on it waits.
- The pipeline deploys each build under its own tag, `<branch>-<build>`, and keeps a branch's newest five, so
  `helm rollback` brings the build before back. The deploy stage fails, with the pods' events and last log lines, when
  the new pods are not ready within 5 minutes.
- `<branch>-live`, the one tag every earlier release names, moves to a build only once its pods are ready. A rollback
  from a first build that does not boot therefore still finds the old one. Once a first build has come up, the release
  before it names that same build. To have a way back from there too, push the running image under a tag of your own
  before the first deploy: `helm upgrade --set image.tag=<that tag>` brings it back.
- An app name may have hyphens. The branch is what follows `<appName>-` in the namespace, and one with no block in the
  values is refused.
- `subRoutes` works: a chart with one did not render.
- `ingress.className` and `ingress.annotations` name another ingress controller and change the chart's annotations. A
  class other than `nginx` gets the plain path `/`.
- In cluster mode the pods prefer a node each, and `disruptionBudget` under the branch's `app` adds a disruption budget.
- The pod gets no Kubernetes API token. An app that calls that API sets `automountServiceAccountToken: true`.

The Kubernetes page lists every value the chart reads.
