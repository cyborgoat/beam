// This is the only place that understands the pre-worker shortcut schema.
use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};

pub(super) fn migrate(db: &Connection) -> Result<()> {
    if !db.table_exists(None, "quicklinks")? {
        return Ok(());
    }
    let tx = db.unchecked_transaction()?;
    // A deleted last shortcut must stay deleted on the first worker launch.
    tx.execute_batch(
        "INSERT OR IGNORE INTO plugin_item_sets(plugin)
         SELECT 'quicklinks' WHERE EXISTS (SELECT 1 FROM sqlite_sequence WHERE name='quicklinks' AND seq>0)
           OR EXISTS (SELECT 1 FROM quicklinks);
         CREATE TABLE IF NOT EXISTS quicklink_details (id INTEGER PRIMARY KEY, icon TEXT NOT NULL, prompt TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS quicklink_icons (key TEXT PRIMARY KEY, png BLOB NOT NULL);",
    )?;
    {
        let mut stmt = tx.prepare(
            "SELECT q.id,q.name,q.url,q.version,coalesce(d.icon,'link'),coalesce(d.prompt,''),
                    coalesce(c.alias,''),coalesce(c.enabled,1),i.png
             FROM quicklinks q LEFT JOIN quicklink_details d ON q.id=d.id
             LEFT JOIN quicklink_icons i ON d.icon=i.key
             LEFT JOIN command_preferences c ON c.id='beam.quicklinks/'||q.id",
        )?;
        let mut rows = stmt.query([])?;
        while let Some(r) = rows.next()? {
            let id = r.get::<_, u32>(0)?.to_string();
            let icon = match r.get::<_, Option<Vec<u8>>>(8)? {
                Some(png) => format!("upload:{}", STANDARD.encode(png)),
                None => r.get(4)?,
            };
            let data =
                serde_json::json!({"url":r.get::<_,String>(2)?, "prompt":r.get::<_,String>(5)?});
            let item = serde_json::json!({
                "id":id, "name":r.get::<_,String>(1)?, "version":r.get::<_,u32>(3)?,
                "icon":icon, "alias":r.get::<_,String>(6)?, "enabled":r.get::<_,bool>(7)?, "data":data.to_string()
            });
            tx.execute(
                "INSERT INTO plugin_items VALUES ('quicklinks',?1,?2)",
                params![id, item.to_string()],
            )?;
        }
    }
    tx.execute_batch(
        "DELETE FROM command_preferences WHERE id GLOB 'beam.quicklinks/[0-9]*';
         DROP TABLE quicklink_details;
         DROP TABLE quicklink_icons;
         DROP TABLE quicklinks;",
    )?;
    tx.commit()
}

#[test]
fn migration_preserves_items_and_runs_once() {
    let db = Database::open(Path::new(":memory:")).unwrap();
    db.0.execute_batch("CREATE TABLE quicklinks(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT,url TEXT,version INTEGER);
        INSERT INTO quicklinks VALUES(4,'Docs','https://example.org',3);
        INSERT INTO command_preferences VALUES('beam.quicklinks/4','docs',0);").unwrap();
    migrate(&db.0).unwrap();
    migrate(&db.0).unwrap();
    let raw: String =
        db.0.query_row("SELECT value FROM plugin_items WHERE id='4'", [], |r| {
            r.get(0)
        })
        .unwrap();
    let item: serde_json::Value = serde_json::from_str(&raw).unwrap();
    assert_eq!(item["alias"], "docs");
    assert_eq!(item["enabled"], false);
    assert!(!db.0.table_exists(None, "quicklinks").unwrap());
}

#[test]
fn removing_the_last_legacy_item_suppresses_initial_items() {
    let db = Database::open(Path::new(":memory:")).unwrap();
    db.0.execute_batch(
        "CREATE TABLE quicklinks(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT,url TEXT,version INTEGER);
         INSERT INTO quicklinks VALUES(1,'Docs','https://example.org',1);
         DELETE FROM quicklinks;",
    ).unwrap();
    migrate(&db.0).unwrap();
    assert!(db
        .0
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM plugin_item_sets WHERE plugin='quicklinks')",
            [],
            |row| row.get::<_, bool>(0),
        )
        .unwrap());
}
