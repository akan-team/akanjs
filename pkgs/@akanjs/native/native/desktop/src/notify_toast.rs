//! What a Windows toast is made from, and what a click on it brings back (win/notify.rs).

use unicode_segmentation::UnicodeSegmentation;

use crate::json::{self, V};
use crate::notify_buttons::{self as buttons, Button};
use crate::notify_schedule::Item;

/// Windows counts a toast as `XmlDocument.GetXml()` writes it, in UTF-8, and takes 5,119 bytes of it: measured on Windows
/// 11 and Windows Server 2025. One more is 0x803E0115 (WPN_E_NOTIFICATION_SIZE), or 0x8007007A while its UTF-16 units
/// are fewer.
const MOST: usize = 5_000;

/// Text for XML as Windows writes it anew, so that the length of a toast here is the one Windows counts. Without the
/// characters XML 1.0 does not allow, one of which costs the whole toast.
fn xml(text: &str, is_attribute: bool) -> String {
  let mut out = String::with_capacity(text.len());
  for c in text.replace("\r\n", "\n").chars() {
    match c {
      '&' => out.push_str("&amp;"),
      '<' => out.push_str("&lt;"),
      '>' => out.push_str("&gt;"),
      '"' if is_attribute => out.push_str("&quot;"),
      '\t' if is_attribute => out.push_str("&#x9;"),
      '\n' | '\r' if is_attribute => out.push_str("&#xA;"),
      '\n' | '\r' => out.push_str("\r\n"),
      '\t' => out.push(c),
      '\u{0}'..='\u{1f}' | '\u{fffe}' | '\u{ffff}' => {}
      c => out.push(c),
    }
  }
  out
}

fn text(text: &str) -> String {
  format!("<text>{}</text>", xml(text, false))
}

fn attribute(name: &str, value: &str) -> String {
  format!(" {name}=\"{}\"", xml(value, true))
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
  let launch = attribute("launch", &item.json(Some(date)));
  let body = if item.body.is_empty() { String::new() } else { text(&item.body) };
  let input = |b: &Button| format!("<input{} type=\"text\"{}/>", attribute("id", &b.id), attribute("placeHolderContent", &b.title));
  let action = |b: &Button| {
    let beside = if b.input { attribute("hint-inputId", &b.id) } else { String::new() };
    let [content, arguments] = [("content", b.title.as_str()), ("arguments", &argument(item, b))].map(|(name, value)| attribute(name, value));
    format!("<action{content}{arguments} activationType=\"foreground\"{beside}/>")
  };
  let actions = if item.buttons.is_empty() {
    String::new()
  } else {
    let parts: String = item.buttons.iter().filter(|b| b.input).map(input).chain(item.buttons.iter().map(action)).collect();
    format!("<actions>{parts}</actions>")
  };
  let picture = item.image.as_deref().map_or_else(String::new, |file| format!("<image placement=\"hero\"{}/>", attribute("src", file)));
  format!("<toast{launch}><visual><binding template=\"ToastGeneric\">{}{body}{picture}</binding></visual>{actions}</toast>", text(&item.title))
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

  /// What `launch` brings back, or another attribute: Windows reads it out of the XML.
  fn value(toast: &str, name: &str) -> String {
    let rest = &toast[toast.find(&format!(" {name}=\"")).unwrap() + name.len() + 3..];
    let written = &rest[..rest.find('"').unwrap()];
    [("&quot;", "\""), ("&#x9;", "\t"), ("&#xA;", "\n"), ("&lt;", "<"), ("&gt;", ">"), ("&amp;", "&")]
      .iter()
      .fold(written.to_string(), |text, (from, to)| text.replace(from, to))
  }

  /// `GetXml()` on Windows 11 and Windows Server 2025, of a toast this file made: with other times, nothing else.
  const AS_WINDOWS_WROTE_IT: &str = r#"<toast launch="{&quot;id&quot;:&quot;22&quot;,&quot;title&quot;:&quot;It's \&quot;T\&quot; &lt;b&gt; &amp; c&quot;,&quot;body&quot;:&quot;긴 글\n둘째 줄&quot;,&quot;data&quot;:&quot;{\&quot;chatId\&quot;:\&quot;1\&quot;}&quot;,&quot;at&quot;:60000,&quot;every&quot;:null,&quot;next&quot;:null,&quot;date&quot;:61000,&quot;ours&quot;:true}"><visual><binding template="ToastGeneric"><text>It's "T" &lt;b&gt; &amp; c</text><text>긴 글{CRLF}둘째 줄</text></binding></visual><actions><input id="reply" type="text" placeHolderContent="답장"/><action content="Mute" arguments="{&quot;id&quot;:&quot;22&quot;,&quot;title&quot;:&quot;It's \&quot;T\&quot; &lt;b&gt; &amp; c&quot;,&quot;body&quot;:&quot;긴 글\n둘째 줄&quot;,&quot;data&quot;:&quot;{\&quot;chatId\&quot;:\&quot;1\&quot;}&quot;,&quot;button&quot;:&quot;mute&quot;,&quot;ours&quot;:true}" activationType="foreground"/><action content="답장" arguments="{&quot;id&quot;:&quot;22&quot;,&quot;title&quot;:&quot;It's \&quot;T\&quot; &lt;b&gt; &amp; c&quot;,&quot;body&quot;:&quot;긴 글\n둘째 줄&quot;,&quot;data&quot;:&quot;{\&quot;chatId\&quot;:\&quot;1\&quot;}&quot;,&quot;button&quot;:&quot;reply&quot;,&quot;ours&quot;:true}" activationType="foreground" hint-inputId="reply"/></actions></toast>"#;

  #[test]
  fn a_toast_is_as_long_here_as_windows_counts_it() {
    let said = r#""title":"It's \"T\" <b> & c","body":"긴 글\n둘째 줄","data":"{\"chatId\":\"1\"}","buttons":[{"id":"mute","title":"Mute"},{"id":"reply","title":"답장","input":true}]"#;
    let mut item = item(said);
    item.id = "22".into();
    assert_eq!(content(&item, 61_000.0), AS_WINDOWS_WROTE_IT.replace("{CRLF}", "\r\n"));
  }

  /// How many of a character Windows took in the text and in the `launch` of a toast with nothing else in it.
  #[test]
  fn what_windows_took_is_what_fits_in_its_limit() {
    let measured = [
      ("a", 5_031, 5_020),
      ("é", 2_515, 2_510),
      ("글", 1_677, 1_673),
      ("😀", 1_257, 1_255),
      ("a글", 1_257, 1_255),
      ("\"", 5_031, 836),
      ("'", 5_031, 5_020),
      ("&", 1_006, 1_004),
      ("<", 1_257, 1_255),
      (">", 1_257, 1_255),
      ("\n", 2_515, 1_004),
      ("\t", 5_031, 1_004),
      ("\u{a0}", 2_515, 2_510),
      ("\u{2028}", 1_677, 1_673),
    ];
    let of = |launch: String, shown: &str| {
      format!("<toast{launch}><visual><binding template=\"ToastGeneric\">{}</binding></visual></toast>", text(shown)).len()
    };
    for (letter, in_text, in_launch) in measured {
      let shown = |times: usize| of(String::new(), &letter.repeat(times));
      let launch = |times: usize| of(attribute("launch", &letter.repeat(times)), "T");
      for (most, one_more) in [(shown(in_text), shown(in_text + 1)), (launch(in_launch), launch(in_launch + 1))] {
        assert!(most < 5_120 && one_more >= 5_120, "{letter:?}: {most}, then {one_more}");
      }
    }
    const { assert!(MOST < 5_120) };
  }

  #[test]
  fn without_buttons_a_toast_has_no_actions() {
    let item = item(r#""title":"It's <T> & \"co\"","body":"b""#);
    let toast = content(&item, 61_000.0);
    assert_eq!(value(&toast, "launch"), item.json(Some(61_000.0)));
    assert!(toast.ends_with(r#"<text>It's &lt;T&gt; &amp; "co"</text><text>b</text></binding></visual></toast>"#), "{toast}");
  }

  #[test]
  fn a_picture_stands_over_the_texts_and_no_sound_is_named() {
    let file = "file:///C:/Users/Mina%20Kim/AppData/Local/dev.app/notification-pictures/7-abc.jpg";
    let toast = content(&item(&format!(r#""title":"T","body":"b","image":"{file}","sound":"ding""#)), 0.0);
    assert!(toast.ends_with(&format!(r#"<text>T</text><text>b</text><image placement="hero" src="{file}"/></binding></visual></toast>"#)), "{toast}");
  }

  #[test]
  fn a_button_brings_the_notification_and_what_was_typed_back() {
    let item = item(r#""title":"Mina","body":"b","data":"{\"chatId\":\"1\"}","buttons":[{"id":"mute","title":"Mute"},{"id":"reply","title":"답장","input":true}]"#);
    let toast = content(&item, 0.0);
    let actions = &toast[toast.find("<actions>").unwrap()..];
    assert_eq!(value(actions, "arguments"), argument(&item, &item.buttons[0]));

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
    let all: String = (0..=0x1_ffff).filter_map(char::from_u32).filter(|c| !matches!(c, '&' | '<' | '>' | '"' | '\t' | '\n' | '\r')).collect();
    let left: String = all.chars().filter(|c| !refused(c)).collect();
    assert!([xml(&all, false), xml(&all, true)].iter().all(|text| *text == left));

    let item = item(r#""title":"a\ufffeb","body":"\uffffc\u0000","data":"{\"k\":\"\ud800\uffff\"}","buttons":[{"id":"re\ufffeply","title":"\uffffReply","input":true}]"#);
    let toast = content(&item, 0.0);
    assert!(!toast.contains(|c| refused(&c)), "{toast}");
    assert!(toast.contains("<text>ab</text><text>c</text>"), "{toast}");
  }

  /// What the toast shows, and what its `launch` says it shows.
  fn texts(toast: &str) -> [Vec<String>; 2] {
    let shown = toast.split("<text>").skip(1).map(|text| text[..text.find("</text>").unwrap()].to_string()).collect();
    let launch = json::parse(&value(toast, "launch")).unwrap();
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

  /// The docs say 2 KB, or 500 bytes with buttons. A quote in the data is seven bytes of the toast.
  #[test]
  fn data_of_short_fields_fits_as_the_docs_say() {
    let of = |fields: usize, buttons: &str| {
      let data: Vec<String> = (0..fields).map(|i| format!(r#"\"field{i:02}\":\"value-{i:06}\""#)).collect();
      let item = item(&format!(r#""title":"A usual title","buttons":[{buttons}],"data":"{{{}}}""#, data.join(",")));
      (item.data.as_ref().unwrap().len(), check(&[item]).is_ok())
    };
    assert_eq!([of(80, ""), of(100, "")], [(2_001, true), (2_501, false)]);
    let three = ["a", "b", "c"].map(|id| format!(r#"{{"id":"{id}","title":"Button"}}"#)).join(",");
    assert_eq!([of(18, &three), of(25, &three)], [(451, true), (626, false)]);
  }
}
