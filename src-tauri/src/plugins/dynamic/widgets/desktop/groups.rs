use super::layout::*;
use super::*;

pub(super) fn read(db: &Database) -> rusqlite::Result<Vec<Group>> {
    let mut stmt = db.0.prepare(
        "SELECT g.id,g.vertical,g.far_edge,g.x,g.y,m.plugin,m.widget,l.layout
         FROM widget_groups g JOIN widget_group_members m ON g.id=m.group_id
         LEFT JOIN widget_group_layouts l ON l.group_id=g.id
         ORDER BY g.id,m.ordinal",
    )?;
    let mut rows = stmt.query([])?;
    let mut rows_by_group: Vec<(i64, Edge, Point, Option<String>, Vec<String>)> = Vec::new();
    while let Some(row) = rows.next()? {
        let id: i64 = row.get(0)?;
        if rows_by_group.last().is_none_or(|g| g.0 != id) {
            rows_by_group.push((
                id,
                Edge {
                    vertical: row.get(1)?,
                    far: row.get(2)?,
                },
                Point::new(row.get(3)?, row.get(4)?),
                row.get(7)?,
                vec![],
            ));
        }
        rows_by_group.last_mut().unwrap().4.push(format!(
            "{PREFIX}{}:{}",
            row.get::<_, String>(5)?,
            row.get::<_, String>(6)?
        ));
    }
    let mut groups = vec![];
    for (_, edge, anchor, layout, members) in rows_by_group {
        // The membership table remains authoritative after placement deletion.
        // Original groups without a saved tree are already straight lines.
        let root = layout
            .and_then(|raw| serde_json::from_str::<Node>(&raw).ok())
            .and_then(|mut root| {
                root.retain(&|id| members.iter().any(|m| m == id));
                (root.members() == members).then_some(root)
            })
            .unwrap_or_else(|| Node::Line(edge, members.into_iter().map(Node::Card).collect()));
        groups.push(Group { root, anchor });
    }
    Ok(groups)
}

fn key(label: &str) -> (&str, &str) {
    // Labels come exclusively from saved placements.
    label[PREFIX.len()..].split_once(':').unwrap()
}

// Membership, order and individual fallback positions must survive a restart together.
#[cfg(test)]
fn write(db: &Database, before: &[Group], after: &[Group], tiles: &Tiles) -> rusqlite::Result<()> {
    write_layout(db, before, after, tiles, &[])
}

fn write_layout(
    db: &Database,
    before: &[Group],
    after: &[Group],
    tiles: &Tiles,
    pins: &[&Placement],
) -> rusqlite::Result<()> {
    let tx = db.0.unchecked_transaction()?;
    for group in before.iter().filter(|g| !after.contains(g)) {
        let (plugin, widget) = key(group.root.members()[0]);
        tx.execute(
            "DELETE FROM widget_groups WHERE id=(
                SELECT group_id FROM widget_group_members WHERE plugin=?1 AND widget=?2
             )",
            params![plugin, widget],
        )?;
    }
    for group in after
        .iter()
        .filter(|g| g.root.members().len() > 1 && !before.contains(g))
    {
        tx.execute(
            "INSERT INTO widget_groups(vertical,far_edge,x,y) VALUES (?1,?2,?3,?4)",
            params![
                group.root.edge().vertical,
                group.root.edge().far,
                group.anchor.x,
                group.anchor.y
            ],
        )?;
        let id = tx.last_insert_rowid();
        tx.execute(
            "INSERT INTO widget_group_layouts(group_id,layout) VALUES (?1,?2)",
            params![
                id,
                serde_json::to_string(&group.root)
                    .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?
            ],
        )?;
        for (ordinal, label) in group.root.members().into_iter().enumerate() {
            let (plugin, widget) = key(label);
            tx.execute(
                "INSERT INTO widget_group_members(plugin,widget,ordinal,group_id) VALUES (?1,?2,?3,?4)",
                params![plugin,widget,ordinal as i64,id],
            )?;
        }
    }
    for (label, rect) in tiles {
        let (plugin, widget) = key(label);
        tx.execute(
            "UPDATE widget_placements SET x=?3,y=?4 WHERE plugin=?1 AND widget=?2 AND hidden=0",
            params![plugin, widget, rect.x, rect.y],
        )?;
    }
    for p in pins {
        pin_group(&tx, &p.plugin, &p.widget, p.pinned)?;
    }
    tx.commit()
}

pub(super) struct Desktop {
    placements: Vec<Placement>,
    pub groups: Vec<Group>,
    pub cards: Cards,
    windows: HashMap<String, WebviewWindow>,
}

impl Desktop {
    pub fn capture(app: &AppHandle, pending: Option<&str>) -> Result<Self, String> {
        let (placements, groups) = {
            let index = app.state::<Index>();
            let db = index.db.lock().unwrap();
            (
                saved(&db).map_err(error_message)?,
                read(&db).map_err(error_message)?,
            )
        };
        let mut cards = Cards::new();
        let mut windows = HashMap::new();
        for p in placements.iter().filter(|p| !p.hidden) {
            let label = p.label();
            let Some(w) = app.get_webview_window(&label) else {
                continue;
            };
            if Some(label.as_str()) != pending && !w.is_visible().map_err(error_message)? {
                continue;
            }
            let Some(monitor) = w
                .current_monitor()
                .map_err(error_message)?
                .or(w.primary_monitor().map_err(error_message)?)
            else {
                continue;
            };
            let rect = Rect::new(
                w.outer_position().map_err(error_message)?,
                w.outer_size().map_err(error_message)?,
            );
            cards.insert(
                label.clone(),
                Card {
                    rect,
                    size: widget_size(p.small, collapsed(&w).map_err(error_message)?),
                    screen: Screen::new(&monitor),
                },
            );
            windows.insert(label, w);
        }
        Ok(Self {
            placements,
            groups,
            cards,
            windows,
        })
    }

    pub fn preview(&self, labels: &[String], active: bool) {
        for label in labels {
            if let Some(w) = self.windows.get(label) {
                let _ = w.emit_to(label, "beam://widget-snap", active);
            }
        }
    }

    pub fn place(&self, tiles: &Tiles, scale: f64) -> Result<(), String> {
        for (label, rect) in tiles {
            let w = &self.windows[label];
            #[cfg(target_os = "macos")]
            let point = rect.point().to_logical::<f64>(scale);
            #[cfg(not(target_os = "macos"))]
            let point = {
                let _ = scale;
                rect.point()
            };
            w.set_position(point).map_err(error_message)?;
        }
        Ok(())
    }

    pub fn commit(&self, app: &AppHandle, groups: &[Group], tiles: &Tiles) -> Result<(), String> {
        self.commit_join(app, groups, tiles, None)
    }

    pub fn commit_join(
        &self,
        app: &AppHandle,
        groups: &[Group],
        tiles: &Tiles,
        stationary: Option<&str>,
    ) -> Result<(), String> {
        let mut pins = vec![];
        for group in groups {
            // Existing mixed groups adopt the top-left member's layer on first reflow.
            let members = || {
                self.placements
                    .iter()
                    .filter(|p| group.contains(&p.label()))
            };
            let Some(owner) = members()
                .find(|p| Some(p.label().as_str()) == stationary)
                .or_else(|| {
                    members()
                        .min_by_key(|p| (!self.cards.contains_key(&p.label()), p.y, p.x, p.label()))
                })
            else {
                continue;
            };
            if members().any(|p| p.pinned != owner.pinned) {
                pins.push(owner);
            }
        }
        let states = {
            let index = app.state::<Index>();
            let db = index.db.lock().unwrap();
            if saved(&db).map_err(error_message)? != self.placements
                || read(&db).map_err(error_message)? != self.groups
            {
                return Err("Widget layout changed.".into());
            }
            write_layout(&db, &self.groups, groups, tiles, &pins).map_err(error_message)?;
            let mut states = vec![];
            for p in saved(&db).map_err(error_message)? {
                let id = p.label();
                if !self.windows.contains_key(&id) {
                    continue;
                }
                let owner = pin_owner(&db, &p, |row| self.cards.contains_key(&row.label()))
                    .map_err(error_message)?;
                states.push((id, owner, p.pinned));
            }
            states
        };
        for (id, owner, pinned) in states {
            let w = &self.windows[&id];
            let grouped = groups.iter().any(|g| g.contains(&id));
            let _ = w.emit_to(&id, "beam://widget-grouped", (grouped, owner));
            if self
                .placements
                .iter()
                .any(|p| p.label() == id && p.pinned != pinned)
            {
                present(w, pinned).map_err(error_message)?;
                let _ = w.emit_to(&id, "beam://widget-pinned", pinned);
            }
        }
        if !pins.is_empty() {
            notify(app);
        }
        Ok(())
    }

    fn obstacles(
        &self,
        screen: Screen,
        updates: &Tiles,
        exclude: impl Fn(&str) -> bool,
    ) -> Vec<Rect> {
        self.cards
            .iter()
            .filter(|(id, c)| !exclude(id) && c.screen.area == screen.area)
            .map(|(id, c)| {
                updates
                    .iter()
                    .find(|(k, _)| k == id)
                    .map_or(c.rect, |(_, r)| *r)
            })
            .collect()
    }

    // Detaching through the header and pulling a single member out share this
    // path. Compact the original line first, then find room for the freed card.
    pub fn detach(&self, app: &AppHandle, label: &str, drop: Card) -> Result<(), String> {
        let mut groups = self.groups.clone();
        let Some(i) = groups.iter().position(|g| g.contains(label)) else {
            return Ok(());
        };
        let group = &mut groups[i];
        group.root.retain(&|id| id != label);
        let mut tiles = Vec::new();
        if let Some(first) = group
            .root
            .members()
            .into_iter()
            .find_map(|id| self.cards.get(id))
        {
            let screen = first.screen;
            // Detaching an end shouldn't swap a pair of widgets. Keep the
            // remaining leading card in place and only close interior gaps.
            let mut rest = group.tiles(&self.cards, screen.scale);
            let origin = rest[0].1;
            shift(&mut rest, first.rect.x - origin.x, first.rect.y - origin.y);
            if fit(&mut rest, screen.area) {
                group.anchor = group.root.edge().anchor(bounds(&rest));
                self.place(&rest, screen.scale)?;
                tiles = rest;
            }
        }
        let obstacles = self.obstacles(drop.screen, &tiles, |id| id == label);
        let rect = drop
            .rect
            .vacant(drop.screen.area, &obstacles, gap(drop.screen.scale));
        let detached = vec![(label.to_string(), rect)];
        self.place(&detached, drop.screen.scale)?;
        tiles.extend(detached);
        groups.retain(|g| g.root.members().len() > 1);
        self.commit(app, &groups, &tiles)
    }
}

// Reflow visible members after a size, visibility, provider or monitor change.
// Window movement and header changes never need to restart a plugin worker.
pub(super) fn reflow(
    app: &AppHandle,
    changed: Option<&str>,
    pending: Option<&str>,
) -> Result<(), String> {
    let desk = Desktop::capture(app, pending)?;
    let screens = app.available_monitors().map_err(error_message)?;
    let primary = app.primary_monitor().map_err(error_message)?;
    let mut updates = Vec::new();
    let mut groups = desk.groups.clone();
    for group in &mut groups {
        let Some(m) = screens
            .iter()
            .find(|m| Screen::new(m).area.contains(group.anchor))
            .or(primary.as_ref())
        else {
            continue;
        };
        let screen = Screen::new(m);
        let mut tiles = group.tiles(&desk.cards, screen.scale);
        if tiles.is_empty() {
            continue;
        }
        let mut obstacles = desk.obstacles(screen, &updates, |id| {
            group.contains(id) || Some(id) == changed
        });
        if fit(&mut tiles, screen.area) {
            // A resize or a returning member may need more space than before.
            let b = bounds(&tiles);
            if tiles
                .iter()
                .any(|(_, r)| obstacles.iter().any(|o| o.overlaps(*r)))
            {
                let room = b.vacant(screen.area, &obstacles, gap(screen.scale));
                shift(&mut tiles, room.x - b.x, room.y - b.y);
            }
            group.anchor = group.root.edge().anchor(bounds(&tiles));
        } else {
            // A smaller replacement display might not fit the saved line.
            // Keep each header reachable and preserve the line for restoration.
            for (_, rect) in &mut tiles {
                *rect = rect.vacant(screen.area, &obstacles, gap(screen.scale));
                obstacles.push(*rect);
            }
        }
        tiles.retain(|(id, r)| desk.cards[id].rect.point() != r.point());
        desk.place(&tiles, screen.scale)?;
        updates.extend(tiles);
    }
    if let Some(id) = changed {
        if let Some(card) = desk
            .cards
            .get(id)
            .filter(|_| !groups.iter().any(|g| g.contains(id)))
        {
            let obstacles = desk.obstacles(card.screen, &updates, |k| k == id);
            let rect = card
                .rect
                .vacant(card.screen.area, &obstacles, gap(card.screen.scale));
            if rect != card.rect {
                let tile = vec![(id.to_owned(), rect)];
                desk.place(&tile, card.screen.scale)?;
                updates.extend(tile);
            }
        }
    }
    desk.commit(app, &groups, &updates)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn groups_survive_reopen_and_visibility_changes_and_dissolve_on_removal() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test.db");
        let db = Database::open(&path).unwrap();
        db.0.execute_batch("INSERT INTO widget_placements(plugin,widget,small) VALUES ('one','a',1),('two','b',1),('two','c',1);").unwrap();
        assert!(read(&db).unwrap().is_empty());
        let group = Group {
            root: Node::Line(
                Edge {
                    vertical: true,
                    far: true,
                },
                vec![
                    "widget-one:a".into(),
                    "widget-two:b".into(),
                    "widget-two:c".into(),
                ]
                .into_iter()
                .map(Node::Card)
                .collect(),
            ),
            anchor: Point::new(500, 50),
        };
        let original = vec![group.clone()];
        let mut cards = Cards::new();
        for id in group.root.members() {
            let area = Rect {
                x: 0,
                y: 0,
                w: 1600,
                h: 1000,
            };
            cards.insert(
                id.to_owned(),
                Card {
                    size: SMALL,
                    rect: area,
                    screen: Screen { area, scale: 1. },
                },
            );
        }
        write(&db, &[], &original, &group.tiles(&cards, 1.)).unwrap();
        db.0.execute("DELETE FROM widget_group_layouts", [])
            .unwrap();
        assert_eq!(read(&db).unwrap(), original);
        let mut rows = saved(&db).unwrap();
        assert_eq!(rows[1].y, Some(236));
        assert!(pin_owner(&db, &rows[0], |_| true).unwrap());
        assert!(!pin_owner(&db, &rows[1], |_| true).unwrap());
        save_change(&db, rows[1].clone(), WidgetChange::Pin, false).unwrap();
        assert!(saved(&db).unwrap().iter().all(|p| p.pinned));
        save_change(&db, rows.remove(1), WidgetChange::Hide, false).unwrap();
        save_change(&db, rows[0].clone(), WidgetChange::Unpin, false).unwrap();
        assert!(saved(&db).unwrap().iter().all(|p| !p.pinned));
        drop(db);
        let db = Database::open(&path).unwrap();
        assert_eq!(read(&db).unwrap(), original);
        let mut changed = group.clone();
        changed.anchor.x = 680;
        if let Node::Line(_, children) = &mut changed.root {
            let pair = children.split_off(1);
            children.push(Node::Line(
                Edge {
                    vertical: false,
                    far: false,
                },
                pair,
            ));
        }
        write(
            &db,
            &original,
            &[changed.clone()],
            &changed.tiles(&cards, 1.),
        )
        .unwrap();
        let updated = read(&db).unwrap();
        assert_eq!(updated, vec![changed.clone()]);
        if let Node::Line(_, ref mut nodes) = changed.root {
            nodes.push(Node::Card("widget-unknown:stale".into()));
        }
        assert!(write(&db, &updated, &[changed], &vec![]).is_err());
        assert_eq!(read(&db).unwrap(), updated);
        save_change(
            &db,
            saved(&db).unwrap().remove(1),
            WidgetChange::Remove,
            false,
        )
        .unwrap();
        assert_eq!(
            read(&db).unwrap()[0].root.members(),
            ["widget-one:a", "widget-two:c"]
        );
        db.0.execute("DELETE FROM widget_placements WHERE plugin='two'", [])
            .unwrap();
        assert!(read(&db).unwrap().is_empty());
        assert_eq!(
            db.0.query_row("SELECT count(*) FROM widget_groups", [], |r| r
                .get::<_, i32>(0))
                .unwrap(),
            0
        );
    }
}
