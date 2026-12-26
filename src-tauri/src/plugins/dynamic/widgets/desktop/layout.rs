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

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct Edge {
    pub vertical: bool,
    pub far: bool,
}

impl Edge {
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

#[derive(Clone, Debug, PartialEq)]
pub(super) struct Group {
    pub members: Vec<String>,
    pub edge: Edge,
    pub anchor: Point,
}

impl Group {
    pub fn single(label: &str, card: Card) -> Self {
        Self {
            members: vec![label.into()],
            edge: Edge {
                vertical: true,
                far: false,
            },
            anchor: card.rect.point(),
        }
    }

    pub fn contains(&self, label: &str) -> bool {
        self.members.iter().any(|id| id == label)
    }

    pub fn tiles(&self, cards: &Cards, scale: f64) -> Tiles {
        let mut cursor = self.anchor;
        let mut tiles = Vec::new();
        for id in &self.members {
            let Some(card) = cards.get(id) else { continue };
            let (w, h) = card.size;
            let mut rect = Rect {
                x: cursor.x,
                y: cursor.y,
                w: (w * scale).round() as i32,
                h: (h * scale).round() as i32,
            };
            if self.edge.vertical {
                if self.edge.far {
                    rect.x -= rect.w - 1;
                }
                cursor.y += rect.h + gap(scale);
            } else {
                if self.edge.far {
                    rect.y -= rect.h - 1;
                }
                cursor.x += rect.w + gap(scale);
            }
            tiles.push((id.clone(), rect));
        }
        tiles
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
}

// The moving line may attach only to a compatible endpoint. Never rotate or
// rearrange either line just to make a snap fit.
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
        let mut visible = group.members.iter().filter_map(|id| cards.get(id));
        let Some(first) = visible.next() else {
            continue;
        };
        if first.screen.area != screen.area {
            continue;
        }
        let last = visible.next_back().unwrap_or(first);
        // A line temporarily spread across a smaller display cannot accept a join.
        if group.members.len() > 1
            && group
                .tiles(cards, screen.scale)
                .iter()
                .any(|(id, r)| cards[id].rect != *r)
        {
            continue;
        }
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
            if [moving, group]
                .iter()
                .any(|g| g.members.len() > 1 && g.edge != edge)
            {
                continue;
            }
            for before in [true, false] {
                let (src, dst) = if before {
                    (tiles.last()?.1, first.rect)
                } else {
                    (tiles.first()?.1, last.rect)
                };
                let a = edge.anchor(src);
                let z = edge.anchor(dst);
                let (dx, dy) = if edge.vertical {
                    (
                        z.x - a.x,
                        if before {
                            dst.y - gap - src.h
                        } else {
                            dst.y + dst.h + gap
                        } - src.y,
                    )
                } else {
                    (
                        if before {
                            dst.x - gap - src.w
                        } else {
                            dst.x + dst.w + gap
                        } - src.x,
                        z.y - a.y,
                    )
                };
                // An explicit connection searches for free ends across the
                // display. A manual drag only engages close to an endpoint.
                let locked = matches!(mode, SnapMode::Drag(Some(j)) if j.peer == peer && j.before == before && j.edge == edge);
                if matches!(mode, SnapMode::Drag(_)) {
                    let limit = ((if locked { 22. } else { 16. }) * screen.scale).round() as i32;
                    if dx.abs() > limit || dy.abs() > limit {
                        continue;
                    }
                }
                let target = Rect {
                    x: b.x + dx,
                    y: b.y + dy,
                    ..b
                };
                if target.clamp(screen.area) != target {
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
                let join = Join {
                    peer,
                    before,
                    edge,
                    dx,
                    dy,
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
    best.map(|(_, j)| j)
}
