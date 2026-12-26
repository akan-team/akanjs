//! The id of a notification, as notify.add takes it on every OS: a 32-bit integer (the local-notifications plugin) or a text
//! that is no number (the push plugin), so neither can name one of the other's.

use crate::json::{self, V};

/// Windows takes no longer tag for a toast.
const LONGEST: usize = 64;

pub fn of(item: &V) -> Result<String, String> {
  let id = item.get("id");
  if let Some(text) = id.and_then(V::as_str) {
    let is_text = !text.is_empty() && text.chars().count() <= LONGEST && text.parse::<f64>().is_err();
    return if is_text { Ok(text.into()) } else { Err(format!("a text id must have 1 to {LONGEST} characters and be no number")) };
  }
  let number = id.and_then(V::as_f64).filter(|n| n.fract() == 0.0 && n.abs() <= 2_147_483_648.0);
  number.map(|n| format!("{}", n as i64)).ok_or_else(|| "id must be an integer or a text".into())
}

/// The id as JSON that `of` reads back.
#[cfg_attr(target_os = "macos", allow(dead_code))]
pub fn json(id: &str) -> String {
  if id.parse::<i64>().is_ok() {
    id.into()
  } else {
    json::quote(id)
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn read(id: &str) -> Result<String, String> {
    of(&json::parse(&format!(r#"{{"id":{id}}}"#)).unwrap())
  }

  #[test]
  fn an_integer_and_a_text_that_is_none() {
    assert_eq!(read("-5").as_deref(), Ok("-5"));
    assert_eq!(read(r#""push-9f86d081884c7d659a2feaa0c55ad015""#).as_deref(), Ok("push-9f86d081884c7d659a2feaa0c55ad015"));
    for refused in ["1.5", "4294967296", "null", r#""""#, r#""7""#, &format!(r#""{}""#, "x".repeat(65))] {
      assert!(read(refused).is_err(), "{refused}");
    }
    for id in ["-5", "push-9f86d081884c7d659a2feaa0c55ad015"] {
      assert_eq!(read(&json(id)).as_deref(), Ok(id));
    }
  }
}
