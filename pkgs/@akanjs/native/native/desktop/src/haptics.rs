//! Feedback of a Force Touch trackpad for the haptics plugin on macOS:
//!   haptics.perform {pattern}   an NSHapticFeedbackPattern: 0 generic, 1 alignment, 2 levelChange
//! macOS does nothing on a Mac without such a trackpad, and while no finger rests on it.

use objc2::{
  msg_send,
  rc::Retained,
  runtime::{AnyClass, AnyObject},
};

use crate::json;

/// NSHapticFeedbackPerformanceTimeNow
const NOW: usize = 1;

fn perform(cmd: &json::V) -> Result<String, String> {
  let pattern = cmd.get("pattern").and_then(|v| v.as_f64()).filter(|p| [0.0, 1.0, 2.0].contains(p));
  let pattern = pattern.ok_or("INVALID_ARGS: pattern must be 0, 1 or 2")? as isize;
  let manager = AnyClass::get(c"NSHapticFeedbackManager").ok_or("INTERNAL: NSHapticFeedbackManager is not available")?;
  let performer: Retained<AnyObject> = unsafe { msg_send![manager, defaultPerformer] };
  let _: () = unsafe { msg_send![&*performer, performFeedbackPattern: pattern, performanceTime: NOW] };
  Ok("null".into())
}

/// `haptics.*` ops; None for other ops.
pub fn shell_op(op: &str, cmd: &json::V) -> Option<Result<String, String>> {
  (op == "haptics.perform").then(|| perform(cmd))
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn only_the_three_patterns_of_macos_are_performed() {
    let run = |cmd: &str| shell_op("haptics.perform", &json::parse(cmd).unwrap()).unwrap();
    for pattern in ["-1", "3", "0.5", "\"1\"", "null"] {
      let refused = run(&format!(r#"{{"pattern":{pattern}}}"#)).unwrap_err();
      assert!(refused.starts_with("INVALID_ARGS: "), "{pattern}: {refused}");
    }
    assert_eq!(run(r#"{"pattern":1}"#).unwrap(), "null");
    assert!(shell_op("dock.setBadge", &json::V::Null).is_none());
  }
}
