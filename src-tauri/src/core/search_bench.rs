//! Run with cargo test --release --lib search_latency -- --ignored --nocapture
use super::ranking::Ranking;
use super::search::{
    prepare, search, ItemKind, ItemRecord, SearchFilters, SearchScope, SearchToken,
};
use std::{hint::black_box, sync::atomic::AtomicU32, time::Instant};

fn fixture(i: usize) -> ItemRecord {
    let apps = [
        "System Settings",
        "Messages",
        "Visual Studio Code",
        "Google Chrome",
        "Slack",
    ];
    if let Some(name) = apps.get(i) {
        return ItemRecord {
            name: name.to_string(),
            path: format!("/Applications/{name}.app"),
            kind: ItemKind::App,
        };
    }
    let (kind, name) = match i % 10 {
        0 => (ItemKind::Folder, "images".into()),
        1 => (ItemKind::Folder, "settings".into()),
        2 => (ItemKind::File, "settings.json".into()),
        3 => (ItemKind::File, "images.md".into()),
        4 => (ItemKind::File, format!("screenshot-{i}.png")),
        _ => (ItemKind::File, format!("document-{i}.pdf")),
    };
    let parent = if i == 990 {
        "Holiday Memories"
    } else {
        "Archive"
    };
    ItemRecord {
        path: format!("/Projects/{i}/{parent}/{name}"),
        name,
        kind,
    }
}

#[test]
#[ignore = "release-mode performance measurement"]
fn search_latency() {
    let roots = ["/Projects".into()];
    let ranking = Ranking::default();
    let filters = SearchFilters::default();
    let queries = [
        "s",
        "scr",
        "settings",
        "chrome",
        "vsc",
        "mesages",
        "images",
        "holiday memories images",
        "images holiday memories",
        "zzqxx",
        "cancelled",
    ];
    for size in [10_000, 100_000, 250_000] {
        let items = prepare((0..size).map(fixture).collect());
        let mut timings = vec![Vec::new(); queries.len()];
        for round in 0..33 {
            for (i, query) in queries.iter().enumerate() {
                let latest = AtomicU32::new(if *query == "cancelled" { 2 } else { 1 });
                let start = Instant::now();
                black_box(search(
                    &items,
                    &roots,
                    &ranking,
                    &filters,
                    *query,
                    SearchScope::All,
                    SearchToken::new(1, &latest),
                ));
                if round >= 3 {
                    timings[i].push(start.elapsed().as_secs_f64() * 1000.0);
                }
            }
        }
        for (query, mut ms) in queries.iter().zip(timings) {
            ms.sort_by(f64::total_cmp);
            println!(
                "{size:6} {query:24} p50 {:6.2} ms  p95 {:6.2} ms",
                ms[15], ms[28]
            );
        }
    }
}
