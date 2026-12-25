//! Local only. Run the ignored latency tests in release mode, one thread at a time.
use super::*;
use std::{fs, hint::black_box, time::Instant};

fn sample(name: &str, mut run: impl FnMut()) {
    let mut times = Vec::new();
    for i in 0..33 {
        let start = Instant::now();
        run();
        if i >= 3 {
            times.push(start.elapsed().as_secs_f64() * 1_000_000.);
        }
    }
    times.sort_by(f64::total_cmp);
    println!(
        "{name:24} p50 {:8.1} µs  p95 {:8.1} µs",
        times[15], times[28]
    );
}

#[test]
#[ignore = "release-mode performance measurement"]
fn command_latency() {
    let profile = tempfile::tempdir().unwrap();
    let db_path = profile.path().join("beam.sqlite");
    let paths = PluginPaths {
        builtin_dir: profile.path().join("resources"),
        user_dir: profile.path().join("plugins"),
        data_dir: profile.path().join("plugin-data"),
    };
    let mut pins = Vec::new();
    for n in 0..10 {
        let plugin = format!("fixture-{n}");
        let dir = paths.user_dir.join(&plugin);
        fs::create_dir_all(dir.join("dist")).unwrap();
        fs::write(dir.join("dist/index.js"), "/* fixture */").unwrap();
        let commands: Vec<_> = (0..10)
            .map(|i| {
                let id = format!("action-{i}");
                let name = format!("Fixture {n} Action {i}");
                pins.push(command_id(&plugin, &id));
                serde_json::json!({"id": id, "name": name})
            })
            .collect();
        let manifest = serde_json::json!({
            "apiVersion": 1, "id": plugin, "version": "1.0.0", "name": format!("Fixture {n}"),
            "description": "Benchmark", "icon":"puzzle", "entry":"dist/index.js",
            "permissions": [], "commands": commands
        });
        fs::write(dir.join("manifest.json"), manifest.to_string()).unwrap();
    }
    let start = || {
        let db = Database::open(&db_path).unwrap();
        let registry = Registry::with_paths(&db, paths.clone()).unwrap();
        let index = Index::new(db).unwrap();
        let query = "Fixture 3 Action 4";
        let hits = index.search(query.into(), SearchScope::All, 1);
        let response = registry.search(query, SearchScope::All, hits);
        assert!(!response.commands.is_empty());
        black_box(response.ranked());
        registry
    };
    sample("open to first command", || {
        black_box(start());
    });
    let registry = start();
    for count in [1, 10, 50, 100] {
        sample(&format!("{count} favorites"), || {
            let rows = registry.favorites(&pins[..count], vec![]);
            assert_eq!(black_box(rows).commands.len(), count);
        });
    }

    // Measure the database step separately from command matching and rendering.
    let db = Database::open(&db_path).unwrap();
    let tx = db.0.unchecked_transaction().unwrap();
    for (i, command) in pins.iter().take(50).enumerate() {
        let path = format!("/fixture/{i}");
        tx.execute("INSERT INTO entries VALUES (?1, 'File', 'file')", [&path])
            .unwrap();
        tx.execute(
            "INSERT INTO favorites (id) VALUES (?1), (?2)",
            [command, &path],
        )
        .unwrap();
    }
    tx.commit().unwrap();
    sample("100 mixed pins (SQL)", || {
        let (ids, files) = black_box(db.favorite_items().unwrap());
        assert_eq!((ids.len(), files.len()), (100, 50));
    });
}
