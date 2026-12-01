---
"akanjs": patch
---

A desktop app's `localNotifications.requestPermission()` logs one line when the system already denies notifications. In that case it answers `"denied"` at once and shows no prompt.
- **macOS:** the line names the bundle id; macOS keeps the answer per bundle id and changes it only in System Settings › Notifications.
- **Windows:** the line points to Settings › System › Notifications.

Before, the app got `"denied"` with nothing to say why no prompt had appeared.

Upgrading needs no step.
