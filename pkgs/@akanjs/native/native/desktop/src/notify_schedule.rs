//! Local notifications on Windows and Linux: the schedule behind the notify.* ops of
//! win/notify.rs and linux/notify.rs, which only show, list and remove what is on screen.
//! A freedesktop notification server keeps no schedule at all, and Windows' ScheduledToastNotification
//! cannot repeat every minute, hour, day or week and reports no click to an unpackaged app
//! without a COM activator (win/notify.rs). So the shell keeps the schedule itself: a thread
//! shows each notification when it is due, for as long as the app runs, like the web plugin's
//! timers (plugins/local-notifications/src/timers.ts).
//!
//! The pending ones are kept in the plugin's file (`store`, in the app data folder) and come back
//! at the next launch (notify.restore), as the OS keeps them on macOS. Nothing is shown while the
//! app is not running: a one-shot that came due meanwhile is shown at the next launch, late, and a
//! series goes on with its next occurrence (missed ones are skipped, as while the machine sleeps).
//!
//! Same arguments and answers as notify.rs on macOS:
//!   items    [{id, title, body, at, every?, data?}]  (at: epoch ms, data: JSON text)
//!   requests {id, title, body, data, at, every, next, date, ours}
//! A repeating series keeps its phase: a minute or an hour is `at` plus n intervals, a day or a week
//! comes at the same local time (09:00 stays 09:00 across DST and in another time zone), as the
//! calendar triggers on macOS and iOS (src/schedule.ts `Series` in the plugin holds the same rule).

use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex, OnceLock};
use std::time::Duration;

use crate::json::{self, V};

/// Longest wait between checks: the thread sleeps on a monotonic clock, while due times are
/// wall-clock (a suspended machine, a changed clock or another time zone is noticed within this).
const MAX_WAIT: Duration = Duration::from_secs(10);

const HOUR: f64 = 3_600_000.0;

#[derive(Clone, Copy, PartialEq)]
pub enum Every {
  Minute,
  Hour,
  Day,
  Week,
}

impl Every {
  fn parse(s: &str) -> Option<Self> {
    match s {
      "minute" => Some(Every::Minute),
      "hour" => Some(Every::Hour),
      "day" => Some(Every::Day),
      "week" => Some(Every::Week),
      _ => None,
    }
  }

  fn name(self) -> &'static str {
    match self {
      Every::Minute => "minute",
      Every::Hour => "hour",
      Every::Day => "day",
      Every::Week => "week",
    }
  }

  /// Nominal length in ms (a local day or week is an hour longer or shorter across DST).
  fn step(self) -> f64 {
    match self {
      Every::Minute => 60_000.0,
      Every::Hour => HOUR,
      Every::Day => 86_400_000.0,
      Every::Week => 604_800_000.0,
    }
  }

  /// Whether it comes at a local time, and not after a fixed length.
  fn by_calendar(self) -> bool {
    matches!(self, Every::Day | Every::Week)
  }
}

#[derive(Clone)]
pub struct Item {
  /// The plugin's 32-bit id as text (the request identifier on macOS).
  pub id: String,
  pub title: String,
  pub body: String,
  /// JSON text, handed back unchanged.
  pub data: Option<String>,
  /// First delivery, epoch ms; the phase of a repeating series.
  pub at: f64,
  pub every: Option<Every>,
  /// The coming delivery.
  pub due: f64,
  /// How many intervals after `at` that is.
  count: u32,
  /// Day and week: the local time at `at` (Zone::clock_of). The computer may be in another zone at the
  /// next delivery, where the same local time is another instant.
  clock: Option<f64>,
}

impl Item {
  /// The request as the plugin reads it (`date`: when it was shown). `next` is the coming
  /// delivery of a series; the plugin reports `next ?? at`.
  pub fn json(&self, date: Option<f64>) -> String {
    format!(
      r#"{{"id":{},"title":{},"body":{},"data":{},"at":{},"every":{},"next":{},"date":{},"ours":true}}"#,
      json::quote(&self.id),
      json::quote(&self.title),
      json::quote(&self.body),
      self.data.as_deref().map_or_else(|| "null".into(), json::quote),
      num(self.at),
      self.every.map_or_else(|| "null".into(), |e| json::quote(e.name())),
      if self.every.is_some() { num(self.due) } else { "null".into() },
      date.map_or_else(|| "null".into(), num),
    )
  }
}

impl Item {
  /// The stored form: item()'s fields, plus where the series is.
  fn saved(&self) -> String {
    format!(
      r#"{{"id":{},"title":{},"body":{},"data":{},"at":{},"every":{},"due":{},"count":{},"clock":{}}}"#,
      self.id,
      json::quote(&self.title),
      json::quote(&self.body),
      self.data.as_deref().map_or_else(|| "null".into(), json::quote),
      num(self.at),
      self.every.map_or_else(|| "null".into(), |e| json::quote(e.name())),
      num(self.due),
      self.count,
      self.clock.map_or_else(|| "null".into(), num),
    )
  }
}

fn num(v: f64) -> String {
  if v.is_finite() {
    format!("{}", v.round())
  } else {
    "null".into()
  }
}

pub fn now_ms() -> f64 {
  std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_secs_f64() * 1000.0)
}

/// notify.add's items, checked like notify.rs `request`.
pub fn items(cmd: &V) -> Result<Vec<Item>, String> {
  let Some(V::Arr(items)) = cmd.get("items") else { return Err("items is required".into()) };
  items.iter().map(item).collect()
}

fn item(v: &V) -> Result<Item, String> {
  let id = v.get("id").and_then(|v| v.as_f64()).filter(|n| n.fract() == 0.0 && n.abs() <= 2_147_483_648.0).ok_or("id must be an integer")?;
  let title = v.get("title").and_then(|v| v.as_str()).ok_or("title must be a string")?;
  let body = v.get("body").and_then(|v| v.as_str()).unwrap_or("");
  let at = v.get("at").and_then(|v| v.as_f64()).filter(|n| n.is_finite()).ok_or("at must be epoch ms")?;
  let every = match v.get("every").and_then(|v| v.as_str()) {
    Some(e) => Some(Every::parse(e).ok_or("every must be minute, hour, day or week")?),
    None => None,
  };
  let data = v.get("data").and_then(|v| v.as_str()).map(str::to_string);
  Ok(Item { id: format!("{}", id as i64), title: title.into(), body: body.into(), data, at, every, due: at, count: 0, clock: None })
}

/// notify.removePending's and notify.removeDelivered's ids.
pub fn ids(cmd: &V) -> Result<Vec<String>, String> {
  match cmd.get("ids") {
    Some(V::Arr(items)) => items.iter().map(|v| v.as_str().map(str::to_string).ok_or_else(|| "ids must be strings".to_string())).collect(),
    _ => Err("ids is required".into()),
  }
}

/// The time zone the computer is in at the moment of the call.
#[derive(Clone, Copy)]
pub struct Zone {
  /// What the clock and calendar show at an instant (epoch ms), as that reading in UTC.
  pub clock_of: fn(f64) -> f64,
  /// The instant at which they show that reading.
  pub at_clock: fn(f64) -> f64,
}

/// What an OS module gives the schedule.
pub struct Host {
  /// Shows one notification, on the schedule's thread or on the thread of a notify.add.
  pub show: fn(&Item) -> Result<(), String>,
  pub zone: Zone,
}

static HOST: OnceLock<Host> = OnceLock::new();
static PENDING: Mutex<Vec<Item>> = Mutex::new(Vec::new());
static WAKE: Condvar = Condvar::new();
/// The plugin's file of pending notifications, from the first op that names it.
static STORE: OnceLock<PathBuf> = OnceLock::new();

/// Writes the pending notifications (with the lock held, so writes never interleave).
fn save(pending: &[Item]) {
  let Some(path) = STORE.get() else { return };
  let text = format!("[{}]", pending.iter().map(Item::saved).collect::<Vec<_>>().join(","));
  let tmp = path.with_extension("tmp");
  let written = path.parent().map_or(Ok(()), std::fs::create_dir_all).and_then(|_| std::fs::write(&tmp, text)).and_then(|_| std::fs::rename(&tmp, path));
  if let Err(e) = written {
    log!("cannot save the pending notifications to {}: {e}", path.display());
  }
}

/// Takes the pending notifications of the last run back from `path`, once.
fn restore(path: &Path) {
  if STORE.set(path.to_path_buf()).is_err() {
    return;
  }
  let Ok(text) = std::fs::read_to_string(path) else { return };
  let saved = match json::parse(&text) {
    Ok(V::Arr(saved)) => saved,
    _ => return log!("{} is not a list of notifications; starting without it", path.display()),
  };
  let now = now_ms();
  let mut pending = PENDING.lock().unwrap();
  for v in &saved {
    let Ok(mut item) = item(v) else { continue };
    if pending.iter().any(|p| p.id == item.id) {
      continue; // scheduled again in this run already
    }
    item.count = v.get("count").and_then(|c| c.as_f64()).map_or(0, |c| c.clamp(0.0, u32::MAX as f64) as u32);
    item.due = v.get("due").and_then(|d| d.as_f64()).filter(|d| d.is_finite()).unwrap_or(item.at);
    if let (Some(every), Some(host)) = (item.every, HOST.get()) {
      item.clock = v.get("clock").and_then(|c| c.as_f64()).filter(|c| c.is_finite()).or_else(|| clock_for(every, item.at, host.zone));
      if item.due <= now {
        advance(&mut item, every, now, host.zone);
      }
    }
    pending.push(item);
  }
  save(&pending);
  WAKE.notify_one();
}

/// Sets the host and starts the thread, once.
pub fn start(host: Host) {
  if HOST.set(host).is_ok() {
    std::thread::Builder::new().name("akan-native notifications".into()).spawn(run).expect("cannot start the notification thread");
  }
}

/// The shared notify.* ops: add, pending, removePending, restore. None: another op. Every op may
/// carry `store`, the file of pending notifications; the first one that does restores from it.
pub fn op(op: &str, cmd: &V) -> Option<Result<String, String>> {
  if !op.starts_with("notify.") {
    return None;
  }
  if let Some(store) = cmd.get("store").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
    restore(Path::new(store));
  }
  Some(match op {
    "notify.add" => items(cmd).and_then(add).map(|_| "null".into()),
    "notify.pending" => Ok(format!("[{}]", PENDING.lock().unwrap().iter().map(|i| i.json(None)).collect::<Vec<_>>().join(","))),
    "notify.removePending" => ids(cmd).map(|ids| {
      let mut pending = PENDING.lock().unwrap();
      pending.retain(|i| !ids.contains(&i.id));
      save(&pending);
      "null".into()
    }),
    "notify.restore" => Ok("null".into()),
    _ => return None,
  })
}

/// Adds notifications; an id again replaces the earlier one. The ones due now are shown before
/// this returns, so their errors reach the caller.
fn add(items: Vec<Item>) -> Result<(), String> {
  let host = HOST.get().ok_or("the notification schedule is not running")?;
  let now = now_ms();
  let mut due = Vec::new();
  {
    let mut pending = PENDING.lock().unwrap();
    for mut item in items {
      item.clock = item.every.and_then(|every| clock_for(every, item.at, host.zone));
      pending.retain(|p| p.id != item.id);
      if item.every.is_none() && item.at <= now {
        due.push(item);
      } else {
        pending.push(item);
      }
    }
    save(&pending);
  }
  WAKE.notify_one();
  due.iter().try_for_each(|item| (host.show)(item))
}

fn run() {
  let host = HOST.get().expect("started without a host");
  let mut pending = PENDING.lock().unwrap();
  loop {
    let now = now_ms();
    let mut due = Vec::new();
    let mut moved = false;
    pending.retain_mut(|item| {
      if item.due > now {
        moved |= item.every.is_some_and(|every| follow(item, every, now, host.zone));
        return true;
      }
      due.push(item.clone());
      match item.every {
        Some(every) => {
          advance(item, every, now, host.zone);
          true
        }
        None => false,
      }
    });
    if !due.is_empty() {
      save(&pending);
      drop(pending);
      for item in &due {
        if let Err(e) = (host.show)(item) {
          log!("showing notification {} failed: {e}", item.id);
        }
      }
      pending = PENDING.lock().unwrap();
      continue;
    }
    if moved {
      save(&pending);
    }
    let next = pending.iter().map(|i| i.due).fold(f64::INFINITY, f64::min);
    pending = if next.is_finite() {
      let wait = Duration::from_millis((next - now).clamp(1.0, MAX_WAIT.as_millis() as f64) as u64);
      WAKE.wait_timeout(pending, wait).unwrap().0
    } else {
      WAKE.wait(pending).unwrap()
    };
  }
}

/// The clock a day or week series that starts at `at` keeps.
fn clock_for(every: Every, at: f64, zone: Zone) -> Option<f64> {
  every.by_calendar().then(|| (zone.clock_of)(at))
}

/// On to the first occurrence after `now`: repeats missed while the machine slept are skipped,
/// not shown all at once (timers.ts does the same).
fn advance(item: &mut Item, every: Every, now: f64, zone: Zone) {
  // The night the clocks go back shows one reading twice, an hour apart: past both, a day's reminder comes once.
  let after = if item.clock.is_some() { now.max(item.due + 2.0 * HOUR) } else { now };
  set_first_after(item, every, after, zone);
}

/// A series that is not due yet goes to its next local time when the computer's zone or clock has changed. Whether it did.
fn follow(item: &mut Item, every: Every, now: f64, zone: Zone) -> bool {
  let in_place = item.clock.is_none_or(|clock| ((zone.clock_of)(item.due) - clock).rem_euclid(every.step()) == 0.0);
  if in_place && item.due - now <= every.step() + HOUR {
    return false;
  }
  let before = item.due;
  set_first_after(item, every, now, zone);
  item.due != before
}

fn set_first_after(item: &mut Item, every: Every, after: f64, zone: Zone) {
  let step = every.step();
  let count = if let Some(clock) = item.clock {
    let mut n = (((zone.clock_of)(after) - clock) / step).floor();
    while (zone.at_clock)(clock + n * step) <= after {
      n += 1.0;
    }
    item.due = (zone.at_clock)(clock + n * step);
    n
  } else {
    let n = ((after - item.at) / step).floor() + 1.0;
    item.due = item.at + n * step;
    n
  };
  item.count = count.clamp(0.0, u32::MAX as f64) as u32;
}

#[cfg(test)]
mod tests {
  use super::*;

  fn plus<const H: i64>(ms: f64) -> f64 {
    ms + H as f64 * HOUR
  }

  const UTC: Zone = Zone { clock_of: plus::<0>, at_clock: plus::<0> };
  const SEOUL: Zone = Zone { clock_of: plus::<9>, at_clock: plus::<-9> };
  const LOS_ANGELES: Zone = Zone { clock_of: plus::<-7>, at_clock: plus::<7> };
  /// 2026-06-01T00:00:00Z: nine in the morning in Seoul.
  const NINE: f64 = 1_780_272_000_000.0;
  const DAY: f64 = 24.0 * HOUR;

  fn daily(at: f64, zone: Zone) -> Item {
    let mut item = item(&json::parse(&format!(r#"{{"id":7,"title":"T","at":{at},"every":"day"}}"#)).unwrap()).unwrap();
    item.clock = clock_for(Every::Day, at, zone);
    item
  }

  fn series(every: &str) -> Item {
    item(&json::parse(&format!(r#"{{"id":7,"title":"T","at":1000000,"every":"{every}","data":"{{}}"}}"#)).unwrap()).unwrap()
  }

  #[test]
  fn parses_like_notify_rs() {
    let i = item(&json::parse(r#"{"id":-5,"title":"T","body":"b","at":1700000000000}"#).unwrap()).unwrap();
    assert_eq!((i.id.as_str(), i.body.as_str(), i.due), ("-5", "b", 1.7e12));
    assert!(item(&json::parse(r#"{"id":1.5,"title":"T","at":1}"#).unwrap()).is_err());
    assert!(item(&json::parse(r#"{"id":1,"title":"T","at":1,"every":"year"}"#).unwrap()).is_err());
    assert_eq!(
      series("week").json(None),
      r#"{"id":"7","title":"T","body":"","data":"{}","at":1000000,"every":"week","next":1000000,"date":null,"ours":true}"#
    );
  }

  #[test]
  fn repeats_keep_their_phase_and_skip_missed_ones() {
    let mut i = series("minute");
    advance(&mut i, Every::Minute, 1_000_000.0, UTC);
    assert_eq!(i.due, 1_060_000.0);
    // Slept for an hour and a half: the next one, not 90 at once.
    advance(&mut i, Every::Minute, 1_000_000.0 + 5_400_000.0 + 1.0, UTC);
    assert_eq!(i.due, 1_000_000.0 + 5_460_000.0);
    let mut d = daily(NINE, SEOUL);
    advance(&mut d, Every::Day, NINE + 3.5 * DAY, SEOUL);
    assert_eq!((d.due, d.count), (NINE + 4.0 * DAY, 4));
  }

  #[test]
  fn a_day_keeps_its_local_time_in_another_zone() {
    let mut d = daily(NINE, SEOUL);
    advance(&mut d, Every::Day, NINE, SEOUL);
    assert_eq!(d.due, NINE + DAY);
    assert!(!follow(&mut d, Every::Day, NINE + 2.0 * HOUR, SEOUL));
    // On to Los Angeles, where nine in the morning is 16 hours later.
    assert!(follow(&mut d, Every::Day, NINE + 12.0 * HOUR, LOS_ANGELES));
    assert_eq!(d.due, NINE + 16.0 * HOUR);
    advance(&mut d, Every::Day, NINE + 16.0 * HOUR + 40.0, LOS_ANGELES);
    assert_eq!(d.due, NINE + 16.0 * HOUR + DAY);
    // And home again.
    assert!(follow(&mut d, Every::Day, NINE + 20.0 * HOUR, SEOUL));
    assert_eq!(d.due, NINE + DAY);
    // A clock set back by ten days brings it back too.
    assert!(follow(&mut d, Every::Day, NINE - 10.0 * DAY + HOUR, SEOUL));
    assert_eq!(d.due, NINE - 9.0 * DAY);
    // Minutes and hours are fixed lengths.
    let mut h = series("hour");
    assert!(!follow(&mut h, Every::Hour, 0.0, LOS_ANGELES));
  }

  #[test]
  fn a_time_the_autumn_change_repeats_comes_once() {
    /// 2026-11-01T06:00:00Z: New York goes from UTC-4 to UTC-5.
    const BACK: f64 = 1_793_512_800_000.0;
    const NEW_YORK: Zone = Zone {
      clock_of: |ms| ms - if ms < BACK { 4.0 } else { 5.0 } * HOUR,
      at_clock: |clock| if clock + 4.0 * HOUR < BACK { clock + 4.0 * HOUR } else { clock + 5.0 * HOUR },
    };
    // 01:30, half an hour before the change, and again half an hour after it.
    let mut d = daily(BACK - 0.5 * HOUR, NEW_YORK);
    advance(&mut d, Every::Day, BACK - 0.5 * HOUR, NEW_YORK);
    assert_eq!(d.due, BACK + 0.5 * HOUR + DAY);
    assert!(!follow(&mut d, Every::Day, BACK - 0.25 * HOUR, NEW_YORK));
  }

  #[test]
  fn the_stored_form_reads_back() {
    let mut i = series("hour");
    i.body = "줄 \"하나\"\n둘".into();
    advance(&mut i, Every::Hour, 1_000_000.0 + 7_200_000.0, UTC);
    let v = json::parse(&i.saved()).unwrap();
    let back = item(&v).unwrap();
    assert_eq!((back.id.as_str(), back.title.as_str(), back.body.as_str(), back.data.as_deref(), back.at), ("7", "T", i.body.as_str(), Some("{}"), 1_000_000.0));
    assert!(back.every == Some(Every::Hour));
    assert_eq!((v.get("due").and_then(|d| d.as_f64()), v.get("count").and_then(|c| c.as_f64())), (Some(i.due), Some(i.count as f64)));
    let once = item(&json::parse(r#"{"id":-3,"title":"x","at":5}"#).unwrap()).unwrap();
    assert_eq!(once.saved(), r#"{"id":-3,"title":"x","body":"","data":null,"at":5,"every":null,"due":5,"count":0,"clock":null}"#);
    let day = daily(NINE, SEOUL);
    assert_eq!(json::parse(&day.saved()).unwrap().get("clock").and_then(|c| c.as_f64()), Some(NINE + 9.0 * HOUR));
  }
}
