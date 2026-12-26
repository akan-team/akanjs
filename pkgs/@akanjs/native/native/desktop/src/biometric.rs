//! Touch ID on macOS for the biometric plugin: LAContext, called with `msg_send!`.
//!   biometric.status       → {"type": LABiometryType, "code": LAError.Code or 0, "credential": bool}
//!   biometric.authenticate {reason, cancelTitle, credential} → shows the system's prompt, then
//!                            {"code": LAError.Code or 0, "message"}
//!   biometric.cancel       → takes the prompt away (the call it belongs to was given up)
//! The plugin turns the codes into its own (plugins/biometric/src/desktop.ts), and lets one prompt ask at a time.
//!
//! LocalAuthentication is loaded by the first of these ops, not linked: an app without the plugin carries none of it.

use std::cell::RefCell;

use block2::RcBlock;
use objc2::{
  msg_send,
  rc::Retained,
  runtime::{AnyClass, AnyObject, Bool},
};
use objc2_foundation::NSString;

use crate::json;

/// LAPolicy: biometrics only, and biometrics, an Apple Watch or the password.
const BIOMETRICS: isize = 1;
const OWNER: isize = 2;

thread_local! {
  /// The context of the last prompt. All of these ops run on the main thread.
  static CURRENT: RefCell<Option<Retained<AnyObject>>> = const { RefCell::new(None) };
}

pub fn context() -> Result<Retained<AnyObject>, String> {
  let class = AnyClass::get(c"LAContext").or_else(|| {
    let bundle_class = AnyClass::get(c"NSBundle")?;
    let path = NSString::from_str("/System/Library/Frameworks/LocalAuthentication.framework");
    let bundle: Option<Retained<AnyObject>> = unsafe { msg_send![bundle_class, bundleWithPath: &*path] };
    let _: Bool = unsafe { msg_send![&*bundle?, load] };
    AnyClass::get(c"LAContext")
  });
  let class = class.ok_or("INTERNAL: LocalAuthentication cannot be loaded")?;
  Ok(unsafe { msg_send![class, new] })
}

fn code(error: Option<&AnyObject>) -> isize {
  error.map_or(-1, |e| unsafe { msg_send![e, code] })
}

/// 0 when the policy can be evaluated, else the LAError.Code of the refusal and its text.
fn refusal(context: &AnyObject, policy: isize) -> (isize, String) {
  let mut error: Option<Retained<AnyObject>> = None;
  let ok: Bool = unsafe { msg_send![context, canEvaluatePolicy: policy, error: &mut error] };
  if ok.as_bool() {
    return (0, String::new());
  }
  (code(error.as_deref()), message(error.as_deref()))
}

fn message(error: Option<&AnyObject>) -> String {
  let text: Option<Retained<NSString>> = error.and_then(|e| unsafe { msg_send![e, localizedDescription] });
  text.map(|t| t.to_string()).unwrap_or_default()
}

fn verdict(code: isize, message: &str) -> String {
  format!(r#"{{"code":{code},"message":{}}}"#, json::quote(message))
}

fn status() -> Result<String, String> {
  let context = context()?;
  let (code, _) = refusal(&context, BIOMETRICS);
  // Known only once a policy was looked at, whatever the answer was.
  let kind: isize = unsafe { msg_send![&*context, biometryType] };
  let (owner, _) = refusal(&*self::context()?, OWNER);
  Ok(format!(r#"{{"type":{kind},"code":{code},"credential":{}}}"#, owner == 0))
}

fn authenticate(id: u64, cmd: &json::V) -> Result<(), String> {
  let text = |name: &str| NSString::from_str(cmd.get(name).and_then(|v| v.as_str()).unwrap_or(""));
  let reason = text("reason");
  // localizedReason must not be empty: LAContext raises an exception.
  if reason.is_empty() {
    return Err("INVALID_ARGS: reason must be a non-empty string".into());
  }
  let credential = cmd.get("credential").and_then(|v| v.as_bool()).unwrap_or(false);
  let policy = if credential { OWNER } else { BIOMETRICS };
  let context = context()?;
  let (code, refused) = refusal(&context, policy);
  if code != 0 {
    crate::reply(id, Ok(verdict(code, &refused)));
    return Ok(());
  }
  let cancel = text("cancelTitle");
  unsafe {
    if !cancel.is_empty() {
      let _: () = msg_send![&*context, setLocalizedCancelTitle: &*cancel];
    }
    if !credential {
      // Without it the prompt offers "Use Password…", which this policy answers with an error.
      let _: () = msg_send![&*context, setLocalizedFallbackTitle: &*NSString::from_str("")];
    }
  }
  CURRENT.with(|current| current.replace(Some(context.clone())));
  // Called on a queue of the framework's own.
  let block = RcBlock::new(move |ok: Bool, error: *mut AnyObject| {
    let error = unsafe { error.as_ref() };
    crate::reply(id, Ok(if ok.as_bool() { verdict(0, "") } else { verdict(self::code(error), &message(error)) }));
  });
  let _: () = unsafe { msg_send![&*context, evaluatePolicy: policy, localizedReason: &*reason, reply: &*block] };
  Ok(())
}

/// Handles `biometric.*` ops; false for anything else. The answer goes through `crate::reply`.
pub fn shell_op(id: u64, json_text: &str) -> bool {
  if !json_text.contains("\"biometric.") {
    return false;
  }
  let Ok(cmd) = json::parse(json_text) else { return false };
  match cmd.get("op").and_then(|v| v.as_str()) {
    Some("biometric.status") => crate::reply(id, status()),
    Some("biometric.authenticate") => {
      if let Err(e) = authenticate(id, &cmd) {
        crate::reply(id, Err(e));
      }
    }
    Some("biometric.cancel") => {
      if let Some(context) = CURRENT.with(|current| current.take()) {
        let _: () = unsafe { msg_send![&*context, invalidate] };
      }
      crate::reply(id, Ok("null".into()));
    }
    _ => return false,
  }
  true
}

#[cfg(test)]
mod tests {
  use super::*;

  /// What the answer is depends on the Mac; that there is one, in this shape, does not.
  #[test]
  fn status_reads_the_mac() {
    let status = json::parse(&status().unwrap()).unwrap();
    let number = |name: &str| status.get(name).and_then(|v| v.as_f64()).unwrap();
    assert!([0.0, 1.0, 2.0, 4.0].contains(&number("type")));
    assert!((-14.0..=0.0).contains(&number("code")));
    assert!(status.get("credential").and_then(|v| v.as_bool()).is_some());
  }

  #[test]
  fn an_empty_reason_never_reaches_the_prompt() {
    let cmd = json::parse(r#"{"op":"biometric.authenticate","reason":""}"#).unwrap();
    assert!(authenticate(1, &cmd).unwrap_err().starts_with("INVALID_ARGS: "));
  }

  #[test]
  fn a_verdict_is_json() {
    assert_eq!(verdict(0, ""), r#"{"code":0,"message":""}"#);
    assert_eq!(verdict(-2, "say \"no\""), r#"{"code":-2,"message":"say \"no\""}"#);
  }
}
