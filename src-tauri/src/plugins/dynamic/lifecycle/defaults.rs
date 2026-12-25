use super::*;

#[derive(Deserialize)]
pub(super) struct DefaultPackage {
    pub(super) id: String,
    pub(super) version: String,
    pub(super) sha256: String,
}

pub(crate) fn install_defaults(
    registry: &Registry,
    db: &mut crate::db::Database,
) -> Result<(), String> {
    let packages: Vec<DefaultPackage> =
        serde_json::from_str(include_str!("../../../../../default-plugins.lock.json"))
            .map_err(crate::error_message)?;
    for package in packages {
        // A damaged optional resource should not prevent the launcher opening.
        if let Err(error) = install_default(registry, db, &package) {
            eprintln!("Unable to install {}: {error}", package.id);
        }
    }
    Ok(())
}

pub(super) fn install_default(
    registry: &Registry,
    db: &mut crate::db::Database,
    package: &DefaultPackage,
) -> Result<(), String> {
    let id = &package.id;
    let paths = registry.paths();
    let archive = paths.bundled_dir.join(format!("{id}.beam-plugin"));
    if !archive.is_file() || paths.user_dir.join(id).exists() ||
        db.0.query_row("SELECT EXISTS(SELECT 1 FROM uninstalled_plugins WHERE id=?1 UNION ALL SELECT 1 FROM plugin_installs WHERE id=?1)",
            [id],|r|r.get::<_,bool>(0)).map_err(crate::error_message)? {
        return Ok(());
    }
    let bytes = fs::read(archive).map_err(crate::error_message)?;
    verify_download(&bytes, Some(&package.sha256), true)?;
    let staged = tempfile::Builder::new()
        .prefix(".extract-")
        .tempdir_in(&paths.user_dir)
        .map_err(crate::error_message)?;
    extract_plugin_zip(&bytes, staged.path())?;
    let plugin = load_plugin_dir(staged.path(), PluginSource::User)?;
    if plugin.id() != id || plugin.manifest.version != package.version {
        return Err("Default package does not match the release lockfile.".into());
    }
    transition(
        registry,
        db,
        id,
        Some((staged.path(), "release", &package.version)),
        false,
        false,
    )?;
    Ok(())
}
