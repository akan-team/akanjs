//! What a Windows toast is made from, and what a click on it brings back (win/notify.rs).

use crate::json::{self, V};
use crate::notify_buttons::{self as buttons, Button};
use crate::notify_schedule::Item;

/// Windows takes 5 KB for a toast, and every button brings the notification along: the toast itself is gone by then.
const MOST: usize = 5_000;

/// Text for XML, in an attribute in single quotes too: JSON stays short that way. Without the characters XML 1.0 does not
/// allow, one of which costs the whole toast.
fn xml(text: &str) -> String {
  let mut out = String::with_capacity(text.len());
  for c in text.chars() {
    match c {
      '&' => out.push_str("&amp;"),
      '<' => out.push_str("&lt;"),
      '>' => out.push_str("&gt;"),
      '\'' => out.push_str("&apos;"),
      '\t' | '\n' | '\r' => out.push(c),
      '\u{0}'..='\u{1f}' | '\u{fffe}' | '\u{ffff}' => {}
      c => out.push(c),
    }
  }
  out
}

/// A notification's toast. A click on it brings `launch` back, and one on a button `argument`.
pub fn content(item: &Item, launch: &str) -> String {
  let body = if item.body.is_empty() { String::new() } else { format!("<text>{}</text>", xml(&item.body)) };
  let input = |b: &Button| format!("<input id='{}' type='text' placeHolderContent='{}'/>", xml(&b.id), xml(&b.title));
  let action = |b: &Button| {
    let beside = if b.input { format!(" hint-inputId='{}'", xml(&b.id)) } else { String::new() };
    format!("<action content='{}' arguments='{}' activationType='foreground'{beside}/>", xml(&b.title), xml(&argument(item, b)))
  };
  let actions = if item.buttons.is_empty() {
    String::new()
  } else {
    let parts: String = item.buttons.iter().filter(|b| b.input).map(input).chain(item.buttons.iter().map(action)).collect();
    format!("<actions>{parts}</actions>")
  };
  format!("<toast launch='{}'><visual><binding template='ToastGeneric'><text>{}</text>{body}</binding></visual>{actions}</toast>", xml(launch), xml(&item.title))
}

fn argument(item: &Item, button: &Button) -> String {
  let data = item.data.as_deref().map_or_else(|| "null".into(), json::quote);
  let [id, title, body, pressed] = [&item.id, &item.title, &item.body, &button.id].map(|text| json::quote(text));
  format!(r#"{{"id":{id},"title":{title},"body":{body},"data":{data},"button":{pressed},"ours":true}}"#)
}

/// Whether a click on one of these brings back all of it. Only a notification with buttons is so long before it says much.
pub fn check(items: &[Item]) -> Result<(), String> {
  for item in items.iter().filter(|item| !item.buttons.is_empty()) {
    let size = content(item, &item.json(Some(item.due))).len();
    if size > MOST {
      return Err(format!("INVALID_ARGS: notification {} takes {size} bytes with its buttons, and Windows shows none over {MOST}: keep less in its data", item.id));
    }
  }
  Ok(())
}

/// Whether a toast's `launch` text is a request of this shell's.
pub fn is_ours(launch: &str) -> bool {
  json::parse(launch).is_ok_and(|v| v.get("ours").and_then(V::as_bool) == Some(true))
}

/// The event of a click that brought `argument`. `typed`: what stands in the field of this name.
pub fn clicked(argument: &str, typed: impl Fn(&str) -> Option<String>) -> Option<String> {
  let v = json::parse(argument).ok().filter(|_| is_ours(argument))?;
  Some(match v.get("button").and_then(V::as_str) {
    Some(button) => buttons::clicked(argument, button, typed(button).as_deref()),
    None => buttons::clicked(argument, buttons::TAP, None),
  })
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::notify_schedule::items;

  fn item(fields: &str) -> Item {
    items(&json::parse(&format!(r#"{{"items":[{{"id":7,"at":60000,{fields}}}]}}"#)).unwrap()).unwrap().remove(0)
  }

  fn of_data(length: usize) -> Item {
    item(&format!(r#""title":"T","buttons":[{{"id":"a","title":"A"}},{{"id":"b","title":"B"}}],"data":"{{\"k\":\"{}\"}}""#, "x".repeat(length)))
  }

  #[test]
  fn without_buttons_a_toast_has_no_actions() {
    let toast = content(&item(r#""title":"It's <T> & \"co\"","body":"b""#), r#"{"title":"It's"}"#);
    assert_eq!(
      toast,
      r#"<toast launch='{"title":"It&apos;s"}'><visual><binding template='ToastGeneric'><text>It&apos;s &lt;T&gt; &amp; "co"</text><text>b</text></binding></visual></toast>"#
    );
  }

  #[test]
  fn a_button_brings_the_notification_and_what_was_typed_back() {
    let item = item(r#""title":"Mina","body":"b","data":"{\"chatId\":\"1\"}","buttons":[{"id":"mute","title":"Mute"},{"id":"reply","title":"답장","input":true}]"#);
    let toast = content(&item, "{}");
    let actions = &toast[toast.find("<actions>").unwrap()..];
    assert!(actions.starts_with("<actions><input id='reply' type='text' placeHolderContent='답장'/><action content='Mute' arguments='{"), "{actions}");
    assert!(actions.ends_with(" activationType='foreground' hint-inputId='reply'/></actions></toast>"), "{actions}");

    let typed = |field: &str| (field == "reply").then(|| "On my way".to_string());
    let event = json::parse(&clicked(&argument(&item, &item.buttons[1]), typed).unwrap()).unwrap();
    assert_eq!((event.get("actionId").and_then(V::as_str), event.get("text").and_then(V::as_str)), (Some("reply"), Some("On my way")));
    let notification = event.get("notification").unwrap();
    assert_eq!((notification.get("id").and_then(V::as_str), notification.get("data").and_then(V::as_str)), (Some("7"), Some(r#"{"chatId":"1"}"#)));
    let event = json::parse(&clicked(&argument(&item, &item.buttons[0]), typed).unwrap()).unwrap();
    assert_eq!((event.get("actionId").and_then(V::as_str), event.get("text").and_then(V::as_str)), (Some("mute"), None));
    let event = json::parse(&clicked(&item.json(None), typed).unwrap()).unwrap();
    assert_eq!((event.get("actionId").and_then(V::as_str), event.get("text").and_then(V::as_str)), (Some("tap"), None));
    assert_eq!(clicked(r#"{"id":"7"}"#, typed), None);
  }

  #[test]
  fn a_character_xml_does_not_allow_is_left_out() {
    let refused = |c: &char| matches!(*c, '\u{0}'..='\u{8}' | '\u{b}' | '\u{c}' | '\u{e}'..='\u{1f}' | '\u{fffe}' | '\u{ffff}');
    let all: String = (0..=0x1_ffff).filter_map(char::from_u32).filter(|c| !matches!(c, '&' | '<' | '>' | '\'')).collect();
    assert!(xml(&all) == all.chars().filter(|c| !refused(c)).collect::<String>());

    let item = item(r#""title":"a\ufffeb","body":"\uffffc\u0000","data":"{\"k\":\"\ud800\uffff\"}","buttons":[{"id":"re\ufffeply","title":"\uffffReply","input":true}]"#);
    let toast = content(&item, &item.json(None));
    assert!(!toast.contains(|c| refused(&c)), "{toast}");
    assert!(toast.contains("<text>ab</text><text>c</text>"), "{toast}");
  }

  #[test]
  fn one_that_windows_would_not_show_is_refused() {
    assert_eq!(check(&[of_data(1_000)]), Ok(()));
    assert!(check(&[of_data(2_000)]).unwrap_err().starts_with("INVALID_ARGS: notification 7 takes "));
  }
}
