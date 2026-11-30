//! The links a launch was opened with on macOS, for a second instance that hands them to the running one and exits.
//! LaunchServices delivers a link as an open-URL event once the event loop runs, never as an argument, and a second
//! instance exits before akan_native_run (single-instance's gate phase), so it runs a windowless loop of its own here.

use std::sync::OnceLock;
use std::time::Duration;

static URLS: OnceLock<String> = OnceLock::new();

/// A JSON array of the links, collected once: a process builds a single event loop, so a later call answers the same.
pub fn collect(timeout: Duration) -> &'static str {
  URLS.get_or_init(|| {
    let urls = run(timeout);
    let list: Vec<String> = urls.iter().map(|u| crate::json::quote(u)).collect();
    format!("[{}]", list.join(","))
  })
}

#[cfg(target_os = "macos")]
fn run(timeout: Duration) -> Vec<String> {
  use std::time::Instant;
  use tao::{
    event::{Event, StartCause},
    event_loop::{ControlFlow, EventLoopBuilder},
    platform::{
      macos::{ActivationPolicy, EventLoopExtMacOS},
      run_return::EventLoopExtRunReturn,
    },
  };
  let mut event_loop = EventLoopBuilder::new().build();
  //? No Dock icon and no activation: the instance shows nothing before it leaves.
  event_loop.set_activation_policy(ActivationPolicy::Prohibited);
  event_loop.set_activate_ignoring_other_apps(false);
  let deadline = Instant::now() + timeout;
  let mut urls = Vec::new();
  event_loop.run_return(|event, _, control_flow| {
    *control_flow = ControlFlow::WaitUntil(deadline);
    match event {
      Event::Opened { urls: opened } => {
        urls.extend(opened.iter().map(|u| u.to_string()));
        *control_flow = ControlFlow::Exit;
      }
      Event::NewEvents(StartCause::ResumeTimeReached { .. }) => *control_flow = ControlFlow::Exit,
      _ => {}
    }
  });
  urls
}

#[cfg(not(target_os = "macos"))]
fn run(_timeout: Duration) -> Vec<String> {
  Vec::new()
}
