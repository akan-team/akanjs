//! What Bluetooth on Linux (linux/bluetooth.rs) and Windows (win/bluetooth.rs) share. The ops, their answers and the
//! events are those of bluetooth.rs, whose numbers for the state are Core Bluetooth's.

use std::collections::HashMap;
use std::time::Duration;

use crate::json::{self, V};

pub const UNSUPPORTED: u8 = 2;
pub const DENIED: u8 = 3;
pub const OFF: u8 = 4;
pub const ON: u8 = 5;

pub const LOST: &str = "NOT_FOUND: the connection was lost";
pub const IS_OFF: &str = "NOT_FOUND: Bluetooth is off";
pub const NOBODY: &str = "NOT_FOUND: no device with this id was found on this computer";
pub const OUT_OF_REACH: &str = "NOT_FOUND: the device is not in reach";
pub const NOT_PAIRED: &str = "PERMISSION_DENIED: the device was not paired";
/// How long one `connect` looks for a device that the system does not know: the plugin tries again.
pub const LOOK: Duration = Duration::from_secs(20);
/// The longest value a characteristic holds: one write with a response takes it, in as many packets as it needs.
const LONGEST_VALUE: usize = 512;
/// Every device takes 23 bytes in one packet, 3 of them the header of a write.
const HEADER: usize = 3;
const SMALLEST_ROOM: usize = 20;

/// One op, as the plugin sent it.
pub struct Asked<'a> {
  pub call: u64,
  pub op: &'a str,
  cmd: &'a V,
}

impl<'a> Asked<'a> {
  /// None: not a `bluetooth.*` op.
  pub fn read(call: u64, cmd: &'a V) -> Option<Self> {
    let op = cmd.get("op").and_then(V::as_str).filter(|op| op.starts_with("bluetooth."))?;
    Some(Self { call, op, cmd })
  }

  pub fn text(&self, name: &str) -> &'a str {
    self.cmd.get(name).and_then(V::as_str).unwrap_or_default()
  }

  pub fn flag(&self, name: &str) -> bool {
    self.cmd.get(name).and_then(V::as_bool).unwrap_or(false)
  }

  pub fn device(&self) -> &'a str {
    self.text("id")
  }

  /// The characteristic, as `Offer` names it.
  pub fn key(&self) -> String {
    format!("{} {}", self.text("service"), self.text("characteristic"))
  }

  /// Without doubles and in order, so that the same wish reads the same.
  pub fn services(&self) -> Vec<String> {
    let services = self.cmd.get("services").and_then(V::as_array).unwrap_or_default();
    let mut services: Vec<String> = services.iter().filter_map(V::as_str).map(str::to_string).collect();
    services.sort();
    services.dedup();
    services
  }
}

/// The address the systems name a device by, "C0:98:E5:49:00:01".
pub fn is_address(id: &str) -> bool {
  id.len() == 17
    && id.bytes().enumerate().all(|(at, byte)| if at % 3 == 2 { byte == b':' } else { byte.is_ascii_digit() || (b'A'..=b'F').contains(&byte) })
}

/// The calls that wait for their device. Each is answered once: by the device, or by the end of its connection.
#[derive(Default)]
pub struct Waiting(HashMap<u64, String>);

impl Waiting {
  pub fn begin(&mut self, call: u64, device: &str) {
    self.0.insert(call, device.into());
  }

  /// Whether the call still waits; it does not any more.
  pub fn take(&mut self, call: u64) -> bool {
    self.0.remove(&call).is_some()
  }

  /// The calls of a device that is gone, the oldest first.
  pub fn end(&mut self, device: &str) -> Vec<u64> {
    let mut calls: Vec<u64> = self.0.iter().filter(|(_, of)| *of == device).map(|(call, _)| *call).collect();
    calls.sort_unstable();
    self.0.retain(|_, of| of != device);
    calls
  }
}

/// `BluetoothService[]` of plugins/bluetooth/src/index.ts, a service at a time.
#[derive(Default)]
pub struct Offer(Vec<String>);

impl Offer {
  pub fn service(&mut self, uuid: &str, characteristics: impl IntoIterator<Item = (String, Vec<&'static str>)>) {
    let all: Vec<String> = characteristics
      .into_iter()
      .map(|(own, properties)| {
        let named: Vec<String> = properties.iter().map(|name| format!(r#""{name}""#)).collect();
        format!(r#"{{"uuid":"{own}","properties":[{}]}}"#, named.join(","))
      })
      .collect();
    self.0.push(format!(r#"{{"uuid":"{uuid}","characteristics":[{}]}}"#, all.join(",")));
  }

  pub fn json(&self, name: Option<&str>) -> String {
    format!(r#"{{"name":{},"services":[{}]}}"#, named(name), self.0.join(","))
  }
}

/// The longest value that one write takes; `packet` is what the connection agreed on.
pub fn room(packet: Option<u16>, response: bool) -> String {
  let one = packet.map_or(SMALLEST_ROOM, |size| usize::from(size).saturating_sub(HEADER).clamp(SMALLEST_ROOM, LONGEST_VALUE));
  if response { LONGEST_VALUE } else { one }.to_string()
}

fn named(name: Option<&str>) -> String {
  name.map_or_else(|| "null".into(), json::quote)
}

pub fn state_json(state: u8) -> String {
  // CBManagerAuthorization: nobody is asked on these systems, so it is allowed (3) or denied (2).
  let authorization = if state == DENIED { 2 } else { 3 };
  format!(r#""authorization":{authorization},"state":{state}"#)
}

pub fn state_event(state: u8) -> String {
  format!(r#"{{"type":"bluetooth","event":"state",{}}}"#, state_json(state))
}

/// How strong a radio hears a device where it cannot tell: 127 in the Bluetooth specification, -127 in Windows.
const NO_STRENGTH: u16 = 127;

pub fn found_event(id: &str, name: Option<&str>, rssi: i16, services: &[String]) -> String {
  let rssi = if rssi.unsigned_abs() == NO_STRENGTH { "null".into() } else { rssi.to_string() };
  let services: Vec<String> = services.iter().map(|uuid| json::quote(uuid)).collect();
  format!(r#"{{"type":"bluetooth","event":"found","id":"{id}","name":{},"rssi":{rssi},"services":[{}]}}"#, named(name), services.join(","))
}

/// `key` names the characteristic as `Asked::key` does; `value` is base64.
pub fn value_event(id: &str, key: &str, value: &str) -> String {
  let (service, characteristic) = key.split_once(' ').unwrap_or_default();
  format!(r#"{{"type":"bluetooth","event":"value","id":"{id}","service":"{service}","characteristic":"{characteristic}","value":"{value}"}}"#)
}

pub fn changed_event(id: &str) -> String {
  format!(r#"{{"type":"bluetooth","event":"changed","id":"{id}"}}"#)
}

pub fn lost_event(id: &str) -> String {
  let (code, message) = LOST.split_once(": ").unwrap_or_default();
  format!(r#"{{"type":"bluetooth","event":"lost","id":"{id}","code":"{code}","message":"{message}"}}"#)
}

/// The system ended the scan, and will not go on with it by itself.
pub fn scan_error_event(why: &str) -> String {
  format!(r#"{{"type":"bluetooth","event":"scanError","code":"INTERNAL","message":{}}}"#, json::quote(why))
}

pub fn no_characteristic(key: &str) -> String {
  let (service, characteristic) = key.split_once(' ').unwrap_or_default();
  format!("NOT_FOUND: the device has no {characteristic} in {service}")
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn an_address_is_six_pairs_in_capitals() {
    assert!(is_address("C0:98:E5:49:00:01"));
    for other in ["", "strap", "c0:98:e5:49:00:01", "C0:98:E5:49:00", "C0-98-E5-49-00-01", "C0:98:E5:49:00:0é"] {
      assert!(!is_address(other), "{other}");
    }
  }

  #[test]
  fn a_write_without_a_response_fits_one_packet() {
    let one = [None, Some(0), Some(23), Some(185), Some(517)].map(|packet| room(packet, false));
    assert_eq!(one, ["20", "20", "20", "182", "512"]);
    assert_eq!(room(Some(23), true), "512");
  }

  #[test]
  fn a_call_is_answered_once() {
    let mut waiting = Waiting::default();
    waiting.begin(7, "a");
    waiting.begin(5, "a");
    waiting.begin(6, "b");
    assert!(waiting.take(7));
    assert!(!waiting.take(7));
    assert_eq!(waiting.end("a"), [5]);
    assert!(!waiting.take(5));
    assert!(waiting.take(6));
  }

  #[test]
  fn what_is_told_reads_as_json() {
    let mut offer = Offer::default();
    offer.service("180d", [("2a37".to_string(), vec!["read", "notify"])]);
    offer.service("180f", []);
    assert_eq!(
      offer.json(Some("Kim's \"strap\"")),
      r#"{"name":"Kim's \"strap\"","services":[{"uuid":"180d","characteristics":[{"uuid":"2a37","properties":["read","notify"]}]},{"uuid":"180f","characteristics":[]}]}"#
    );
    let services = ["180d".to_string()];
    for event in [state_event(DENIED), found_event("a", None, 127, &[]), found_event("a", Some("\n"), -60, &services), value_event("a", "180d 2a37", "AEg="), changed_event("a"), lost_event("a")] {
      assert!(json::parse(&event).is_ok_and(|event| event.get("type").and_then(V::as_str) == Some("bluetooth")), "{event}");
    }
    assert!(found_event("a", None, 127, &[]).contains(r#""name":null,"rssi":null"#));
    assert_eq!(state_json(DENIED), r#""authorization":2,"state":3"#);
    assert_eq!(state_json(OFF), r#""authorization":3,"state":4"#);
  }

  #[test]
  fn an_op_is_read_once() {
    let cmd = json::parse(r#"{"op":"bluetooth.scan","services":["b","a","b"],"id":"x","service":"s","characteristic":"c","response":true}"#).ok().unwrap();
    let asked = Asked::read(1, &cmd).unwrap();
    assert_eq!((asked.services(), asked.key(), asked.device(), asked.flag("response"), asked.flag("on")), (vec!["a".into(), "b".into()], "s c".into(), "x", true, false));
    let other = json::parse(r#"{"op":"notify.add"}"#).ok().unwrap();
    assert!(Asked::read(1, &other).is_none());
  }
}
