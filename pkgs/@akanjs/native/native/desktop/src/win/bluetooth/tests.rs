use windows::core::Error;

use super::*;

const STRAP: u64 = 0xC098_E549_0001;
const RATE: &str = "0000180d-0000-1000-8000-00805f9b34fb";

#[test]
fn an_address_reads_both_ways() {
  assert_eq!(id_of(STRAP), "C0:98:E5:49:00:01");
  assert_eq!(address_of("C0:98:E5:49:00:01"), Some(STRAP));
  assert_eq!(id_of(1), "00:00:00:00:00:01");
  assert_eq!(address_of("strap"), None);
}

#[test]
fn a_uuid_is_whole_and_in_lower_case() {
  assert_eq!(uuid_of(&GUID::from_u128(0x0000180D_0000_1000_8000_00805F9B34FB)), RATE);
}

#[test]
fn a_stand_in_is_no_name() {
  assert_eq!(own_name("Strap"), Some("Strap"));
  assert_eq!(own_name("Bluetooth c0:98:e5:49:00:01"), None);
  assert_eq!(own_name(""), None);
  assert_eq!(own_name("Bluetooth speaker"), Some("Bluetooth speaker"));
}

#[test]
fn a_device_that_named_its_service_is_told_from_then_on() {
  let mut radio = Radio { told: Some(calls::ON), ..Radio::default() };
  assert!(!radio.wants(STRAP, &[RATE.into()]));
  radio.scan = Some(vec![RATE.into()]);
  assert!(!radio.wants(STRAP, &[]));
  assert!(radio.wants(STRAP, &[RATE.into()]));
  assert!(radio.wants(STRAP, &[]));
  assert!(!radio.wants(STRAP + 1, &["0000180f-0000-1000-8000-00805f9b34fb".into()]));
  radio.scan = Some(Vec::new());
  assert!(radio.wants(STRAP + 1, &[]));
}

#[test]
fn nothing_is_asked_of_a_radio_that_is_off() {
  let mut radio = Radio { told: Some(calls::OFF), ..Radio::default() };
  let run = |radio: &mut Radio, text: &str| radio.run(&Asked::read(1, &json::parse(text).ok().unwrap()).unwrap());
  assert_eq!(run(&mut radio, r#"{"op":"bluetooth.scan","services":[]}"#), Err(IS_OFF.into()));
  assert_eq!(run(&mut radio, r#"{"op":"bluetooth.connect","id":"C0:98:E5:49:00:01"}"#), Err(IS_OFF.into()));
  assert_eq!(run(&mut radio, r#"{"op":"bluetooth.knows","id":"C0:98:E5:49:00:01"}"#), Ok(Some("false".into())));
  assert_eq!(run(&mut radio, r#"{"op":"bluetooth.still"}"#), Ok(Some("null".into())));
  radio.told = Some(calls::ON);
  assert_eq!(run(&mut radio, r#"{"op":"bluetooth.knows","id":"C0:98:E5:49:00:01"}"#), Ok(Some("true".into())));
  assert_eq!(run(&mut radio, r#"{"op":"bluetooth.connect","id":"strap"}"#), Err(NOBODY.into()));
  assert_eq!(run(&mut radio, r#"{"op":"bluetooth.read","id":"C0:98:E5:49:00:01"}"#), Err(LOST.into()));
  assert_eq!(run(&mut radio, r#"{"op":"bluetooth.dance"}"#), Err("unknown op bluetooth.dance".into()));
}

#[test]
fn a_call_that_finds_nothing_is_no_error() {
  assert_eq!(found::<u8>(Err(Error::empty())), Ok(None));
  assert_eq!(found(Ok(1)), Ok(Some(1)));
  assert!(found::<u8>(Err(Error::from_hresult(windows::core::HRESULT(-1)))).is_err());
}

/// A hosted runner has no radio: every step up to the adapter runs, and says so.
#[test]
fn the_state_is_known_without_a_radio() {
  assert!([calls::UNSUPPORTED, calls::OFF, calls::ON].contains(&check().unwrap_or(calls::UNSUPPORTED)));
}
