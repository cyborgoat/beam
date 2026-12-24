//! Only the magnifier scales. The snapshot and cursor use physical pixels.
pub(super) const RADIUS: i32 = 5;

pub(super) struct LensMetrics {
    pub cell: i32,
    pub size: i32,
    pub line: i32,
}

impl LensMetrics {
    pub fn new(dpi: u32) -> Self {
        let pixels = |logical: i32| (logical * dpi as i32 + 48) / 96;
        let cell = pixels(13);
        Self {
            cell,
            size: (2 * RADIUS + 1) * cell,
            line: pixels(1).max(1),
        }
    }

    pub fn origin(&self, cursor: i32, start: i32, end: i32) -> i32 {
        // Clamp only the overlay. The sample always follows the physical pointer.
        (cursor - self.size / 2).clamp(start, (end - self.size).max(start))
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
    fn preview_centers_on_the_pointer_and_stays_on_its_monitor_at_edges() {
        for (dpi, start, end, size, line) in [
            (96, -1920, 0, 143, 1),
            (120, -1600, 0, 176, 1),
            (144, 0, 2560, 220, 2),
            (192, 2560, 6400, 286, 2),
        ] {
            let lens = LensMetrics::new(dpi);
            assert_eq!((lens.size, lens.line), (size, line));
            for cursor in [start, start + 1, start + size / 2] {
                assert_eq!(lens.origin(cursor, start, end), start);
            }
            for cursor in [start + size, (start + end) / 2, end - size] {
                assert_eq!(lens.origin(cursor, start, end) + size / 2, cursor);
            }
            assert_eq!(lens.origin(end - 1, start, end), end - size);
            assert_eq!(lens.origin(start, start, start + 1), start);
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
