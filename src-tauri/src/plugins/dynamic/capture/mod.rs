//! Screen pixels and export paths never enter the plugin RPC channel.
use super::*;
use crate::error_message;
use image::ImageEncoder;
use serde_json::{json, Value};
use std::sync::{
    atomic::{AtomicU8, Ordering as Order},
    Arc,
};
#[cfg(target_os = "macos")]
#[path = "mac.rs"]
mod platform;
#[cfg(target_os = "windows")]
#[path = "windows.rs"]
mod platform;

pub(super) const ACTIONS: [&str; 4] = ["display", "area", "gif-display", "gif-area"];

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Mapping {
    preference: String,
    values: HashMap<String, String>,
}
#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Settings {
    actions: Vec<String>,
    quality: Option<Mapping>,
    finish: Option<Mapping>,
    duration: Option<String>,
    cursor: Option<String>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            actions: ACTIONS.map(str::to_owned).to_vec(),
            quality: None,
            finish: None,
            duration: None,
            cursor: None,
        }
    }
}
impl Settings {
    pub(super) fn validate(&self, manifest: &PluginManifest) -> Result<(), String> {
        let field = |key: &str| manifest.preferences.iter().find(|p| p.key == key);
        let select = |mapping: &Option<Mapping>, choices: [&str; 3]| {
            mapping.as_ref().is_none_or(|m| {
                field(&m.preference).is_some_and(|p| {
                    p.field_type == "select"
                        && p.options.len() == m.values.len()
                        && p.options.iter().all(|o| {
                            m.values
                                .get(o)
                                .is_some_and(|v| choices.contains(&v.as_str()))
                        })
                })
            })
        };
        let valid_duration = self.duration.as_ref().is_none_or(|key| {
            field(key).is_some_and(|p| p.field_type == "number" &&
                matches!((p.min,p.max), (Some(min),Some(max)) if min>=5 && max<=60 && min<=max))
        });
        let valid_cursor = self
            .cursor
            .as_ref()
            .is_none_or(|key| field(key).is_some_and(|p| p.field_type == "toggle"));
        if !manifest.commands.iter().any(|c| c.capture.is_some())
            || self.actions.is_empty()
            || self.actions.iter().collect::<HashSet<_>>().len() != self.actions.len()
            || !self.actions.iter().all(|a| ACTIONS.contains(&a.as_str()))
            || !select(&self.quality, ["small", "balanced", "high"])
            || !select(&self.finish, ["preview", "copy", "save"])
            || !valid_duration
            || !valid_cursor
        {
            return Err("Invalid capture settings or preference binding.".into());
        }
        Ok(())
    }

    fn resolve<'a>(&self, mode: &str, get: impl Fn(&str) -> &'a str) -> Value {
        let choice = |m: &Option<Mapping>, fallback: &str| {
            m.as_ref()
                .and_then(|m| m.values.get(get(&m.preference)))
                .cloned()
                .unwrap_or_else(|| fallback.into())
        };
        let duration = self
            .duration
            .as_ref()
            .and_then(|k| get(k).parse::<u32>().ok())
            .unwrap_or(30)
            .clamp(5, 60);
        json!({"mode":mode,"actions":self.actions,"duration":duration,
            "cursor":self.cursor.as_ref().is_none_or(|k|get(k)!="false"),
            "quality":choice(&self.quality,"balanced"),"finish":choice(&self.finish,"preview")})
    }
}

#[derive(Clone, Copy, Serialize, Debug)]
struct Display {
    id: u32,
    w: u32,
    h: u32,
    x: i32,
    y: i32,
    active: bool,
}
#[derive(Clone, Copy, Deserialize)]
struct Region {
    x: u32,
    y: u32,
    w: u32,
    h: u32,
}
#[derive(Deserialize)]
struct Options {
    display: u32,
    region: Region,
    gif: bool,
    quality: String,
    duration: u32,
    cursor: bool,
}
struct Output {
    bytes: Vec<u8>,
    w: u32,
    h: u32,
    gif: bool,
}
struct Session {
    plugin: String,
    revision: u32,
    info: Value,
    stop: Arc<AtomicU8>,
    result: Option<Result<Arc<Output>, String>>,
    busy: bool,
}
static SESSION: Mutex<Option<Session>> = Mutex::new(None);
static PASTE: Mutex<Option<(i64, tempfile::TempPath)>> = Mutex::new(None);
pub fn close() {
    if let Some(session) = SESSION.lock().unwrap().take() {
        session.stop.store(2, Order::Release);
    }
}
pub fn cleanup() {
    close();
    PASTE.lock().unwrap().take();
}
pub fn preview(label: &str) -> tauri::http::Response<Vec<u8>> {
    let res = tauri::http::Response::builder().header("Cache-Control", "no-store");
    if label == "capture" {
        if let Some(Ok(out)) = SESSION
            .lock()
            .unwrap()
            .as_ref()
            .and_then(|s| s.result.as_ref())
        {
            return res
                .header(
                    "Content-Type",
                    if out.gif { "image/gif" } else { "image/png" },
                )
                .body(out.bytes.clone())
                .unwrap();
        }
    }
    res.status(404).body(vec![]).unwrap()
}

#[tauri::command]
#[specta::specta]
pub async fn capture_open(
    window: WebviewWindow,
    plugin: String,
    command: String,
    revision: u32,
) -> Result<(), String> {
    if window.label() != "main" || !window.is_visible().unwrap_or(false) {
        return Err("Open capture from the launcher.".into());
    }
    let app = window.app_handle();
    require_plugin_permission(
        &app.state::<Registry>(),
        &plugin,
        revision,
        PluginPermission::ScreenCapture,
    )?;
    // Only normalized settings cross into the native surface. No worker is loaded.
    let (info, title) = {
        let registry = app.state::<Registry>();
        let config = registry.config.read().unwrap();
        let owner = config
            .enabled_plugin(&plugin)
            .filter(|p| p.fingerprint == revision)
            .ok_or("Plugin changed.")?;
        let cmd = owner
            .enabled_command(&command, &config)
            .ok_or("Command unavailable.")?;
        let mode = cmd.capture.as_deref().ok_or("Invalid capture command.")?;
        let settings = owner.manifest.capture_settings.clone().unwrap_or_default();
        (
            settings.resolve(mode, |key| config.options.get(&plugin, key)),
            cmd.name.clone(),
        )
    };
    if let Some(w) = app.get_webview_window("capture") {
        let _ = w.show();
        let _ = w.set_focus();
        return Ok(());
    }
    {
        let mut guard = SESSION.lock().unwrap();
        if guard.is_some() {
            return Err("Capture is already active.".into());
        }
        *guard = Some(Session {
            plugin,
            revision,
            info,
            stop: Arc::new(AtomicU8::new(0)),
            result: None,
            busy: false,
        });
    }
    let built = tauri::WebviewWindowBuilder::new(app, "capture", tauri::WebviewUrl::default())
        .title(title)
        .inner_size(464., 84.)
        .transparent(true)
        .decorations(false)
        .resizable(false)
        .visible(false)
        .shadow(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .disable_drag_drop_handler()
        .build();
    if let Err(err) = built {
        close();
        return Err(error_message(err));
    }
    crate::hide_launcher(app);
    Ok(())
}

fn result() -> Result<Arc<Output>, String> {
    SESSION
        .lock()
        .unwrap()
        .as_ref()
        .and_then(|s| s.result.clone())
        .ok_or("No capture available.")?
}
#[tauri::command]
#[specta::specta]
pub async fn capture_save(window: WebviewWindow) -> Result<bool, String> {
    if window.label() != "capture" {
        return Err("Unavailable".into());
    }
    let out = result()?;
    let ext = if out.gif { "gif" } else { "png" };
    let name = format!(
        "Capture {}.{ext}",
        chrono::Local::now().format("%Y-%m-%d %H.%M.%S")
    );
    let picker = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_file_name(name)
        .add_filter(ext, &[ext]);
    tauri::async_runtime::spawn_blocking(move || {
        let Some(file) = picker.blocking_save_file() else {
            return Ok(false);
        };
        let path = file.into_path().map_err(error_message)?;
        if !path
            .extension()
            .is_some_and(|s| s.eq_ignore_ascii_case(ext))
        {
            return Err(format!("Choose a .{ext} filename."));
        }
        let temp = tempfile::NamedTempFile::new_in(path.parent().ok_or("Invalid destination.")?)
            .map_err(error_message)?;
        fs::write(temp.path(), &out.bytes).map_err(error_message)?;
        temp.persist(path).map_err(error_message)?;
        Ok(true)
    })
    .await
    .map_err(error_message)?
}

fn copy(window: &WebviewWindow, out: &Output) -> Result<(), String> {
    let file = if out.gif {
        let path = tempfile::Builder::new()
            .prefix("Beam-")
            .suffix(".gif")
            .tempfile()
            .map_err(error_message)?
            .into_temp_path();
        fs::write(&path, &out.bytes).map_err(error_message)?;
        Some(path)
    } else {
        None
    };
    let token = platform::copy(window, &out.bytes, file.as_deref())?;
    *PASTE.lock().unwrap() = file.map(|f| (token, f));
    if out.gif {
        thread::spawn(move || loop {
            thread::sleep(Duration::from_millis(800));
            let mut paste = PASTE.lock().unwrap();
            if !paste.as_ref().is_some_and(|p| p.0 == token) {
                break;
            }
            if platform::sequence() != token {
                paste.take();
                break;
            }
        });
    }
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub fn capture_control(
    window: WebviewWindow,
    op: String,
    request: String,
) -> Result<String, String> {
    if window.label() != "capture" {
        return Err("Unavailable".into());
    }
    if op == "close" {
        return window
            .destroy()
            .map(|_| String::new())
            .map_err(error_message);
    }
    if op == "fallback" {
        window.center().map_err(error_message)?;
        window.show().map_err(error_message)?;
        return Ok(String::new());
    }
    if op == "copy" {
        copy(&window, &*result()?)?;
        return Ok(String::new());
    }
    let mut guard = SESSION.lock().unwrap();
    let s = guard.as_mut().ok_or("Session ended.")?;
    match op.as_str() {
        "stop" => {
            s.stop.store(1, Order::Release);
            return Ok(String::new());
        }
        "status" => {
            return match &s.result {
                None => Ok("null".into()),
                Some(Err(e)) => Err(e.clone()),
                Some(Ok(out)) => Ok(
                    json!({"w":out.w,"h":out.h,"size":out.bytes.len(),"gif":out.gif}).to_string(),
                ),
            }
        }
        "info" => {
            s.info["displays"] = json!(platform::displays());
            return Ok(s.info.to_string());
        }
        _ => {}
    }
    let o: Options = serde_json::from_str(&request).map_err(error_message)?;
    let d = platform::displays()
        .into_iter()
        .find(|d| d.id == o.display)
        .ok_or("Display disconnected.")?;
    let placement = match op.as_str() {
        "area" => Some(0),
        "countdown" => Some(1),
        "panel" => Some(2),
        "bar" => Some(3),
        "options" => Some(4),
        _ => None,
    };
    if let Some(mode) = placement {
        platform::place(&window, &d, mode)?;
        window.show().map_err(error_message)?;
        window.set_focus().map_err(error_message)?;
        return Ok(String::new());
    }
    if op != "start" || s.busy {
        return Err("Invalid capture request.".into());
    }
    require_plugin_permission(
        &window.state::<Registry>(),
        &s.plugin,
        s.revision,
        PluginPermission::ScreenCapture,
    )?;
    validate(d, o.region)?;
    let exclude = if o.gif {
        platform::place(&window, &d, 1)?
    } else {
        window.hide().map_err(error_message)?;
        0
    };
    s.busy = true;
    s.result = None;
    s.stop.store(0, Order::Release);
    let stop = s.stop.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let hidden = !o.gif;
        let result = record(d, o, exclude, &stop).map(Arc::new);
        {
            let mut guard = SESSION.lock().unwrap();
            let Some(session) = guard.as_mut().filter(|s| Arc::ptr_eq(&stop, &s.stop)) else {
                return;
            };
            session.result = Some(result);
            session.busy = false;
        }
        // Hidden webviews can suspend timers. Wake the preview after taking the still.
        if hidden {
            let _ = window.show();
        }
    });
    Ok(String::new())
}

fn validate(d: Display, r: Region) -> Result<(), String> {
    if r.w == 0
        || r.h == 0
        || r.w > d.w
        || r.h > d.h
        || r.x > d.w - r.w
        || r.y > d.h - r.h
        || u64::from(r.w) * u64::from(r.h) > 50_000_000
    {
        return Err("Select an area within one display (up to 50 megapixels).".into());
    }
    Ok(())
}
fn record(d: Display, o: Options, exclude: u32, stop: &AtomicU8) -> Result<Output, String> {
    thread::sleep(Duration::from_millis(150));
    if stop.load(Order::Acquire) == 2 {
        return Err("Capture cancelled.".into());
    }
    let (edge, fps) = match o.quality.as_str() {
        "small" => (640, 8),
        "high" => (1600, 15),
        _ => (1280, 10),
    };
    let mut source = platform::Source::new(&d, exclude, if o.gif { fps } else { 1 }, o.cursor)?;
    encode(o, edge, fps, stop, |region, pixels| {
        source.frame(region, pixels)
    })
}

// DXGI can signal a pointer update without presenting any desktop pixels.
// Keep a cursor-free BGRA image because the overlay and encoder both mutate dst.
#[cfg(any(target_os = "windows", test))]
fn desktop_frame(
    last_present_time: i64,
    cached: &mut Vec<u8>,
    dst: &mut [u8],
    read: impl FnOnce(&mut [u8]) -> Result<(), String>,
) -> Result<bool, String> {
    if last_present_time != 0 {
        cached.resize(dst.len(), 0);
        read(cached)?;
    } else if cached.is_empty() {
        return Ok(false);
    }
    dst.copy_from_slice(cached);
    Ok(true)
}

fn encode(
    o: Options,
    edge: u32,
    fps: u32,
    stop: &AtomicU8,
    mut read: impl FnMut(&Region, &mut [u8]) -> Result<bool, String>,
) -> Result<Output, String> {
    let r = o.region;
    let scale = if o.gif {
        (edge as f64 / r.w.max(r.h) as f64).min(1.)
    } else {
        1.
    };
    let w = (r.w as f64 * scale).round().max(1.) as u32;
    let h = (r.h as f64 * scale).round().max(1.) as u32;
    let mut pixels = vec![0; r.w as usize * r.h as usize * 4];
    let mut bytes = Vec::new();
    let start = Instant::now();
    let mut last = None;
    let mut frame: Option<gif::Frame<'static>> = None;
    let duration = Duration::from_secs(o.duration.clamp(5, 60).into());
    let step = Duration::from_secs_f64(1. / fps as f64);
    let mut encoder = None;
    let mut output = Vec::new();
    loop {
        if stop.load(Order::Acquire) == 2 {
            return Err("Capture cancelled.".into());
        }
        let tick = Instant::now();
        if last.is_some() && (stop.load(Order::Acquire) != 0 || start.elapsed() >= duration) {
            break;
        }
        if !read(&r, &mut pixels)? {
            if start.elapsed() > Duration::from_secs(6) {
                return Err("No image received from display.".into());
            }
            thread::sleep(Duration::from_millis(16));
            continue;
        }
        for p in pixels.chunks_exact_mut(4) {
            p.swap(0, 2);
            p[3] = 255;
        }
        if !o.gif {
            image::codecs::png::PngEncoder::new(&mut bytes)
                .write_image(&pixels, w, h, image::ExtendedColorType::Rgba8)
                .map_err(error_message)?;
            return Ok(Output {
                bytes,
                w,
                h,
                gif: false,
            });
        }
        if encoder.is_none() {
            let mut enc =
                gif::Encoder::new(Vec::new(), w as u16, h as u16, &[]).map_err(error_message)?;
            enc.set_repeat(gif::Repeat::Infinite)
                .map_err(error_message)?;
            encoder = Some(enc);
        }
        let enc = encoder.as_mut().unwrap();
        if let (Some(mut f), Some(previous)) = (frame.take(), last) {
            f.delay = delay(tick.duration_since(previous));
            enc.write_frame(&f).map_err(error_message)?;
            if enc.get_ref().len() > 128 * 1024 * 1024 {
                return Err("GIF exceeds 128 MB. Try a smaller region or lower quality.".into());
            }
        }
        let full = image::RgbaImage::from_raw(r.w, r.h, pixels).unwrap();
        let mut down = image::imageops::resize(&full, w, h, image::imageops::FilterType::Nearest);
        pixels = full.into_raw();
        frame = Some(gif::Frame::from_rgba_speed(
            w as u16, h as u16, &mut down, 30,
        ));
        last = Some(tick);
        thread::sleep(step.saturating_sub(tick.elapsed()));
    }
    if let (Some(mut enc), Some(mut f), Some(previous)) = (encoder, frame, last) {
        f.delay = delay(previous.elapsed());
        enc.write_frame(&f).map_err(error_message)?;
        output = enc.into_inner().map_err(error_message)?;
        if output.len() > 128 * 1024 * 1024 {
            return Err("GIF exceeds 128 MB. Try a smaller region or lower quality.".into());
        }
    }
    Ok(Output {
        bytes: output,
        w,
        h,
        gif: true,
    })
}
fn delay(elapsed: Duration) -> u16 {
    (elapsed.as_secs_f64() * 100.).round().clamp(1., 65535.) as u16
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn manifest_binds_only_declared_settings() {
        let dir = tempfile::tempdir().unwrap();
        super::super::tests::write_sample_plugin(dir.path(), "fixture", "Sample", "dist/index.js");
        let path = dir.path().join("manifest.json");
        let mut manifest: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        manifest["permissions"] = json!(["screen:capture"]);
        manifest["commands"] =
            json!([{"id":"choose","name":"Choose","acceptsArgument":false,"capture":"bar"}]);
        manifest["preferences"] = json!([
            {"key":"out","group":"A","label":"Result","type":"select","options":["Dupliquer","Voir"]},
            {"key":"seconds","group":"A","label":"Time","type":"number","min":5,"max":35}
        ]);
        manifest["captureSettings"] = json!({"actions":["gif-area"], "duration":"seconds",
          "finish":{"preference":"out","values":{"Dupliquer":"copy","Voir":"preview"}}});
        fs::write(&path, manifest.to_string()).unwrap();
        let plugin = load_plugin_dir(dir.path(), PluginSource::User).unwrap();
        let settings = plugin.manifest.capture_settings.unwrap();
        let info = settings.resolve("bar", |key| match key {
            "out" => "Dupliquer",
            "seconds" => "17",
            _ => panic!("unexpected key"),
        });
        assert_eq!(
            info,
            json!({"mode":"bar","actions":["gif-area"],"duration":17,"cursor":true,"quality":"balanced","finish":"copy"})
        );
        manifest["captureSettings"]["duration"] = json!("out");
        fs::write(&path, manifest.to_string()).unwrap();
        assert!(load_plugin_dir(dir.path(), PluginSource::User).is_err());
    }

    fn options(gif: bool) -> Options {
        Options {
            display: 1,
            region: Region {
                x: 2,
                y: 1,
                w: 4,
                h: 2,
            },
            gif,
            duration: 5,
            cursor: false,
            quality: "small".into(),
        }
    }
    #[test]
    fn pointer_updates_wait_for_and_preserve_desktop_pixels() {
        let mut cached = Vec::new();
        let mut dst = [0; 4];
        let no_texture = |_: &mut [u8]| panic!("pointer-only update read a texture");
        assert!(!desktop_frame(0, &mut cached, &mut dst, no_texture).unwrap());
        let pixel = [11, 23, 47, 0];
        assert!(desktop_frame(1, &mut cached, &mut dst, |buf| {
            buf.copy_from_slice(&pixel);
            Ok(())
        })
        .unwrap());
        assert_eq!(dst, pixel);
        dst.fill(255); // Simulate a cursor drawn on the previous output.
        assert!(desktop_frame(0, &mut cached, &mut dst, no_texture).unwrap());
        assert_eq!(dst, pixel);
        // A real presentation can legitimately be black.
        assert!(desktop_frame(2, &mut cached, &mut dst, |buf| {
            buf.fill(0);
            Ok(())
        })
        .unwrap());
        assert_eq!(dst, [0; 4]);
    }

    #[test]
    fn area_is_bounded_and_png_preserves_pixel_colors() {
        let d = Display {
            id: 1,
            x: -6,
            y: 0,
            w: 6,
            h: 3,
            active: true,
        };
        let o = options(false);
        assert!(validate(d, o.region).is_ok());
        for x in [3, u32::MAX] {
            assert!(validate(d, Region { x, ..o.region }).is_err());
        }
        let out = encode(o, 2, 8, &AtomicU8::new(0), |r, dst| {
            assert_eq!((r.x, r.y), (2, 1));
            dst[..4].copy_from_slice(&[3, 2, 1, 0]);
            Ok(true)
        })
        .unwrap();
        let image = image::load_from_memory(&out.bytes).unwrap().to_rgba8();
        assert_eq!(image.dimensions(), (4, 2));
        assert_eq!(image.get_pixel(0, 0).0, [1, 2, 3, 255]);
    }
    #[test]
    fn gif_resizes_and_stops_after_requested_frame() {
        let stop = AtomicU8::new(0);
        let mut count = 0;
        let out = encode(options(true), 2, 50, &stop, |_, dst| {
            count += 1;
            dst.fill(count * 100);
            if count == 2 {
                stop.store(1, Order::Release);
            }
            Ok(true)
        })
        .unwrap();
        let mut gif = gif::DecodeOptions::new()
            .read_info(out.bytes.as_slice())
            .unwrap();
        assert_eq!((gif.width(), gif.height()), (2, 1));
        for _ in 0..2 {
            assert!(gif.read_next_frame().unwrap().unwrap().delay >= 1);
        }
        assert!(gif.read_next_frame().unwrap().is_none());
        stop.store(2, Order::Release);
        assert!(encode(options(true), 2, 50, &stop, |_, _| panic!()).is_err());
    }
}
