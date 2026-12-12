use std::{error::Error, time::Duration};

use semver::Version;
use serde::Deserialize;
use tauri::{
    async_runtime::{channel, Mutex},
    menu::IconMenuItem,
    AppHandle, Manager, WebviewWindow,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;

const LATEST_RELEASE: &str = "https://api.github.com/repos/x21labs/beam/releases/latest";
const RELEASE_PAGE: &str = "https://github.com/x21labs/beam/releases/tag";

pub(crate) struct UpdateCheck {
    menu_item: IconMenuItem<tauri::Wry>,
    active: Mutex<()>,
}

impl UpdateCheck {
    pub(crate) fn new(menu_item: IconMenuItem<tauri::Wry>) -> Self {
        Self {
            menu_item,
            active: Mutex::new(()),
        }
    }
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn check_for_updates(window: WebviewWindow) {
    run(window.app_handle(), Some(&window)).await;
}

pub(crate) async fn run(app: &AppHandle, parent: Option<&WebviewWindow>) {
    let state = app.state::<UpdateCheck>();
    let Ok(_active) = state.active.try_lock() else {
        return;
    };
    let _ = state.menu_item.set_enabled(false);

    let installed = &app.package_info().version;
    let update = latest_release(installed).await;
    match update {
        Ok(Some(version)) => {
            let view_downloads = show_message(
                app,
                parent,
                format!("Beam {version} is available. You’re running Beam {installed}."),
                MessageDialogKind::Info,
                MessageDialogButtons::OkCancelCustom("View Downloads".into(), "Cancel".into()),
            )
            .await;
            if view_downloads {
                let url = format!("{RELEASE_PAGE}/v{version}");
                if app.opener().open_url(&url, None::<&str>).is_err() {
                    show_message(
                        app,
                        parent,
                        format!("Couldn’t open the release page. Visit {url} to download Beam {version}."),
                        MessageDialogKind::Error,
                        MessageDialogButtons::Ok,
                    )
                    .await;
                }
            }
        }
        Ok(None) => {
            show_message(
                app,
                parent,
                format!("Beam is up to date. You’re running Beam {installed}."),
                MessageDialogKind::Info,
                MessageDialogButtons::Ok,
            )
            .await;
        }
        Err(error) => {
            eprintln!("Beam update check failed: {error}");
            show_message(
                app,
                parent,
                "Couldn’t check for updates. Try again in a moment.",
                MessageDialogKind::Error,
                MessageDialogButtons::Ok,
            )
            .await;
        }
    }

    let _ = state.menu_item.set_enabled(true);
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
}

async fn latest_release(
    installed: &Version,
) -> Result<Option<Version>, Box<dyn Error + Send + Sync>> {
    let release: Release = reqwest::Client::builder()
        .https_only(true)
        .timeout(Duration::from_secs(10))
        .user_agent("Beam")
        .build()?
        .get(LATEST_RELEASE)
        .header(reqwest::header::ACCEPT, "application/vnd.github+json")
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    Ok(newer_version(installed, &release.tag_name)?)
}

fn newer_version(installed: &Version, tag: &str) -> Result<Option<Version>, &'static str> {
    let version = tag
        .strip_prefix('v')
        .and_then(|tag| Version::parse(tag).ok())
        .filter(|version| version.pre.is_empty() && version.build.is_empty())
        .ok_or("Invalid Beam release tag")?;
    Ok(version.cmp_precedence(installed).is_gt().then_some(version))
}

async fn show_message(
    app: &AppHandle,
    parent: Option<&WebviewWindow>,
    message: impl Into<String>,
    kind: MessageDialogKind,
    buttons: MessageDialogButtons,
) -> bool {
    let mut dialog = app
        .dialog()
        .message(message)
        .title("Beam Updates")
        .kind(kind)
        .buttons(buttons);
    if let Some(window) = parent.filter(|window| window.is_visible().unwrap_or(false)) {
        dialog = dialog.parent(window);
    }

    let (reply, mut response) = channel(1);
    dialog.show(move |accepted| {
        let _ = reply.try_send(accepted);
    });
    response.recv().await.unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn update_check_compares_stable_release_tags() {
        let installed = Version::new(0, 1, 3);
        assert_eq!(
            newer_version(&installed, "v0.1.10"),
            Ok(Some(Version::new(0, 1, 10)))
        );
        assert_eq!(newer_version(&installed, "v0.1.3"), Ok(None));
        assert_eq!(newer_version(&installed, "v0.1.2"), Ok(None));
        assert!(newer_version(&installed, "v0.2").is_err());
        assert!(newer_version(&installed, "v0.1.10-beta.1").is_err());
    }
}
