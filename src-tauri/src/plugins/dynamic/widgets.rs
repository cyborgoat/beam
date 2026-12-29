//! The window label binds every IPC call to one manifest declaration.
//! Workers receive no Tauri or command RPC.
use super::*;
use crate::{db::Database, error_message};
use rusqlite::params;
use serde_json::json;
use std::sync::atomic::AtomicBool;

mod desktop;
use desktop::reconcile;
pub use desktop::*;

const PREFIX: &str = "widget-";
static HIDDEN: AtomicBool = AtomicBool::new(false);

#[derive(Clone, Debug, Deserialize, Serialize, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WidgetSpec {
    id: String,
    title: String,
    description: String,
    #[serde(default)]
    storage_key: String,
    source: Option<WorkspaceSource>,
}
#[derive(Clone, Debug, Deserialize, Serialize, Type)]
#[serde(deny_unknown_fields)]
struct WorkspaceSource {
    kind: String,
    flags: Vec<String>,
}

// These keys are persisted in Favorites. Manifest command IDs cannot contain slashes.
const COMMAND_PREFIX: &str = "widget/";

impl WidgetSpec {
    fn visibility_key(&self) -> String {
        format!("{COMMAND_PREFIX}{}/visibility", self.id)
    }

    fn pin_key(&self) -> String {
        format!("{COMMAND_PREFIX}{}/pin", self.id)
    }

    fn commands(&self) -> [WidgetCommand<'_>; 2] {
        [
            WidgetCommand {
                spec: self,
                key: self.visibility_key(),
                title: format!("Toggle {} Widget", self.title),
                change: WidgetChange::ToggleVisibility,
            },
            WidgetCommand {
                spec: self,
                key: self.pin_key(),
                title: "Toggle Always on Top".into(),
                change: WidgetChange::TogglePin,
            },
        ]
    }
}

pub(super) struct WidgetCommand<'a> {
    spec: &'a WidgetSpec,
    key: String,
    title: String,
    change: WidgetChange,
}

impl WidgetCommand<'_> {
    fn matches(
        &self,
        plugin: &DynamicPlugin,
        query: &str,
    ) -> Option<crate::core::search::MatchTier> {
        if let Some(tier) = crate::core::title::Title::new(&self.title).classify(query) {
            return Some(tier);
        }
        let keywords = if matches!(self.change, WidgetChange::TogglePin) {
            "pin unpin"
        } else {
            "show hide"
        };
        let text = format!(
            "{} {} widget {} {keywords}",
            plugin.name(),
            self.spec.title,
            self.title
        )
        .to_lowercase();
        query
            .split_whitespace()
            .all(|word| text.contains(word))
            .then_some(crate::core::search::MatchTier::Path)
    }

    pub(super) fn row(&self, plugin: &DynamicPlugin) -> CommandRow {
        let subtitle = format!("{} · {} Widget", plugin.name(), self.spec.title);
        let mut row = plugin.row(&self.key, &self.title, &subtitle, "Toggle");
        row.source = plugin.source;
        row.plugin_match = Some(PluginMatch::Command);
        row.version = plugin.fingerprint;
        row
    }

    pub(super) fn resolve(&self, plugin: &DynamicPlugin, query: &str) -> Option<Effect> {
        self.matches(plugin, query)?;
        Some(Effect::Widget {
            plugin: plugin.id().into(),
            widget: self.spec.id.clone(),
            revision: plugin.fingerprint,
            change: self.change,
        })
    }
}

impl DynamicPlugin {
    pub(super) fn search_widgets(&self, query: &str, rows: &mut Vec<CommandRow>) {
        for cmd in self.manifest.widgets.iter().flat_map(WidgetSpec::commands) {
            if let Some(tier) = cmd.matches(self, query) {
                let mut row = cmd.row(self);
                row.match_tier = tier;
                rows.push(row);
            }
        }
    }

    pub(super) fn widget_command(&self, key: &str) -> Option<WidgetCommand<'_>> {
        let (widget, _) = key.strip_prefix(COMMAND_PREFIX)?.split_once('/')?;
        let spec = self.manifest.widgets.iter().find(|w| w.id == widget)?;
        spec.commands().into_iter().find(|cmd| cmd.key == key)
    }
}

pub(super) fn validate(manifest: &PluginManifest) -> Result<(), String> {
    let mut ids = HashSet::new();
    let label = |value: &str, max| {
        !value.trim().is_empty()
            && !value.chars().any(char::is_control)
            && value.chars().count() <= max
    };
    if manifest.widgets.len() > 8
        || manifest.widgets.iter().any(|w| {
            let key = &w.storage_key;
            let invalid_source = match &w.source {
                None => key.is_empty() || key == workspace::WIDGET_INDEX,
                Some(s) => {
                    !key.is_empty()
                        || !manifest
                            .permissions
                            .contains(&PluginPermission::WorkspaceRead)
                        || s.kind != "workspace"
                        || s.flags.len() > 16
                        || !s.flags.iter().all(|f| valid_slug(f))
                        || s.flags.iter().collect::<HashSet<_>>().len() != s.flags.len()
                }
            };
            !manifest.permissions.contains(&PluginPermission::Storage)
                || !valid_slug(&w.id)
                || !ids.insert(&w.id)
                || !label(&w.title, 48)
                || !label(&w.description, 160)
                || invalid_source
                || key.len() > 128
                || key.starts_with("draft:")
                || !key.bytes().enumerate().all(|(i, b)| {
                    b.is_ascii_alphanumeric() || b == b'_' || i > 0 && b".:-".contains(&b)
                })
        })
    {
        return Err("Invalid desktop widget declaration.".into());
    }
    Ok(())
}

#[derive(Clone, PartialEq, Serialize, Type)]
pub struct Placement {
    plugin: String,
    widget: String,
    small: bool,
    hidden: bool,
    pinned: bool,
    x: Option<i32>,
    y: Option<i32>,
}

impl Placement {
    fn label(&self) -> String {
        format!("{PREFIX}{}:{}", self.plugin, self.widget)
    }

    fn grouped(&self, db: &Database) -> Result<bool, String> {
        db.0.query_row(
            "SELECT EXISTS(SELECT 1 FROM widget_group_members WHERE plugin=?1 AND widget=?2)",
            params![self.plugin, self.widget],
            |row| row.get(0),
        )
        .map_err(error_message)
    }
}

pub(super) fn install_defaults(
    tx: &rusqlite::Transaction<'_>,
    manifest: &PluginManifest,
) -> rusqlite::Result<()> {
    for widget in &manifest.widgets {
        tx.execute(
            "INSERT INTO widget_placements(plugin,widget,small) VALUES (?1,?2,0)
             ON CONFLICT(plugin,widget) DO NOTHING",
            params![manifest.id, widget.id],
        )?;
    }
    Ok(())
}

fn saved(db: &Database) -> rusqlite::Result<Vec<Placement>> {
    let mut stmt = db.0.prepare(
        "SELECT plugin,widget,small,x,y,hidden,pinned FROM widget_placements ORDER BY rowid",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(Placement {
            plugin: row.get(0)?,
            widget: row.get(1)?,
            small: row.get(2)?,
            x: row.get(3)?,
            y: row.get(4)?,
            hidden: row.get(5)?,
            pinned: row.get(6)?,
        })
    })?;
    rows.collect()
}

fn provider<'a>(config: &'a Config, p: &Placement) -> Option<(&'a DynamicPlugin, &'a WidgetSpec)> {
    let plugin = config.enabled_plugin(&p.plugin)?;
    Some((
        plugin,
        plugin.manifest.widgets.iter().find(|w| w.id == p.widget)?,
    ))
}

#[derive(Serialize, Type)]
pub struct DesktopWidgets {
    placements: Vec<Placement>,
    hidden: bool,
}

#[tauri::command]
#[specta::specta]
pub fn desktop_widgets(window: WebviewWindow) -> Result<DesktopWidgets, String> {
    if window.label() != crate::preferences::WINDOW_LABEL {
        return Err("Open Settings to manage widgets.".into());
    }
    let index = window.state::<Index>();
    let db = index.db.lock().unwrap();
    Ok(DesktopWidgets {
        placements: saved(&db).map_err(error_message)?,
        hidden: HIDDEN.load(Ordering::Relaxed),
    })
}

fn action_window(window: &WebviewWindow) -> bool {
    window.label() == "main" || window.label().starts_with(crate::editor_windows::PREFIX)
}

#[derive(Serialize, Type)]
pub struct WidgetControl {
    id: String,
    title: String,
    visibility_id: String,
    pin_id: String,
    visible: bool,
    pinned: bool,
}

impl WidgetSpec {
    fn control(self, plugin: &str, placements: &[Placement], hidden: bool) -> WidgetControl {
        let p = placements
            .iter()
            .find(|p| p.plugin == plugin && p.widget == self.id);
        WidgetControl {
            visibility_id: crate::plugins::command_id(plugin, &self.visibility_key()),
            pin_id: crate::plugins::command_id(plugin, &self.pin_key()),
            id: self.id,
            title: self.title,
            visible: !hidden && p.is_some_and(|p| !p.hidden),
            pinned: p.is_some_and(|p| p.pinned),
        }
    }
}

#[tauri::command]
#[specta::specta]
pub fn widget_controls(
    window: WebviewWindow,
    plugin: String,
    revision: u32,
) -> Result<Vec<WidgetControl>, String> {
    if !action_window(&window) {
        return Err("Invalid widget action.".into());
    }
    let registry = window.state::<Registry>();
    let specs = {
        let config = registry.config.read().unwrap();
        let Some(owner) = config.session(&plugin, revision) else {
            return Ok(vec![]);
        };
        owner.manifest.widgets.clone()
    };
    if specs.is_empty() {
        return Ok(vec![]);
    }
    let placements = saved(&window.state::<Index>().db.lock().unwrap()).map_err(error_message)?;
    let hidden = HIDDEN.load(Ordering::Relaxed);
    Ok(specs
        .into_iter()
        .map(|spec| spec.control(&plugin, &placements, hidden))
        .collect())
}

#[derive(Clone, Copy, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum WidgetChange {
    Show,
    Hide,
    Pin,
    Unpin,
    Small,
    Medium,
    Remove,
    ToggleVisibility,
    TogglePin,
}

impl Placement {
    fn update(&mut self, change: WidgetChange, suspended: bool) -> PlacementEffect {
        use WidgetChange::*;
        let visible = !self.hidden && !suspended;
        let change = match change {
            ToggleVisibility if visible => Hide,
            ToggleVisibility => Show,
            TogglePin if visible && self.pinned => Unpin,
            TogglePin => Pin,
            other => other,
        };
        match change {
            Show | Pin => {
                self.hidden = false;
                self.pinned |= matches!(change, Pin);
            }
            Hide => self.hidden = true,
            Unpin => self.pinned = false,
            Small | Medium => self.small = matches!(change, Small),
            Remove | ToggleVisibility | TogglePin => unreachable!(),
        }
        if !visible && matches!(change, Show | Pin) {
            PlacementEffect::Enable
        } else if visible && matches!(change, Pin | Unpin) {
            PlacementEffect::Layer
        } else {
            PlacementEffect::Update
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum PlacementEffect {
    Enable,
    Layer,
    Update,
}

fn pin_group(
    db: &rusqlite::Connection,
    plugin: &str,
    widget: &str,
    pin: bool,
) -> rusqlite::Result<usize> {
    db.execute(
        "UPDATE widget_placements SET pinned=?3 WHERE pinned<>?3 AND (plugin,widget) IN
      (SELECT plugin,widget FROM widget_group_members WHERE group_id=
        (SELECT group_id FROM widget_group_members WHERE plugin=?1 AND widget=?2))",
        params![plugin, widget, pin],
    )
}

fn pin_owner(
    db: &Database,
    p: &Placement,
    active: impl Fn(&Placement) -> bool,
) -> rusqlite::Result<bool> {
    let mut query = db.0.prepare(
        "SELECT plugin,widget FROM widget_group_members WHERE group_id=
        (SELECT group_id FROM widget_group_members WHERE plugin=?1 AND widget=?2)",
    )?;
    let members = query
        .query_map(params![p.plugin, p.widget], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?
        .collect::<rusqlite::Result<HashSet<_>>>()?;
    if members.is_empty() {
        return Ok(true);
    }
    Ok(saved(db)?
        .iter()
        .filter(|row| {
            !row.hidden
                && members.contains(&(row.plugin.clone(), row.widget.clone()))
                && active(row)
        })
        .min_by_key(|row| {
            (
                row.y.unwrap_or(i32::MAX),
                row.x.unwrap_or(i32::MAX),
                row.label(),
            )
        })
        .is_some_and(|row| row.label() == p.label()))
}

fn save_change(
    db: &Database,
    mut p: Placement,
    change: WidgetChange,
    suspended: bool,
) -> Result<PlacementEffect, String> {
    use WidgetChange::*;
    let current = saved(db)
        .map_err(error_message)?
        .into_iter()
        .find(|row| row.plugin == p.plugin && row.widget == p.widget);
    if let Some(current) = current {
        p.x = p.x.or(current.x);
        p.y = p.y.or(current.y);
        p.small = current.small;
        p.hidden = current.hidden;
        p.pinned = current.pinned;
    } else if !matches!(change, Show | Pin | ToggleVisibility | TogglePin) {
        return Err("Widget no longer enabled.".into());
    }
    if matches!(change, Remove) {
        db.0.execute(
            "DELETE FROM widget_placements WHERE plugin=?1 AND widget=?2",
            params![p.plugin, p.widget],
        )
        .map_err(error_message)?;
        return Ok(PlacementEffect::Update);
    }
    let effect = p.update(change, suspended);
    let tx = db.0.unchecked_transaction().map_err(error_message)?;
    tx.execute(
        "INSERT INTO widget_placements(plugin,widget,small,x,y,hidden,pinned) VALUES (?1,?2,?3,?4,?5,?6,?7)
         ON CONFLICT(plugin,widget) DO UPDATE SET small=?3,x=?4,y=?5,hidden=?6,pinned=?7",
        params![p.plugin, p.widget, p.small, p.x, p.y, p.hidden, p.pinned],
    ).map_err(error_message)?;
    if matches!(change, Pin | Unpin | TogglePin) {
        pin_group(&tx, &p.plugin, &p.widget, p.pinned).map_err(error_message)?;
    }
    tx.commit().map_err(error_message)?;
    Ok(effect)
}

#[tauri::command]
#[specta::specta]
pub async fn configure_widget(
    window: WebviewWindow,
    plugin: String,
    widget: String,
    revision: u32,
    change: WidgetChange,
) -> Result<(), String> {
    use WidgetChange::*;
    let allowed = if window.label() == crate::preferences::WINDOW_LABEL {
        matches!(change, Show | Hide)
    } else if action_window(&window) {
        matches!(change, Show | Hide | Pin | Unpin)
    } else {
        window.label() == format!("{PREFIX}{plugin}:{widget}")
            && matches!(change, Pin | Unpin | Small | Medium | Remove)
    };
    if !allowed {
        return Err("Invalid widget action.".into());
    }
    apply(window.app_handle(), plugin, widget, revision, change)
}

pub(crate) fn apply(
    app: &AppHandle,
    plugin: String,
    widget: String,
    revision: u32,
    change: WidgetChange,
) -> Result<(), String> {
    let mut p = Placement {
        plugin,
        widget,
        small: false,
        hidden: true,
        pinned: false,
        x: None,
        y: None,
    };
    // Preserve the live position when changing size, pinning or hiding a card.
    let label = p.label();
    let position = app
        .get_webview_window(&label)
        .and_then(|w| w.outer_position().ok());
    let effect = {
        let index = app.state::<Index>();
        let db = index.db.lock().unwrap();
        let registry = app.state::<Registry>();
        let config = registry.config.read().unwrap();
        if provider(&config, &p).is_none_or(|(plugin, _)| plugin.fingerprint != revision) {
            return Err("Widget changed or unavailable.".into());
        }
        if let Some(pos) = position {
            p.x = Some(pos.x);
            p.y = Some(pos.y);
        }
        save_change(&db, p, change, HIDDEN.load(Ordering::Relaxed))?
    };
    if effect == PlacementEffect::Enable {
        HIDDEN.store(false, Ordering::Relaxed);
    }
    notify(app);
    reconcile(app, Some((&label, effect)))
}

pub(super) fn changed(app: &AppHandle, plugin: &str, key: &str) {
    let registry = app.state::<Registry>();
    let config = registry.config.read().unwrap();
    if let Some(p) = config.plugin(plugin) {
        for w in p.manifest.widgets.iter().filter(|w| {
            w.storage_key == key
                || (w.source.is_some()
                    && (key == workspace::WIDGET_INDEX || key.starts_with(workspace::FLAG_PREFIX)))
        }) {
            let _ = app.emit_to(
                format!("{PREFIX}{plugin}:{}", w.id),
                "beam://widget-refresh",
                (),
            );
        }
    }
}

#[derive(Serialize, Type)]
pub struct WidgetInput {
    pub selections: HashMap<String, Vec<String>>,
    pub plugin: String,
    pub name: String,
    pub icon: String,
    pub spec: WidgetSpec,
    pub revision: u32,
    pub small: bool,
    pub pinned: bool,
    pub grouped: bool,
    pub pin_owner: bool,
    pub code: String,
    pub record: Option<String>,
    pub preferences: HashMap<String, String>,
}

fn selections(db: &Database, p: &Placement) -> Result<HashMap<String, Vec<String>>, String> {
    use rusqlite::OptionalExtension;
    let raw: Option<String> =
        db.0.query_row(
            "SELECT selections FROM widget_selections WHERE plugin=?1 AND widget=?2",
            params![p.plugin, p.widget],
            |row| row.get(0),
        )
        .optional()
        .map_err(error_message)?;
    Ok(raw
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default())
}

#[tauri::command]
#[specta::specta]
pub fn widget_select(
    window: WebviewWindow,
    revision: u32,
    selections: HashMap<String, Vec<String>>,
) -> Result<(), String> {
    let index = window.state::<Index>();
    let db = index.db.lock().unwrap();
    let p = placement(&window, &db)?;
    let registry = window.state::<Registry>();
    let config = registry.config.read().unwrap();
    provider(&config, &p)
        .filter(|(plugin, _)| plugin.fingerprint == revision)
        .ok_or("Widget changed.")?;
    save_selections(&db, &p, &selections)
}

fn save_selections(
    db: &Database,
    p: &Placement,
    selections: &HashMap<String, Vec<String>>,
) -> Result<(), String> {
    let raw = serde_json::to_string(selections).map_err(error_message)?;
    if selections.len() > 2 || raw.len() > 256 * 1024 {
        return Err("Invalid widget selection.".into());
    }
    db.0.execute(
        "INSERT INTO widget_selections(plugin,widget,selections) VALUES (?1,?2,?3)
         ON CONFLICT(plugin,widget) DO UPDATE SET selections=excluded.selections",
        params![p.plugin, p.widget, raw],
    )
    .map_err(error_message)?;
    Ok(())
}

fn placement(window: &WebviewWindow, db: &Database) -> Result<Placement, String> {
    saved(db)
        .map_err(error_message)?
        .into_iter()
        .find(|p| p.label() == window.label() && !p.hidden && !HIDDEN.load(Ordering::Relaxed))
        .ok_or_else(|| "Widget no longer enabled.".into())
}

#[tauri::command]
#[specta::specta]
pub async fn widget_input(window: WebviewWindow) -> Result<WidgetInput, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut input = read_input(&window)?;
        // Workspace access takes its own locks and may need a filesystem scan.
        if let Some(source) = &input.spec.source {
            input.record = Some(workspace::widget_index(
                window.app_handle(),
                &input.plugin,
                input.revision,
                &source.flags,
            )?);
        }
        Ok(input)
    })
    .await
    .map_err(error_message)?
}

fn read_input(window: &WebviewWindow) -> Result<WidgetInput, String> {
    let index = window.state::<Index>();
    let db = index.db.lock().unwrap();
    let p = placement(window, &db)?;
    let registry = window.state::<Registry>();
    let config = registry.config.read().unwrap();
    let (plugin, spec) = provider(&config, &p).ok_or("Widget unavailable.")?;
    let preferences = plugin
        .manifest
        .preferences
        .iter()
        .filter(|f| matches!(f.field_type.as_str(), "select" | "toggle" | "number"))
        .map(|f| {
            (
                f.key.clone(),
                config.options.get(&p.plugin, &f.key).to_owned(),
            )
        })
        .collect();
    Ok(WidgetInput {
        selections: selections(&db, &p)?,
        name: plugin.name().into(),
        icon: plugin.icon().into(),
        spec: spec.clone(),
        grouped: p.grouped(&db)?,
        pin_owner: pin_owner(&db, &p, |row| provider(&config, row).is_some())
            .map_err(error_message)?,
        small: p.small,
        pinned: p.pinned,
        revision: plugin.fingerprint,
        code: plugin.read_bundle_code()?,
        record: if spec.source.is_some() {
            None
        } else {
            db.plugin_kv_get(&p.plugin, &spec.storage_key)
                .map_err(error_message)?
        },
        preferences,
        plugin: p.plugin,
    })
}

#[tauri::command]
#[specta::specta]
pub async fn widget_commit(
    window: WebviewWindow,
    revision: u32,
    before: Option<String>,
    after: String,
) -> Result<(), String> {
    let app = window.app_handle();
    let index = app.state::<Index>();
    let db = index.db.lock().unwrap();
    let p = placement(&window, &db)?;
    let registry = app.state::<Registry>();
    let key = commit(&db, &registry, &p, revision, before, &after)?;
    drop(db);
    changed(app, &p.plugin, &key);
    agent::data_changed(
        app,
        &p.plugin,
        revision,
        json!({}),
        &json!({"changeType":"update"}),
    );
    Ok(())
}

fn commit(
    db: &Database,
    registry: &Registry,
    p: &Placement,
    revision: u32,
    before: Option<String>,
    after: &str,
) -> Result<String, String> {
    let key = {
        let config = registry.config.read().unwrap();
        let (plugin, spec) = provider(&config, p)
            .filter(|(plugin, _)| plugin.fingerprint == revision)
            .ok_or("Widget changed.")?;
        if spec.source.is_some() {
            return Err("The workspace index is read-only.".into());
        }
        plugin.read_bundle_code()?;
        spec.storage_key.clone()
    };
    if after.len() > MAX_KV_VALUE_BYTES {
        return Err("Widget data too large.".into());
    }
    if db.plugin_kv_get(&p.plugin, &key).map_err(error_message)? != before {
        return Err("The item changed. Try again.".into());
    }
    reminders::save(db, registry, &p.plugin, revision, &key, after)?;
    Ok(key)
}

#[tauri::command]
#[specta::specta]
pub fn widget_open(
    window: WebviewWindow,
    revision: u32,
    command_id: String,
    argument: Option<String>,
) -> Result<(), String> {
    let app = window.app_handle();
    let target = {
        let index = app.state::<Index>();
        let db = index.db.lock().unwrap();
        let p = placement(&window, &db)?;
        let registry = app.state::<Registry>();
        let config = registry.config.read().unwrap();
        let (plugin, _) = provider(&config, &p)
            .filter(|(plugin, _)| plugin.fingerprint == revision)
            .ok_or("Widget changed.")?;
        if !plugin
            .enabled_command(&command_id, &config)
            .is_some_and(|c| c.panel_id.is_none() && (argument.is_none() || c.accepts_argument))
        {
            return Err("Command unavailable.".into());
        }
        json!({"pluginId":p.plugin,"commandId":command_id,"title":plugin.name(),"icon":plugin.icon(),"argument":argument,"widgetSelections": selections(&db, &p)?})
    };
    crate::show_launcher(app, false);
    app.emit_to("main", "beam://plugin-open", target)
        .map_err(error_message)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn placement_visibility_and_pin_are_independent() {
        use WidgetChange::*;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("db");
        let db = Database::open(&path).unwrap();
        let card = |id: &str| Placement {
            plugin: "fixture".into(),
            widget: id.into(),
            small: false,
            x: None,
            y: None,
            pinned: false,
            hidden: true,
        };
        let mut first = card("one");
        first.x = Some(10);
        first.y = Some(20);
        assert_eq!(
            save_change(&db, first, Show, false).unwrap(),
            PlacementEffect::Enable
        );
        let choices = HashMap::from([(
            "scope".to_owned(),
            vec!["alpha".to_owned(), "beta".to_owned()],
        )]);
        save_selections(&db, &card("one"), &choices).unwrap();
        // Clicking the header pin twice must leave the original card visible in place.
        for change in [Pin, Unpin] {
            assert_eq!(
                save_change(&db, card("one"), change, false).unwrap(),
                PlacementEffect::Layer
            );
            let row = saved(&db).unwrap().remove(0);
            assert!(!row.hidden);
            assert_eq!(row.pinned, matches!(change, Pin));
            assert_eq!(row.x.zip(row.y), Some((10, 20)));
        }
        save_change(&db, card("one"), Small, false).unwrap();
        assert_eq!(
            save_change(&db, card("one"), TogglePin, false).unwrap(),
            PlacementEffect::Layer
        );
        assert_eq!(
            save_change(&db, card("one"), Hide, false).unwrap(),
            PlacementEffect::Update
        );
        assert_eq!(
            save_change(&db, card("two"), TogglePin, false).unwrap(),
            PlacementEffect::Enable
        );
        let db = Database::open(&path).unwrap();
        let rows = saved(&db).unwrap();
        assert_eq!(selections(&db, &rows[0]).unwrap(), choices);
        assert!(selections(&db, &rows[1]).unwrap().is_empty());
        assert!(rows[0].hidden && rows[0].pinned && rows[0].small);
        assert_eq!(rows[0].x.zip(rows[0].y), Some((10, 20)));
        assert!(rows[1].pinned && !rows[1].hidden && !rows[1].small);
        assert_eq!(
            save_change(&db, card("one"), ToggleVisibility, false).unwrap(),
            PlacementEffect::Enable
        );
        assert_eq!(
            save_change(&db, card("two"), TogglePin, true).unwrap(),
            PlacementEffect::Enable
        );
        assert!(saved(&db).unwrap().iter().all(|p| !p.hidden && p.pinned));
        assert_eq!(
            save_change(&db, card("one"), TogglePin, false).unwrap(),
            PlacementEffect::Layer
        );
        let one = saved(&db).unwrap().remove(0);
        assert!(one.small && !one.pinned && !one.hidden);
        assert_eq!(one.x.zip(one.y), Some((10, 20)));
        assert_eq!(
            save_change(&db, one, Show, false).unwrap(),
            PlacementEffect::Update
        );
        save_change(&db, card("one"), Hide, false).unwrap();
        assert_eq!(
            save_change(&db, card("one"), Show, false).unwrap(),
            PlacementEffect::Enable
        );
        save_change(&db, card("one"), Remove, false).unwrap();
        assert!(selections(&db, &card("one")).unwrap().is_empty());
        assert_eq!(saved(&db).unwrap()[0].widget, "two");
        assert_eq!(
            save_change(&db, card("one"), ToggleVisibility, false).unwrap(),
            PlacementEffect::Enable
        );
    }

    #[test]
    fn widget_edits_are_scoped_versioned_and_require_placement() {
        let root = tempfile::tempdir().unwrap();
        let paths = PluginPaths {
            builtin_dir: root.path().join("resources"),
            user_dir: root.path().join("installed"),
            data_dir: root.path().join("data"),
        };
        let dir = paths.user_dir.join("fixture");
        super::super::tests::write_sample_plugin(&dir, "fixture", "Fixture", "dist/index.js");
        let file = dir.join("manifest.json");
        let mut manifest: serde_json::Value =
            serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
        manifest["permissions"] = json!(["storage", "workspace:read"]);
        manifest["workspace"] = json!({"extensions":["txt"]});
        manifest["widgets"] = json!([
            {"id":"card","title":"Overview","description":"Latest items","storageKey":"items"},
            {"id":"second","title":"Details","description":"Details","storageKey":"items"},
            {"id":"index","title":"Index","description":"Titles","source":{"kind":"workspace","flags":[]}}
        ]);
        fs::write(file, manifest.to_string()).unwrap();
        let path = root.path().join("db");
        let mut db = Database::open(&path).unwrap();
        let registry = Registry::with_paths(&db, paths).unwrap();
        assert!(saved(&db).unwrap().is_empty());
        db.0.execute(
            "INSERT INTO widget_placements(plugin,widget,small,x,y) VALUES ('fixture','card',1,-120,60)",
            [],
        )
        .unwrap();
        let p = saved(&Database::open(&path).unwrap()).unwrap().remove(0);
        assert!(p.small && p.x == Some(-120) && p.y == Some(60));
        let (revision, controls) = {
            let config = registry.config.read().unwrap();
            let (plugin, _) = provider(&config, &p).unwrap();
            let controls: Vec<_> = plugin
                .manifest
                .widgets
                .iter()
                .cloned()
                .map(|spec| spec.control(plugin.id(), std::slice::from_ref(&p), false))
                .collect();
            (plugin.fingerprint, controls)
        };
        // Pin down the stored IDs independently of their generator. Actions, search,
        // invocation and existing Favorites must all address the same widget.
        assert_eq!(
            controls[0].visibility_id,
            "beam.fixture/widget/card/visibility"
        );
        assert_eq!(controls[1].pin_id, "beam.fixture/widget/second/pin");
        assert!(controls[0].visible && !controls[1].visible);
        let request = Invocation {
            registration: None,
            id: controls[1].pin_id.clone(),
            action: "run".into(),
            query: "pin details".into(),
            scope: SearchScope::All,
            argument: None,
            version: revision,
        };
        assert!(matches!(registry.resolve(&request), Ok(Effect::Widget {
            widget, change: WidgetChange::TogglePin, ..
        }) if widget == "second"));
        let show = Invocation {
            registration: None,
            id: controls[0].visibility_id.clone(),
            action: "run".into(),
            query: "Toggle Overview Widget".into(),
            scope: SearchScope::All,
            argument: None,
            version: revision,
        };
        assert!(matches!(registry.resolve(&show), Ok(Effect::Widget {
            widget, change: WidgetChange::ToggleVisibility, ..
        }) if widget == "card"));
        let favorites = registry.favorites(&[show.id.clone(), request.id.clone()], vec![]);
        assert_eq!(favorites.commands[0].name, "Toggle Overview Widget");
        assert_eq!(favorites.commands[1].id, controls[1].pin_id);
        assert_eq!(favorites.commands[1].name, "Toggle Always on Top");
        assert!(registry
            .resolve(&Invocation {
                version: revision.wrapping_add(1),
                ..show
            })
            .is_err());
        assert_eq!(
            commit(&db, &registry, &p, revision, None, "one").unwrap(),
            "items"
        );
        let index = Placement {
            widget: "index".into(),
            ..p.clone()
        };
        assert_eq!(
            commit(&db, &registry, &index, revision, None, "lost").unwrap_err(),
            "The workspace index is read-only."
        );
        assert!(commit(&db, &registry, &p, revision, None, "lost").is_err());
        assert!(commit(
            &db,
            &registry,
            &p,
            revision.wrapping_add(1),
            Some("one".into()),
            "lost"
        )
        .is_err());
        registry
            .config
            .write()
            .unwrap()
            .disabled
            .insert("fixture".into());
        assert!(provider(&registry.config.read().unwrap(), &p).is_none());
        assert!(registry.resolve(&request).is_err());
        registry.config.write().unwrap().disabled.clear();
        fs::write(dir.join("dist/index.js"), "// replacement").unwrap();
        assert!(commit(&db, &registry, &p, revision, Some("one".into()), "lost").is_err());
        assert_eq!(
            db.plugin_kv_get("fixture", "items").unwrap().as_deref(),
            Some("one")
        );
        remove_plugin(&registry, &mut db, "fixture", false).unwrap();
        assert!(saved(&db).unwrap().is_empty());
    }
}
