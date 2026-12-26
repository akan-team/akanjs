//! The position for the geolocation plugin on macOS: CLLocationManager, as in ios/GeolocationPlugin.swift.
//!   location.status  → {"status": CLAuthorizationStatus, "precise": bool, "enabled": bool}  (0 notDetermined, 1 restricted,
//!                      2 denied, 3 authorized; `enabled` is the switch of the whole Mac)
//!   location.request → shows the system prompt if undetermined, then the same answer
//!   location.last    → the last position macOS has for this app, or null
//!   location.start {watch, high} → null; one position, or every one with `watch`. A running one takes the new accuracy
//!   location.stop  {watch}       → null
//! Events of type "location": {"event":"position","watch","position"}, {"event":"error","watch","code": CLError,"message"}
//! and {"event":"permission"} when the person changed it.

use std::cell::{Cell, RefCell};

use objc2::{
  define_class, msg_send,
  rc::Retained,
  runtime::{AnyObject, Bool, NSObject, NSObjectProtocol},
  AllocAnyThread, DefinedClass, Encode, Encoding,
};
use objc2_foundation::NSString;

use crate::{
  frameworks::{class, has_usage_text},
  json,
};

const FRAMEWORK: &str = "CoreLocation";
/// kCLLocationAccuracyBest and kCLLocationAccuracyHundredMeters, whose symbols nothing here links.
const BEST: f64 = -1.0;
const HUNDRED_METERS: f64 = 100.0;

#[repr(C)]
#[derive(Clone, Copy)]
struct Coordinate {
  latitude: f64,
  longitude: f64,
}

// SAFETY: CLLocationCoordinate2D is these two doubles.
unsafe impl Encode for Coordinate {
  const ENCODING: Encoding = Encoding::Struct("CLLocationCoordinate2D", &[f64::ENCODING, f64::ENCODING]);
}

/// requestLocation and startUpdatingLocation of one manager end each other, so each has a manager of its own.
struct Manager {
  manager: Retained<AnyObject>,
  /// The manager keeps its delegate weakly.
  _delegate: Retained<Delegate>,
}

thread_local! {
  static ONCE: RefCell<Option<Manager>> = const { RefCell::new(None) };
  static WATCH: RefCell<Option<Manager>> = const { RefCell::new(None) };
  /// A new manager reads notDetermined until its delegate's first call, whatever the person decided long ago.
  static KNOWN: Cell<bool> = const { Cell::new(false) };
  /// The `location.status` (false) and `location.request` (true) calls that wait for it.
  static EARLY: RefCell<Vec<(u64, bool)>> = const { RefCell::new(Vec::new()) };
  /// The `location.request` calls whose prompt is still open.
  static ASKING: RefCell<Vec<u64>> = const { RefCell::new(Vec::new()) };
}

define_class!(
  // SAFETY: NSObject has no subclassing requirements; Delegate has no Drop.
  #[unsafe(super(NSObject))]
  #[name = "AkanNativeLocationDelegate"]
  #[ivars = bool]
  struct Delegate;

  unsafe impl NSObjectProtocol for Delegate {}

  impl Delegate {
    #[unsafe(method(locationManagerDidChangeAuthorization:))]
    fn permission_changed(&self, manager: &AnyObject) {
      // Both managers tell of the same change.
      if *self.ivars() {
        return;
      }
      let changed = KNOWN.replace(true);
      for (id, ask) in EARLY.take() {
        permission(id, ask);
      }
      if status(manager) == 0 {
        return;
      }
      for id in ASKING.take() {
        answer_status(id, manager);
      }
      if changed {
        crate::push_event(r#"{"type":"location","event":"permission"}"#);
      }
    }

    #[unsafe(method(locationManager:didUpdateLocations:))]
    fn moved(&self, _manager: &AnyObject, locations: &AnyObject) {
      let newest: Option<Retained<AnyObject>> = unsafe { msg_send![locations, lastObject] };
      if let Some(position) = newest.and_then(|location| position_json(&location)) {
        crate::push_event(&format!(r#"{{"type":"location","event":"position","watch":{},"position":{position}}}"#, self.ivars()));
      }
    }

    #[unsafe(method(locationManager:didFailWithError:))]
    fn failed(&self, _manager: &AnyObject, error: &AnyObject) {
      crate::push_event(&error_json(*self.ivars(), error));
    }
  }
);

fn error_json(watch: bool, error: &AnyObject) -> String {
  let code: isize = unsafe { msg_send![error, code] };
  let message: Retained<NSString> = unsafe { msg_send![error, localizedDescription] };
  format!(r#"{{"type":"location","event":"error","watch":{watch},"code":{code},"message":{}}}"#, json::quote(&message.to_string()))
}

/// A `Position` of plugins/geolocation/src/index.ts; None for a CLLocation without a valid coordinate.
fn position_json(location: &AnyObject) -> Option<String> {
  let accuracy: f64 = unsafe { msg_send![location, horizontalAccuracy] };
  if accuracy < 0.0 {
    return None;
  }
  let at: Coordinate = unsafe { msg_send![location, coordinate] };
  let vertical: f64 = unsafe { msg_send![location, verticalAccuracy] };
  // Above the ellipsoid, as W3C and Android give it: `altitude` is above the sea.
  let altitude: f64 = unsafe { msg_send![location, ellipsoidalAltitude] };
  let course: f64 = unsafe { msg_send![location, course] };
  let speed: f64 = unsafe { msg_send![location, speed] };
  let taken: Retained<AnyObject> = unsafe { msg_send![location, timestamp] };
  let seconds: f64 = unsafe { msg_send![&*taken, timeIntervalSince1970] };
  let known = |value: f64, valid: bool| if valid && value.is_finite() { value.to_string() } else { "null".into() };
  Some(format!(
    r#"{{"latitude":{},"longitude":{},"accuracy":{accuracy},"altitude":{},"altitudeAccuracy":{},"heading":{},"speed":{},"timestamp":{}}}"#,
    at.latitude,
    at.longitude,
    known(altitude, vertical > 0.0),
    known(vertical, vertical > 0.0),
    known(course, course >= 0.0),
    known(speed, speed >= 0.0),
    (seconds * 1000.0).round() as i64,
  ))
}

/// Made on the main thread, whose run loop brings the delegate's calls. Making one asks nobody.
fn manager(watch: bool) -> Result<Retained<AnyObject>, String> {
  let kept = if watch { &WATCH } else { &ONCE };
  if let Some(manager) = kept.with_borrow(|kept| kept.as_ref().map(|m| m.manager.clone())) {
    return Ok(manager);
  }
  let manager: Retained<AnyObject> = unsafe { msg_send![class(c"CLLocationManager", FRAMEWORK)?, new] };
  let delegate = Delegate::alloc().set_ivars(watch);
  let delegate: Retained<Delegate> = unsafe { msg_send![super(delegate), init] };
  let _: () = unsafe { msg_send![&*manager, setDelegate: &*delegate] };
  kept.set(Some(Manager { manager: manager.clone(), _delegate: delegate }));
  Ok(manager)
}

fn status(manager: &AnyObject) -> i32 {
  unsafe { msg_send![manager, authorizationStatus] }
}

fn answer_status(id: u64, manager: &AnyObject) {
  let status = status(manager);
  let accuracy: isize = unsafe { msg_send![manager, accuracyAuthorization] };
  // Apple warns that this one may hold up the thread that asks.
  std::thread::spawn(move || {
    let enabled = class(c"CLLocationManager", FRAMEWORK).map(|class| -> Bool { unsafe { msg_send![class, locationServicesEnabled] } });
    crate::reply(id, enabled.map(|on| format!(r#"{{"status":{status},"precise":{},"enabled":{}}}"#, accuracy == 0, on.as_bool())));
  });
}

/// Answers `id` with the status, after the prompt when `ask` and nobody decided yet.
fn permission(id: u64, ask: bool) {
  let begun = manager(false).and_then(|manager| {
    if !KNOWN.get() {
      EARLY.with_borrow_mut(|early| early.push((id, ask)));
    } else if ask && status(&manager) == 0 {
      if !has_usage_text("NSLocationUsageDescription") {
        return Err("INTERNAL: Info.plist has no NSLocationUsageDescription".to_string());
      }
      ASKING.with_borrow_mut(|asking| asking.push(id));
      let _: () = unsafe { msg_send![&*manager, requestWhenInUseAuthorization] };
    } else {
      answer_status(id, &manager);
    }
    Ok(())
  });
  if let Err(e) = begun {
    crate::reply(id, Err(e));
  }
}

/// Without the permission macOS would show the prompt from here.
fn allowed(watch: bool) -> Result<Retained<AnyObject>, String> {
  if matches!(status(&*manager(false)?), 3 | 4) {
    manager(watch)
  } else {
    Err("PERMISSION_DENIED: location access was denied".into())
  }
}

fn start(watch: bool, high: bool) -> Result<String, String> {
  let manager = allowed(watch)?;
  let accuracy = if high { BEST } else { HUNDRED_METERS };
  unsafe {
    if !watch {
      // Ends a running requestLocation, which keeps the accuracy it began with.
      let _: () = msg_send![&*manager, stopUpdatingLocation];
    }
    let _: () = msg_send![&*manager, setDesiredAccuracy: accuracy];
    if watch {
      let _: () = msg_send![&*manager, startUpdatingLocation];
    } else {
      let _: () = msg_send![&*manager, requestLocation];
    }
  }
  Ok("null".into())
}

fn stop(watch: bool) -> Result<String, String> {
  let _: () = unsafe { msg_send![&*manager(watch)?, stopUpdatingLocation] };
  Ok("null".into())
}

fn last() -> Result<String, String> {
  let found = |watch: bool| -> Result<Option<String>, String> {
    let location: Option<Retained<AnyObject>> = unsafe { msg_send![&*allowed(watch)?, location] };
    Ok(location.and_then(|location| position_json(&location)))
  };
  Ok(found(true)?.or(found(false)?).unwrap_or_else(|| "null".into()))
}

/// Handles `location.*` ops; false for anything else. The answer goes through `crate::reply`.
pub fn shell_op(id: u64, json_text: &str) -> bool {
  if !json_text.contains("\"location.") {
    return false;
  }
  let Ok(cmd) = json::parse(json_text) else { return false };
  let flag = |name: &str| cmd.get(name).and_then(|v| v.as_bool()).unwrap_or(false);
  let answer = match cmd.get("op").and_then(|v| v.as_str()) {
    Some(op @ ("location.status" | "location.request")) => {
      permission(id, op == "location.request");
      return true;
    }
    Some("location.last") => last(),
    Some("location.start") => start(flag("watch"), flag("high")),
    Some("location.stop") => stop(flag("watch")),
    _ => return false,
  };
  crate::reply(id, answer);
  true
}

#[cfg(test)]
mod tests {
  use objc2::{runtime::AnyClass, sel, ClassType};

  use super::*;

  struct Measured {
    accuracy: f64,
    vertical: f64,
    course: f64,
    speed: f64,
  }

  fn location(m: Measured) -> Retained<AnyObject> {
    let date: Retained<AnyObject> = unsafe { msg_send![AnyClass::get(c"NSDate").unwrap(), dateWithTimeIntervalSince1970: 1_758_000_000.0004_f64] };
    let made: objc2::rc::Allocated<AnyObject> = unsafe { msg_send![class(c"CLLocation", FRAMEWORK).unwrap(), alloc] };
    unsafe {
      msg_send![
        made,
        initWithCoordinate: Coordinate { latitude: 37.5665, longitude: 126.978 },
        altitude: 38.0_f64,
        horizontalAccuracy: m.accuracy,
        verticalAccuracy: m.vertical,
        course: m.course,
        speed: m.speed,
        timestamp: &*date
      ]
    }
  }

  #[test]
  fn a_position_is_what_the_page_is_promised() {
    let moving = position_json(&location(Measured { accuracy: 12.0, vertical: 3.0, course: 90.0, speed: 1.5 })).unwrap();
    let moving = json::parse(&moving).unwrap();
    let number = |key: &str| moving.get(key).and_then(|v| v.as_f64());
    assert_eq!([number("latitude"), number("longitude"), number("accuracy")], [Some(37.5665), Some(126.978), Some(12.0)]);
    assert_eq!([number("altitudeAccuracy"), number("heading"), number("speed")], [Some(3.0), Some(90.0), Some(1.5)]);
    assert_eq!(number("timestamp"), Some(1_758_000_000_000.0));
  }

  #[test]
  fn what_macos_could_not_measure_is_null() {
    let still = position_json(&location(Measured { accuracy: 65.0, vertical: -1.0, course: -1.0, speed: -1.0 })).unwrap();
    let still = json::parse(&still).unwrap();
    for key in ["altitude", "altitudeAccuracy", "heading", "speed"] {
      assert!(matches!(still.get(key), Some(json::V::Null)), "{key}");
    }
    assert!(position_json(&location(Measured { accuracy: -1.0, vertical: 1.0, course: 0.0, speed: 0.0 })).is_none());
  }

  #[test]
  fn an_error_keeps_its_code() {
    let error: Retained<AnyObject> = unsafe {
      let none: Option<&AnyObject> = None;
      msg_send![AnyClass::get(c"NSError").unwrap(), errorWithDomain: &*NSString::from_str("kCLErrorDomain"), code: 1_isize, userInfo: none]
    };
    let event = json::parse(&error_json(true, &error)).unwrap();
    assert_eq!(event.get("code").and_then(|v| v.as_f64()), Some(1.0));
    assert_eq!(event.get("watch").and_then(|v| v.as_bool()), Some(true));
  }

  /// A test has no permission, so nothing here asks the person or reads a position.
  #[test]
  fn without_a_permission_nothing_starts() {
    for refused in [start(false, true), start(true, false), last()] {
      assert_eq!(refused.unwrap_err(), "PERMISSION_DENIED: location access was denied");
    }
    assert_eq!(stop(true).unwrap(), "null");
  }

  /// Its calls wait until then: a status read at once would say that nobody was ever asked.
  #[test]
  fn a_new_manager_tells_its_status_by_itself() {
    permission(1, false);
    assert_eq!(EARLY.with_borrow(|early| early.clone()), [(1, false)]);
    for _ in 0..100 {
      if KNOWN.get() {
        break;
      }
      let soon = objc2_foundation::NSDate::dateWithTimeIntervalSinceNow(0.05);
      objc2_foundation::NSRunLoop::currentRunLoop().runUntilDate(&soon);
    }
    assert!(KNOWN.get());
    assert!(EARLY.take().is_empty());
  }

  #[test]
  fn without_the_usage_text_nobody_is_asked() {
    if status(&manager(false).unwrap()) == 0 {
      KNOWN.set(true);
      permission(1, true);
      assert!(ASKING.take().is_empty());
    }
  }

  /// The calls a test must not make, and the ones macOS makes.
  #[test]
  fn the_calls_have_the_types_of_the_framework() {
    let manager = class(c"CLLocationManager", FRAMEWORK).unwrap();
    for call in [sel!(requestWhenInUseAuthorization), sel!(requestLocation), sel!(startUpdatingLocation)] {
      manager.verify_sel::<(), ()>(call).unwrap();
    }
    manager.verify_sel::<(f64,), ()>(sel!(setDesiredAccuracy:)).unwrap();
    manager.verify_sel::<(), i32>(sel!(authorizationStatus)).unwrap();
    manager.verify_sel::<(), isize>(sel!(accuracyAuthorization)).unwrap();
    let delegate = Delegate::class();
    delegate.verify_sel::<(&AnyObject,), ()>(sel!(locationManagerDidChangeAuthorization:)).unwrap();
    for call in [sel!(locationManager:didUpdateLocations:), sel!(locationManager:didFailWithError:)] {
      delegate.verify_sel::<(&AnyObject, &AnyObject), ()>(call).unwrap();
    }
  }
}
