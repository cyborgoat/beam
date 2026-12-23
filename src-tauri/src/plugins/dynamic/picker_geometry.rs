//! Only the magnifier scales. The snapshot and cursor use physical pixels.
pub(super) const RADIUS: i32 = 5;

pub(super) struct LensMetrics {
    pub cell: i32,
    pub size: i32,
    pub line: i32,
    gap: i32,
}

impl LensMetrics {
    pub fn new(dpi: u32) -> Self {
        let pixels = |logical: i32| (logical * dpi as i32 + 48) / 96;
        let cell = pixels(13);
        Self {
            cell,
            size: (2 * RADIUS + 1) * cell,
            line: pixels(1).max(1),
            gap: pixels(20),
        }
    }

    pub fn origin(&self, cursor: i32, start: i32, end: i32) -> i32 {
        let after = cursor + self.gap;
        if after + self.size <= end {
            after
        } else {
            (cursor - self.gap - self.size).max(start)
        }
    }

    // Source start, length and destination offset along one axis.
    pub fn span(&self, cursor: i32, extent: i32) -> (i32, i32, i32) {
        let start = (cursor - RADIUS).max(0);
        let end = (cursor + RADIUS + 1).min(extent);
        (start, end - start, (start - cursor + RADIUS) * self.cell)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_follows_the_pointer_monitor_and_flips_at_edges() {
        for (dpi, start, end, size, line) in [
            (96, -1920, 0, 143, 1),
            (120, -1600, 0, 176, 1),
            (144, 0, 2560, 220, 2),
            (192, 2560, 6400, 286, 2),
        ] {
            let lens = LensMetrics::new(dpi);
            assert_eq!((lens.size, lens.line), (size, line));
            for cursor in [start, (start + end) / 2, end - 1] {
                let origin = lens.origin(cursor, start, end);
                assert!(origin >= start && origin + size <= end);
                assert!(cursor < origin || cursor >= origin + size);
            }
        }
    }

    #[test]
    fn clipped_desktop_edges_keep_the_selected_pixel_centered() {
        for dpi in [96, 120, 144, 192] {
            let lens = LensMetrics::new(dpi);
            for cursor in [0, 1, 4, 5, 1919, 1920, 3838, 3839] {
                let (start, count, offset) = lens.span(cursor, 3840);
                assert!(start >= 0 && start + count <= 3840);
                assert!(offset >= 0 && offset + count * lens.cell <= lens.size);
                assert_eq!(
                    offset + (cursor - start) * lens.cell + lens.cell / 2,
                    lens.size / 2
                );
            }
        }
    }
}
