//! Barcodes in a picture on macOS, for the barcode plugin: Vision, called with `msg_send!`.
//!   barcode.read {picture, symbologies} → {"codes": [{"symbology", "value"}]}
//! `picture` is base64, the names are Vision's own (plugins/barcode/src/desktop.ts turns them into the plugin's).
//!
//! Vision is loaded by the first of these ops, not linked: an app without the plugin carries none of it.

use objc2::{
  msg_send,
  rc::{autoreleasepool, Retained},
  runtime::{AnyClass, AnyObject, Bool},
  AllocAnyThread,
};
use objc2_foundation::{NSArray, NSData, NSDataBase64DecodingOptions, NSDictionary, NSError, NSString};
use std::ffi::CStr;

use crate::json;

fn class(name: &CStr) -> Result<&'static AnyClass, String> {
  let class = AnyClass::get(name).or_else(|| {
    let bundle_class = AnyClass::get(c"NSBundle")?;
    let path = NSString::from_str("/System/Library/Frameworks/Vision.framework");
    let bundle: Option<Retained<AnyObject>> = unsafe { msg_send![bundle_class, bundleWithPath: &*path] };
    let _: Bool = unsafe { msg_send![&*bundle?, load] };
    AnyClass::get(name)
  });
  class.ok_or_else(|| "INTERNAL: Vision cannot be loaded".into())
}

fn failed(error: Option<Retained<NSError>>) -> String {
  let why = error.map(|e| e.localizedDescription().to_string()).unwrap_or_default();
  format!("INTERNAL: Vision did not read the picture: {why}")
}

fn read(json_text: &str) -> Result<String, String> {
  let cmd = json::parse(json_text)?;
  let picture = cmd.get("picture").and_then(|v| v.as_str()).ok_or("INVALID_ARGS: picture must be a string")?;
  let names = cmd.get("symbologies").and_then(|v| v.as_array()).ok_or("INVALID_ARGS: symbologies must be a list")?;
  let names: Vec<_> = names.iter().filter_map(|v| v.as_str()).map(NSString::from_str).collect();
  let picture = NSData::initWithBase64EncodedString_options(
    NSData::alloc(),
    &NSString::from_str(picture),
    NSDataBase64DecodingOptions(0),
  );
  let picture = picture.ok_or("INVALID_ARGS: picture is not valid base64")?;
  let mut error: Option<Retained<NSError>> = None;
  // Safety: the documented types of Vision's methods; `results` are VNBarcodeObservation after a barcode request.
  unsafe {
    let request: Retained<AnyObject> = msg_send![class(c"VNDetectBarcodesRequest")?, new];
    let _: () = msg_send![&*request, setSymbologies: &*NSArray::from_retained_slice(&names)];
    let handler: Retained<AnyObject> = msg_send![
      msg_send![class(c"VNImageRequestHandler")?, alloc],
      initWithData: &*picture,
      options: &*NSDictionary::<NSString, AnyObject>::new()
    ];
    let requests = NSArray::from_retained_slice(&[request.clone()]);
    let ok: Bool = msg_send![&*handler, performRequests: &*requests, error: &mut error];
    if !ok.as_bool() {
      return Err(failed(error));
    }
    let results: Option<Retained<NSArray<AnyObject>>> = msg_send![&*request, results];
    let codes = results.iter().flat_map(|results| results.iter()).filter_map(|code| {
      let value: Option<Retained<NSString>> = msg_send![&*code, payloadStringValue];
      let symbology: Retained<NSString> = msg_send![&*code, symbology];
      let (symbology, value) = (json::quote(&symbology.to_string()), json::quote(&value?.to_string()));
      Some(format!(r#"{{"symbology":{symbology},"value":{value}}}"#))
    });
    Ok(format!(r#"{{"codes":[{}]}}"#, codes.collect::<Vec<_>>().join(",")))
  }
}

/// Handles `barcode.read`; false for anything else. The answer goes through `crate::reply`.
///
/// Asked before every other op, by the end of the text, where the host writes the op (packages/desktop/src/host.ts): a
/// camera's frame comes several times a second, and reading its JSON is not for the main thread.
pub fn shell_op(id: u64, json_text: &str) -> bool {
  if !json_text.ends_with(r#""op":"barcode.read"}"#) {
    return false;
  }
  let text = json_text.to_string();
  std::thread::spawn(move || crate::reply(id, autoreleasepool(|_| read(&text))));
  true
}

#[cfg(test)]
mod tests {
  use super::*;

  const ALL: &str = r#"["Aztec","Codabar","Code39","Code93","Code128","DataMatrix","EAN8","EAN13","I2of5","ITF14","PDF417","QR","UPCE"]"#;

  fn asked(picture: &str, symbologies: &str) -> Result<Vec<(String, String)>, String> {
    let symbologies = symbologies.replace("[\"", "[\"VNBarcodeSymbology").replace(",\"", ",\"VNBarcodeSymbology");
    let answer = read(&format!(r#"{{"picture":"{picture}","symbologies":{symbologies},"op":"barcode.read"}}"#))?;
    let answer = json::parse(&answer)?;
    let text = |code: &json::V, key: &str| code.get(key).and_then(|v| v.as_str()).unwrap().replace("VNBarcodeSymbology", "");
    Ok(answer.get("codes").and_then(|v| v.as_array()).unwrap().iter().map(|c| (text(c, "symbology"), text(c, "value"))).collect())
  }

  fn pictures() -> Vec<(String, String, String)> {
    let all = json::parse(include_str!("../../../plugins/barcode/test/pictures.json")).unwrap();
    let text = |p: &json::V, key: &str| p.get(key).and_then(|v| v.as_str()).unwrap().to_string();
    all.as_array().unwrap().iter().map(|p| (text(p, "format"), text(p, "value"), text(p, "png"))).collect()
  }

  #[test]
  fn every_format_is_read_once_with_all_of_them_asked_for() {
    for (format, value, png) in pictures() {
      let value = if format == "upc_a" { format!("0{value}") } else { value };
      let codes = asked(&png, ALL).unwrap();
      assert_eq!(codes.iter().map(|(_, v)| v).collect::<Vec<_>>(), [&value], "{format}");
    }
  }

  #[test]
  fn a_format_nobody_asked_for_is_not_read() {
    let (_, _, qr) = pictures().into_iter().find(|(format, ..)| format == "qr_code").unwrap();
    assert_eq!(asked(&qr, r#"["EAN13","Code128"]"#).unwrap(), []);
  }

  #[test]
  fn what_is_no_picture_is_refused() {
    assert!(asked("bm8gcGljdHVyZQ==", ALL).unwrap_err().starts_with("INTERNAL: Vision did not read the picture"));
    assert!(asked("&&&", ALL).unwrap_err().starts_with("INVALID_ARGS: "));
  }

  #[test]
  fn another_op_is_left_to_the_others() {
    assert!(!shell_op(1, r#"{"title":"\"op\":\"barcode.read\"}","op":"window.setTitle"}"#));
  }
}
