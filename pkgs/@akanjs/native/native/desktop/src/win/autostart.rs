//! Launch at login on Windows (autostart plugin, plugins.md §5): a value under
//! HKCU\Software\Microsoft\Windows\CurrentVersion\Run that starts this .exe. The ops and answers
//! are macOS's (autostart.rs), so the plugin's desktop.ts stays one file:
//!   autostart.status        {id} → {"status"}
//!   autostart.enable        {id} → {"status","error"}
//!   autostart.disable       {id} → {"status","error"}
//!   autostart.openSettings       → null   Settings › Apps › Startup
//! `id` (the app id) names the value. status: enabled | notRegistered | requiresApproval.
//! error: null, or {"reason":"other","code":<Win32 error>,"domain":"Win32","message"}.
//!
//! Task Manager's and Settings' Startup switch lives in
//! ...\Explorer\StartupApproved\Run: a REG_BINARY value of the same name whose first byte is odd
//! when the user switched the app off (03, with the time it happened in the last 8 bytes) and even
//! when it is on (02), or no value at all (on). Electron reads the first byte the same way
//! (electron/shell/browser/browser_win.cc GetLoginItemSettingsHelper); auto-launch 0.5, which
//! Tauri's plugin uses, overwrites it with "on" at every enable
//! (auto-launch src/windows.rs:37-57). Like macOS's requiresApproval, the shell leaves the user's
//! choice alone: enable() then reports it, and openSettings() opens the page to switch it back on.
//! disable() removes both values, so that a later enable() starts over.
//! The exe path is quoted, as Electron's FormatCommandLineString does (auto-launch does not, which
//! breaks paths with spaces).
//!
//! An app from an .msix writes to a Run key of its own that Windows never reads. Its manifest declares a StartupTask
//! instead, and the ops name it in `task`: the same switch in Settings, the same answers.

use windows::core::HSTRING;
use windows::ApplicationModel::{StartupTask, StartupTaskState};

use super::registry::{self, HKEY_CURRENT_USER};
use crate::json;

const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
const APPROVED: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";

fn status(id: &str) -> Result<&'static str, String> {
  let describe = |e| format!("INTERNAL: cannot read the Run key: {}", registry::describe(e));
  if registry::read_string(HKEY_CURRENT_USER, RUN, id).map_err(describe)?.is_none() {
    return Ok("notRegistered");
  }
  let approved = registry::read_binary(HKEY_CURRENT_USER, APPROVED, id).unwrap_or(None);
  Ok(if approved.and_then(|b| b.first().copied()).is_some_and(|b| b & 1 == 1) { "requiresApproval" } else { "enabled" })
}

fn command_line() -> Result<String, String> {
  let exe = std::env::current_exe().map_err(|e| format!("INTERNAL: the app's path is unknown: {e}"))?;
  Ok(format!("\"{}\"", exe.display()))
}

fn error_json(code: windows::Win32::Foundation::WIN32_ERROR) -> String {
  let message = windows::core::Error::from(code.to_hresult()).message();
  format!(r#"{{"reason":"other","code":{},"domain":"Win32","message":{}}}"#, code.0, json::quote(&message))
}

fn change(op: &str, id: &str) -> Result<String, String> {
  let result = match op {
    "autostart.enable" if status(id)? == "requiresApproval" => Ok(()), // the user's choice (see above)
    "autostart.enable" => registry::write_string(HKEY_CURRENT_USER, RUN, id, &command_line()?),
    _ => registry::delete_value(HKEY_CURRENT_USER, RUN, id).and_then(|()| registry::delete_value(HKEY_CURRENT_USER, APPROVED, id)),
  };
  let error = result.err().map_or_else(|| "null".to_string(), error_json);
  Ok(format!(r#"{{"status":"{}","error":{error}}}"#, status(id)?))
}

/// (status, error): a policy's answer is an error on enable, as no page in Settings changes it.
fn task_answer(state: StartupTaskState) -> (&'static str, String) {
  let by_policy = r#"{"reason":"other","code":3,"domain":"StartupTask","message":"a policy of this PC keeps apps from starting at login"}"#;
  match state {
    StartupTaskState::Enabled | StartupTaskState::EnabledByPolicy => ("enabled", "null".into()),
    StartupTaskState::DisabledByUser => ("requiresApproval", "null".into()),
    StartupTaskState::DisabledByPolicy => ("notRegistered", by_policy.into()),
    _ => ("notRegistered", "null".into()),
  }
}

fn task_op(op: &str, task: &str) -> Result<String, String> {
  let failed = |e: windows::core::Error| format!("INTERNAL: the app's startup task: {} ({})", e.message(), e.code());
  let task = StartupTask::GetAsync(&HSTRING::from(task)).and_then(|found| found.join()).map_err(failed)?;
  // Neither asks the user nor overrides a switch they turned off (StartupTask, Microsoft Learn).
  let state = match op {
    "autostart.enable" => task.RequestEnableAsync().and_then(|asked| asked.join()).map_err(failed)?,
    "autostart.disable" => task.Disable().and_then(|()| task.State()).map_err(failed)?,
    _ => task.State().map_err(failed)?,
  };
  let (status, error) = task_answer(state);
  Ok(format!(r#"{{"status":"{status}","error":{error}}}"#))
}

/// `autostart.*` ops with a `task`, answered from a thread: Windows answers later, and the main thread must not wait.
pub fn async_op(id: u64, json_text: &str) -> bool {
  if !json_text.contains("\"autostart.") {
    return false;
  }
  let Ok(cmd) = json::parse(json_text) else { return false };
  let field = |name: &str| cmd.get(name).and_then(|v| v.as_str()).map(str::to_string);
  let (Some(op), Some(task)) = (field("op"), field("task")) else { return false };
  if !matches!(op.as_str(), "autostart.status" | "autostart.enable" | "autostart.disable") {
    return false;
  }
  std::thread::spawn(move || crate::reply(id, task_op(&op, &task)));
  true
}

/// `autostart.*` ops; None for other ops.
pub fn shell_op(op: &str, cmd: &json::V) -> Option<Result<String, String>> {
  if !op.starts_with("autostart.") {
    return None;
  }
  if op == "autostart.openSettings" {
    // Settings › Apps › Startup (ms-settings:startupapps, Windows 10 1803 and later).
    return Some(if super::open_url("ms-settings:startupapps") { Ok("null".into()) } else { Err("INTERNAL: cannot open Settings".into()) });
  }
  let id = match cmd.get("id").and_then(|v| v.as_str()) {
    // The value name: no path separators (a backslash would name a subkey in some APIs).
    Some(id) if !id.is_empty() && !id.contains(['\\', '/']) && !id.chars().any(char::is_control) => id,
    _ => return Some(Err("id must be the app id".into())),
  };
  Some(match op {
    "autostart.status" => status(id).map(|s| format!(r#"{{"status":"{s}"}}"#)),
    "autostart.enable" | "autostart.disable" => change(op, id),
    _ => Err(format!("unknown op {op}")),
  })
}
