//! Guarded secrets on macOS for the secure-storage plugin: generic passwords of the data protection keychain that the
//! system hands out only after Touch ID or the person's password.
//!   locked.set    {service, account, value}  → {"code": OSStatus}; asks nobody
//!   locked.get    {service, account, reason} → shows the system's prompt, then {"code", "value": string | null}
//!   locked.remove {service, account}         → {"code"}; without an account all of the service
//!   locked.cancel                            → takes the prompt away (the call it belongs to was given up)
//! The plugin turns the codes into its own (plugins/secure-storage/src/locked.ts), and lets one prompt ask at a time.
//!
//! That keychain opens only to an app whose provisioning profile vouches for its app id (Apple TN3137). Every op looks
//! for the id in the app's own signature first, and without one asks the keychain nothing.

use std::{cell::RefCell, ffi::c_void};

use objc2::{msg_send, rc::Retained, runtime::AnyObject, Message};
use objc2_foundation::{NSData, NSDictionary, NSNumber, NSString};

use crate::{
  biometric, json,
  keychain::{as_pairs, base, dictionary, key, SecItemAdd, SecItemCopyMatching, SecItemDelete},
};

#[allow(non_upper_case_globals)]
#[link(name = "Security", kind = "framework")]
extern "C" {
  static kSecAttrAccessControl: *const NSString;
  static kSecAttrAccessGroup: *const NSString;
  static kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly: *const NSString;
  static kSecMatchLimit: *const NSString;
  static kSecMatchLimitOne: *const NSString;
  static kSecReturnData: *const NSString;
  static kSecUseAuthenticationContext: *const NSString;
  static kSecUseDataProtectionKeychain: *const NSString;
  static kSecValueData: *const NSString;
  fn SecAccessControlCreateWithFlags(allocator: *const c_void, protection: *const NSString, flags: usize, error: *mut *const c_void) -> *mut AnyObject;
  fn SecTaskCreateFromSelf(allocator: *const c_void) -> *mut AnyObject;
  fn SecTaskCopyValueForEntitlement(task: *const AnyObject, entitlement: *const NSString, error: *mut *const c_void) -> *mut AnyObject;
}

/// kSecAccessControlUserPresence: a finger, or the password. Fingers added or removed later change nothing.
const USER_PRESENCE: usize = 1;

const ERR_SEC_DECODE: i32 = -26275;
const ERR_SEC_DUPLICATE_ITEM: i32 = -25299;
const ERR_SEC_ITEM_NOT_FOUND: i32 = -25300;
const ERR_SEC_MISSING_ENTITLEMENT: i32 = -34018;

type Query = NSDictionary<NSString, AnyObject>;
type Pairs = Vec<(&'static NSString, Retained<AnyObject>)>;

/// What the ops ask of the system. The tests answer from memory.
trait Items {
  fn add(&self, item: &Query) -> i32;
  fn read(&self, query: &Query) -> (i32, Option<Vec<u8>>);
  fn delete(&self, query: &Query) -> i32;
}

struct Keychain;

impl Items for Keychain {
  fn add(&self, item: &Query) -> i32 {
    unsafe { SecItemAdd((item as *const Query).cast(), std::ptr::null_mut()) }
  }

  fn read(&self, query: &Query) -> (i32, Option<Vec<u8>>) {
    let mut out: *const c_void = std::ptr::null();
    let status = unsafe { SecItemCopyMatching((query as *const Query).cast(), &mut out) };
    // Owned (+1) CFData, i.e. NSData.
    (status, unsafe { Retained::from_raw(out as *mut NSData) }.map(|data| data.to_vec()))
  }

  fn delete(&self, query: &Query) -> i32 {
    unsafe { SecItemDelete((query as *const Query).cast()) }
  }
}

thread_local! {
  /// The context of the last prompt. `shell_op` runs on the main thread.
  static CURRENT: RefCell<Option<Retained<AnyObject>>> = const { RefCell::new(None) };
}

/// A context on its way to the thread that waits for the person. `invalidate` is made to be called meanwhile.
struct Prompt(Retained<AnyObject>);
unsafe impl Send for Prompt {}

impl Prompt {
  fn context(self) -> Retained<AnyObject> {
    self.0
  }
}

/// "<team>.<bundle id>" from the app's own signature: a keychain group no other app is in.
fn app_group() -> Option<Retained<NSString>> {
  let entitlement = NSString::from_str("com.apple.application-identifier");
  unsafe {
    let task = Retained::from_raw(SecTaskCreateFromSelf(std::ptr::null()))?;
    let value = SecTaskCopyValueForEntitlement(&*task, &*entitlement, std::ptr::null_mut());
    Retained::from_raw(value)?.downcast::<NSString>().ok()
  }
}

struct Place<'a> {
  group: &'a NSString,
  service: &'a str,
}

fn text(value: &NSString) -> Retained<AnyObject> {
  unsafe { Retained::cast_unchecked(value.retain()) }
}

impl Place<'_> {
  /// Names the group: an app that shares one with the team's other apps would otherwise keep its secrets there.
  fn query(&self, account: Option<&str>) -> Pairs {
    let mut query = base(&NSString::from_str(self.service), &NSString::from_str(account.unwrap_or("")));
    if account.is_none() {
      query.pop();
    }
    unsafe {
      query.push((key(kSecUseDataProtectionKeychain), Retained::cast_unchecked(NSNumber::new_bool(true))));
      query.push((key(kSecAttrAccessGroup), text(self.group)));
    }
    query
  }

  fn set(&self, items: &dyn Items, account: &str, value: &str) -> Result<i32, String> {
    let guard = unsafe {
      let protection = kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly;
      Retained::from_raw(SecAccessControlCreateWithFlags(std::ptr::null(), protection, USER_PRESENCE, std::ptr::null_mut()))
    };
    let mut item = self.query(Some(account));
    unsafe {
      item.push((key(kSecAttrAccessControl), guard.ok_or("the system made no access control")?));
      item.push((key(kSecValueData), Retained::cast_unchecked(NSData::with_bytes(value.as_bytes()))));
    }
    let item = dictionary(&as_pairs(&item));
    let status = items.add(&item);
    if status != ERR_SEC_DUPLICATE_ITEM {
      return Ok(status);
    }
    // An update would ask for the person first; a new item asks nobody.
    match self.remove(items, Some(account)) {
      0 => Ok(items.add(&item)),
      other => Ok(other),
    }
  }

  fn get(&self, items: &dyn Items, account: &str, context: Retained<AnyObject>) -> (i32, Option<String>) {
    let mut query = self.query(Some(account));
    unsafe {
      query.push((key(kSecReturnData), Retained::cast_unchecked(NSNumber::new_bool(true))));
      query.push((key(kSecMatchLimit), text(key(kSecMatchLimitOne))));
      query.push((key(kSecUseAuthenticationContext), context));
    }
    match items.read(&dictionary(&as_pairs(&query))) {
      (0, data) => match data.and_then(|bytes| String::from_utf8(bytes).ok()) {
        Some(value) => (0, Some(value)),
        None => (ERR_SEC_DECODE, None),
      },
      (ERR_SEC_ITEM_NOT_FOUND, _) => (0, None),
      (status, _) => (status, None),
    }
  }

  fn remove(&self, items: &dyn Items, account: Option<&str>) -> i32 {
    match items.delete(&dictionary(&as_pairs(&self.query(account)))) {
      ERR_SEC_ITEM_NOT_FOUND => 0,
      status => status,
    }
  }
}

fn verdict(code: i32) -> String {
  format!(r#"{{"code":{code}}}"#)
}

fn answer((code, value): (i32, Option<String>)) -> String {
  format!(r#"{{"code":{code},"value":{}}}"#, value.map_or("null".into(), |v| json::quote(&v)))
}

/// The context `locked.get` asks with, so that the prompt says why.
fn prompt(reason: &str) -> Result<Prompt, String> {
  if reason.is_empty() {
    return Err("INVALID_ARGS: reason must be a non-empty string".into());
  }
  let context = biometric::context()?;
  let _: () = unsafe { msg_send![&*context, setLocalizedReason: &*NSString::from_str(reason)] };
  CURRENT.with(|current| current.replace(Some(context.clone())));
  Ok(Prompt(context))
}

fn run(cmd: &json::V, items: &dyn Items, group: Option<&NSString>, prompt: Option<Prompt>) -> Result<String, String> {
  let op = cmd.get("op").and_then(|v| v.as_str()).unwrap_or("");
  let field = |name: &str| cmd.get(name).and_then(|v| v.as_str()).filter(|s| !s.is_empty());
  let needed = |name: &str| field(name).ok_or(format!("INVALID_ARGS: {op}: {name} must be a non-empty string"));
  let service = needed("service")?;
  let Some(group) = group else { return Ok(verdict(ERR_SEC_MISSING_ENTITLEMENT)) };
  let place = Place { group, service };
  match op {
    "locked.set" => {
      let value = cmd.get("value").and_then(|v| v.as_str()).ok_or("INVALID_ARGS: locked.set: value must be a string")?;
      place.set(items, needed("account")?, value).map(verdict)
    }
    "locked.get" => {
      let context = prompt.ok_or("INTERNAL: locked.get without a prompt")?.context();
      Ok(answer(place.get(items, needed("account")?, context)))
    }
    "locked.remove" => Ok(verdict(place.remove(items, field("account")))),
    _ => Err(format!("unknown op {op}")),
  }
}

/// Handles `locked.*` ops; false for anything else. The answer comes from a thread, through `crate::reply`.
pub fn shell_op(id: u64, json_text: &str) -> bool {
  if !json_text.contains("\"locked.") {
    return false;
  }
  let Ok(cmd) = json::parse(json_text) else { return false };
  let prompt = match cmd.get("op").and_then(|v| v.as_str()) {
    Some("locked.set" | "locked.remove") => None,
    Some("locked.get") => match prompt(cmd.get("reason").and_then(|v| v.as_str()).unwrap_or("")) {
      Ok(prompt) => Some(prompt),
      Err(e) => {
        crate::reply(id, Err(e));
        return true;
      }
    },
    Some("locked.cancel") => {
      if let Some(context) = CURRENT.with(|current| current.take()) {
        let _: () = unsafe { msg_send![&*context, invalidate] };
      }
      crate::reply(id, Ok("null".into()));
      return true;
    }
    _ => return false,
  };
  std::thread::spawn(move || crate::reply(id, objc2::rc::autoreleasepool(|_| run(&cmd, &Keychain, app_group().as_deref(), prompt))));
  true
}

#[cfg(test)]
mod tests {
  use super::*;
  use objc2::runtime::Bool;

  struct Kept {
    group: String,
    service: String,
    account: String,
    guarded: bool,
    value: Vec<u8>,
  }

  /// The data protection keychain as the ops see it. No test asks the real one.
  #[derive(Default)]
  struct Memory {
    kept: RefCell<Vec<Kept>>,
    asked: RefCell<Vec<String>>,
    refuses: Option<i32>,
  }

  fn value(query: &Query, name: *const NSString) -> Option<Retained<AnyObject>> {
    query.objectForKey(key(name))
  }

  fn string(query: &Query, name: *const NSString) -> Option<String> {
    value(query, name).and_then(|v| v.downcast::<NSString>().ok()).map(|s| s.to_string())
  }

  impl Memory {
    /// Every query must name the keychain and the group: without the first macOS turns to the login keychain.
    fn names(&self, query: &Query) -> (String, String, Option<String>) {
      let protected = value(query, unsafe { kSecUseDataProtectionKeychain }).expect("the data protection keychain");
      let on: Bool = unsafe { msg_send![&*protected, boolValue] };
      assert!(on.as_bool());
      let class = key(unsafe { crate::keychain::kSecClass });
      assert_eq!(query.objectForKey(class).unwrap().downcast::<NSString>().unwrap().to_string(), "genp");
      let group = string(query, unsafe { kSecAttrAccessGroup }).expect("a group");
      (group, string(query, unsafe { crate::keychain::kSecAttrService }).unwrap(), string(query, unsafe { crate::keychain::kSecAttrAccount }))
    }

    fn matches(kept: &Kept, (group, service, account): &(String, String, Option<String>)) -> bool {
      kept.group == *group && kept.service == *service && account.as_ref().is_none_or(|a| *a == kept.account)
    }
  }

  impl Items for Memory {
    fn add(&self, item: &Query) -> i32 {
      let names = self.names(item);
      if let Some(code) = self.refuses {
        return code;
      }
      if self.kept.borrow().iter().any(|kept| Self::matches(kept, &names)) {
        return ERR_SEC_DUPLICATE_ITEM;
      }
      let data = value(item, unsafe { kSecValueData }).unwrap().downcast::<NSData>().unwrap();
      let guarded = value(item, unsafe { kSecAttrAccessControl }).is_some();
      let (group, service, account) = names;
      self.kept.borrow_mut().push(Kept { group, service, account: account.unwrap(), guarded, value: data.to_vec() });
      0
    }

    fn read(&self, query: &Query) -> (i32, Option<Vec<u8>>) {
      let names = self.names(query);
      let context = value(query, unsafe { kSecUseAuthenticationContext }).expect("a context");
      let kept = self.kept.borrow();
      let Some(found) = kept.iter().find(|kept| Self::matches(kept, &names)) else { return (ERR_SEC_ITEM_NOT_FOUND, None) };
      let reason: Retained<NSString> = unsafe { msg_send![&*context, localizedReason] };
      self.asked.borrow_mut().push(reason.to_string());
      self.refuses.map_or_else(|| (0, Some(found.value.clone())), |code| (code, None))
    }

    fn delete(&self, query: &Query) -> i32 {
      let names = self.names(query);
      let mut kept = self.kept.borrow_mut();
      let before = kept.len();
      kept.retain(|k| !Self::matches(k, &names));
      if kept.len() == before { ERR_SEC_ITEM_NOT_FOUND } else { 0 }
    }
  }

  fn ask(items: &Memory, cmd: &str) -> Result<String, String> {
    let cmd = json::parse(cmd).unwrap();
    let prompt = cmd.get("reason").and_then(|v| v.as_str()).map(|reason| prompt(reason).unwrap());
    run(&cmd, items, Some(&NSString::from_str("TEAM.com.example.app")), prompt)
  }

  #[test]
  fn a_secret_is_kept_behind_the_person_and_comes_back_after_asking() {
    let items = Memory::default();
    assert_eq!(ask(&items, r#"{"op":"locked.set","service":"s","account":"vault","value":"한글 ✓"}"#).unwrap(), r#"{"code":0}"#);
    assert!(items.kept.borrow()[0].guarded);
    assert_eq!(items.kept.borrow()[0].group, "TEAM.com.example.app");
    assert!(items.asked.borrow().is_empty());
    let get = r#"{"op":"locked.get","service":"s","account":"vault","reason":"open your vault"}"#;
    assert_eq!(ask(&items, get).unwrap(), r#"{"code":0,"value":"한글 ✓"}"#);
    assert_eq!(*items.asked.borrow(), ["open your vault"]);
  }

  #[test]
  fn a_new_value_replaces_the_old_one_without_asking() {
    let items = Memory::default();
    for value in ["one", "two"] {
      assert_eq!(ask(&items, &format!(r#"{{"op":"locked.set","service":"s","account":"vault","value":"{value}"}}"#)).unwrap(), r#"{"code":0}"#);
    }
    assert_eq!(items.kept.borrow().len(), 1);
    assert_eq!(items.kept.borrow()[0].value, b"two");
    assert!(items.asked.borrow().is_empty());
  }

  #[test]
  fn a_secret_that_is_not_there_is_null_and_nobody_is_asked() {
    let items = Memory::default();
    let get = r#"{"op":"locked.get","service":"s","account":"vault","reason":"open your vault"}"#;
    assert_eq!(ask(&items, get).unwrap(), r#"{"code":0,"value":null}"#);
    assert!(items.asked.borrow().is_empty());
  }

  #[test]
  fn what_the_system_refuses_with_is_handed_on() {
    let items = Memory::default();
    ask(&items, r#"{"op":"locked.set","service":"s","account":"vault","value":"v"}"#).unwrap();
    let items = Memory { refuses: Some(-128), ..items };
    let get = r#"{"op":"locked.get","service":"s","account":"vault","reason":"open your vault"}"#;
    assert_eq!(ask(&items, get).unwrap(), r#"{"code":-128,"value":null}"#);
    assert_eq!(ask(&items, r#"{"op":"locked.set","service":"s","account":"other","value":"v"}"#).unwrap(), r#"{"code":-128}"#);
  }

  #[test]
  fn removing_takes_one_secret_or_all_of_the_service() {
    let items = Memory::default();
    for (service, account) in [("s", "a"), ("s", "b"), ("s", "c"), ("other", "a")] {
      ask(&items, &format!(r#"{{"op":"locked.set","service":"{service}","account":"{account}","value":"v"}}"#)).unwrap();
    }
    let left = || items.kept.borrow().iter().map(|k| format!("{}/{}", k.service, k.account)).collect::<Vec<_>>();
    for _ in 0..2 {
      assert_eq!(ask(&items, r#"{"op":"locked.remove","service":"s","account":"a"}"#).unwrap(), r#"{"code":0}"#);
      assert_eq!(left(), ["s/b", "s/c", "other/a"]);
    }
    assert_eq!(ask(&items, r#"{"op":"locked.remove","service":"s"}"#).unwrap(), r#"{"code":0}"#);
    assert_eq!(left(), ["other/a"]);
  }

  #[test]
  fn an_app_without_a_profile_never_reaches_a_keychain() {
    assert!(app_group().is_none(), "this program is signed without an app id");
    struct Untouched;
    impl Items for Untouched {
      fn add(&self, _: &Query) -> i32 {
        panic!("asked the keychain")
      }
      fn read(&self, _: &Query) -> (i32, Option<Vec<u8>>) {
        panic!("asked the keychain")
      }
      fn delete(&self, _: &Query) -> i32 {
        panic!("asked the keychain")
      }
    }
    for op in ["set", "get", "remove"] {
      let cmd = json::parse(&format!(r#"{{"op":"locked.{op}","service":"s","account":"a","value":"v","reason":"r"}}"#)).unwrap();
      assert_eq!(run(&cmd, &Untouched, app_group().as_deref(), None).unwrap(), r#"{"code":-34018}"#);
    }
  }

  #[test]
  fn a_call_that_lacks_something_is_refused() {
    let items = Memory::default();
    for cmd in [r#"{"op":"locked.set","account":"a","value":"v"}"#, r#"{"op":"locked.set","service":"s","value":"v"}"#, r#"{"op":"locked.set","service":"s","account":"a"}"#] {
      assert!(ask(&items, cmd).unwrap_err().starts_with("INVALID_ARGS: "), "{cmd}");
    }
    assert!(prompt("").is_err());
  }
}
