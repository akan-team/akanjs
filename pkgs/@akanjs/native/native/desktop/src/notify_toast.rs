//! What a Windows toast is made from, and what a click on it brings back (win/notify.rs).

use unicode_segmentation::UnicodeSegmentation;

use crate::json::{self, V};
use crate::notify_buttons::{self as buttons, Button};
use crate::notify_schedule::Item;

/// Windows takes no toast over 5 KB: "a platform limitation" on Microsoft Learn's page of the Notifications Visualizer,
/// and the error 0x803E0115 (WPN_E_NOTIFICATION_SIZE).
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

/// A notification's toast, shown at `date`. Of a text Windows has no room for it holds the beginning, the title first: a
/// click brings the texts back as well, so each is in there twice, and once more for every button.
pub fn content(item: &Item, date: f64) -> String {
  let fits = |title: &str, body: &str| toast(&item.saying(title, body), date).len() <= MOST;
  if fits(&item.title, &item.body) {
    return toast(item, date);
  }
  let body = beginning(&item.body, |body| fits(&item.title, body));
  let title = beginning(&item.title, |title| fits(title, &body));
  toast(&item.saying(&title, &body), date)
}

/// As much of `text` as fits, up to a whole character of a reader's: no half of an emoji or of a letter with its marks.
fn beginning(text: &str, fits: impl Fn(&str) -> bool) -> String {
  if fits(text) {
    return text.into();
  }
  let ends: Vec<usize> = text.grapheme_indices(true).map(|(at, _)| at).collect();
  let cut = |at: usize| format!("{}…", text[..at].trim_end());
  let fitting = ends.partition_point(|&at| fits(&cut(at)));
  ends[..fitting].last().map_or_else(String::new, |&at| cut(at))
}

/// A click on the toast brings its `launch` back, and one on a button the button's `argument`.
fn toast(item: &Item, date: f64) -> String {
  let launch = item.json(Some(date));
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
  format!("<toast launch='{}'><visual><binding template='ToastGeneric'><text>{}</text>{body}</binding></visual>{actions}</toast>", xml(&launch), xml(&item.title))
}

fn argument(item: &Item, button: &Button) -> String {
  let data = item.data.as_deref().map_or_else(|| "null".into(), json::quote);
  let [id, title, body, pressed] = [&item.id, &item.title, &item.body, &button.id].map(|text| json::quote(text));
  format!(r#"{{"id":{id},"title":{title},"body":{body},"data":{data},"button":{pressed},"ours":true}}"#)
}

/// Whether what comes back with a click whole, the data, leaves room for a line of text.
pub fn check(items: &[Item]) -> Result<(), String> {
  for item in items {
    let title: String = item.title.graphemes(true).take(60).collect();
    let size = toast(&item.saying(&title, ""), item.due).len();
    if size > MOST {
      return Err(format!("INVALID_ARGS: notification {} takes {size} bytes before its text, and Windows shows none over {MOST}: keep less in its data", item.id));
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
    let toast = content(&item(r#""title":"It's <T> & \"co\"","body":"b""#), 61_000.0);
    assert_eq!(
      toast,
      r#"<toast launch='{"id":"7","title":"It&apos;s &lt;T&gt; &amp; \"co\"","body":"b","data":null,"at":60000,"every":null,"next":null,"date":61000,"ours":true}'><visual><binding template='ToastGeneric'><text>It&apos;s &lt;T&gt; &amp; "co"</text><text>b</text></binding></visual></toast>"#
    );
  }

  #[test]
  fn a_button_brings_the_notification_and_what_was_typed_back() {
    let item = item(r#""title":"Mina","body":"b","data":"{\"chatId\":\"1\"}","buttons":[{"id":"mute","title":"Mute"},{"id":"reply","title":"답장","input":true}]"#);
    let toast = content(&item, 0.0);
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
    let toast = content(&item, 0.0);
    assert!(!toast.contains(|c| refused(&c)), "{toast}");
    assert!(toast.contains("<text>ab</text><text>c</text>"), "{toast}");
  }

  /// What the toast shows, and what its `launch` says it shows.
  fn texts(toast: &str) -> [Vec<String>; 2] {
    let shown = toast.split("<text>").skip(1).map(|text| text[..text.find("</text>").unwrap()].to_string()).collect();
    let launch = json::parse(&toast["<toast launch='".len()..toast.find("'><visual>").unwrap()]).unwrap();
    [shown, ["title", "body"].iter().filter_map(|name| launch.get(name)?.as_str().filter(|text| !text.is_empty()).map(str::to_string)).collect()]
  }

  #[test]
  fn a_text_over_the_limit_is_cut_at_a_whole_character() {
    let family = "👨‍👩‍👧‍👦";
    let buttons = r#","buttons":[{"id":"mute","title":"Mute"},{"id":"reply","title":"답장","input":true}]"#;
    for (buttons, copies) in [("", 2), (buttons, 4)] {
      let long = format!("긴 글{family}é ").repeat(1_000);
      let item = item(&format!(r#""title":"Mina","body":"{long}"{buttons}"#));
      let toast = content(&item, 0.0);
      assert!(toast.len() <= MOST && toast.len() + copies * (family.len() + 4) > MOST, "{}", toast.len());
      let [shown, told] = texts(&toast);
      assert_eq!(shown, told);
      assert_eq!(shown[0], "Mina");
      let kept = shown[1].strip_suffix('…').unwrap();
      let (_, rest) = long.split_at(kept.len());
      assert!(long.starts_with(kept) && ["긴", " 글", family, "é", " 긴"].iter().any(|next| rest.starts_with(next)), "{kept}");
      assert_eq!(check(&[item]), Ok(()));
    }
  }

  #[test]
  fn a_title_is_cut_after_the_body_is_gone() {
    let [shown, told] = texts(&content(&item(&format!(r#""title":"{}","body":"b""#, "long ".repeat(2_000))), 0.0));
    assert_eq!((shown.len(), &shown), (1, &told));
    assert!(shown[0].starts_with("long long") && shown[0].ends_with('…'), "{}", shown[0]);
    assert!(content(&item(&format!(r#""title":"T","body":"{}""#, "&".repeat(5_000))), 0.0).len() <= MOST);
  }

  #[test]
  fn one_whose_data_leaves_no_room_is_refused() {
    assert_eq!(check(&[of_data(1_000)]), Ok(()));
    assert!(check(&[of_data(2_000)]).unwrap_err().starts_with("INVALID_ARGS: notification 7 takes "));
    let plain = |length: usize| {
      let mut plain = of_data(length);
      plain.buttons.clear();
      plain
    };
    assert_eq!(check(&[plain(4_000)]), Ok(()));
    assert!(check(&[plain(1_000), plain(5_000)]).is_err());
  }
}
