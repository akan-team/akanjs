//! Where the shell panicked, for the start after it: the process aborts, and Windows and Linux keep no report of that.
//! packages/desktop/src/ends.ts names the file and reads it. The panic's message stays out: it may quote what a person typed.

use std::path::PathBuf;

/// Writes the place of a panic to `file`, then hands on to the hook that prints it.
pub fn install(file: PathBuf) {
  let print = std::panic::take_hook();
  std::panic::set_hook(Box::new(move |info| {
    if let Some(at) = info.location() {
      let _ = std::fs::write(&file, format!("{}:{}:{}", place(at.file()), at.line(), at.column()));
    }
    print(info);
  }));
}

/// A crate's own path: Cargo's home, which names whoever built the shell, is left out.
fn place(file: &str) -> String {
  let file = file.replace('\\', "/");
  match file.split_once("/registry/src/").and_then(|(_, rest)| rest.split_once('/')) {
    Some((_, inside)) => inside.to_string(),
    None => file,
  }
}

#[cfg(test)]
mod tests {
  #[test]
  fn a_place_names_the_crate_and_not_who_built_it() {
    assert_eq!(super::place("src/lib.rs"), "src/lib.rs");
    assert_eq!(super::place("/Users/someone/.cargo/registry/src/index.crates.io-6f17/tao-0.37.1/src/window.rs"), "tao-0.37.1/src/window.rs");
    assert_eq!(super::place(r"C:\Users\someone\.cargo\registry\src\index.crates.io-6f17\wry-0.57.0\src\lib.rs"), "wry-0.57.0/src/lib.rs");
  }

  #[test]
  fn a_panic_leaves_its_place_and_not_its_message() {
    let file = std::env::temp_dir().join(format!("akan-native-panic-{}", std::process::id()));
    super::install(file.clone());
    let _ = std::panic::catch_unwind(|| panic!("card 4111"));
    let _ = std::panic::take_hook();
    let told = std::fs::read_to_string(&file).unwrap();
    let _ = std::fs::remove_file(&file);
    assert!(told.contains("panic_file.rs:"), "{told}");
    assert!(!told.contains("4111"), "{told}");
  }
}
