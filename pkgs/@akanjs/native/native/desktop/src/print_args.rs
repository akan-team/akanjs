//! What printing shares on every desktop OS (print.rs on macOS, win/print.rs, linux/print.rs): the arguments of
//! `print.send` and `print.pdf` and the answer of `print.printers`, so the print plugin keeps one desktop.ts.

use crate::json::{self, V};

#[cfg(not(target_os = "linux"))]
pub const MM_PER_INCH: f64 = 25.4;

/// Millimetres; the margin is the same on all four sides.
#[derive(Debug, PartialEq)]
pub struct Paper {
  pub width: f64,
  pub height: f64,
  pub margin: f64,
}

pub struct Job {
  /// None: the system's default printer.
  pub printer: Option<String>,
  /// None: that printer's paper with the system's margins.
  pub paper: Option<Paper>,
  pub copies: i32,
}

impl Job {
  pub fn parse(cmd: &V) -> Result<Job, String> {
    let printer = cmd.get("printer").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(str::to_string);
    let paper = match cmd.get("paper") {
      None | Some(V::Null) => None,
      Some(paper) => {
        let mm = |key: &str| paper.get(key).and_then(|v| v.as_f64()).filter(|v| v.is_finite() && *v >= 0.0);
        let (Some(width), Some(height), Some(margin)) = (mm("width"), mm("height"), mm("margin")) else {
          return Err("paper must have a width, a height and a margin in millimetres".into());
        };
        if width - 2.0 * margin <= 0.0 || height - 2.0 * margin <= 0.0 {
          return Err("the margins leave no room on the paper".into());
        }
        Some(Paper { width, height, margin })
      }
    };
    let copies = cmd.get("copies").and_then(|v| v.as_f64()).unwrap_or(1.0).clamp(1.0, 999.0) as i32;
    Ok(Job { printer, paper, copies })
  }
}

/// (name, is the default) of every printer.
pub fn printers_answer(printers: &[(String, bool)]) -> String {
  let list: Vec<String> = printers.iter().map(|(name, default)| format!(r#"{{"name":{},"isDefault":{default}}}"#, json::quote(name))).collect();
  format!(r#"{{"printers":[{}]}}"#, list.join(","))
}

pub fn no_printer(name: Option<&str>) -> String {
  match name {
    Some(name) => format!("NOT_FOUND: there is no printer called {name:?}"),
    None => "NOT_FOUND: this computer has no default printer".into(),
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn job(text: &str) -> Result<Job, String> {
    Job::parse(&json::parse(text).unwrap())
  }

  #[test]
  fn a_job_reads_its_paper_and_falls_back_to_the_printers_own() {
    let given = job(r#"{"op":"print.send","printer":"Counter","copies":2,"paper":{"width":80,"height":200,"margin":3}}"#).unwrap();
    assert_eq!((given.printer.as_deref(), given.copies), (Some("Counter"), 2));
    assert_eq!(given.paper, Some(Paper { width: 80.0, height: 200.0, margin: 3.0 }));
    let bare = job(r#"{"op":"print.send","paper":null}"#).unwrap();
    assert!(bare.printer.is_none() && bare.paper.is_none() && bare.copies == 1);
  }

  #[test]
  fn paper_without_room_is_refused() {
    assert!(job(r#"{"paper":{"width":80,"height":200,"margin":40}}"#).is_err());
    assert!(job(r#"{"paper":{"width":80,"margin":0}}"#).is_err());
    assert!(job(r#"{"paper":{"width":"80","height":200,"margin":0}}"#).is_err());
  }

  #[test]
  fn a_printers_name_is_quoted() {
    assert_eq!(printers_answer(&[("Front \"desk\"".into(), true), ("B".into(), false)]), r#"{"printers":[{"name":"Front \"desk\"","isDefault":true},{"name":"B","isDefault":false}]}"#);
    assert_eq!(printers_answer(&[]), r#"{"printers":[]}"#);
  }
}
