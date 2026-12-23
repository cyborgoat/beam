//! A record owns its reminders. Both reviewed storage effects and direct writes
//! go through save, so previews cannot schedule anything and undo restores the schedule.
use super::*;
use crate::{db::Database, error_message};
use chrono::{Local, NaiveDateTime};
use rusqlite::params;
use serde_json::{json, Value};

const LABEL: &str = "reminders";
const FORMAT: &str = "%Y-%m-%dT%H:%M";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Schedule {
    id: String,
    command_id: String,
    title: String,
    #[serde(default)]
    subtitle: String,
    at: String,
}

fn parse(value: &str) -> Result<Vec<Schedule>, String> {
    if !value.contains("$beamReminders") {
        return Ok(vec![]);
    }
    let Ok(mut record) = serde_json::from_str::<Value>(value) else {
        return Ok(vec![]);
    };
    let Some(list) = record.get_mut("$beamReminders") else {
        return Ok(vec![]);
    };
    let list: Vec<Schedule> =
        serde_json::from_value(list.take()).map_err(|_| "Invalid reminder list.")?;
    let mut ids = HashSet::new();
    if list.len() > 2000 {
        return Err("Too many reminders in this record.".into());
    }
    for r in &list {
        if r.id.is_empty()
            || r.id.len() > 128
            || !ids.insert(&r.id)
            || r.title.trim().is_empty()
            || r.title.chars().count() > 200
            || r.subtitle.chars().count() > 160
            || r.at.len() != 16
            || NaiveDateTime::parse_from_str(&r.at, FORMAT).is_err()
        {
            return Err("Invalid reminder title, date or item ID.".into());
        }
    }
    Ok(list)
}

pub(super) fn save(
    db: &Database,
    registry: &Registry,
    plugin: &str,
    session: u32,
    key: &str,
    value: &str,
) -> Result<(), String> {
    let schedule = parse(value)?;
    if !schedule.is_empty() {
        require_plugin_permission(registry, plugin, session, PluginPermission::Reminders)?;
        let config = registry.config.read().unwrap();
        let p = config
            .plugins
            .iter()
            .find(|p| p.id() == plugin && p.fingerprint == session)
            .ok_or("Plugin changed.")?;
        if schedule.iter().any(|entry| {
            !p.manifest.commands.iter().any(|cmd| {
                cmd.id == entry.command_id && cmd.accepts_argument && cmd.panel_id.is_none()
            })
        }) {
            return Err("Choose a plugin command that accepts a reminder.".into());
        }
    }
    replace(db, plugin, key, value, &schedule).map_err(error_message)
}

fn replace(
    db: &Database,
    plugin: &str,
    key: &str,
    value: &str,
    schedule: &[Schedule],
) -> rusqlite::Result<()> {
    let tx = db.0.unchecked_transaction()?;
    db.plugin_kv_set(plugin, key, value)?;
    // Retain acknowledgements and snoozes on unrelated edits. A new time gets
    // a fresh row id so stale notification clicks cannot affect the new alarm.
    let keep: HashMap<_, _> = schedule
        .iter()
        .map(|r| (r.id.as_str(), r.at.as_str()))
        .collect();
    {
        let mut select = tx.prepare(
            "SELECT id,item,local_time FROM plugin_reminders WHERE plugin_id=? AND key=?",
        )?;
        let rows = select
            .query_map([plugin, key], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        for (id, item, at) in rows {
            if keep.get(item.as_str()).copied() != Some(at.as_str()) {
                tx.execute("DELETE FROM plugin_reminders WHERE id=?", [id])?;
            }
        }
    }
    for r in schedule {
        tx.execute(
            "INSERT INTO plugin_reminders(plugin_id,key,item,command,title,subtitle,local_time)
            VALUES (?,?,?,?,?,?,?) ON CONFLICT(plugin_id,key,item) DO UPDATE SET
            title=excluded.title,subtitle=excluded.subtitle,command=excluded.command",
            params![plugin, key, r.id, r.command_id, r.title, r.subtitle, r.at],
        )?;
    }
    tx.commit()
}

#[derive(Serialize, Type, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Alert {
    id: i32,
    plugin_id: String,
    plugin: String,
    icon: String,
    command: String,
    item: String,
    title: String,
    subtitle: String,
    at: String,
}

fn due(
    db: &Database,
    now: chrono::DateTime<Local>,
    mut source: impl FnMut(&str, &str) -> Option<(String, String)>,
) -> rusqlite::Result<Vec<Alert>> {
    let mut stmt = db.0.prepare_cached(
        "SELECT id,plugin_id,command,item,title,subtitle,local_time,snooze_until
        FROM plugin_reminders WHERE dismissed=0 AND
        ((snooze_until IS NULL AND local_time<=?1) OR snooze_until<=?2) ORDER BY local_time,id",
    )?;
    let mut rows = stmt.query(params![now.format(FORMAT).to_string(), now.timestamp()])?;
    let mut alerts = vec![];
    while let Some(row) = rows.next()? {
        let plugin_id: String = row.get(1)?;
        let command: String = row.get(2)?;
        let Some((plugin, icon)) = source(&plugin_id, &command) else {
            continue;
        };
        let at = match row.get::<_, Option<i64>>(7)? {
            Some(until) => chrono::DateTime::from_timestamp_secs(until)
                .unwrap()
                .with_timezone(&Local)
                .format(FORMAT)
                .to_string(),
            None => row.get(6)?,
        };
        alerts.push(Alert {
            id: row.get(0)?,
            plugin_id,
            plugin,
            icon,
            command,
            item: row.get(3)?,
            title: row.get(4)?,
            subtitle: row.get(5)?,
            at,
        });
    }
    alerts.sort_by(|a, b| a.at.cmp(&b.at).then(a.id.cmp(&b.id)));
    alerts.truncate(3);
    Ok(alerts)
}

fn pending(app: &AppHandle) -> Result<Vec<Alert>, String> {
    let index = app.state::<Index>();
    let db = index.db.lock().unwrap();
    let registry = app.state::<Registry>();
    let config = registry.config.read().unwrap();
    due(&db, Local::now(), |id, cmd| {
        let p = config.plugins.iter().find(|p| {
            p.id() == id && config.enabled(*p) && p.has_permission(PluginPermission::Reminders)
        })?;
        if !p
            .manifest
            .commands
            .iter()
            .any(|c| c.id == cmd && c.accepts_argument && c.panel_id.is_none())
            || config
                .options
                .commands
                .get(&format!("beam.{id}/{cmd}"))
                .is_some_and(|c| !c.enabled)
        {
            return None;
        }
        Some((p.name().to_string(), p.icon().to_string()))
    })
    .map_err(error_message)
}

#[tauri::command]
#[specta::specta]
pub fn reminder_list(window: WebviewWindow) -> Result<Vec<Alert>, String> {
    if window.label() != LABEL {
        return Err("Invalid reminder window.".into());
    }
    pending(window.app_handle())
}

#[tauri::command]
#[specta::specta]
pub fn reminder_action(window: WebviewWindow, id: i32, action: String) -> Result<(), String> {
    let app = window.app_handle();
    if action == "ack" && window.label() == "main" {
        return apply(&app.state::<Index>().db.lock().unwrap(), id, None).map_err(error_message);
    }
    let alert = reminder_list(window.clone())?
        .into_iter()
        .find(|a| a.id == id)
        .ok_or("Reminder changed.")?;
    let snooze = match action.as_str() {
        "open" => {
            crate::show_launcher(app, false);
            return app.emit_to("main","beam://plugin-open", json!({
                "pluginId":alert.plugin_id,"commandId":alert.command,"title":alert.plugin,
                "icon":alert.icon,"argument":format!("beam:reminder:{}",alert.item),"reminderId":id
            })).map_err(error_message);
        }
        "snooze" => Some(Local::now().timestamp() + 600),
        "dismiss" => None,
        _ => return Err("Unknown reminder action.".into()),
    };
    let index = app.state::<Index>();
    let db = index.db.lock().unwrap();
    apply(&db, id, snooze).map_err(error_message)
}

fn apply(db: &Database, id: i32, snooze: Option<i64>) -> rusqlite::Result<()> {
    db.0.execute(
        "UPDATE plugin_reminders SET dismissed=?1,snooze_until=?2 WHERE id=?3 AND dismissed=0",
        params![snooze.is_none(), snooze, id],
    )?;
    Ok(())
}

const WIDTH: f64 = 356.;

#[cfg(any(target_os = "windows", test))]
fn stack_bounds(
    area: &tauri::PhysicalRect<i32, u32>,
    scale: f64,
    count: usize,
) -> (i32, i32, i32, i32) {
    let pixels = |logical: f64| (logical * scale).round() as i32;
    let width = pixels(WIDTH);
    let inset = pixels(8.);
    let x = area.position.x + (area.size.width as i32 - width - inset).max(0);
    (
        x,
        area.position.y + inset,
        width,
        pixels(stack_height(count)),
    )
}

// Tauri's show() can activate even an initially unfocused window on Windows.
// Keep both visibility transitions native so hiding and re-showing stay in sync.
#[cfg(target_os = "windows")]
fn present(window: &WebviewWindow, count: usize) -> tauri::Result<()> {
    use windows::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, HWND_TOPMOST, SWP_HIDEWINDOW, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
        SWP_NOZORDER, SWP_SHOWWINDOW,
    };

    let hwnd = window.hwnd()?;
    if count == 0 {
        let flags = SWP_HIDEWINDOW | SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER;
        unsafe { SetWindowPos(hwnd, None, 0, 0, 0, 0, flags) }.map_err(std::io::Error::from)?;
        return Ok(());
    }
    let Some(screen) = crate::launcher_screen(window) else {
        return Ok(());
    };
    let (x, y, width, height) = stack_bounds(screen.work_area(), screen.scale_factor(), count);
    unsafe {
        SetWindowPos(
            hwnd,
            Some(HWND_TOPMOST),
            x,
            y,
            width,
            height,
            SWP_SHOWWINDOW | SWP_NOACTIVATE,
        )
    }
    .map_err(std::io::Error::from)?;
    Ok(())
}

fn stack_height(count: usize) -> f64 {
    (count as f64) * 132. + 8.
}

#[cfg(not(target_os = "windows"))]
fn present(window: &WebviewWindow, count: usize) -> tauri::Result<()> {
    if count == 0 {
        return window.hide();
    }
    let height = stack_height(count);
    window.set_size(tauri::LogicalSize::new(WIDTH, height))?;
    let Some(screen) = crate::launcher_screen(window) else {
        return Ok(());
    };
    #[cfg(target_os = "macos")]
    {
        let frame = screen.visibleFrame();
        // Called only on the AppKit main thread. Never make the reminder key.
        let win = unsafe { &*(window.ns_window()? as *const objc2_app_kit::NSWindow) };
        win.setFrameOrigin(objc2_foundation::NSPoint::new(
            frame.origin.x + (frame.size.width - WIDTH - 8.).max(0.),
            frame.origin.y + (frame.size.height - height - 8.).max(0.),
        ));
        win.orderFrontRegardless();
    }
    #[cfg(not(target_os = "macos"))]
    {
        let area = screen.work_area();
        let scale = screen.scale_factor();
        window.set_position(tauri::PhysicalPosition::new(
            area.position.x
                + (area.size.width as i32 - ((WIDTH + 8.) * scale).round() as i32).max(0),
            area.position.y + (8. * scale).round() as i32,
        ))?;
        window.show()?;
    }
    Ok(())
}

pub fn start(app: &AppHandle) {
    let app = app.clone();
    thread::spawn(move || {
        let mut previous = Vec::new();
        loop {
            thread::sleep(Duration::from_secs(1));
            let Ok(alerts) = pending(&app) else { continue };
            if alerts == previous && (alerts.is_empty() || app.get_webview_window(LABEL).is_some())
            {
                continue;
            }
            let window = match app.get_webview_window(LABEL) {
                Some(w) => w,
                None if alerts.is_empty() => {
                    previous.clear();
                    continue;
                }
                None => {
                    let Ok(w) =
                        tauri::WebviewWindowBuilder::new(&app, LABEL, tauri::WebviewUrl::default())
                            .title("Beam reminders")
                            .inner_size(WIDTH, 140.)
                            .visible(false)
                            .decorations(false)
                            .resizable(false)
                            .transparent(true)
                            .shadow(false)
                            .always_on_top(true)
                            .skip_taskbar(true)
                            .focused(false)
                            .focusable(false)
                            .visible_on_all_workspaces(true)
                            .disable_drag_drop_handler()
                            .build()
                    else {
                        continue;
                    };
                    w
                }
            };
            let count = alerts.len();
            let _ = window.emit_to(LABEL, "beam://reminders", &alerts);
            if app
                .run_on_main_thread(move || {
                    let _ = present(&window, count);
                })
                .is_ok()
            {
                previous = alerts;
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    fn snapshot(db: &Database, now: chrono::DateTime<Local>) -> Vec<Alert> {
        due(db, now, |_, _| Some(("Sample".into(), "bell".into()))).unwrap()
    }
    #[test]
    fn alerts_use_the_target_work_area_and_scale() {
        let secondary = tauri::PhysicalRect {
            position: tauri::PhysicalPosition::new(-2560, -360),
            size: tauri::PhysicalSize::new(2560, 1400),
        };
        assert_eq!(stack_bounds(&secondary, 1.5, 3), (-546, -348, 534, 606));
        let primary = tauri::PhysicalRect {
            position: tauri::PhysicalPosition::new(0, 40),
            size: tauri::PhysicalSize::new(1920, 1040),
        };
        assert_eq!(stack_bounds(&primary, 1., 1), (1556, 48, 356, 140));
    }

    #[test]
    fn schedule_survives_restarts_edits_and_snooze_but_not_item_removal() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("db");
        let now = Local::now();
        let payload=json!({"$beamReminders":[{"id":"a","title":"Item","commandId":"list","at":"2020-03-01T09:00"}]}).to_string();
        let entries = parse(&payload).unwrap();
        {
            let db = Database::open(&path).unwrap();
            replace(&db, "fixture", "k", &payload, &entries).unwrap();
            let a = &snapshot(&db, now)[0];
            apply(&db, a.id, Some(now.timestamp() + 600)).unwrap();
        }
        let db = Database::open(&path).unwrap();
        replace(&db, "fixture", "k", &payload, &entries).unwrap();
        assert!(snapshot(&db, now).is_empty());
        let later = now + chrono::Duration::minutes(10);
        let id = snapshot(&db, later)[0].id;
        apply(&db, id, None).unwrap();
        replace(&db, "fixture", "k", &payload, &entries).unwrap();
        assert!(snapshot(&db, later).is_empty());
        let updated = payload.replace("09:00", "10:00");
        replace(&db, "fixture", "k", &updated, &parse(&updated).unwrap()).unwrap();
        assert_ne!(snapshot(&db, later)[0].id, id);
        replace(&db, "fixture", "k", "{}", &[]).unwrap();
        assert!(snapshot(&db, later).is_empty());
    }
    #[test]
    fn queue_is_scoped_ordered_and_bounded() {
        let db = Database::open(std::path::Path::new(":memory:")).unwrap();
        let now = Local::now();
        let list=(1..=5).rev().map(|i|json!({"id":i.to_string(),"title":"Sample","commandId":"list","at":format!("2020-01-0{i}T12:00")})).collect::<Vec<_>>();
        let payload = json!({"$beamReminders":list}).to_string();
        assert!(parse(&payload.replace("12:00", "25:00")).is_err());
        replace(&db, "fixture", "k", &payload, &parse(&payload).unwrap()).unwrap();
        assert!(due(&db, now, |_, _| None).unwrap().is_empty());
        let alerts = snapshot(&db, now);
        assert_eq!(
            alerts.iter().map(|a| a.item.as_str()).collect::<Vec<_>>(),
            ["1", "2", "3"]
        );
        apply(&db, alerts[0].id, None).unwrap();
        assert_eq!(snapshot(&db, now)[2].item, "4");
        db.plugin_kv_remove("fixture", "k").unwrap();
        assert!(snapshot(&db, now).is_empty());
    }
}
