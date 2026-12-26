//! The reminders Windows shows while the app is closed: a ScheduledToastNotification for every coming delivery
//! (notify_schedule.rs `Keeper`). The app takes each one back as it shows the notification itself.

use windows::core::{Interface, HSTRING, PWSTR};
use windows::Data::Xml::Dom::XmlDocument;
use windows::Foundation::{DateTime, IReference, PropertyValue};
use windows::Win32::System::Power::{CallNtPowerInformation, LastSleepTime, LastWakeTime, POWER_INFORMATION_LEVEL};
use windows::Win32::System::RemoteDesktop::{WTSFreeMemory, WTSQuerySessionInformationW, WTSSessionInfo, WTSINFOW, WTS_CURRENT_SESSION};
use windows::Win32::System::SystemInformation::GetTickCount64;
use windows::UI::Notifications::{ScheduledToastNotification, ToastNotification, ToastNotificationManager, ToastNotifier};

use super::notify::{content, failed, history, registered, App, GROUP};
use crate::json;
use crate::notify_kept::{self, Copy, LATER};
use crate::notify_schedule::{now_ms, Item, Keeper};

pub const KEEPER: Keeper = Keeper { keep, take, dropped };

/// 100 ns units since 1601, as FILETIME and DateTime count; the Unix epoch is this far in.
const EPOCH: i64 = 116_444_736_000_000_000;

pub fn ticks(ms: f64) -> i64 {
  ms.round() as i64 * 10_000 + EPOCH
}

pub fn epoch_ms(ticks: i64) -> f64 {
  (ticks - EPOCH) as f64 / 10_000.0
}

type Held = Vec<(ScheduledToastNotification, Copy)>;

fn held(notifier: &ToastNotifier) -> windows::core::Result<Held> {
  let list = notifier.GetScheduledToastNotifications()?;
  let mut held = Vec::new();
  for index in 0..list.Size()? {
    let toast = list.GetAt(index)?;
    if toast.Group()? == GROUP {
      let copy = Copy { id: toast.Tag()?.to_string(), at: epoch_ms(toast.DeliveryTime()?.UniversalTime) };
      held.push((toast, copy));
    }
  }
  Ok(held)
}

fn scheduled(item: &Item, due: f64) -> windows::core::Result<(ScheduledToastNotification, Copy)> {
  let at = due + LATER;
  let mut shown = item.clone();
  shown.due = due;
  let toast = ScheduledToastNotification::CreateScheduledToastNotification(&content(item, &shown.json(Some(at)))?, DateTime { UniversalTime: ticks(at) })?;
  toast.SetTag(&HSTRING::from(item.id.as_str()))?;
  toast.SetGroup(&HSTRING::from(GROUP))?;
  Ok((toast, Copy { id: item.id.clone(), at }))
}

/// Windows schedules nothing for an app without a package until it has shown a toast: one nobody sees, as Microsoft's
/// toolkit does it (PreRegisterIdentityLessApp).
fn introduce(app: &App, notifier: &ToastNotifier) -> windows::core::Result<()> {
  let Some(id) = &app.id else { return Ok(()) };
  if notifier.Setting().is_ok() {
    return Ok(());
  }
  let doc = XmlDocument::new()?;
  doc.LoadXml(&HSTRING::from(r#"<toast><visual><binding template="ToastGeneric"><text>Notifications</text></binding></visual></toast>"#))?;
  let toast = ToastNotification::CreateToastNotification(&doc)?;
  let (tag, group) = (HSTRING::from("akan-native.first"), HSTRING::from(GROUP));
  toast.SetTag(&tag)?;
  toast.SetGroup(&group)?;
  toast.SetSuppressPopup(true)?;
  let soon = DateTime { UniversalTime: ticks(now_ms() + 15_000.0) };
  toast.SetExpirationTime(&PropertyValue::CreateDateTime(soon)?.cast::<IReference<DateTime>>()?)?;
  notifier.Show(&toast)?;
  ToastNotificationManager::History()?.RemoveGroupedTagWithId(&tag, &group, id)
}

fn keep(wanted: &[(&Item, f64)], renewed: &[String]) -> Vec<Copy> {
  let change = || -> Result<Vec<Copy>, String> {
    let app = registered()?;
    let notifier = app.notifier().map_err(failed("CreateToastNotifier"))?;
    if !wanted.is_empty() {
      introduce(&app, &notifier).map_err(failed("showing the first toast"))?;
    }
    let mut held = match held(&notifier) {
      Err(_) if wanted.is_empty() => return Ok(Vec::new()), // Windows does not know the app yet
      held => held.map_err(failed("reading the scheduled toasts"))?,
    };
    let (remove, add) = notify_kept::change(&held.iter().map(|(_, copy)| copy.clone()).collect::<Vec<_>>(), wanted, renewed);
    for index in remove.into_iter().rev() {
      // One that Windows shows at this moment is gone already.
      let _ = notifier.RemoveFromSchedule(&held.swap_remove(index).0);
    }
    let given = notify_kept::give(wanted, &add, |item, due| scheduled(item, due).and_then(|(toast, copy)| notifier.AddToSchedule(&toast).map(|()| (toast, copy))));
    held.extend(given.held);
    let refused = given.refused.len();
    if let Some((id, e)) = given.refused.into_iter().next() {
      let more = if refused > 1 { format!(" and {} more", refused - 1) } else { String::new() };
      log!("{}: Windows will not show notification {id}{more} while the app is closed", failed("scheduling a toast")(e));
    }
    Ok(held.into_iter().map(|(_, copy)| copy).collect())
  };
  change().unwrap_or_else(|e| {
    log!("{e}: reminders come only while the app runs");
    Vec::new()
  })
}

fn take(item: &Item) -> bool {
  let find = || -> windows::core::Result<bool> {
    let Ok(app) = registered() else { return Ok(false) };
    let notifier = app.notifier()?;
    match held(&notifier)?.into_iter().find(|(_, copy)| copy.is_of(&item.id, item.due)) {
      Some((toast, _)) => notifier.RemoveFromSchedule(&toast).map(|()| true),
      None => Ok(false),
    }
  };
  find().unwrap_or_else(|e| {
    log!("{}: the app shows notification {}", failed("taking a scheduled toast back")(e), item.id);
    true
  })
}

fn dropped(item: &Item) -> bool {
  let is_shown = |launch: &str| json::parse(launch).is_ok_and(|v| v.get("date").and_then(|d| d.as_f64()).is_some_and(|date| date >= item.due));
  let in_action_center = registered().and_then(|app| history(&app)).is_ok_and(|toasts| toasts.iter().any(|(tag, launch)| *tag == item.id && is_shown(launch)));
  !in_action_center && notify_kept::dropped(item.due, signed_in(), slept())
}

/// When the person signed in to this session.
fn signed_in() -> Option<f64> {
  let (mut info, mut size) = (PWSTR::null(), 0u32);
  unsafe { WTSQuerySessionInformationW(None, WTS_CURRENT_SESSION, WTSSessionInfo, &mut info, &mut size) }.ok()?;
  let logon = if size as usize >= size_of::<WTSINFOW>() { unsafe { info.0.cast::<WTSINFOW>().read_unaligned() }.LogonTime } else { 0 };
  unsafe { WTSFreeMemory(info.0.cast()) };
  (logon > 0).then(|| epoch_ms(logon))
}

/// The computer's last sleep.
fn slept() -> Option<(f64, f64)> {
  // Both are 100 ns units on the clock of GetTickCount64, which counts the time asleep too.
  let read = |level: POWER_INFORMATION_LEVEL| {
    let mut time = 0u64;
    let status = unsafe { CallNtPowerInformation(level, None, 0, Some((&raw mut time).cast()), size_of::<u64>() as u32) };
    (status.is_ok() && time > 0).then_some(time)
  };
  let started = now_ms() - unsafe { GetTickCount64() } as f64;
  let at = |time: u64| started + time as f64 / 10_000.0;
  Some((at(read(LastSleepTime)?), at(read(LastWakeTime)?)))
}
