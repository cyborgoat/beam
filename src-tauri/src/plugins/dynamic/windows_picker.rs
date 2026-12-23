//! A short-lived desktop snapshot and loupe. All GDI handles stay on this thread.
use windows::{
    core::w,
    Win32::{
        Foundation::{HWND, POINT, RECT},
        Graphics::Gdi::*,
        System::SystemServices::SS_NOTIFY,
        UI::{HiDpi::*, WindowsAndMessaging::*},
    },
};

#[derive(Default)]
struct Surface {
    window: HWND,
    display: HDC,
    output: HDC,
    image: HDC,
    bitmap: HBITMAP,
    previous: HGDIOBJ,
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
            if !self.previous.is_invalid() {
                SelectObject(self.image, self.previous);
            }
            if !self.bitmap.is_invalid() {
                let _ = DeleteObject(HGDIOBJ(self.bitmap.0));
            }
            if !self.image.is_invalid() {
                let _ = DeleteDC(self.image);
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

unsafe fn run() -> windows::core::Result<Option<String>> {
    let x = GetSystemMetrics(SM_XVIRTUALSCREEN);
    let y = GetSystemMetrics(SM_YVIRTUALSCREEN);
    let width = GetSystemMetrics(SM_CXVIRTUALSCREEN);
    let height = GetSystemMetrics(SM_CYVIRTUALSCREEN);
    let mut s = Surface::default();
    s.display = GetDC(None);
    s.image = CreateCompatibleDC(Some(s.display));
    s.bitmap = CreateCompatibleBitmap(s.display, width, height);
    if s.display.is_invalid() || s.image.is_invalid() || s.bitmap.is_invalid() {
        return Err(windows::core::Error::from_thread());
    }
    s.previous = SelectObject(s.image, HGDIOBJ(s.bitmap.0));
    if s.previous.is_invalid() {
        return Err(windows::core::Error::from_thread());
    }
    BitBlt(
        s.image,
        0,
        0,
        width,
        height,
        Some(s.display),
        x,
        y,
        SRCCOPY | CAPTUREBLT,
    )?;
    let cross = LoadCursorW(None, IDC_CROSS)?;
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
    let _ = ShowWindow(s.window, SW_SHOW);
    let _ = SetForegroundWindow(s.window);
    s.output = GetDC(Some(s.window));
    let _ = ValidateRect(Some(s.window), None);
    BitBlt(s.output, 0, 0, width, height, Some(s.image), 0, 0, SRCCOPY)?;
    SetCursor(Some(cross));
    let mut pressed = false;
    let mut previous: Option<RECT> = None;
    let mut msg = MSG::default();
    let mut point = POINT::default();
    GetCursorPos(&mut point)?;
    loop {
        let px = point.x - x;
        let py = point.y - y;
        if let Some(rect) = previous.take() {
            BitBlt(
                s.output,
                rect.left,
                rect.top,
                rect.right - rect.left,
                rect.bottom - rect.top,
                Some(s.image),
                rect.left,
                rect.top,
                SRCCOPY,
            )?;
        }
        let monitor = MonitorFromPoint(point, MONITOR_DEFAULTTONEAREST);
        let mut info = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        GetMonitorInfoW(monitor, &mut info).ok()?;
        let bounds = info.rcMonitor;
        let size = 121;
        let left = if point.x + size + 24 < bounds.right {
            px + 20
        } else {
            px - size - 20
        };
        let top = if point.y + size + 24 < bounds.bottom {
            py + 20
        } else {
            py - size - 20
        };
        let lens = RECT {
            left,
            top,
            right: left + size,
            bottom: top + size,
        };
        StretchBlt(
            s.output,
            left,
            top,
            size,
            size,
            Some(s.image),
            px - 5,
            py - 5,
            11,
            11,
            SRCCOPY,
        )
        .ok()?;
        let center = RECT {
            left: left + 55,
            top: top + 55,
            right: left + 66,
            bottom: top + 66,
        };
        FrameRect(s.output, &lens, HBRUSH(GetStockObject(BLACK_BRUSH).0));
        let _ = DrawFocusRect(s.output, &center);
        previous = Some(lens);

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
                    let rgb = GetPixel(s.image, msg.pt.x - x, msg.pt.y - y).0;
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
                    BitBlt(s.output, 0, 0, width, height, Some(s.image), 0, 0, SRCCOPY)?;
                    break;
                }
                WM_SETCURSOR => {
                    SetCursor(Some(cross));
                }
                _ => {
                    DispatchMessageW(&msg);
                }
            }
        }
    }
}
