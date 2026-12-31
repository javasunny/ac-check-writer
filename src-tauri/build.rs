use std::env;
use std::path::PathBuf;
use std::process::Command;

fn main() {
    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=src/macos_print.m");
        let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR not set"));
        let obj_path = out_dir.join("macos_print.o");
        let lib_path = out_dir.join("libmacos_print.a");

        let arch = match env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
            Ok("aarch64") => "arm64",
            _ => "x86_64",
        };
        let clang_status = Command::new("clang")
            .args([
                "-c",
                "-fobjc-arc",
                "-O2",
                "-arch",
                arch,
                "-mmacosx-version-min=10.13",
                "src/macos_print.m",
                "-o",
                obj_path.to_str().expect("Invalid object path"),
            ])
            .status()
            .expect("Failed to invoke clang to compile src/macos_print.m");
        if !clang_status.success() {
            panic!("clang failed compiling src/macos_print.m with status {clang_status}");
        }

        let ar_status = Command::new("ar")
            .args([
                "rcs",
                lib_path.to_str().expect("Invalid archive path"),
                obj_path.to_str().expect("Invalid object path"),
            ])
            .status()
            .expect("Failed to invoke ar to archive libmacos_print.a");
        if !ar_status.success() {
            panic!("ar failed creating libmacos_print.a with status {ar_status}");
        }

        println!("cargo:rustc-link-search=native={}", out_dir.display());
        println!("cargo:rustc-link-lib=static=macos_print");
        println!("cargo:rustc-link-lib=framework=AppKit");
        println!("cargo:rustc-link-lib=framework=PDFKit");
        println!("cargo:rustc-link-lib=framework=Foundation");
    }

    tauri_build::build()
}
