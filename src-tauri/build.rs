fn main() {
    println!("cargo:rerun-if-changed=icons/trayTemplate.png");
    println!("cargo:rerun-if-changed=icons/trayTemplate@2x.png");
    tauri_build::build();
}
