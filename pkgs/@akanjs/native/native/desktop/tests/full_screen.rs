//! libtest runs tests off the main thread, where tao and AppKit make no window, so this one is its own `main`. It takes
//! the whole screen for about six seconds, so it runs only with `AKAN_TEST_FULL_SCREEN=1`.
#![allow(dead_code, unused_imports)]

#[path = "../src/json.rs"]
mod json;
#[path = "../src/overlay.rs"]
mod overlay;

#[cfg(target_os = "macos")]
#[path = "../src/full_screen.rs"]
mod full_screen;

#[cfg(not(target_os = "macos"))]
fn main() {}

#[cfg(target_os = "macos")]
fn main() {
  use std::time::{Duration, Instant};

  use objc2_app_kit::NSWindowStyleMask;
  use tao::{
    event::Event,
    event_loop::{ControlFlow, EventLoop},
    platform::run_return::EventLoopExtRunReturn,
    window::{Fullscreen, Window, WindowBuilder},
  };

  if std::env::var_os("AKAN_TEST_FULL_SCREEN").is_none() {
    return println!("skipped: it takes the whole screen, so it asks for AKAN_TEST_FULL_SCREEN=1");
  }

  /// Whether the window is on screen, and whether it is full screen (AppKit says no as soon as it begins to leave).
  fn stands(window: &Window) -> (bool, bool) {
    let window = overlay::mac::ns_window(window).expect("an NSWindow");
    (window.isVisible(), window.styleMask().contains(NSWindowStyleMask::FullScreen))
  }

  type Step = (&'static str, u64, fn(&Window));
  let steps: [Step; 7] = [
    ("enter", 1_500, |window| window.set_fullscreen(Some(Fullscreen::Borderless(None)))),
    ("hide", 0, |window| full_screen::set_visible(window, false)),
    ("hide again", 1_500, |window| full_screen::set_visible(window, false)),
    ("show", 300, |window| full_screen::set_visible(window, true)),
    ("enter again", 1_500, |window| window.set_fullscreen(Some(Fullscreen::Borderless(None)))),
    ("hide", 200, |window| full_screen::set_visible(window, false)),
    ("show on the way", 1_500, |window| full_screen::set_visible(window, true)),
  ];
  let mut event_loop = EventLoop::new();
  let window = WindowBuilder::new().with_title("akan-native full screen test").build(&event_loop).expect("a window");
  let mut seen = Vec::new();
  let mut at = 0;
  let mut next = Instant::now() + Duration::from_millis(500);
  event_loop.run_return(|event, _, flow| {
    if seen.len() == steps.len() {
      return;
    }
    *flow = ControlFlow::WaitUntil(next);
    if !matches!(event, Event::MainEventsCleared) || Instant::now() < next {
      return;
    }
    if at > 0 {
      seen.push((steps[at - 1].0, stands(&window)));
    }
    let Some((_, wait, act)) = steps.get(at) else {
      *flow = ControlFlow::Exit;
      return;
    };
    act(&window);
    at += 1;
    next = Instant::now() + Duration::from_millis(*wait);
    *flow = ControlFlow::WaitUntil(next);
  });
  let (shown, full) = (true, true);
  assert_eq!(
    seen,
    [
      ("enter", (shown, full)),
      ("hide", (shown, !full)),
      ("hide again", (!shown, !full)),
      ("show", (shown, !full)),
      ("enter again", (shown, full)),
      ("hide", (shown, !full)),
      ("show on the way", (shown, !full)),
    ]
  );
  println!("a hidden full-screen window leaves its space first, and one shown meanwhile stays");
}
