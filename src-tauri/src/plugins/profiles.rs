use super::*;
use rusqlite::{params, Connection, OptionalExtension};

const PROFILES: &str = "network.profiles";

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Profile {
    pub id: String,
    pub name: String,
    // None identifies profiles saved before key presence was tracked.
    #[serde(default)]
    pub key_saved: Option<bool>,
    #[serde(skip)]
    summary: String,
}

#[derive(Serialize, Type)]
pub struct ProfileSummary {
    id: String,
    name: String,
    summary: String,
}

impl Default for Profile {
    fn default() -> Self {
        Self {
            id: "default".into(),
            name: "Default".into(),
            key_saved: None,
            summary: String::new(),
        }
    }
}

impl Profile {
    // Preserve existing preferences for the original connection.
    pub(super) fn prefix(&self) -> String {
        if self.id == "default" {
            String::new()
        } else {
            format!("profile.{}.", self.id)
        }
    }

    pub fn slot(&self) -> String {
        if self.id == "default" {
            "endpoint".into()
        } else {
            format!("endpoint:{}", self.id)
        }
    }
}

impl Options {
    pub fn profile(&self, id: &str) -> Option<&Profile> {
        self.profiles.get(id)?.first()
    }

    // Read only the declared summary from inactive profiles. It is display-only
    // and never serialized into the profile list in SQLite.
    pub fn load_summaries(
        &mut self,
        db: &Connection,
        id: &str,
        key: &str,
        default: &str,
    ) -> rusqlite::Result<()> {
        let mut lookup =
            db.prepare_cached("SELECT value FROM plugin_preferences WHERE module=?1 AND key=?2")?;
        for profile in self.profiles.get_mut(id).into_iter().flatten() {
            profile.summary = lookup
                .query_row(params![id, profile.prefix() + key], |row| row.get(0))
                .optional()?
                .unwrap_or_else(|| default.to_owned());
        }
        Ok(())
    }

    pub fn profile_field(
        &self,
        id: &str,
        metadata: Option<&dynamic::NetworkProfiles>,
    ) -> Option<Field> {
        let profiles = self.profiles.get(id)?;
        let active = profiles.first();
        let options = profiles
            .iter()
            .map(|p| ProfileSummary {
                id: p.id.clone(),
                name: p.name.clone(),
                summary: p.summary.clone(),
            })
            .collect();
        Some(Field::new(
            metadata
                .and_then(|m| m.label.as_deref())
                .unwrap_or("Connection profiles"),
            PROFILES,
            "Active profile",
            Control::Profiles {
                options,
                id: active.map(|p| p.id.clone()).unwrap_or_default(),
                api_key_label: metadata
                    .and_then(|m| m.api_key_label.clone())
                    .unwrap_or_else(|| "API Key".into()),
                summary_preference: metadata
                    .and_then(|m| m.summary_preference.clone())
                    .unwrap_or_default(),
                endpoint_suffix: metadata
                    .and_then(|m| m.endpoint_suffix.clone())
                    .unwrap_or_default(),
            },
            active.map_or("", |p| &p.name),
        ))
    }

    pub fn read_fields(&mut self, db: &Connection) -> rusqlite::Result<()> {
        // Resolve the active profile before loading values. Inactive rows never
        // become plugin preferences, even if a module drops endpoint support.
        // An old installation may have a generated default row. Retain it
        // when it has user settings, including pre-profile, unprefixed values.
        for (id, profiles) in &mut self.profiles {
            if profiles.is_empty() && db.query_row(
                "SELECT EXISTS(SELECT 1 FROM plugin_preferences WHERE module=?1 AND key<>?2 AND key NOT LIKE 'profile.%')",
                params![id, PROFILES], |row| row.get::<_, bool>(0),
            )? {
                profiles.push(Profile::default());
            }
        }
        let mut stmt =
            db.prepare("SELECT module,key,value FROM plugin_preferences ORDER BY key=?1 DESC")?;
        let mut rows = stmt.query([PROFILES])?;
        while let Some(row) = rows.next()? {
            let id: String = row.get(0)?;
            let key: String = row.get(1)?;
            let value: String = row.get(2)?;
            if key == PROFILES {
                if let Some(profiles) = self.profiles.get_mut(&id) {
                    if let Ok(mut saved) = serde_json::from_str::<Vec<Profile>>(&value) {
                        if profiles.is_empty() {
                            saved.retain(|p| {
                                p.id != "default"
                                    || p.name != "Default"
                                    || p.key_saved == Some(true)
                            });
                        }
                        if !saved.is_empty() {
                            *profiles = saved;
                        }
                    }
                }
                continue;
            }
            let prefix = self.profile(&id).map(|p| p.prefix()).unwrap_or_default();
            if let Some(current) = key
                .strip_prefix(&prefix)
                .and_then(|key| self.values.get_mut(&id)?.get_mut(key))
            {
                *current = value;
            }
        }
        Ok(())
    }

    // First entry is active. Renaming keeps both the database namespace and
    // credential slot stable, including when two profiles use the same URL.
    pub fn change_profile(
        &self,
        db: &Connection,
        id: &str,
        operation: &str,
        profile_id: Option<&str>,
        name: &str,
    ) -> Result<Option<Profile>, String> {
        let mut profiles = self
            .profiles
            .get(id)
            .ok_or("Profiles unavailable.")?
            .clone();
        let mut changed = None;
        let name = name.trim();
        let target = match operation {
            "create" => None,
            "select" if profile_id.is_none() => profiles.iter().position(|p| p.name == name),
            _ => profiles
                .iter()
                .position(|p| Some(p.id.as_str()) == profile_id),
        };
        match (operation, target) {
            ("create", None) | ("rename", Some(_)) => {
                if name.is_empty()
                    || name.chars().count() > 48
                    || name.chars().any(char::is_control)
                {
                    return Err("Use a profile name of 1 to 48 characters.".into());
                }
                if profiles
                    .iter()
                    .enumerate()
                    .any(|(i, p)| Some(i) != target && p.name.to_lowercase() == name.to_lowercase())
                {
                    return Err("That profile name is already in use.".into());
                }
                if let Some(index) = target {
                    profiles[index].name = name.into();
                } else {
                    // Reuse the original namespace for the first profile, so
                    // reconnecting the same service can resume existing history.
                    let mut profile = Profile {
                        name: name.into(),
                        key_saved: Some(false),
                        ..Profile::default()
                    };
                    if !profiles.is_empty() {
                        let mut bytes = [0; 16];
                        getrandom::fill(&mut bytes).map_err(|_| "Could not create profile.")?;
                        profile.id = format!("{:032x}", u128::from_le_bytes(bytes));
                    }
                    changed = Some(profile.clone());
                    profiles.insert(0, profile);
                }
            }
            ("select", Some(index)) => {
                let selected = profiles.remove(index);
                profiles.insert(0, selected);
            }
            ("delete", Some(index)) if profiles.len() > 1 => {
                let profile = profiles.remove(index);
                let prefix = profile.prefix();
                if prefix.is_empty() {
                    db.execute("DELETE FROM plugin_preferences WHERE module=?1 AND key NOT LIKE 'profile.%'", [id])
                } else {
                    db.execute("DELETE FROM plugin_preferences WHERE module=?1 AND instr(key,?2)=1", params![id, prefix])
                }.map_err(crate::error_message)?;
                changed = Some(profile);
            }
            _ => return Err("Cannot change this profile.".into()),
        }
        Self::persist_profiles(db, id, &profiles)?;
        Ok(changed)
    }

    pub fn mark_profile_keys(
        &mut self,
        db: &Connection,
        id: &str,
        active_only: bool,
        saved: bool,
    ) -> Result<(), String> {
        let Some(profiles) = self.profiles.get_mut(id) else {
            return Ok(());
        };
        if profiles.is_empty() {
            return Ok(());
        }
        let mut updated = profiles.clone();
        for profile in &mut updated {
            profile.key_saved = Some(saved);
            if active_only {
                break;
            }
        }
        Self::persist_profiles(db, id, &updated)?;
        *profiles = updated;
        Ok(())
    }

    fn persist_profiles(db: &Connection, id: &str, profiles: &[Profile]) -> Result<(), String> {
        db.execute(
            "INSERT OR REPLACE INTO plugin_preferences(module,key,value) VALUES(?1,?2,?3)",
            params![
                id,
                PROFILES,
                serde_json::to_string(&profiles).map_err(crate::error_message)?
            ],
        )
        .map_err(crate::error_message)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn switching_and_renaming_preserve_settings_and_isolate_credentials() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE plugin_preferences(module TEXT, key TEXT, value TEXT, PRIMARY KEY(module,key));
            INSERT INTO plugin_preferences VALUES('fixture','model','existing');").unwrap();
        let load = || {
            let mut options = Options::default();
            options
                .profiles
                .insert("fixture".into(), vec![Profile::default()]);
            options.values.entry("fixture".into()).or_default().extend([
                ("model".into(), "initial".into()),
                ("network.proxy".into(), "Automatic".into()),
            ]);
            options.read_fields(&db).unwrap();
            options
                .load_summaries(&db, "fixture", "model", "initial")
                .unwrap();
            options
        };
        let change = |op: &str, name| {
            let options = load();
            let target = matches!(op, "delete" | "rename")
                .then(|| options.profile("fixture").unwrap().id.as_str());
            options.change_profile(&db, "fixture", op, target, name)
        };
        let slot = || load().profile("fixture").unwrap().slot();
        let first = slot();
        change("create", "Work").unwrap();
        let second = slot();
        assert_ne!(first, second);
        assert_eq!(load().get("fixture", "model"), "initial");
        for (field, value) in [("model", "other"), ("network.proxy", "Direct")] {
            db.execute(
                "INSERT INTO plugin_preferences VALUES('fixture',?1,?2)",
                params![load().profile("fixture").unwrap().prefix() + field, value],
            )
            .unwrap();
        }
        assert!(change("create", "work").is_err());
        change("rename", "Remote").unwrap();
        assert_eq!(slot(), second);
        change("select", "Default").unwrap();
        assert_eq!(load().get("fixture", "model"), "existing");
        assert_eq!(load().get("fixture", "network.proxy"), "Automatic");
        change("select", "Remote").unwrap();
        assert_eq!(load().get("fixture", "model"), "other");
        assert_eq!(load().get("fixture", "network.proxy"), "Direct");
        let options = load();
        let rows = &options.profiles["fixture"];
        assert_eq!(
            (&rows[0].summary[..], &rows[1].summary[..]),
            ("other", "existing")
        );
        let remote = rows[0].id.clone();
        options
            .change_profile(&db, "fixture", "rename", Some("default"), "Personal")
            .unwrap();
        assert_eq!(load().profile("fixture").unwrap().id, remote);
        assert!(load()
            .change_profile(&db, "fixture", "rename", Some("default"), "remote")
            .is_err());
        assert!(load()
            .change_profile(&db, "fixture", "delete", Some("gone"), "")
            .is_err());
        change("select", "Personal").unwrap();
        assert_eq!(
            load()
                .change_profile(&db, "fixture", "delete", Some(&remote), "")
                .unwrap()
                .map(|p| p.slot()),
            Some(second)
        );
        assert_eq!(slot(), first);
        assert!(change("delete", "Personal").is_err());
        assert!(change("select", "Remote").is_err());
    }
}
