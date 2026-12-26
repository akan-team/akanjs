//! The address book for the contacts plugin on macOS, read-only: CNContactStore, as in ios/ContactsPlugin.swift.
//!   contacts.status  → {"status": CNAuthorizationStatus}  (0 notDetermined, 1 restricted, 2 denied, 3 authorized, 4 limited)
//!   contacts.request → shows the system prompt if undetermined, then {"status": …}
//!   contacts.read {name, phones, emails} → {"contacts": Contact[]} of plugins/contacts/src/index.ts

use std::cell::RefCell;

use block2::RcBlock;
use objc2::{
  msg_send,
  rc::{autoreleasepool, Retained},
  runtime::{AnyClass, AnyObject, Bool},
};
use objc2_foundation::NSString;

use crate::{
  frameworks::{class, has_usage_text},
  json,
};

const FRAMEWORK: &str = "Contacts";
/// CNEntityTypeContacts, CNContactFormatterStyleFullName and CNContactSortOrderUserDefault.
const CONTACTS: isize = 0;
const FULL_NAME: isize = 0;
const USER_DEFAULT: isize = 1;

#[derive(Clone, Copy)]
struct Fields {
  name: bool,
  phones: bool,
  emails: bool,
}

fn status() -> Result<isize, String> {
  let store = class(c"CNContactStore", FRAMEWORK)?;
  Ok(unsafe { msg_send![store, authorizationStatusForEntityType: CONTACTS] })
}

fn status_answer() -> Result<String, String> {
  status().map(|s| format!(r#"{{"status":{s}}}"#))
}

fn new(name: &std::ffi::CStr) -> Result<Retained<AnyObject>, String> {
  Ok(unsafe { msg_send![class(name, FRAMEWORK)?, new] })
}

fn request(id: u64) -> Result<(), String> {
  if !has_usage_text("NSContactsUsageDescription") {
    return Err("INTERNAL: Info.plist has no NSContactsUsageDescription".into());
  }
  let store = new(c"CNContactStore")?;
  // Called on a queue of the framework's own.
  let block = RcBlock::new(move |_granted: Bool, _error: *mut AnyObject| crate::reply(id, status_answer()));
  let _: () = unsafe { msg_send![&*store, requestAccessForEntityType: CONTACTS, completionHandler: &*block] };
  Ok(())
}

fn text(value: Option<Retained<NSString>>) -> Option<String> {
  value.map(|v| v.to_string())
}

fn quoted(value: Option<String>) -> String {
  value.map_or_else(|| "null".into(), |v| json::quote(&v))
}

/// A list of CNLabeledValue as `[{"<key>": …, "label": …}]`; `read` turns each one's value into its text.
fn labeled(list: &AnyObject, key: &str, read: impl Fn(&AnyObject) -> Option<Retained<NSString>>) -> Result<String, String> {
  let labels = class(c"CNLabeledValue", FRAMEWORK)?;
  let count: usize = unsafe { msg_send![list, count] };
  let items = (0..count).map(|index| {
    let item: Retained<AnyObject> = unsafe { msg_send![list, objectAtIndex: index] };
    let value: Retained<AnyObject> = unsafe { msg_send![&*item, value] };
    let label: Option<Retained<NSString>> = unsafe { msg_send![&*item, label] };
    let label = label.map(|label| -> Retained<NSString> { unsafe { msg_send![labels, localizedStringForLabel: &*label] } });
    format!(r#"{{"{key}":{},"label":{}}}"#, json::quote(&text(read(&value)).unwrap_or_default()), quoted(text(label)))
  });
  Ok(format!("[{}]", items.collect::<Vec<_>>().join(",")))
}

/// Reads only what `fields` fetched: another property of a CNContact raises an exception.
fn contact_json(contact: &AnyObject, fields: Fields) -> Result<String, String> {
  let id: Retained<NSString> = unsafe { msg_send![contact, identifier] };
  let mut out = format!(r#"{{"id":{}"#, json::quote(&id.to_string()));
  let name = if fields.name {
    let formatter = class(c"CNContactFormatter", FRAMEWORK)?;
    text(unsafe { msg_send![formatter, stringFromContact: contact, style: FULL_NAME] })
  } else {
    None
  };
  out += &format!(r#","name":{}"#, quoted(name.filter(|n| !n.is_empty())));
  let phones = if fields.phones {
    let list: Retained<AnyObject> = unsafe { msg_send![contact, phoneNumbers] };
    labeled(&list, "number", |phone| unsafe { msg_send![phone, stringValue] })?
  } else {
    "[]".into()
  };
  out += &format!(r#","phones":{phones}"#);
  if fields.emails {
    let list: Retained<AnyObject> = unsafe { msg_send![contact, emailAddresses] };
    out += &format!(r#","emails":{}"#, labeled(&list, "address", |email| unsafe { msg_send![email, description] })?);
  }
  out.push('}');
  Ok(out)
}

fn keys(fields: Fields) -> Result<Retained<AnyObject>, String> {
  let array = AnyClass::get(c"NSMutableArray").ok_or("INTERNAL: NSMutableArray is not available")?;
  let keys: Retained<AnyObject> = unsafe { msg_send![array, new] };
  if fields.name {
    let formatter = class(c"CNContactFormatter", FRAMEWORK)?;
    let descriptor: Retained<AnyObject> = unsafe { msg_send![formatter, descriptorForRequiredKeysForStyle: FULL_NAME] };
    let _: () = unsafe { msg_send![&*keys, addObject: &*descriptor] };
  }
  // CNContactPhoneNumbersKey and CNContactEmailAddressesKey, whose symbols nothing here links.
  for (wanted, key) in [(fields.phones, "phoneNumbers"), (fields.emails, "emailAddresses")] {
    if wanted {
      let _: () = unsafe { msg_send![&*keys, addObject: &*NSString::from_str(key)] };
    }
  }
  Ok(keys)
}

fn fetch_request(fields: Fields) -> Result<Retained<AnyObject>, String> {
  let request: objc2::rc::Allocated<AnyObject> = unsafe { msg_send![class(c"CNContactFetchRequest", FRAMEWORK)?, alloc] };
  let request: Retained<AnyObject> = unsafe { msg_send![request, initWithKeysToFetch: &*keys(fields)?] };
  let _: () = unsafe { msg_send![&*request, setSortOrder: USER_DEFAULT] };
  Ok(request)
}

fn read(fields: Fields) -> Result<String, String> {
  // Without the permission the store would show the prompt from here and hold this thread until it is answered.
  if !matches!(status()?, 3 | 4) {
    return Err("PERMISSION_DENIED: contacts access was denied".into());
  }
  let request = fetch_request(fields)?;
  let found: RefCell<Result<Vec<String>, String>> = RefCell::new(Ok(Vec::new()));
  let mut error: Option<Retained<AnyObject>> = None;
  let ok: Bool = {
    let block = RcBlock::new(|contact: std::ptr::NonNull<AnyObject>, stop: *mut Bool| {
      let one = contact_json(unsafe { contact.as_ref() }, fields);
      let mut found = found.borrow_mut();
      match (one, found.as_mut()) {
        (Ok(contact), Ok(list)) => list.push(contact),
        (Err(e), _) => {
          *found = Err(e);
          unsafe { *stop = Bool::YES };
        }
        _ => {}
      }
    });
    let store = new(c"CNContactStore")?;
    unsafe { msg_send![&*store, enumerateContactsWithFetchRequest: &*request, error: &mut error, usingBlock: &*block] }
  };
  if !ok.as_bool() {
    let why = error.and_then(|e| text(unsafe { msg_send![&*e, localizedDescription] })).unwrap_or_default();
    return Err(format!("INTERNAL: could not read contacts: {why}"));
  }
  found.into_inner().map(|list| format!(r#"{{"contacts":[{}]}}"#, list.join(",")))
}

/// Handles `contacts.*` ops; false for anything else. The answer goes through `crate::reply`.
pub fn shell_op(id: u64, json_text: &str) -> bool {
  if !json_text.contains("\"contacts.") {
    return false;
  }
  let Ok(cmd) = json::parse(json_text) else { return false };
  match cmd.get("op").and_then(|v| v.as_str()) {
    Some("contacts.status") => crate::reply(id, status_answer()),
    Some("contacts.request") => {
      if let Err(e) = request(id) {
        crate::reply(id, Err(e));
      }
    }
    Some("contacts.read") => {
      let flag = |name: &str| cmd.get(name).and_then(|v| v.as_bool()).unwrap_or(false);
      let fields = Fields { name: flag("name"), phones: flag("phones"), emails: flag("emails") };
      // It answers once the whole address book is read.
      std::thread::spawn(move || crate::reply(id, autoreleasepool(|_| read(fields))));
    }
    _ => return false,
  }
  true
}

#[cfg(test)]
mod tests {
  use super::*;

  const ALL: Fields = Fields { name: true, phones: true, emails: true };

  fn labeled_value(label: Option<&str>, value: &AnyObject) -> Retained<AnyObject> {
    let label = label.map(NSString::from_str);
    unsafe { msg_send![class(c"CNLabeledValue", FRAMEWORK).unwrap(), labeledValueWithLabel: label.as_deref(), value: value] }
  }

  fn array(item: &AnyObject) -> Retained<AnyObject> {
    unsafe { msg_send![AnyClass::get(c"NSArray").unwrap(), arrayWithObject: item] }
  }

  /// Made in memory: no store, so no permission.
  fn ada() -> Retained<AnyObject> {
    let contact = new(c"CNMutableContact").unwrap();
    let phone_class = class(c"CNPhoneNumber", FRAMEWORK).unwrap();
    unsafe {
      let phone: Retained<AnyObject> = msg_send![phone_class, phoneNumberWithStringValue: &*NSString::from_str("010-1234-5678")];
      let _: () = msg_send![&*contact, setGivenName: &*NSString::from_str("Ada \"A\"")];
      let _: () = msg_send![&*contact, setPhoneNumbers: &*array(&labeled_value(Some("desk"), &phone))];
      let email = NSString::from_str("ada@example.com");
      let _: () = msg_send![&*contact, setEmailAddresses: &*array(&labeled_value(None, &email))];
    }
    contact
  }

  #[test]
  fn a_contact_is_what_the_page_is_promised() {
    let contact = json::parse(&contact_json(&ada(), ALL).unwrap()).unwrap();
    assert!(contact.get("id").and_then(|v| v.as_str()).is_some_and(|id| !id.is_empty()));
    assert_eq!(contact.get("name").and_then(|v| v.as_str()), Some("Ada \"A\""));
    let first = |list: &str, key: &str| json::stringify(contact.get(list).unwrap().as_array().unwrap()[0].get(key).unwrap());
    assert_eq!([first("phones", "number"), first("phones", "label")], ["\"010-1234-5678\"", "\"desk\""]);
    assert_eq!([first("emails", "address"), first("emails", "label")], ["\"ada@example.com\"", "null"]);
  }

  #[test]
  fn what_was_not_asked_for_is_left_out() {
    let none = Fields { name: false, phones: false, emails: false };
    let contact = json::parse(&contact_json(&ada(), none).unwrap()).unwrap();
    assert!(matches!(contact.get("name"), Some(json::V::Null)));
    assert_eq!(contact.get("phones").and_then(|v| v.as_array()).map(|list| list.len()), Some(0));
    assert!(contact.get("emails").is_none());
    let nobody = json::parse(&contact_json(&new(c"CNMutableContact").unwrap(), ALL).unwrap()).unwrap();
    assert!(matches!(nobody.get("name"), Some(json::V::Null)));
  }

  #[test]
  fn the_request_takes_the_keys_of_each_field() {
    for fields in [ALL, Fields { name: false, phones: false, emails: true }] {
      let request = fetch_request(fields).unwrap();
      let kept: Retained<AnyObject> = unsafe { msg_send![&*request, keysToFetch] };
      let count: usize = unsafe { msg_send![&*kept, count] };
      assert_eq!(count, [fields.name, fields.phones, fields.emails].iter().filter(|f| **f).count());
    }
  }

  #[test]
  fn without_the_usage_text_nothing_is_asked() {
    assert_eq!(request(1).unwrap_err(), "INTERNAL: Info.plist has no NSContactsUsageDescription");
  }

  /// The two calls a test must not make: they ask the person, or read the address book.
  #[test]
  fn asking_and_reading_have_the_types_of_the_framework() {
    type Handler = block2::Block<dyn Fn(Bool, *mut AnyObject)>;
    type Each = block2::Block<dyn Fn(std::ptr::NonNull<AnyObject>, *mut Bool)>;
    let store = class(c"CNContactStore", FRAMEWORK).unwrap();
    store.verify_sel::<(isize, &Handler), ()>(objc2::sel!(requestAccessForEntityType:completionHandler:)).unwrap();
    let read = objc2::sel!(enumerateContactsWithFetchRequest:error:usingBlock:);
    store.verify_sel::<(&AnyObject, *mut *mut AnyObject, &Each), Bool>(read).unwrap();
  }

  /// Reading the status asks nobody.
  #[test]
  fn the_status_is_one_of_the_systems() {
    assert!((0..=4).contains(&status().unwrap()));
  }
}
