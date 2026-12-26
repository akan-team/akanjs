//! Camera permission for the camera plugin on Linux, answered like macOS's camera.rs with an
//! AVAuthorizationStatus number:
//!   camera.status, camera.request → {"status":3}   authorized
//!   camera.pictures → {"path"}   the desktop's Pictures folder (XDG_PICTURES_DIR), or null where it names none
//! An unsandboxed app has no camera permission of the system to ask for (Flatpak's
//! org.freedesktop.portal.Camera is for sandboxed apps), and the shell allows WebKitGTK's camera
//! requests itself (lib.rs permission handler); a missing camera is getUserMedia's NotFoundError.

use gtk::glib;

use crate::json;

fn pictures() -> String {
  let path = glib::user_special_dir(glib::UserDirectory::Pictures);
  let path = path.map_or_else(|| "null".into(), |path| json::quote(&path.to_string_lossy()));
  format!(r#"{{"path":{path}}}"#)
}

/// `camera.*` ops; None for other ops.
pub fn shell_op(op: &str) -> Option<Result<String, String>> {
  match op {
    "camera.status" | "camera.request" => Some(Ok(r#"{"status":3}"#.into())),
    "camera.pictures" => Some(Ok(pictures())),
    _ => None,
  }
}
