//! The buttons of a notification, and the event of a click, the same on every OS.

use crate::json::{self, V};

/// The click on the notification itself, where a button has its id.
pub const TAP: &str = "tap";

#[derive(Clone, Debug, PartialEq)]
pub struct Button {
  pub id: String,
  pub title: String,
  /// Asks for a text first.
  pub input: bool,
}

/// `buttons` of a notify.add item, or of what `json` wrote.
pub fn of(item: &V) -> Result<Vec<Button>, String> {
  match item.get("buttons") {
    None | Some(V::Null) => Ok(Vec::new()),
    Some(V::Arr(buttons)) => buttons.iter().map(button).collect::<Option<_>>().ok_or_else(|| "a button needs id and title".into()),
    Some(_) => Err("buttons must be a list".into()),
  }
}

fn button(v: &V) -> Option<Button> {
  let text = |key| v.get(key).and_then(V::as_str).filter(|text| !text.is_empty()).map(str::to_string);
  Some(Button { id: text("id")?, title: text("title")?, input: v.get("input").and_then(V::as_bool) == Some(true) })
}

pub fn json(buttons: &[Button]) -> String {
  let button = |b: &Button| format!(r#"{{"id":{},"title":{},"input":{}}}"#, json::quote(&b.id), json::quote(&b.title), b.input);
  format!("[{}]", buttons.iter().map(button).collect::<Vec<_>>().join(","))
}

/// The event of a click on `notification`, a request as JSON.
pub fn clicked(notification: &str, action: &str, text: Option<&str>) -> String {
  let text = text.map_or_else(String::new, |text| format!(r#","text":{}"#, json::quote(text)));
  format!(r#"{{"type":"notification","event":"action","notification":{notification},"actionId":{}{text}}}"#, json::quote(action))
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn read_back_what_was_written() {
    let item = json::parse(r#"{"buttons":[{"id":"reply","title":"답장 \"now\"","input":true},{"id":"mute","title":"Mute"}]}"#).unwrap();
    let buttons = of(&item).unwrap();
    assert_eq!(buttons, [Button { id: "reply".into(), title: "답장 \"now\"".into(), input: true }, Button { id: "mute".into(), title: "Mute".into(), input: false }]);
    assert_eq!(of(&json::parse(&format!(r#"{{"buttons":{}}}"#, json(&buttons))).unwrap()), Ok(buttons));
    assert_eq!(of(&json::parse("{}").unwrap()), Ok(Vec::new()));
    for refused in [r#"{"buttons":[{"id":"","title":"T"}]}"#, r#"{"buttons":[{"id":"a"}]}"#, r#"{"buttons":"a"}"#] {
      assert!(of(&json::parse(refused).unwrap()).is_err(), "{refused}");
    }
  }

  #[test]
  fn a_click_says_which_button_and_what_was_typed() {
    let read = |event: String| {
      let v = json::parse(&event).unwrap();
      let text = |key: &str| v.get(key).and_then(V::as_str).map(str::to_string);
      (text("event"), text("actionId"), text("text"))
    };
    assert_eq!(read(clicked(r#"{"id":"7"}"#, TAP, None)), (Some("action".into()), Some("tap".into()), None));
    assert_eq!(read(clicked(r#"{"id":"7"}"#, "reply", Some("a \"b\"\n"))), (Some("action".into()), Some("reply".into()), Some("a \"b\"\n".into())));
  }
}
