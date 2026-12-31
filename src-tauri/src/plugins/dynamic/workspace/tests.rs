use super::*;

fn markdown_workspace(root: PathBuf) -> Workspace {
    Workspace::new(
        root,
        WorkspaceSpec {
            multiple: false,
            location_label: None,
            extensions: vec!["md".into(), "markdown".into()],
        },
    )
}

#[test]
fn scoped_binary_io_and_collision_protection() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let mut files = Workspace::new(
        root.clone(),
        WorkspaceSpec {
            multiple: false,
            location_label: None,
            extensions: vec!["bin".into()],
        },
    );
    fs::write(root.join("secret.txt"), "private").unwrap();
    files.scan().unwrap();
    assert!(files.files.is_empty());
    let create = |name: &str| WorkspaceRequest::CreateFile {
        workspace: digest(root.as_os_str().as_encoded_bytes()),
        folder: String::new(),
        name: name.into(),
        content: "AP8=".into(),
    };
    for invalid in ["../file.bin", "x.md", "CON.bin", "a/b.bin"] {
        assert!(files.handle(create(invalid), None).is_err())
    }
    let id = files
        .handle(create("raw.bin"), None)
        .unwrap()
        .as_str()
        .unwrap()
        .to_owned();
    assert!(files.handle(create("raw.bin"), None).is_err());
    files.scan().unwrap();
    let result = files
        .handle(WorkspaceRequest::ReadBytes { id: id.clone() }, None)
        .unwrap();
    assert_eq!(result["content"], "AP8=");
    let rev = result["revision"].as_str().unwrap().to_owned();
    assert!(files
        .handle(
            WorkspaceRequest::Rename {
                id: id.clone(),
                revision: rev.clone(),
                title: "foo.txt".into()
            },
            None
        )
        .is_err());
    let update = || WorkspaceRequest::WriteBytes {
        id: id.clone(),
        revision: rev.clone(),
        content: "AQI=".into(),
    };
    files.handle(update(), None).unwrap();
    assert!(files.handle(update(), None).is_err());
    assert_eq!(fs::read(root.join("raw.bin")).unwrap(), vec![1, 2]);
    assert!(!files.scope.markdown_only());
    assert!(store(
        &root,
        &root.join("xx.bin"),
        &vec![0; 8 * 1024 * 1024 + 1],
        None
    )
    .is_err());
    files.scope.extensions = vec!["*".into()];
    assert!(!files.scope.markdown_only());
    files.scan().unwrap();
    assert_eq!(files.files.len(), 2);
}

#[test]
fn reviewed_folders_cover_the_entire_subtree() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let group = root.join("group");
    fs::create_dir_all(group.join("nested")).unwrap();
    let file = group.join("nested/plan.md");
    fs::write(&file, "one").unwrap();
    let files = Workspace::new(
        root,
        WorkspaceSpec {
            multiple: false,
            location_label: None,
            extensions: vec!["md".into()],
        },
    );
    let inspect = || FolderSnapshot::inspect(&files, "group", true);
    let snapshot = inspect().unwrap();
    assert_eq!(snapshot.items.len(), 1);
    fs::write(&file, "two").unwrap();
    assert_ne!(inspect().unwrap().revision, snapshot.revision);
    assert!(FolderSnapshot::inspect(&files, "", true).is_err());
    let extra = group.join("outside.markdown");
    fs::write(&extra, [0xff]).unwrap();
    assert!(inspect()
        .err()
        .unwrap()
        .contains("outside the workspace grant"));
    fs::remove_file(extra).unwrap();
    fs::write(group.join("photo.png"), "image").unwrap();
    assert!(inspect().is_err());
}

#[test]
fn move_folder_into_another_group_and_back_to_root() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    fs::create_dir_all(root.join("A/nested")).unwrap();
    fs::create_dir_all(root.join("B")).unwrap();
    fs::write(root.join("A/nested/Plan.md"), b"plan").unwrap();
    fs::write(root.join("A/image.png"), [254, 255]).unwrap();
    let mut files = markdown_workspace(root.clone());
    let workspace = digest(root.as_os_str().as_encoded_bytes());
    assert!(folders::move_target("", "B").is_err());
    assert!(folders::move_target("A", "A").is_err());
    assert!(folders::move_target("A", "A/nested").is_err());
    assert!(folders::move_target("A", "Archive").is_ok());
    let nested = Path::new("B").join("A");
    let nested = nested.to_str().unwrap();
    for (from, parent, expected) in [("A", "B", nested), (nested, "", "A")] {
        files.scan().unwrap();
        files.validate_folder(&workspace, parent).unwrap();
        let to = folders::move_target(from, parent).unwrap();
        assert_eq!(to, Path::new(expected));
        let snapshot = FolderSnapshot::inspect(&files, from, false).unwrap();
        assert!(snapshot.requires_confirmation(false));
        let dest = root.join(to);
        let map = snapshot.apply(&files, from, Some(&dest)).unwrap();
        assert_eq!(map.as_object().unwrap().len(), 1);
        assert_eq!(fs::read(dest.join("nested/Plan.md")).unwrap(), b"plan");
        assert_eq!(fs::read(dest.join("image.png")).unwrap(), [254, 255]);
        assert!(!root.join(from).exists());
    }
}

#[test]
fn folder_commands_require_consent_and_only_map_granted_documents() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let before = root.join("Design");
    let after = root.join("UI-UX");
    fs::create_dir_all(before.join("nested")).unwrap();
    let note = before.join("nested/Plan.md");
    let body = "![same](../photo.png)\r\n";
    fs::write(&note, body).unwrap();
    let mut files = markdown_workspace(root.clone());
    files.scan().unwrap();
    let inspect = || FolderSnapshot::inspect(&files, "Design", false).unwrap();
    assert!(FolderSnapshot::inspect(&files, "", false).is_err());
    assert!(!inspect().requires_confirmation(false));
    assert!(inspect().requires_confirmation(true));
    fs::write(before.join("photo.png"), [0xff]).unwrap();
    let snapshot = inspect();
    assert!(snapshot.requires_confirmation(false));
    assert_eq!(snapshot.items.len(), 1);
    fs::write(before.join("photo.png"), [0xaf, 0xff]).unwrap();
    assert_ne!(snapshot.revision, inspect().revision);
    fs::create_dir(root.join("Taken")).unwrap();
    assert_eq!(
        inspect()
            .apply(&files, "Design", Some(&root.join("Taken")))
            .unwrap_err(),
        TAKEN
    );
    assert!(inspect()
        .apply(&files, "Design", Some(&before.join("nested")))
        .is_err());
    let mapped = inspect().apply(&files, "Design", Some(&after)).unwrap();
    assert_eq!(mapped.as_object().unwrap().len(), 1);
    let saved = after.join("nested/Plan.md");
    assert_eq!(
        mapped[digest(note.as_os_str().as_encoded_bytes())],
        digest(saved.as_os_str().as_encoded_bytes())
    );
    assert_eq!(fs::read(saved).unwrap(), body.as_bytes());
    assert_eq!(fs::read(after.join("photo.png")).unwrap(), [0xaf, 0xff]);
    assert!(files.stale.load(Ordering::Acquire));
}

#[cfg(unix)]
#[test]
fn folder_commands_reject_links_including_unindexed_entries() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    fs::create_dir(root.join("Team")).unwrap();
    std::os::unix::fs::symlink(&root, root.join("Team/link")).unwrap();
    let files = markdown_workspace(root);
    assert!(FolderSnapshot::inspect(&files, "Team", false).is_err());
}

#[test]
fn workspace_names_and_collisions_have_specific_errors() {
    assert!(valid_name("UI/UX").unwrap_err().contains('/'));
    assert!(valid_name("COM1.md").unwrap_err().contains("reserved"));
    assert!(valid_name(".test").unwrap_err().contains("dot"));
    assert_eq!(valid_name("  设计 计划 📝  "), Ok("设计 计划 📝"));
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let mut files = markdown_workspace(root.clone());
    let create = || WorkspaceRequest::CreateFolder {
        workspace: digest(root.as_os_str().as_encoded_bytes()),
        parent: String::new(),
        name: "Team".into(),
    };
    files.handle(create(), None).unwrap();
    assert_eq!(files.handle(create(), None).unwrap_err(), TAKEN);
    let file = root.join("Plan.md");
    write(&root, &file, "keep", None).unwrap();
    assert_eq!(write(&root, &file, "overwrite", None).unwrap_err(), TAKEN);
    assert_eq!(fs::read_to_string(file).unwrap(), "keep");
}

#[test]
fn widget_index_exposes_only_readable_titles_and_flag_metadata() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    fs::create_dir(root.join("private")).unwrap();
    let path = root.join("private/Plan.md");
    fs::write(&path, "---\ntags: [confidential]\n---\nBody").unwrap();
    fs::write(root.join("Bad.markdown"), [0xff]).unwrap();
    let mut files = markdown_workspace(root);
    files.scan().unwrap();
    let id = digest(path.as_os_str().as_encoded_bytes());
    let index = files.widget_items(
        &HashSet::from([format!("flag:{id}:star")]),
        &["star".into()],
    );
    assert_eq!(index["items"].as_array().unwrap().len(), 1);
    let item = &index["items"][0];
    assert_eq!(item.as_object().unwrap().len(), 4);
    assert_eq!(item["id"], id);
    assert_eq!(item["title"], "Plan");
    assert_eq!(item["flags"], json!(["star"]));
    assert!(item["modified"].is_u64());
}

#[test]
fn workspace_search_matches_nested_files_and_refreshes_tags_and_body() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().canonicalize().unwrap();
    fs::create_dir(root.join("projects")).unwrap();
    fs::write(
        root.join("projects/Plan.md"),
        "---\ntags: [launch, Q4]\n---\nMilestone",
    )
    .unwrap();
    fs::write(root.join("Other.markdown"), "plan").unwrap();
    let mut files = markdown_workspace(root.clone());
    files.scan().unwrap();
    assert_eq!(files.matches("PLAN").len(), 2);
    assert_eq!(files.matches("projects #LAUNCH milestone").len(), 1);
    assert!(files.matches("#milestone").is_empty());
    assert_eq!(
        Path::new(&files.matches("projects milestone")[0].1.relative),
        Path::new("projects/Plan.md")
    );
    fs::write(root.join("projects/Plan.md"), "Updated budget").unwrap();
    files.scan().unwrap();
    assert!(files.matches("milestone").is_empty());
    assert!(files.matches("#launch").is_empty());
    assert_eq!(files.matches("budget").len(), 1);
}

#[test]
fn organization_does_not_require_decoding_the_file() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().canonicalize().unwrap();
    fs::create_dir(root.join("Archive")).unwrap();
    let mut files = Workspace::new(
        root.clone(),
        WorkspaceSpec {
            multiple: false,
            location_label: None,
            extensions: vec!["*".into()],
        },
    );
    for name in ["binary.md", "data", "photo.png", "spec.pdf"] {
        fs::write(root.join(name), [0xff, 0, 0x80]).unwrap();
    }
    let listing = files
        .handle(
            WorkspaceRequest::Search {
                query: String::new(),
                refresh: true,
            },
            None,
        )
        .unwrap();
    let entries = listing["items"].as_array().unwrap();
    assert_eq!(entries.len(), 4);
    for item in entries {
        let name = item["path"].as_str().unwrap();
        if name == "binary.md" {
            assert!(item["problem"].is_string());
        }
        let request = WorkspaceRequest::MoveDocument {
            workspace: listing["workspace"].as_str().unwrap().into(),
            id: item["id"].as_str().unwrap().into(),
            revision: item["revision"].as_str().unwrap().into(),
            folder: "Archive".into(),
        };
        files.handle(request, None).unwrap();
        assert!(!root.join(name).exists());
        assert_eq!(
            fs::read(root.join("Archive").join(name)).unwrap(),
            [0xff, 0, 0x80]
        );
    }
}

#[test]
fn move_preserves_exact_bytes_and_checks_source_and_destination() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().canonicalize().unwrap();
    let path = root.join("Plan.MARKDOWN");
    let text = "\u{feff}---\r\n# custom\r\ntags: [work]\r\n---\r\nBody\n";
    fs::write(&path, text).unwrap();
    fs::create_dir_all(root.join("Work/Team")).unwrap();
    let mut files = markdown_workspace(root.clone());
    files.scan().unwrap();
    let id = digest(path.as_os_str().as_encoded_bytes());
    let request = |id: &str, folder: &str| WorkspaceRequest::MoveDocument {
        workspace: digest(root.as_os_str().as_encoded_bytes()),
        id: id.into(),
        folder: folder.into(),
        revision: digest(text.as_bytes()),
    };
    let dir = Path::new("Work").join("Team");
    let group = dir.to_str().unwrap();
    let target = root.join(group).join("Plan.MARKDOWN");
    assert!(files.handle(request(&id, ".."), None).is_err());
    fs::write(&path, "external").unwrap();
    assert!(files.handle(request(&id, group), None).is_err());
    fs::write(&path, text).unwrap();
    fs::write(&target, "occupied").unwrap();
    assert!(files.handle(request(&id, group), None).is_err());
    assert_eq!(fs::read_to_string(&target).unwrap(), "occupied");
    fs::remove_file(&target).unwrap();
    let next = files.handle(request(&id, group), None).unwrap();
    assert!(!path.exists());
    assert_eq!(fs::read_to_string(&target).unwrap(), text);
    files.scan().unwrap();
    assert_eq!(
        files
            .handle(request(next.as_str().unwrap(), ""), None)
            .unwrap(),
        id
    );
    assert_eq!(fs::read_to_string(path).unwrap(), text);
}

#[test]
fn organize_documents_without_overwriting_files_or_losing_metadata() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().canonicalize().unwrap();
    let mut files = markdown_workspace(root.clone());
    let workspace = digest(root.as_os_str().as_encoded_bytes());
    let create = |parent: &str, name: &str| WorkspaceRequest::CreateFolder {
        workspace: workspace.clone(),
        parent: parent.into(),
        name: name.into(),
    };
    files.scan().unwrap();
    for (parent, name) in [("", "../escape"), ("", "."), ("..", "child"), ("", "x/y")] {
        assert!(files.handle(create(parent, name), None).is_err());
    }
    files.handle(create("", "Work"), None).unwrap();
    files.scan().unwrap();
    let group = files.handle(create("Work", "Team"), None).unwrap();
    let folder = group.as_str().unwrap();
    let original = root.join("Plan.MARKDOWN");
    let content = "\u{feff}---\r\n# Keep me\r\npriority: 2\r\ntags:\r\n  - old\r\n---\r\nBody\r\n";
    fs::write(&original, content).unwrap();
    files.scan().unwrap();
    let id = files.matches("old")[0].0.clone();
    let doc = files
        .handle(WorkspaceRequest::ReadDocument { id: id.clone() }, None)
        .unwrap();
    assert_eq!(doc["body"], "Body\r\n");
    assert_eq!(doc["tags"][0], "old");
    let duplicate = || WorkspaceRequest::CreateDocument {
        workspace: workspace.clone(),
        folder: folder.into(),
        title: "Plan.MARKDOWN".into(),
        tags: vec!["other".into()],
        header: String::new(),
        body: "Other".into(),
    };
    files.handle(duplicate(), None).unwrap();
    let update = |title: &str| WorkspaceRequest::UpdateDocument {
        workspace: workspace.clone(),
        folder: folder.into(),
        title: title.into(),
        tags: vec![" Team ".into(), "team".into(), "#release".into()],
        id: id.clone(),
        revision: doc["revision"].as_str().unwrap().into(),
        body: "Next\n".into(),
    };
    assert!(files.handle(update("Plan.MARKDOWN"), None).is_err());
    assert_eq!(fs::read_to_string(&original).unwrap(), content);
    fs::write(&original, "External").unwrap();
    assert!(files.handle(update("New.MARKDOWN"), None).is_err());
    fs::write(&original, content).unwrap();
    let mut undo = None;
    let moved = files
        .apply(update("New.MARKDOWN"), None, &mut undo)
        .unwrap();
    assert!(!original.exists());
    assert_ne!(id, moved);
    assert_eq!(fs::read_to_string(root.join(folder).join("New.MARKDOWN")).unwrap(),
            "\u{feff}---\r\n# Keep me\r\npriority: 2\r\ntags: [\"Team\",\"release\"]\r\n---\r\nNext\r\n");
    files.scan().unwrap();
    assert_eq!(
        files.matches("work #team next")[0].0,
        moved.as_str().unwrap()
    );
    assert_eq!(files.matches("#other").len(), 1);
    undo.unwrap().restore(&mut files).unwrap();
    assert_eq!(fs::read_to_string(&original).unwrap(), content);
    files.scan().unwrap();
    let mut undo = None;
    files
        .apply(update("New.MARKDOWN"), None, &mut undo)
        .unwrap();
    files.scan().unwrap();
    let edited = root.join(folder).join("New.MARKDOWN");
    fs::write(&edited, "Changed outside Beam").unwrap();
    assert!(undo.unwrap().restore(&mut files).is_err());
    assert_eq!(fs::read_to_string(edited).unwrap(), "Changed outside Beam");
    assert!(!original.exists());
}

#[test]
fn front_matter_is_optional_and_invalid_yaml_is_never_rewritten() {
    let plain = Document::parse("Body").unwrap();
    assert_eq!(plain.render(&[], plain.body).unwrap(), "Body");
    let tagged = plain
        .render(&["a: b".into(), "true".into()], plain.body)
        .unwrap();
    let doc = Document::parse(&tagged).unwrap();
    assert_eq!(doc.tags, ["a: b", "true"]);
    assert_eq!(doc.render(&[], doc.body).unwrap(), "Body");
    assert!(Document::parse("---\ntags: [oops\n---\nBody").is_err());
    assert!(Document::parse("---\ntags: {key: value}\n---\nBody").is_err());
    let nested = Document::parse("---\nother:\n  tags: [keep]\ntags: [old]\n---\nx").unwrap();
    assert_eq!(
        nested.render(&[], "x").unwrap(),
        "---\nother:\n  tags: [keep]\n---\nx"
    );
}

#[test]
fn scan_search_save_and_detect_conflicts() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().canonicalize().unwrap();
    fs::create_dir(root.join("sub")).unwrap();
    let path = root.join("sub/meeting.MARKDOWN");
    fs::write(&path, "\u{feff}Before\r\n").unwrap();
    fs::write(root.join("before.txt"), "Before").unwrap();
    let mut files = markdown_workspace(root);
    let result = files
        .handle(
            WorkspaceRequest::Search {
                query: "meeting before".into(),
                refresh: true,
            },
            None,
        )
        .unwrap();
    assert_eq!(result["items"].as_array().unwrap().len(), 1);
    let id = result["items"][0]["id"].as_str().unwrap().to_owned();
    let read = files
        .handle(WorkspaceRequest::ReadDocument { id: id.clone() }, None)
        .unwrap();
    let revision = read["revision"].as_str().unwrap().to_owned();
    let save = || WorkspaceRequest::UpdateDocument {
        workspace: result["workspace"].as_str().unwrap().into(),
        folder: "sub".into(),
        title: "meeting.MARKDOWN".into(),
        tags: vec![],
        id: id.clone(),
        revision: revision.clone(),
        body: "Edited\n".into(),
    };
    files.handle(save(), None).unwrap();
    assert_eq!(fs::read_to_string(&path).unwrap(), "\u{feff}Edited\r\n");
    fs::write(&path, "External").unwrap();
    assert_eq!(files.handle(save(), None).unwrap_err(), CONFLICT);
    assert!(write(&files.root, &path, "duplicate", None).is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), "External");
    assert!(destination(&files.root, "", "../escape").is_err());
}
#[cfg(unix)]
#[test]
fn skip_linked_files_and_directories() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().canonicalize().unwrap();
    let directory = root.join("notes");
    fs::create_dir(&directory).unwrap();
    let outside = root.join("outside.md");
    fs::write(&outside, "secret").unwrap();
    std::os::unix::fs::symlink(&outside, directory.join("alias.md")).unwrap();
    std::os::unix::fs::symlink(&root, directory.join("linked")).unwrap();
    let mut files = markdown_workspace(directory);
    files.scan().unwrap();
    assert!(files.files.is_empty());
    assert!(destination(&files.root, "linked", "file").is_err());
}

#[test]
fn file_flags_follow_moves_and_trash_within_one_plugin() {
    let dir = tempfile::tempdir().unwrap();
    let db = crate::db::Database::open(&dir.path().join("fixtures.db")).unwrap();
    for plugin in ["fixture", "other"] {
        for key in [
            "flag:a:star",
            "flag:a:recent",
            "flag:b:star",
            "draft:a",
            "flag:c:star",
        ] {
            db.plugin_kv_set(plugin, key, "1").unwrap();
        }
    }
    transfer_flags(&db, "fixture", &json!({"a":"next","b":null})).unwrap();
    assert_eq!(
        db.plugin_kv_list("fixture").unwrap(),
        [
            "draft:a",
            "flag:c:star",
            "flag:next:recent",
            "flag:next:star"
        ]
    );
    assert_eq!(db.plugin_kv_list("other").unwrap().len(), 5);
}

#[test]
fn locations_discover_only_real_direct_children_and_keep_the_active_child() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    fs::write(root.join("loose.md"), "outside").unwrap();
    fs::create_dir(root.join(".private")).unwrap();
    assert!(grants::children(&root).unwrap().is_empty());
    let first = root.join("A");
    fs::create_dir_all(first.join("Group")).unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(&first, root.join("Alias")).unwrap();
    let paths = grants::children(&root).unwrap();
    assert_eq!(paths, [first.to_str().unwrap()]);
    assert_eq!(
        grants::initial_child(&paths, None).as_deref(),
        first.to_str()
    );
    fs::create_dir(root.join("B")).unwrap();
    let paths = grants::children(&root).unwrap();
    assert_eq!(paths.len(), 2);
    assert_eq!(grants::initial_child(&paths, None), None);
    assert_eq!(
        grants::initial_child(&paths, first.to_str()).as_deref(),
        first.to_str()
    );
    assert_eq!(grants::initial_child(&paths, root.to_str()), None);
}

#[test]
fn empty_location_does_not_grant_access_to_the_parent_and_can_be_revoked() {
    let temp = tempfile::tempdir().unwrap();
    let mut db = crate::db::Database::open(&temp.path().join("state.db")).unwrap();
    let tx = db.0.transaction().unwrap();
    retention::save(&tx, "fixture", 1, Some("parent"), None).unwrap();
    let count = |table: &str| {
        tx.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| {
            r.get::<_, u32>(0)
        })
        .unwrap()
    };
    assert_eq!(count("workspace_locations"), 1);
    assert_eq!(count("workspace_grants"), 0);
    retention::forget(&tx, "fixture").unwrap();
    assert_eq!(count("workspace_locations"), 0);
    retention::save(&tx, "fixture", 1, Some("parent"), Some("parent/A")).unwrap();
    assert_eq!(count("workspace_grants"), 1);
    retention::forget(&tx, "fixture").unwrap();
    assert_eq!(count("workspace_grants"), 0);
}

#[test]
fn standalone_bookmarks_do_not_grant_parent_access() {
    let old = json!({
        "root": "/example/child", "source": "file", "extensions": ["md"],
        "write": true, "worker": vec![0;32]
    });
    let bookmark: retention::Folder = serde_json::from_value(old).unwrap();
    let saved = serde_json::to_value(bookmark).unwrap();
    assert_eq!(saved["root"], "/example/child");
    assert!(saved["location"].is_null());
}
