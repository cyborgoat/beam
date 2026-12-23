use super::*;

type Selection = Result<Option<String>, String>;

#[tauri::command]
#[specta::specta]
pub async fn plugin_pick_color(window: WebviewWindow) -> Result<Option<String>, String> {
    if window.label() != "main" || !window.is_visible().unwrap_or(false) {
        return Err("Open the launcher to sample a color.".into());
    }
    let app = window.app_handle().clone();
    let guard = crate::acquire_dialog_guard(&app).ok_or("Another picker is open.")?;
    // Hide only the native surface. Preserve the worker, lock preference and focus state.
    window.hide().map_err(crate::error_message)?;
    let picked = sample(&app).await;
    // The webview needs focus before the plugin can copy the selected value.
    let (ready, focused) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let _ = window.show();
        crate::focus_launcher(&window);
        drop(guard);
        let _ = ready.send(());
    })
    .map_err(crate::error_message)?;
    focused.await.map_err(crate::error_message)?;
    picked
}

#[cfg(target_os = "macos")]
async fn sample(app: &AppHandle) -> Selection {
    use objc2_app_kit::{NSColor, NSColorSampler, NSColorSpace};
    let (sender, receiver) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let sender = std::cell::RefCell::new(Some(sender));
        let handler = block2::RcBlock::new(move |raw: *mut NSColor| {
            let Some(sender) = sender.take() else { return };
            // AppKit owns this nullable color for the duration of the selection callback.
            let result = unsafe { raw.as_ref() }
                .map(|color| {
                    let rgb = color
                        .colorUsingColorSpace(&NSColorSpace::sRGBColorSpace())
                        .ok_or_else(|| "Cannot convert this pixel to sRGB.".to_owned())?;
                    let channel = |n: f64| (n.clamp(0., 1.) * 255.).round() as u8;
                    Ok(format!(
                        "#{:02X}{:02X}{:02X}",
                        channel(rgb.redComponent()),
                        channel(rgb.greenComponent()),
                        channel(rgb.blueComponent())
                    ))
                })
                .transpose();
            let _ = sender.send(result);
        });
        unsafe {
            NSColorSampler::new().showSamplerWithSelectionHandler(&handler);
        }
    })
    .map_err(crate::error_message)?;
    receiver.await.map_err(crate::error_message)?
}

#[cfg(target_os = "windows")]
async fn sample(_: &AppHandle) -> Selection {
    tauri::async_runtime::spawn_blocking(windows_picker::pick)
        .await
        .map_err(crate::error_message)?
}

#[cfg(any(target_os = "windows", test))]
#[path = "picker_geometry.rs"]
mod picker_geometry;

#[cfg(target_os = "windows")]
#[path = "windows_picker.rs"]
mod windows_picker;

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
async fn sample(_: &AppHandle) -> Selection {
    Err("Screen sampling is unavailable on this system.".into())
}
