fn main() {
    println!("cargo:rerun-if-changed=icons/trayTemplate@2x.png");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        let src = "src/plugins/dynamic/capture/mac.m";
        println!("cargo:rerun-if-changed={src}");
        cc::Build::new()
            .file(src)
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .compile("beam_capture");
        println!("cargo:rustc-link-arg=-Wl,-weak_framework,ScreenCaptureKit");
        for framework in ["CoreMedia", "CoreVideo", "CoreGraphics"] {
            println!("cargo:rustc-link-lib=framework={framework}");
        }
    }
    tauri_build::build();
}
