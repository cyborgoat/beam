use super::*;
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
pub enum PluginPermission {
    #[serde(rename = "search:live")]
    LiveSearch,
    #[serde(rename = "storage")]
    Storage,
    #[serde(rename = "files:pick")]
    FilesPick,
    #[serde(rename = "workspace:read")]
    WorkspaceRead,
    #[serde(rename = "workspace:write")]
    WorkspaceWrite,
    #[serde(rename = "files:open")]
    FilesOpen,
    #[serde(rename = "clipboard")]
    Clipboard,
    #[serde(rename = "open_url")]
    OpenUrl,
    #[serde(rename = "network")]
    Network,
    #[serde(rename = "screen:capture")]
    ScreenCapture,
    #[serde(rename = "calendar:read")]
    CalendarRead,
    #[serde(rename = "reminders")]
    Reminders,
}

impl PluginPermission {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::LiveSearch => "search:live",
            Self::Reminders => "reminders",
            Self::Storage => "storage",
            Self::WorkspaceWrite => "workspace:write",
            Self::WorkspaceRead => "workspace:read",
            Self::FilesPick => "files:pick",
            Self::FilesOpen => "files:open",
            Self::Clipboard => "clipboard",
            Self::Network => "network",
            Self::ScreenCapture => "screen:capture",
            Self::CalendarRead => "calendar:read",
            Self::OpenUrl => "open_url",
        }
    }
}

pub(super) fn require_plugin_permission(
    registry: &Registry,
    plugin_id: &str,
    session: u32,
    permission: PluginPermission,
) -> Result<(), String> {
    let config = registry.config.read().unwrap();
    let plugin = config.plugin(plugin_id).ok_or("Plugin not found.")?;
    if !config.enabled(plugin) {
        return Err("Plugin is disabled.".into());
    }
    if plugin.fingerprint != session {
        return Err("Plugin session expired.".into());
    }
    if !plugin.has_permission(permission) {
        return Err(format!(
            "Plugin “{}” does not declare the “{}” permission.",
            plugin.manifest.name,
            permission.as_str()
        ));
    }
    Ok(())
}
