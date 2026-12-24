//! A short-lived desktop snapshot and loupe. All GDI handles stay on this thread.
use super::picker_geometry::{LensMetrics, RADIUS};
use windows::{
    core::{w, Owned},
    Win32::{
        Foundation::{HWND, POINT, RECT},
        Graphics::Gdi::*,
        System::SystemServices::SS_NOTIFY,
        UI::{HiDpi::*, WindowsAndMessaging::*},
    },
};

struct Buffer {
    dc: HDC,
    _bitmap: Owned<HBITMAP>,
    previous: HGDIOBJ,
}

impl Buffer {
    unsafe fn new(display: HDC, width: i32, height: i32) -> windows::core::Result<Self> {
        let bitmap = Owned::new(CreateCompatibleBitmap(display, width, height));
        if bitmap.is_invalid() {
            return Err(windows::core::Error::from_thread());
        }
        let dc = CreateCompatibleDC(Some(display));
        if dc.is_invalid() {
            return Err(windows::core::Error::from_thread());
        }
        let previous = SelectObject(dc, HGDIOBJ(bitmap.0));
        if previous.is_invalid() {
            let error = windows::core::Error::from_thread();
            let _ = DeleteDC(dc);
            return Err(error);
        }
        Ok(Self {
            dc,
            _bitmap: bitmap,
            previous,
        })
    }
}

impl Drop for Buffer {
    fn drop(&mut self) {
        unsafe {
            SelectObject(self.dc, self.previous);
            let _ = DeleteDC(self.dc);
        }
    }
}

#[derive(Default)]
struct Surface {
    window: HWND,
    display: HDC,
    output: HDC,
    cursor_hides: u32,
}

impl Surface {
    unsafe fn hide_cursor(&mut self) {
        // ShowCursor uses a counter. Balance only our calls, including when
        // the pointer was already hidden before the picker opened.
        loop {
            self.cursor_hides += 1;
            if ShowCursor(false) < 0 {
                break;
            }
        }
    }
}

impl Drop for Surface {
    fn drop(&mut self) {
        unsafe {
            if !self.output.is_invalid() {
                ReleaseDC(Some(self.window), self.output);
            }
            if !self.window.is_invalid() {
                let _ = DestroyWindow(self.window);
            }
            for _ in 0..self.cursor_hides {
                ShowCursor(true);
            }
            if !self.display.is_invalid() {
                ReleaseDC(None, self.display);
            }
        }
    }
}

pub fn pick() -> Result<Option<String>, String> {
    // All input, desktop and client coordinates below are physical pixels.
    unsafe {
        let previous = SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let result = run();
        if !previous.is_invalid() {
            SetThreadDpiAwarenessContext(previous);
        }
        result.map_err(|e| format!("Screen picker unavailable: {e}"))
    }
}

struct Lens {
    monitor: HMONITOR,
    bounds: RECT,
    metrics: LensMetrics,
    preview: Buffer,
    circle: Owned<HRGN>,
}

impl Lens {
    unsafe fn new(display: HDC, monitor: HMONITOR) -> windows::core::Result<Self> {
        let mut info = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        GetMonitorInfoW(monitor, &mut info).ok()?;
        let (mut dpi, mut dpi_y) = (0, 0);
        if GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dpi, &mut dpi_y).is_err() || dpi == 0 {
            dpi = 96;
        }
        let metrics = LensMetrics::new(dpi);
        let size = metrics.size;
        let preview = Buffer::new(display, size, size)?;
        let circle = Owned::new(CreateEllipticRgn(0, 0, size, size));
        if circle.is_invalid() {
            return Err(windows::core::Error::from_thread());
        }
        SetStretchBltMode(preview.dc, COLORONCOLOR);
        Ok(Self {
            monitor,
            bounds: info.rcMonitor,
            metrics,
            preview,
            circle,
        })
    }

    unsafe fn draw(
        &self,
        image: HDC,
        x: i32,
        y: i32,
        width: i32,
        height: i32,
    ) -> windows::core::Result<()> {
        let dc = self.preview.dc;
        let circle = *self.circle;
        let cell = self.metrics.cell;
        let size = self.metrics.size;
        let line = self.metrics.line;
        let black = HBRUSH(GetStockObject(BLACK_BRUSH).0);
        let white = HBRUSH(GetStockObject(WHITE_BRUSH).0);
        let grid = HBRUSH(GetStockObject(GRAY_BRUSH).0);

        // Clip the source at desktop edges without shifting the pixel under the pointer.
        let (left, cols, dest_x) = self.metrics.span(x, width);
        let (top, rows, dest_y) = self.metrics.span(y, height);
        FillRgn(dc, circle, black).ok()?;
        StretchBlt(
            dc,
            dest_x,
            dest_y,
            cols * cell,
            rows * cell,
            Some(image),
            left,
            top,
            cols,
            rows,
            SRCCOPY,
        )
        .ok()?;

        let rect = |left, top, right, bottom| RECT {
            left,
            top,
            right,
            bottom,
        };
        for i in 1..=2 * RADIUS {
            let p = i * cell;
            FillRect(dc, &rect(p, 0, p + line, size), grid);
            FillRect(dc, &rect(0, p, size, p + line), grid);
        }

        // Solid contrasting rings keep the sampled cell visible on light and dark pixels.
        for offset in 0..4 * line {
            let brush = if offset < 2 * line { white } else { black };
            let near = RADIUS * cell - offset;
            let far = size - near;
            FrameRect(dc, &rect(near, near, far, far), brush);
        }
        FrameRgn(dc, circle, white, 3 * line, 3 * line).ok()?;
        FrameRgn(dc, circle, black, line, line).ok()
    }
}

unsafe fn run() -> windows::core::Result<Option<String>> {
    let x = GetSystemMetrics(SM_XVIRTUALSCREEN);
    let y = GetSystemMetrics(SM_YVIRTUALSCREEN);
    let width = GetSystemMetrics(SM_CXVIRTUALSCREEN);
    let height = GetSystemMetrics(SM_CYVIRTUALSCREEN);
    let mut s = Surface::default();
    s.display = GetDC(None);
    if s.display.is_invalid() {
        return Err(windows::core::Error::from_thread());
    }
    let snapshot = Buffer::new(s.display, width, height)?;
    let image = snapshot.dc;
    BitBlt(
        image,
        0,
        0,
        width,
        height,
        Some(s.display),
        x,
        y,
        SRCCOPY | CAPTUREBLT,
    )?;
    s.window = CreateWindowExW(
        WS_EX_TOOLWINDOW | WS_EX_TOPMOST,
        w!("STATIC"),
        w!("Pick a color"),
        WS_POPUP | WINDOW_STYLE(SS_NOTIFY.0),
        x,
        y,
        width,
        height,
        None,
        None,
        None,
        None,
    )?;
    s.hide_cursor();
    let _ = ShowWindow(s.window, SW_SHOW);
    let _ = SetForegroundWindow(s.window);
    s.output = GetDC(Some(s.window));
    let _ = ValidateRect(Some(s.window), None);
    BitBlt(s.output, 0, 0, width, height, Some(image), 0, 0, SRCCOPY)?;
    let mut pressed = false;
    let mut previous: Option<RECT> = None;
    let mut msg = MSG::default();
    let mut point = POINT::default();
    GetCursorPos(&mut point)?;
    let mut lens = Lens::new(s.display, MonitorFromPoint(point, MONITOR_DEFAULTTONEAREST))?;
    loop {
        let px = point.x - x;
        let py = point.y - y;
        let monitor = MonitorFromPoint(point, MONITOR_DEFAULTTONEAREST);
        if monitor != lens.monitor {
            lens = Lens::new(s.display, monitor)?;
        }
        let bounds = lens.bounds;
        let size = lens.metrics.size;
        let left = lens.metrics.origin(point.x, bounds.left, bounds.right) - x;
        let top = lens.metrics.origin(point.y, bounds.top, bounds.bottom) - y;
        let frame = RECT {
            left,
            top,
            right: left + size,
            bottom: top + size,
        };

        // Preserve the desktop in the four corners outside the circular clip.
        let dc = lens.preview.dc;
        BitBlt(dc, 0, 0, size, size, Some(image), left, top, SRCCOPY)?;
        if SelectClipRgn(dc, Some(*lens.circle)) == RGN_ERROR {
            return Err(windows::core::Error::from_thread());
        }
        lens.draw(image, px, py, width, height)?;
        SelectClipRgn(dc, None);

        if let Some(rect) = previous {
            // Restore only the exposed area so overlapping frames don't flicker.
            ExcludeClipRect(s.output, left, top, frame.right, frame.bottom);
            BitBlt(
                s.output,
                rect.left,
                rect.top,
                rect.right - rect.left,
                rect.bottom - rect.top,
                Some(image),
                rect.left,
                rect.top,
                SRCCOPY,
            )?;
            SelectClipRgn(s.output, None);
        }
        BitBlt(s.output, left, top, size, size, Some(dc), 0, 0, SRCCOPY)?;
        previous = Some(frame);

        loop {
            let status = GetMessageW(&mut msg, None, 0, 0).0;
            if status <= 0 || GetForegroundWindow() != s.window {
                return Ok(None);
            }
            match msg.message {
                WM_MOUSEMOVE => {
                    point = msg.pt;
                    break;
                }
                WM_LBUTTONDOWN => {
                    pressed = true;
                }
                WM_LBUTTONUP if pressed => {
                    let rgb = GetPixel(image, msg.pt.x - x, msg.pt.y - y).0;
                    if rgb == CLR_INVALID {
                        return Err(windows::core::Error::from_thread());
                    }
                    return Ok(Some(format!(
                        "#{:02X}{:02X}{:02X}",
                        rgb & 255,
                        (rgb >> 8) & 255,
                        (rgb >> 16) & 255
                    )));
                }
                WM_RBUTTONDOWN | WM_CLOSE | WM_DISPLAYCHANGE => return Ok(None),
                WM_KEYDOWN if msg.wParam.0 == 27 => return Ok(None),
                WM_PAINT => {
                    let _ = ValidateRect(Some(s.window), None);
                    BitBlt(s.output, 0, 0, width, height, Some(image), 0, 0, SRCCOPY)?;
                    break;
                }
                _ => {
                    DispatchMessageW(&msg);
                }
            }
        }
    }
}
