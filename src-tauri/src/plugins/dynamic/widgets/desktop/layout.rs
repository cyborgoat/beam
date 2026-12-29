//! Group geometry in physical pixels. Only visible members consume space.
use std::collections::HashMap;
use tauri::{Monitor, PhysicalPosition, PhysicalSize};

pub(super) type Point = PhysicalPosition<i32>;
pub(super) type Cards = HashMap<String, Card>;
pub(super) type Tiles = Vec<(String, Rect)>;

pub(super) fn gap(scale: f64) -> i32 {
    (8. * scale).round() as i32
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct Rect {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

impl Rect {
    pub fn new(p: Point, size: PhysicalSize<u32>) -> Self {
        Self {
            x: p.x,
            y: p.y,
            w: size.width as i32,
            h: size.height as i32,
        }
    }

    pub fn point(self) -> Point {
        Point::new(self.x, self.y)
    }

    pub fn contains(self, p: Point) -> bool {
        p.x >= self.x && p.y >= self.y && p.x < self.x + self.w && p.y < self.y + self.h
    }

    pub fn overlaps(self, other: Self) -> bool {
        self.x < other.x + other.w
            && other.x < self.x + self.w
            && self.y < other.y + other.h
            && other.y < self.y + self.h
    }

    fn clamp(self, area: Self) -> Self {
        Self {
            x: self.x.clamp(area.x, area.x + (area.w - self.w).max(0)),
            y: self.y.clamp(area.y, area.y + (area.h - self.h).max(0)),
            ..self
        }
    }

    // Consider both sides of every obstacle, including corners between two obstacles.
    pub fn vacant(self, area: Self, obstacles: &[Self], gap: i32) -> Self {
        let origin = self.clamp(area);
        let free = |r: &Self| !obstacles.iter().any(|p| p.overlaps(*r));
        if free(&origin) {
            return origin;
        }
        let mut xs = vec![origin.x, area.x, area.x + area.w - self.w];
        let mut ys = vec![origin.y, area.y, area.y + area.h - self.h];
        for o in obstacles {
            xs.extend([o.x - gap - self.w, o.x + o.w + gap]);
            ys.extend([o.y - gap - self.h, o.y + o.h + gap]);
        }
        xs.into_iter()
            .flat_map(|x| ys.iter().map(move |&y| Self { x, y, ..origin }))
            .filter(|r| r.clamp(area) == *r && free(r))
            .min_by_key(|r| i64::from(r.x - origin.x).pow(2) + i64::from(r.y - origin.y).pow(2))
            .unwrap_or(origin)
    }
}

#[derive(Clone, Copy)]
pub(super) struct Screen {
    pub area: Rect,
    pub scale: f64,
}

impl Screen {
    pub fn new(m: &Monitor) -> Self {
        let a = m.work_area();
        Self {
            area: Rect::new(a.position, a.size),
            scale: m.scale_factor(),
        }
    }
}

#[derive(Clone, Copy)]
pub(super) struct Card {
    pub rect: Rect,
    pub size: (f64, f64),
    pub screen: Screen,
}

#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub(super) struct Edge {
    pub vertical: bool,
    pub far: bool,
}

impl Edge {
    // Stop at the furthest card in the incoming branch's path. Using the
    // whole previous group's bounds would reserve a tall neighbor's empty
    // space. Keep the incoming branch together so it cannot wrap backwards
    // around earlier siblings and join the wrong column.
    fn advance(self, placed: &Tiles, incoming: Rect, cross: i32, gap: i32) -> i32 {
        placed
            .iter()
            .filter_map(|(_, r)| {
                if self.vertical {
                    let x = incoming.x + cross;
                    (x < r.x + r.w + gap && r.x < x + incoming.w + gap)
                        .then_some(r.y + r.h + gap - incoming.y)
                } else {
                    let y = incoming.y + cross;
                    (y < r.y + r.h + gap && r.y < y + incoming.h + gap)
                        .then_some(r.x + r.w + gap - incoming.x)
                }
            })
            .max()
            .unwrap_or(0)
    }

    // The anchor is the leading corner on the common edge. Use the last inside
    // pixel for a far edge so a flush stack still belongs to the right display.
    pub fn anchor(self, r: Rect) -> Point {
        Point::new(
            r.x + if self.vertical && self.far {
                r.w - 1
            } else {
                0
            },
            r.y + if !self.vertical && self.far {
                r.h - 1
            } else {
                0
            },
        )
    }
}

// Each line aligns its children on a common edge while preserving their internal order.
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub(super) enum Node {
    Card(String),
    Line(Edge, Vec<Node>),
}

impl Node {
    fn visit<'a>(&'a self, nodes: &mut Vec<&'a Self>) {
        nodes.push(self);
        if let Self::Line(_, children) = self {
            for child in children {
                child.visit(nodes);
            }
        }
    }
    fn nodes(&self) -> Vec<&Self> {
        let mut nodes = vec![];
        self.visit(&mut nodes);
        nodes
    }
    pub fn members(&self) -> Vec<&str> {
        self.nodes()
            .into_iter()
            .filter_map(|node| match node {
                Self::Card(id) => Some(id.as_str()),
                _ => None,
            })
            .collect()
    }
    fn contains(&self, label: &str) -> bool {
        match self {
            Self::Card(id) => id == label,
            Self::Line(_, children) => children.iter().any(|c| c.contains(label)),
        }
    }
    pub fn retain(&mut self, keep: &impl Fn(&str) -> bool) -> bool {
        match self {
            Self::Card(id) => keep(id),
            Self::Line(_, children) => {
                children.retain_mut(|child| child.retain(keep));
                if children.is_empty() {
                    return false;
                }
                if children.len() == 1 {
                    *self = children.pop().unwrap();
                }
                true
            }
        }
    }
    pub fn edge(&self) -> Edge {
        match self {
            Self::Card(_) => Edge {
                vertical: true,
                far: false,
            },
            Self::Line(edge, _) => *edge,
        }
    }
    fn insert(&mut self, index: &mut usize, join: Join, moving: &Self) -> bool {
        if *index == 0 {
            let mut children = vec![];
            for child in if join.before {
                [moving, &*self]
            } else {
                [&*self, moving]
            } {
                match child {
                    Self::Line(e, list) if *e == join.edge => children.extend(list.iter().cloned()),
                    _ => children.push(child.clone()),
                }
            }
            *self = Self::Line(join.edge, children);
            return true;
        }
        *index -= 1;
        if let Self::Line(edge, children) = self {
            for child in children {
                if child.insert(index, join, moving) {
                    if join.flip && edge.vertical != join.edge.vertical {
                        edge.far = join.before;
                    }
                    return true;
                }
            }
        }
        false
    }

    // Position each subtree relative to its own top left. Hidden leaves
    // retain their slot in the tree but consume neither space nor a gap.
    fn tiles(&self, cards: &Cards, scale: f64) -> Tiles {
        match self {
            Self::Card(id) => cards.get(id).map_or_else(Vec::new, |card| {
                vec![(
                    id.clone(),
                    Rect {
                        x: 0,
                        y: 0,
                        w: (card.size.0 * scale).round() as i32,
                        h: (card.size.1 * scale).round() as i32,
                    },
                )]
            }),
            Self::Line(edge, children) => {
                let mut out = vec![];
                for child in children {
                    let mut tiles = child.tiles(cards, scale);
                    if tiles.is_empty() {
                        continue;
                    }
                    let b = bounds(&tiles);
                    let cross = if edge.far {
                        if edge.vertical {
                            -b.w
                        } else {
                            -b.h
                        }
                    } else {
                        0
                    };
                    let cursor = edge.advance(&out, b, cross, gap(scale));
                    let (dx, dy) = if edge.vertical {
                        (cross, cursor)
                    } else {
                        (cursor, cross)
                    };
                    shift(&mut tiles, dx, dy);
                    out.extend(tiles);
                }
                if !out.is_empty() && edge.far {
                    let b = bounds(&out);
                    shift(&mut out, -b.x, -b.y);
                }
                out
            }
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub(super) struct Group {
    pub root: Node,
    pub anchor: Point,
}

impl Group {
    pub fn single(label: &str, card: Card) -> Self {
        Self {
            root: Node::Card(label.into()),
            anchor: card.rect.point(),
        }
    }
    pub fn contains(&self, label: &str) -> bool {
        self.root.contains(label)
    }
    pub fn tiles(&self, cards: &Cards, scale: f64) -> Tiles {
        let mut tiles = self.root.tiles(cards, scale);
        if !tiles.is_empty() {
            let at = self.root.edge().anchor(bounds(&tiles));
            shift(&mut tiles, self.anchor.x - at.x, self.anchor.y - at.y);
        }
        tiles
    }
    pub fn joined(&self, moving: &Group, tiles: &Tiles, cards: &Cards, join: Join) -> Self {
        let mut root = self.root.clone();
        let mut index = join.target;
        root.insert(&mut index, join, &moving.root);
        let mut combined = tiles.clone();
        combined.extend(
            self.root
                .members()
                .into_iter()
                .filter_map(|id| cards.get(id).map(|c| (id.into(), c.rect))),
        );
        Self {
            anchor: root.edge().anchor(bounds(&combined)),
            root,
        }
    }
}

pub(super) fn bounds(tiles: &Tiles) -> Rect {
    let x = tiles.iter().map(|(_, r)| r.x).min().unwrap();
    let y = tiles.iter().map(|(_, r)| r.y).min().unwrap();
    Rect {
        x,
        y,
        w: tiles.iter().map(|(_, r)| r.x + r.w).max().unwrap() - x,
        h: tiles.iter().map(|(_, r)| r.y + r.h).max().unwrap() - y,
    }
}

pub(super) fn shift(tiles: &mut Tiles, dx: i32, dy: i32) {
    for (_, r) in tiles {
        r.x += dx;
        r.y += dy;
    }
}

pub(super) fn fit(tiles: &mut Tiles, area: Rect) -> bool {
    let b = bounds(tiles);
    if b.w > area.w || b.h > area.h {
        return false;
    }
    let target = b.clamp(area);
    shift(tiles, target.x - b.x, target.y - b.y);
    true
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct Join {
    pub peer: usize,
    target: usize,
    flip: bool,
    pub before: bool,
    pub edge: Edge,
    dx: i32,
    dy: i32,
}

impl Join {
    pub fn apply(self, tiles: &mut Tiles) {
        shift(tiles, self.dx, self.dy);
    }
}

pub(super) enum SnapMode {
    Drag(Option<Join>),
    Nearest,
    Axis(bool),
}

// Try each exposed subtree edge. Only accept a join if rendering the merged
// tree reproduces the preview exactly, including every stationary card.
pub(super) fn nearest(
    moving: &Group,
    tiles: &Tiles,
    peers: &[Group],
    cards: &Cards,
    screen: Screen,
    mode: SnapMode,
) -> Option<Join> {
    let mut best = None;
    let gap = gap(screen.scale);
    let b = bounds(tiles);
    for (peer, group) in peers.iter().enumerate() {
        let current = group.tiles(cards, screen.scale);
        if current.is_empty()
            || current
                .iter()
                .any(|(id, r)| cards[id].screen.area != screen.area || cards[id].rect != *r)
        {
            continue;
        }
        for (target, node) in group.root.nodes().into_iter().enumerate() {
            let visible: Tiles = node
                .members()
                .into_iter()
                .filter_map(|id| cards.get(id).map(|c| (id.to_owned(), c.rect)))
                .collect();
            if visible.is_empty() {
                continue;
            }
            let dst = bounds(&visible);
            let src = b;
            for edge in [
                Edge {
                    vertical: true,
                    far: false,
                },
                Edge {
                    vertical: true,
                    far: true,
                },
                Edge {
                    vertical: false,
                    far: false,
                },
                Edge {
                    vertical: false,
                    far: true,
                },
            ] {
                if matches!(mode,SnapMode::Axis(vertical) if edge.vertical!=vertical) {
                    continue;
                }
                for before in [true, false] {
                    let a = edge.anchor(src);
                    let z = edge.anchor(dst);
                    let cross = if edge.vertical { z.x - a.x } else { z.y - a.y };
                    let offset = if before {
                        -edge.advance(tiles, dst, -cross, gap)
                    } else {
                        edge.advance(&visible, src, cross, gap)
                    };
                    let (dx, dy) = if edge.vertical {
                        (cross, offset)
                    } else {
                        (offset, cross)
                    };
                    // An explicit connection searches for free ends across the
                    // display. A manual drag only engages close to an endpoint.
                    let locked = matches!(mode, SnapMode::Drag(Some(j)) if j.peer == peer && j.target==target && j.before == before && j.edge == edge);
                    if matches!(mode, SnapMode::Drag(_)) {
                        let limit =
                            ((if locked { 22. } else { 16. }) * screen.scale).round() as i32;
                        if dx.abs() > limit || dy.abs() > limit {
                            continue;
                        }
                    }
                    let area = Rect {
                        x: b.x + dx,
                        y: b.y + dy,
                        ..b
                    };
                    if area.clamp(screen.area) != area {
                        continue;
                    }
                    if cards.iter().any(|(id, c)| {
                        !moving.contains(id)
                            && c.screen.area == screen.area
                            && tiles.iter().any(|(_, r)| {
                                c.rect.overlaps(Rect {
                                    x: r.x + dx,
                                    y: r.y + dy,
                                    ..*r
                                })
                            })
                    }) {
                        continue;
                    }
                    let mut proposed = tiles.clone();
                    shift(&mut proposed, dx, dy);
                    let Some(join) = [false, true].into_iter().find_map(|flip| {
                        let join = Join {
                            peer,
                            target,
                            flip,
                            before,
                            edge,
                            dx,
                            dy,
                        };
                        let merged = group.joined(moving, &proposed, cards, join);
                        merged
                            .tiles(cards, screen.scale)
                            .iter()
                            .all(|(id, rect)| {
                                proposed
                                    .iter()
                                    .find(|(key, _)| key == id)
                                    .map_or(cards[id].rect, |(_, r)| *r)
                                    == *rect
                            })
                            .then_some(join)
                    }) else {
                        continue;
                    };
                    if locked {
                        return Some(join);
                    }
                    let distance = i64::from(dx).pow(2) + i64::from(dy).pow(2);
                    if best.is_none_or(|(d, _)| distance < d) {
                        best = Some((distance, join));
                    }
                }
            }
        }
    }
    best.map(|(_, j)| j)
}
