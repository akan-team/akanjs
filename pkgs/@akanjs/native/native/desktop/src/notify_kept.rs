//! What a system that shows the reminders of a closed app is given (notify_schedule.rs `Keeper`): which deliveries it
//! keeps a copy of, what changes in its list, and when it dropped one.

use crate::notify_schedule::{coming, Item, Zone};

/// The running app shows a notification itself and takes its copy back first, so the copy comes this much later (ms).
pub const LATER: f64 = 2_000.0;
/// How many coming deliveries of a series are kept: no system repeats them by itself.
const OF_A_SERIES: usize = 32;
/// Windows takes 4096 of an app.
const MOST: usize = 4_000;
/// Windows shows a scheduled toast at most this late (its "delivery window") and drops it after that.
const WINDOW: f64 = 300_000.0;

/// A delivery the system keeps: the notification's id and when the system shows it.
#[derive(Clone, Debug, PartialEq)]
pub struct Copy {
  pub id: String,
  pub at: f64,
}

impl Copy {
  pub fn is_of(&self, id: &str, due: f64) -> bool {
    self.id == id && (self.at - due - LATER).abs() < 1_000.0
  }
}

/// The deliveries (item, due) the system is to keep: the coming ones of every pending notification, the first ones first
/// where there are too many.
pub fn wanted(pending: &[Item], now: f64, zone: Zone) -> Vec<(&Item, f64)> {
  let mut wanted: Vec<(&Item, f64)> = pending.iter().filter(|item| item.due > now).flat_map(|item| coming(item, OF_A_SERIES, zone).into_iter().map(move |due| (item, due))).collect();
  wanted.sort_by(|(_, a), (_, b)| a.total_cmp(b));
  wanted.truncate(MOST);
  wanted
}

/// What makes the `held` copies the `wanted` deliveries: which of `held` to remove and which of `wanted` to add. A copy of
/// a `renewed` id says something old, whenever it comes.
pub fn change(held: &[Copy], wanted: &[(&Item, f64)], renewed: &[String]) -> (Vec<usize>, Vec<usize>) {
  let mut remove: Vec<usize> = (0..held.len()).collect();
  let mut add = Vec::new();
  for (index, (item, due)) in wanted.iter().enumerate() {
    match remove.iter().position(|&copy| held[copy].is_of(&item.id, *due)).filter(|_| !renewed.contains(&item.id)) {
      Some(kept) => {
        remove.swap_remove(kept);
      }
      None => add.push(index),
    }
  }
  remove.sort_unstable();
  (remove, add)
}

/// What came of the deliveries given to the system.
pub struct Given<T, E> {
  pub held: Vec<T>,
  /// The ids it refused, and why.
  pub refused: Vec<(String, E)>,
}

/// Gives the system the deliveries `add` of `wanted`. A notification it refuses, for a text over its limit, is one the
/// others do without: only its own later deliveries are not tried.
pub fn give<T, E>(wanted: &[(&Item, f64)], add: &[usize], mut schedule: impl FnMut(&Item, f64) -> Result<T, E>) -> Given<T, E> {
  let mut given = Given { held: Vec::new(), refused: Vec::new() };
  for &index in add {
    let (item, due) = wanted[index];
    if given.refused.iter().any(|(id, _)| *id == item.id) {
      continue;
    }
    match schedule(item, due) {
      Ok(held) => given.held.push(held),
      Err(e) => given.refused.push((item.id.clone(), e)),
    }
  }
  given
}

/// Whether Windows gave a delivery up: the person signed in, or the computer woke up, only after its window. It says so
/// nowhere, and a toast the person closed is gone the same way.
pub fn dropped(due: f64, signed_in: Option<f64>, slept: Option<(f64, f64)>) -> bool {
  let given_up = due + LATER + WINDOW;
  signed_in.is_some_and(|at| at > given_up) || slept.is_some_and(|(from, until)| from <= due + LATER && until > given_up)
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::json;
  use crate::notify_schedule::items;

  const MINUTE: f64 = 60_000.0;
  const UTC: Zone = Zone { clock_of: |ms| ms, at_clock: |ms| ms };

  fn pending(items_json: &str) -> Vec<Item> {
    items(&json::parse(&format!(r#"{{"items":[{items_json}]}}"#)).unwrap()).unwrap()
  }

  fn copies(wanted: &[(&Item, f64)]) -> Vec<Copy> {
    wanted.iter().map(|(item, due)| Copy { id: item.id.clone(), at: due + LATER }).collect()
  }

  #[test]
  fn a_reminder_is_kept_once_and_a_series_for_its_next_deliveries() {
    let pending = pending(r#"{"id":1,"title":"T","at":90000},{"id":2,"title":"T","at":60000,"every":"minute"},{"id":3,"title":"T","at":1000}"#);
    let wanted = wanted(&pending, 1_000.0, UTC);
    assert_eq!(wanted.len(), 1 + OF_A_SERIES);
    assert_eq!(wanted[..3].iter().map(|(item, due)| (item.id.as_str(), *due)).collect::<Vec<_>>(), [("2", MINUTE), ("1", 1.5 * MINUTE), ("2", 2.0 * MINUTE)]);
    assert_eq!(wanted.last().map(|(_, due)| *due), Some(OF_A_SERIES as f64 * MINUTE));
  }

  #[test]
  fn the_first_ones_are_kept_where_there_are_too_many() {
    let many: Vec<String> = (0..200).map(|id| format!(r#"{{"id":{id},"title":"T","at":{},"every":"hour"}}"#, 1_000 + id)).collect();
    let pending = pending(&many.join(","));
    let wanted = wanted(&pending, 0.0, UTC);
    assert_eq!(wanted.len(), MOST);
    assert!(wanted[..200].iter().all(|(_, due)| *due < 2_000.0));
  }

  #[test]
  fn only_what_changed_is_removed_and_added() {
    let before = pending(r#"{"id":1,"title":"T","at":90000},{"id":2,"title":"T","at":95000},{"id":3,"title":"T","at":99000}"#);
    let held = copies(&wanted(&before, 0.0, UTC));
    assert_eq!(change(&held, &wanted(&before, 0.0, UTC), &[]), (vec![], vec![]));
    // 1 is cancelled, 2 moves, 3 says something else at the same time, 4 is new.
    let after = pending(r#"{"id":2,"title":"T","at":120000},{"id":3,"title":"New","at":99000},{"id":4,"title":"T","at":130000}"#);
    let wanted = wanted(&after, 0.0, UTC);
    let (remove, add) = change(&held, &wanted, &["3".into(), "4".into()]);
    assert_eq!(remove, [0, 1, 2]);
    assert_eq!(add.iter().map(|&i| wanted[i].0.id.as_str()).collect::<Vec<_>>(), ["3", "2", "4"]);
  }

  #[test]
  fn a_series_that_moved_on_adds_one_delivery() {
    let mut pending = pending(r#"{"id":2,"title":"T","at":60000,"every":"minute"}"#);
    let mut held = copies(&wanted(&pending, 0.0, UTC));
    held.remove(0); // taken back when it was due
    pending[0].due = 2.0 * MINUTE;
    let wanted = wanted(&pending, MINUTE, UTC);
    assert_eq!(change(&held, &wanted, &[]), (vec![], vec![OF_A_SERIES - 1]));
  }

  #[test]
  fn a_notification_the_system_refuses_costs_no_other() {
    let pending = pending(r#"{"id":1,"title":"Too long","at":60000,"every":"minute"},{"id":2,"title":"T","at":90000},{"id":3,"title":"T","at":120000,"every":"hour"}"#);
    let wanted = wanted(&pending, 0.0, UTC);
    let (_, add) = change(&[], &wanted, &[]);
    let mut asked = 0;
    let given = give(&wanted, &add, |item, due| {
      asked += 1;
      if item.title == "T" { Ok((item.id.clone(), due)) } else { Err("too long") }
    });
    assert_eq!((given.held.len(), asked), (1 + OF_A_SERIES, 2 + OF_A_SERIES));
    assert_eq!(given.held[..2], [("2".into(), 1.5 * MINUTE), ("3".into(), 2.0 * MINUTE)]);
    assert_eq!(given.refused, [("1".into(), "too long")]);
  }

  #[test]
  fn a_delivery_nobody_was_there_for_was_dropped() {
    let due = 100.0 * MINUTE;
    assert!(!dropped(due, Some(0.0), None));
    assert!(!dropped(due, None, None));
    // Signed in a minute after it: Windows still shows it. Ten minutes after it: no longer.
    assert!(!dropped(due, Some(101.0 * MINUTE), None));
    assert!(dropped(due, Some(110.0 * MINUTE), None));
    assert!(dropped(due, Some(0.0), Some((90.0 * MINUTE, 110.0 * MINUTE))));
    assert!(!dropped(due, Some(0.0), Some((90.0 * MINUTE, 101.0 * MINUTE))));
    assert!(!dropped(due, Some(0.0), Some((101.0 * MINUTE, 300.0 * MINUTE))));
  }
}
