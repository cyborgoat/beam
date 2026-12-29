use super::{groups::Desktop, layout::*};
use tauri::{AppHandle, Manager, WebviewWindow};

#[cfg(target_os = "macos")]
fn primary_down() -> bool {
    objc2_app_kit::NSEvent::pressedMouseButtons() & 1 != 0
}

#[cfg(target_os = "windows")]
fn primary_down() -> bool {
    use windows::Win32::UI::{
        Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON},
        WindowsAndMessaging::{GetSystemMetrics, SM_SWAPBUTTON},
    };
    // GetAsyncKeyState reports physical buttons even when Windows swaps them.
    unsafe {
        let key = if GetSystemMetrics(SM_SWAPBUTTON) != 0 {
            VK_RBUTTON
        } else {
            VK_LBUTTON
        };
        GetAsyncKeyState(key.0.into()) < 0
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn primary_down() -> bool {
    false
}

fn lines(desk: &Desktop, label: &str, independent: bool) -> (Group, Vec<Group>) {
    let mut peers = desk.groups.clone();
    let moving = if let Some(i) = peers.iter().position(|g| g.contains(label)) {
        peers.remove(i)
    } else {
        Group::single(label, desk.cards[label])
    };
    if independent {
        return (Group::single(label, desk.cards[label]), Vec::new());
    }
    let mut ids: Vec<_> = desk.cards.keys().collect();
    ids.sort();
    for id in ids {
        if !moving.contains(id) && !desk.groups.iter().any(|g| g.contains(id)) {
            peers.push(Group::single(id, desk.cards[id]));
        }
    }
    (moving, peers)
}

fn dropped(
    mut moving: Group,
    mut peers: Vec<Group>,
    tiles: &Tiles,
    cards: &Cards,
    join: Option<Join>,
) -> Vec<Group> {
    moving.anchor = moving.root.edge().anchor(bounds(tiles));
    if let Some(join) = join {
        moving = peers.remove(join.peer).joined(&moving, tiles, cards, join);
    }
    peers.push(moving);
    peers.retain(|g| g.root.members().len() > 1);
    peers
}

// Drop always clears both ends of the preview, including on failed window moves.
struct Preview<'a> {
    desk: &'a Desktop,
    labels: Vec<String>,
}

impl Preview<'_> {
    fn set(&mut self, labels: Vec<String>) {
        if self.labels != labels {
            self.desk.preview(&self.labels, false);
            self.desk.preview(&labels, true);
            self.labels = labels;
        }
    }
}
impl Drop for Preview<'_> {
    fn drop(&mut self) {
        self.desk.preview(&self.labels, false);
    }
}

pub(super) fn drag(
    window: &WebviewWindow,
    desk: &Desktop,
    offset_x: f64,
    offset_y: f64,
    independent: bool,
) -> Result<(), String> {
    let label = window.label();
    let start = desk.cards[label];
    let (moving, peers) = lines(desk, label, independent);
    let mut preview = Preview {
        desk,
        labels: Vec::new(),
    };
    let mut last = Vec::new();
    let mut held = None;
    let mut previous = None;
    let mut screen = start.screen;
    let monitors = window.available_monitors().map_err(super::error_message)?;
    // Tao reports macOS cursor coordinates at the primary display scale,
    // while each window's physical coordinates use its own display scale.
    #[cfg(target_os = "macos")]
    let primary_scale = window
        .primary_monitor()
        .map_err(super::error_message)?
        .map_or(1., |m| m.scale_factor());
    if !primary_down() {
        return Ok(());
    }
    loop {
        let down = primary_down();
        let cursor = window.cursor_position().map_err(super::error_message)?;
        if previous != Some(cursor) {
            previous = Some(cursor);
            let at = |s: Screen| {
                #[cfg(target_os = "macos")]
                let cursor = cursor
                    .to_logical::<f64>(primary_scale)
                    .to_physical::<f64>(s.scale);
                #[cfg(not(target_os = "macos"))]
                let _ = s;
                Point::new(cursor.x.round() as i32, cursor.y.round() as i32)
            };
            let dest = monitors
                .iter()
                .map(Screen::new)
                .find(|s| s.area.contains(at(*s)))
                .unwrap_or(screen);
            let cursor = at(dest);
            let raw = Point::new(
                cursor.x - (offset_x * dest.scale).round() as i32,
                cursor.y - (offset_y * dest.scale).round() as i32,
            );
            let threshold = (2. * dest.scale).round() as u32;
            if !last.is_empty()
                || raw
                    .x
                    .abs_diff(start.rect.x)
                    .max(raw.y.abs_diff(start.rect.y))
                    > threshold
            {
                // Start from the same ordered line every frame. A snapped preview
                // must never change the pointer's offset within the grabbed card.
                let mut tiles = moving.tiles(&desk.cards, dest.scale);
                let b = bounds(&tiles);
                let oversized = b.w > dest.area.w || b.h > dest.area.h;
                if oversized && start.screen.area == dest.area {
                    for (id, rect) in &mut tiles {
                        *rect = desk.cards[id].rect;
                    }
                }
                let grabbed = tiles.iter().find(|(id, _)| id == label).unwrap().1;
                shift(&mut tiles, raw.x - grabbed.x, raw.y - grabbed.y);
                let join = if independent || oversized {
                    None
                } else {
                    nearest(
                        &moving,
                        &tiles,
                        &peers,
                        &desk.cards,
                        dest,
                        SnapMode::Drag(held),
                    )
                };
                if let Some(j) = join {
                    j.apply(&mut tiles);
                }
                if fit(&mut tiles, dest.area) {
                    if last != tiles || screen.area != dest.area {
                        desk.place(&tiles, dest.scale)?;
                        last = tiles;
                    }
                    screen = dest;
                    if held != join {
                        preview.set(join.map_or_else(Vec::new, |j| {
                            moving
                                .root
                                .members()
                                .into_iter()
                                .chain(peers[j.peer].root.members())
                                .map(str::to_owned)
                                .collect()
                        }));
                        held = join;
                    }
                }
            }
        }
        if !down {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    if last.is_empty() {
        return Ok(());
    }
    if independent && desk.groups.iter().any(|g| g.contains(label)) {
        return desk.detach(
            window.app_handle(),
            label,
            Card {
                rect: last[0].1,
                screen,
                ..start
            },
        );
    }
    if independent {
        return desk.commit(window.app_handle(), &desk.groups, &last);
    }
    commit_line(window.app_handle(), desk, moving, peers, last, held)
}

pub(super) fn attach_nearest(
    app: &AppHandle,
    desk: &Desktop,
    label: &str,
    vertical: Option<bool>,
) -> Result<bool, String> {
    let Some(card) = desk.cards.get(label) else {
        return Ok(false);
    };
    if vertical.is_none() && desk.groups.iter().any(|g| g.contains(label)) {
        return Ok(false);
    }
    let (moving, peers) = lines(desk, label, false);
    let mut tiles = moving.tiles(&desk.cards, card.screen.scale);
    let Some(join) = nearest(
        &moving,
        &tiles,
        &peers,
        &desk.cards,
        card.screen,
        vertical.map_or(SnapMode::Nearest, SnapMode::Axis),
    ) else {
        return Ok(false);
    };
    join.apply(&mut tiles);
    desk.place(&tiles, card.screen.scale)?;
    commit_line(app, desk, moving, peers, tiles, Some(join))?;
    Ok(true)
}

fn commit_line(
    app: &AppHandle,
    desk: &Desktop,
    moving: Group,
    peers: Vec<Group>,
    mut tiles: Tiles,
    join: Option<Join>,
) -> Result<(), String> {
    // Save the stationary end as well, even if it was originally auto-placed.
    if let Some(join) = join {
        for id in peers[join.peer].root.members() {
            if let Some(card) = desk.cards.get(id) {
                tiles.push((id.to_owned(), card.rect));
            }
        }
    }
    let groups = dropped(moving, peers, &tiles, &desk.cards, join);
    desk.commit(app, &groups, &tiles)
}

#[cfg(test)]
mod tests {
    use super::super::{expanded_size, widget_size, MEDIUM};
    use super::*;

    const SCREEN: Screen = Screen {
        area: Rect {
            x: 0,
            y: 0,
            w: 1440,
            h: 1000,
        },
        scale: 1.,
    };
    fn card(x: i32, y: i32, small: bool) -> Card {
        let (w, h) = if small { (266, 178) } else { (324, 258) };
        Card {
            rect: Rect { x, y, w, h },
            size: expanded_size(small),
            screen: SCREEN,
        }
    }
    fn column(names: &[&str], x: i32, y: i32) -> Group {
        Group {
            root: Node::Line(
                Edge {
                    vertical: true,
                    far: false,
                },
                names.iter().map(|s| Node::Card(s.to_string())).collect(),
            ),
            anchor: Point::new(x, y),
        }
    }

    #[test]
    fn enabling_joins_the_nearest_free_end_beyond_drag_range() {
        let mut cards = Cards::from([
            ("a".into(), card(1158, 16, true)),
            ("b".into(), card(1100, 282, false)),
        ]);
        let mut peers = vec![Group::single("a", cards["a"])];
        for (id, y) in [("b", 202), ("c", 468)] {
            let moving = Group::single(id, cards[id]);
            let mut tiles = moving.tiles(&cards, 1.);
            assert!(nearest(
                &moving,
                &tiles,
                &peers,
                &cards,
                SCREEN,
                SnapMode::Drag(None)
            )
            .is_none());
            let join = nearest(&moving, &tiles, &peers, &cards, SCREEN, SnapMode::Nearest).unwrap();
            join.apply(&mut tiles);
            assert_eq!(tiles[0].1.point(), Point::new(1100, y));
            peers = dropped(moving, peers, &tiles, &cards, Some(join));
            cards.get_mut(id).unwrap().rect = tiles[0].1;
            if id == "b" {
                cards.insert("c".into(), card(1100, 548, false));
            }
        }
        assert_eq!(peers[0].root.members(), ["a", "b", "c"]);
    }

    #[test]
    fn nearest_connection_prefers_the_closest_open_end_regardless_of_peer_order() {
        let cards = Cards::from([
            ("far".into(), card(50, 100, true)),
            ("near".into(), card(1050, 100, true)),
            ("free".into(), card(930, 540, false)),
        ]);
        let moving = Group::single("free", cards["free"]);
        let tiles = moving.tiles(&cards, SCREEN.scale);
        for ids in [["far", "near"], ["near", "far"]] {
            let peers = ids.map(|id| Group::single(id, cards[id]));
            let join = nearest(&moving, &tiles, &peers, &cards, SCREEN, SnapMode::Nearest).unwrap();
            assert!(peers[join.peer].contains("near"));
        }
    }

    #[test]
    fn enabling_stays_independent_without_room_on_the_same_display() {
        let tight = Screen {
            area: Rect {
                w: 400,
                h: 300,
                ..SCREEN.area
            },
            ..SCREEN
        };
        let mut a = card(16, 16, false);
        a.screen = tight;
        let cards = Cards::from([("a".into(), a), ("b".into(), a)]);
        let moving = Group::single("b", a);
        let tiles = moving.tiles(&cards, 1.);
        let peers = [Group::single("a", a)];
        assert!(nearest(&moving, &tiles, &[], &cards, tight, SnapMode::Nearest).is_none());
        assert!(nearest(&moving, &tiles, &peers, &cards, tight, SnapMode::Nearest).is_none());
        assert!(nearest(&moving, &tiles, &peers, &cards, SCREEN, SnapMode::Nearest).is_none());
    }

    #[test]
    fn joins_on_both_ends_and_axes_at_mixed_sizes() {
        for (x, y, before, vertical) in [
            (358, 566, false, true),
            (300, 114, true, true),
            (26, 380, true, false),
            (632, 300, false, false),
        ] {
            let cards = Cards::from([
                ("a".into(), card(300, 300, false)),
                ("b".into(), card(x - 7, y + 6, true)),
            ]);
            let moving = Group::single("b", cards["b"]);
            let peers = vec![Group::single("a", cards["a"])];
            let mut tiles = moving.tiles(&cards, 1.);
            let join = nearest(
                &moving,
                &tiles,
                &peers,
                &cards,
                SCREEN,
                SnapMode::Drag(None),
            )
            .unwrap();
            assert_eq!((join.before, join.edge.vertical), (before, vertical));
            join.apply(&mut tiles);
            assert_eq!(tiles[0].1.point(), Point::new(x, y));
            let merged = dropped(moving, peers, &tiles, &cards, Some(join));
            assert_eq!(merged.len(), 1);
            let restored = merged[0].tiles(&cards, 1.);
            assert_eq!(
                restored.iter().find(|(id, _)| id == "a").unwrap().1,
                cards["a"].rect
            );
            assert_eq!(
                restored.iter().find(|(id, _)| id == "b").unwrap().1,
                tiles[0].1
            );
        }
    }

    #[test]
    fn groups_join_at_outer_and_inner_edges() {
        let mut cards = Cards::from([
            ("a".into(), card(50, 50, true)),
            ("b".into(), card(50, 236, true)),
            ("c".into(), card(324, 50, true)),
            ("d".into(), card(324, 236, true)),
        ]);
        let left = column(&["a", "b"], 50, 50);
        let right = column(&["c", "d"], 324, 50);
        let mut tiles = right.tiles(&cards, 1.);
        let peers = [left.clone()];
        let join = nearest(&right, &tiles, &peers, &cards, SCREEN, SnapMode::Drag(None)).unwrap();
        assert!(!join.edge.vertical);
        join.apply(&mut tiles);
        let mut merged = left.joined(&right, &tiles, &cards, join);
        assert_eq!(merged.tiles(&cards, 1.).len(), 4);
        merged.anchor = Point::new(80, 80);
        assert_eq!(merged.tiles(&cards, 1.)[3].1.point(), Point::new(354, 266));
        cards.get_mut("c").unwrap().size = MEDIUM;
        assert_eq!(merged.tiles(&cards, 1.)[3].1.y, 346);
        cards.remove("c");
        assert_eq!(merged.tiles(&cards, 1.)[2].1.point(), Point::new(354, 80));
        merged.root.retain(&|id| id != "a");
        assert_eq!(merged.tiles(&cards, 1.)[0].1.point(), Point::new(80, 80));
        cards.insert("e".into(), card(50, 422, true));
        let stack = column(&["a", "b", "e"], 50, 50);
        let single = Group::single("d", cards["d"]);
        let tiles = single.tiles(&cards, 1.);
        let peers = [stack.clone()];
        let join = nearest(
            &single,
            &tiles,
            &peers,
            &cards,
            SCREEN,
            SnapMode::Axis(false),
        )
        .unwrap();
        let mixed = stack.joined(&single, &tiles, &cards, join);
        assert_eq!(mixed.root.members(), ["a", "b", "d", "e"]);
        assert_eq!(mixed.tiles(&cards, 1.)[2].1, cards["d"].rect);
        let vertical = nearest(
            &single,
            &tiles,
            &peers,
            &cards,
            SCREEN,
            SnapMode::Axis(true),
        )
        .unwrap();
        assert!(vertical.edge.vertical);
    }

    #[test]
    fn relinking_below_collapsed_cards_ignores_a_taller_neighbor() {
        let mut cards = Cards::from([("side".into(), card(324, 50, true))]);
        for (id, y) in [("a", 50), ("b", 96), ("c", 142), ("last", 236)] {
            let mut bar = card(50, y, true);
            bar.size = widget_size(true, true);
            bar.rect.h = bar.size.1 as i32;
            cards.insert(id.into(), bar);
        }
        let mut peer = column(&["a", "b", "c"], 50, 50);
        peer.root = Node::Line(
            Edge {
                vertical: false,
                far: false,
            },
            vec![peer.root, Node::Card("side".into())],
        );
        for _ in 0..2 {
            let moving = Group::single("last", cards["last"]);
            let mut tiles = moving.tiles(&cards, SCREEN.scale);
            let join = nearest(
                &moving,
                &tiles,
                &[peer.clone()],
                &cards,
                SCREEN,
                SnapMode::Nearest,
            )
            .unwrap();
            join.apply(&mut tiles);
            assert_eq!(tiles[0].1.point(), Point::new(50, 188));
            peer = peer.joined(&moving, &tiles, &cards, join);
            cards.get_mut("last").unwrap().rect = tiles[0].1;
            for scale in [1., 2.] {
                let layout = peer.tiles(&cards, scale);
                let rect = |name| layout.iter().find(|(id, _)| id == name).unwrap().1;
                assert_eq!(rect("last").y - rect("c").y - rect("c").h, gap(scale));
                assert_eq!(
                    rect("side").point(),
                    Point::new(50 + (274. * scale) as i32, 50)
                );
            }
            peer.root.retain(&|id| id != "last");
        }
    }

    #[test]
    fn horizontal_spacing_accounts_for_the_height_of_the_incoming_card() {
        let mut cards = Cards::from([
            ("wide".into(), card(50, 50, false)),
            ("narrow".into(), card(50, 316, true)),
            ("next".into(), card(324, 316, true)),
        ]);
        let row = Group {
            root: Node::Line(
                Edge {
                    vertical: false,
                    far: true,
                },
                vec![
                    column(&["wide", "narrow"], 50, 50).root,
                    Node::Card("next".into()),
                ],
            ),
            anchor: Point::new(50, 493),
        };
        assert_eq!(row.tiles(&cards, 1.)[2].1, cards["next"].rect);
        // A taller card spans both rows and must clear the wider one too.
        cards.get_mut("next").unwrap().size = MEDIUM;
        assert_eq!(row.tiles(&cards, 1.)[2].1.point(), Point::new(382, 236));
    }

    #[test]
    fn collapsed_member_keeps_its_place_and_expands_at_the_saved_size() {
        let mut cards = Cards::from([
            ("a".into(), card(10, 10, false)),
            ("b".into(), card(10, 276, true)),
            ("c".into(), card(10, 462, false)),
        ]);
        let mut group = column(&["a", "b", "c"], 10, 10);
        for vertical in [true, false] {
            if let Node::Line(ref mut edge, _) = group.root {
                edge.vertical = vertical;
            }
            let original = group.tiles(&cards, 1.);
            cards.get_mut("b").unwrap().size = widget_size(true, true);
            let compact = group.tiles(&cards, 1.);
            let bar = compact[1].1;
            assert_eq!((bar.w, bar.h), (266, 38));
            assert_eq!(compact[0], original[0]);
            let next = compact[2].1;
            assert_eq!(
                if vertical {
                    next.y - bar.y
                } else {
                    next.x - bar.x
                },
                if vertical { 46 } else { 274 }
            );
            cards.get_mut("b").unwrap().size = widget_size(false, true);
            let medium = group.tiles(&cards, 1.5);
            assert_eq!((medium[1].1.w, medium[1].1.h), (486, 57));
            cards.get_mut("b").unwrap().size = expanded_size(true);
            assert_eq!(group.tiles(&cards, 1.), original);
        }
    }

    #[test]
    fn hidden_members_keep_order_when_lines_merge_and_move() {
        let mut cards = Cards::from([
            ("a".into(), card(100, 10, true)),
            ("b".into(), card(100, 196, true)),
            ("c".into(), card(100, 382, false)),
            ("d".into(), card(100, 648, true)),
        ]);
        let peers = vec![column(&["a", "hidden", "b"], 100, 10)];
        let moving = column(&["c", "d"], 100, 382);
        let tiles = moving.tiles(&cards, 1.);
        let join = nearest(
            &moving,
            &tiles,
            &peers,
            &cards,
            SCREEN,
            SnapMode::Drag(None),
        )
        .unwrap();
        let mut groups = dropped(moving, peers, &tiles, &cards, Some(join));
        assert_eq!(groups[0].root.members(), ["a", "hidden", "b", "c", "d"]);
        groups[0].anchor = Point::new(420, 30);
        assert_eq!(
            groups[0].tiles(&cards, 1.)[1].1.point(),
            Point::new(420, 216)
        );
        cards.insert("hidden".into(), card(0, 0, true));
        assert_eq!(
            groups[0].tiles(&cards, 1.)[2].1.point(),
            Point::new(420, 402)
        );
        cards.get_mut("hidden").unwrap().size = MEDIUM;
        assert_eq!(groups[0].tiles(&cards, 1.)[2].1.y, 482);
    }

    #[test]
    fn rejects_collisions_offscreen_targets_and_displaced_peers() {
        let mut cards = Cards::from([
            ("a".into(), card(100, 10, true)),
            ("b".into(), card(100, 196, true)),
            ("c".into(), card(100, 382, false)),
            ("d".into(), card(100, 648, true)),
        ]);
        let peer = column(&["a", "b"], 100, 10);
        let moving = column(&["c", "d"], 100, 382);
        let tiles = moving.tiles(&cards, 1.);
        let mut row = peer.clone();
        if let Node::Line(ref mut edge, _) = row.root {
            edge.vertical = false;
        }
        assert!(nearest(
            &moving,
            &tiles,
            &[row],
            &cards,
            SCREEN,
            SnapMode::Drag(None)
        )
        .is_none());
        let short = Screen {
            area: Rect {
                h: 800,
                ..SCREEN.area
            },
            ..SCREEN
        };
        for c in cards.values_mut() {
            c.screen = short;
        }
        assert!(nearest(
            &moving,
            &tiles,
            &[peer.clone()],
            &cards,
            short,
            SnapMode::Drag(None)
        )
        .is_none());
        cards.insert("obstacle".into(), card(340, 700, true));
        for c in cards.values_mut() {
            c.screen = SCREEN;
        }
        assert!(nearest(
            &moving,
            &tiles,
            &[peer],
            &cards,
            SCREEN,
            SnapMode::Drag(None)
        )
        .is_none());
    }

    #[test]
    fn sticky_snap_uses_destination_scale_and_negative_coordinates() {
        let screen = Screen {
            area: Rect {
                x: -1600,
                y: 0,
                w: 1600,
                h: 1200,
            },
            scale: 2.,
        };
        let a = Card {
            screen,
            rect: Rect {
                x: -960,
                y: 64,
                w: 648,
                h: 516,
            },
            size: MEDIUM,
        };
        let b = Card {
            screen,
            ..card(-960, 596, false)
        };
        let cards = Cards::from([("a".into(), a), ("b".into(), b)]);
        let peers = [Group::single("a", a)];
        let mut moving = Group::single("b", b);
        let mut at = |x, held| {
            moving.anchor.x = x;
            nearest(
                &moving,
                &moving.tiles(&cards, 2.),
                &peers,
                &cards,
                screen,
                SnapMode::Drag(held),
            )
        };
        let held = at(-960, None);
        assert!(held.is_some());
        assert!(at(-928, None).is_some());
        assert!(at(-924, None).is_none());
        assert!(at(-924, held).is_some());
        assert!(at(-915, held).is_none());
    }

    #[test]
    fn detached_middle_card_has_space_beside_compacted_line() {
        let obstacles = [card(100, 10, true).rect, card(100, 196, false).rect];
        let free = card(100, 196, true).rect.vacant(SCREEN.area, &obstacles, 8);
        assert_eq!(free.point(), Point::new(100, 462));
    }
}
