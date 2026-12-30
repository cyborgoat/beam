use super::*;
use windows::{
    core::{w, Interface},
    Win32::{
        Foundation::{GlobalFree, HANDLE, HMODULE, HWND, POINT},
        Graphics::{
            Direct3D::D3D_DRIVER_TYPE_UNKNOWN,
            Direct3D11::*,
            Dxgi::{Common::*, *},
        },
        System::{DataExchange::*, Memory::*},
        UI::WindowsAndMessaging::{GetCursorPos, SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE},
    },
};

fn outputs() -> Vec<(Display, IDXGIAdapter1, IDXGIOutput)> {
    let mut outputs = vec![];
    unsafe {
        let Ok(factory) = CreateDXGIFactory1::<IDXGIFactory1>() else {
            return outputs;
        };
        let mut pointer = POINT::default();
        let _ = GetCursorPos(&mut pointer);
        for i in 0..32 {
            let Ok(adapter) = factory.EnumAdapters1(i) else {
                break;
            };
            for j in 0..32 {
                let Ok(out) = adapter.EnumOutputs(j) else {
                    break;
                };
                let Ok(desc) = out.GetDesc() else { continue };
                if !desc.AttachedToDesktop.as_bool() {
                    continue;
                }
                let r = desc.DesktopCoordinates;
                let active = (r.left..r.right).contains(&pointer.x)
                    && (r.top..r.bottom).contains(&pointer.y);
                outputs.push((
                    Display {
                        id: i * 32 + j,
                        w: (r.right - r.left) as u32,
                        h: (r.bottom - r.top) as u32,
                        x: r.left,
                        y: r.top,
                        active,
                    },
                    adapter.clone(),
                    out,
                ));
            }
        }
    }
    outputs
}
pub fn displays() -> Vec<Display> {
    outputs().into_iter().map(|v| v.0).collect()
}
pub fn place(win: &WebviewWindow, d: &Display, mode: i32) -> Result<u32, String> {
    let pos = |x, y| {
        win.set_position(tauri::PhysicalPosition::new(x, y))
            .map_err(error_message)
    };
    pos(d.x, d.y)?;
    let scale = win.scale_factor().map_err(error_message)?;
    let (w, h) = match mode {
        3 => ((464. * scale) as u32, (84. * scale) as u32),
        4 => ((464. * scale) as u32, (326. * scale) as u32),
        0 => (d.w, d.h),
        1 => ((228. * scale) as u32, (58. * scale) as u32),
        _ => ((640. * scale) as u32, (476. * scale) as u32),
    };
    win.set_size(tauri::PhysicalSize::new(w, h))
        .map_err(error_message)?;
    pos(
        d.x + (d.w as i32 - w as i32) / 2,
        d.y + if mode == 1 {
            18
        } else if mode >= 3 {
            ((d.h as i32 - (84. * scale) as i32) / 2)
                .min(d.h as i32 - h as i32)
                .max(0)
        } else {
            (d.h as i32 - h as i32) / 2
        },
    )?;
    if mode == 1 {
        unsafe {
            SetWindowDisplayAffinity(
                HWND(win.hwnd().map_err(error_message)?.0),
                WDA_EXCLUDEFROMCAPTURE,
            )
        }
        .map_err(error_message)?;
    }
    Ok(0)
}

pub struct Source {
    dup: IDXGIOutputDuplication,
    ctx: ID3D11DeviceContext,
    staging: ID3D11Texture2D,
    width: u32,
    height: u32,
    rotation: DXGI_MODE_ROTATION,
    last: Vec<u8>,
    cursor: bool,
    shape: DXGI_OUTDUPL_POINTER_SHAPE_INFO,
    pointer: DXGI_OUTDUPL_POINTER_POSITION,
    bytes: Vec<u8>,
}
impl Source {
    pub fn new(d: &Display, _exclude: u32, _fps: u32, cursor: bool) -> Result<Self, String> {
        let (_, adapter, out) = outputs()
            .into_iter()
            .find(|(a, _, _)| a.id == d.id && a.w == d.w && a.h == d.h)
            .ok_or("Display disconnected.")?;
        unsafe {
            let mut device = None;
            let mut ctx = None;
            let base: IDXGIAdapter = adapter.cast().map_err(error_message)?;
            D3D11CreateDevice(
                &base,
                D3D_DRIVER_TYPE_UNKNOWN,
                HMODULE::default(),
                D3D11_CREATE_DEVICE_FLAG(0),
                None,
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut ctx),
            )
            .map_err(error_message)?;
            let device = device.ok_or("Graphics device unavailable.")?;
            let dup = out
                .cast::<IDXGIOutput1>()
                .map_err(error_message)?
                .DuplicateOutput(&device)
                .map_err(error_message)?;
            let desc = dup.GetDesc();
            let (width, height) = (desc.ModeDesc.Width, desc.ModeDesc.Height);
            let mut staging = None;
            let texture = D3D11_TEXTURE2D_DESC {
                Width: width,
                Height: height,
                MipLevels: 1,
                ArraySize: 1,
                Format: DXGI_FORMAT_B8G8R8A8_UNORM,
                SampleDesc: DXGI_SAMPLE_DESC {
                    Count: 1,
                    Quality: 0,
                },
                Usage: D3D11_USAGE_STAGING,
                CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
                ..Default::default()
            };
            device
                .CreateTexture2D(&texture, None, Some(&mut staging))
                .map_err(error_message)?;
            Ok(Self {
                dup,
                ctx: ctx.unwrap(),
                staging: staging.unwrap(),
                width,
                height,
                rotation: desc.Rotation,
                last: vec![],
                cursor,
                shape: Default::default(),
                pointer: Default::default(),
                bytes: vec![],
            })
        }
    }
    pub fn frame(&mut self, r: &Region, dst: &mut [u8]) -> Result<bool, String> {
        let mut info = DXGI_OUTDUPL_FRAME_INFO::default();
        let mut resource = None;
        unsafe {
            match self.dup.AcquireNextFrame(40, &mut info, &mut resource) {
                Ok(()) => {
                    // Even pointer-only frames and failed reads must be released.
                    let result = self.read_frame(&info, resource, r, dst);
                    self.dup.ReleaseFrame().map_err(error_message)?;
                    if !result? {
                        return Ok(false);
                    }
                }
                Err(e) if e.code() == DXGI_ERROR_WAIT_TIMEOUT => {
                    if self.last.is_empty() {
                        return Ok(false);
                    }
                    dst.copy_from_slice(&self.last);
                }
                Err(e) => return Err(error_message(e)),
            }
        }
        if self.cursor && self.pointer.Visible.as_bool() {
            self.overlay(r, dst);
        }
        Ok(true)
    }
    unsafe fn read_frame(
        &mut self,
        info: &DXGI_OUTDUPL_FRAME_INFO,
        resource: Option<IDXGIResource>,
        r: &Region,
        dst: &mut [u8],
    ) -> Result<bool, String> {
        if self.cursor && info.LastMouseUpdateTime != 0 {
            self.pointer = info.PointerPosition;
            if info.PointerShapeBufferSize > 0 {
                self.bytes.resize(info.PointerShapeBufferSize as usize, 0);
                self.dup
                    .GetFramePointerShape(
                        info.PointerShapeBufferSize,
                        self.bytes.as_mut_ptr().cast(),
                        &mut 0,
                        &mut self.shape,
                    )
                    .map_err(error_message)?;
            }
        }
        desktop_frame(info.LastPresentTime, &mut self.last, dst, |last| {
            let texture: ID3D11Texture2D = resource
                .ok_or("Missing desktop texture.")?
                .cast()
                .map_err(error_message)?;
            self.ctx.CopyResource(&self.staging, &texture);
            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            self.ctx
                .Map(&self.staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))
                .map_err(error_message)?;
            let stride = mapped.RowPitch as usize;
            let raw = std::slice::from_raw_parts(
                mapped.pData.cast::<u8>(),
                stride * self.height as usize,
            );
            for row in 0..r.h {
                let y = r.y + row;
                let start = (row * r.w * 4) as usize;
                if self.rotation == DXGI_MODE_ROTATION_IDENTITY {
                    let src = y as usize * stride + r.x as usize * 4;
                    last[start..start + r.w as usize * 4]
                        .copy_from_slice(&raw[src..src + r.w as usize * 4]);
                } else {
                    for col in 0..r.w {
                        let x = r.x + col;
                        let (u, v) = match self.rotation {
                            DXGI_MODE_ROTATION_ROTATE90 => (y, self.height - 1 - x),
                            DXGI_MODE_ROTATION_ROTATE180 => {
                                (self.width - 1 - x, self.height - 1 - y)
                            }
                            DXGI_MODE_ROTATION_ROTATE270 => (self.width - 1 - y, x),
                            _ => (x, y),
                        };
                        let src = v as usize * stride + u as usize * 4;
                        let index = start + col as usize * 4;
                        last[index..index + 4].copy_from_slice(&raw[src..src + 4]);
                    }
                }
            }
            self.ctx.Unmap(&self.staging, 0);
            Ok(())
        })
    }
    fn overlay(&self, r: &Region, dst: &mut [u8]) {
        let shape = self.shape;
        let mono = shape.Type == DXGI_OUTDUPL_POINTER_SHAPE_TYPE_MONOCHROME.0 as u32;
        let height = if mono { shape.Height / 2 } else { shape.Height };
        for y in 0..height {
            for x in 0..shape.Width {
                let u = (self.pointer.Position.x + x as i32 - r.x as i32) as u32;
                let v = (self.pointer.Position.y + y as i32 - r.y as i32) as u32;
                if u >= r.w || v >= r.h {
                    continue;
                }
                let offset = ((v * r.w + u) * 4) as usize;
                for c in 0..3 {
                    let p = &mut dst[offset + c];
                    if mono {
                        let bit = |row| {
                            self.bytes[(row * shape.Pitch + x / 8) as usize] & (128 >> (x % 8)) != 0
                        };
                        if !bit(y) {
                            *p = 0;
                        }
                        if bit(y + height) {
                            *p = !*p;
                        }
                    } else {
                        let i = (y * shape.Pitch + x * 4) as usize;
                        let a = self.bytes[i + 3];
                        let s = self.bytes[i + c];
                        if shape.Type == DXGI_OUTDUPL_POINTER_SHAPE_TYPE_MASKED_COLOR.0 as u32 {
                            *p = if a == 0 { s } else { *p ^ s };
                        } else {
                            *p = ((s as u32 * a as u32 + *p as u32 * (255 - a as u32)) / 255) as u8;
                        }
                    }
                }
            }
        }
    }
}
pub fn sequence() -> i64 {
    unsafe { GetClipboardSequenceNumber() as i64 }
}
unsafe fn put(format: u32, bytes: &[u8]) -> windows::core::Result<()> {
    let mem = GlobalAlloc(GMEM_MOVEABLE, bytes.len())?;
    let p = GlobalLock(mem);
    if p.is_null() {
        let _ = GlobalFree(Some(mem));
        return Err(windows::core::Error::from_thread());
    }
    p.cast::<u8>()
        .copy_from_nonoverlapping(bytes.as_ptr(), bytes.len());
    let _ = GlobalUnlock(mem);
    if let Err(e) = SetClipboardData(format, Some(HANDLE(mem.0))) {
        let _ = GlobalFree(Some(mem));
        return Err(e);
    }
    Ok(())
}
pub fn copy(win: &WebviewWindow, bytes: &[u8], file: Option<&Path>) -> Result<i64, String> {
    use std::os::windows::ffi::OsStrExt;
    let owner = HWND(win.hwnd().map_err(error_message)?.0);
    unsafe {
        OpenClipboard(Some(owner)).map_err(error_message)?;
        let result = (|| -> Result<(), String> {
            EmptyClipboard().map_err(error_message)?;
            if let Some(path) = file {
                put(RegisterClipboardFormatW(w!("GIF")), bytes).map_err(error_message)?;
                let mut drop = vec![0; 20];
                drop[0] = 20;
                drop[16] = 1;
                drop.extend(
                    path.as_os_str()
                        .encode_wide()
                        .chain([0, 0])
                        .flat_map(u16::to_le_bytes),
                );
                put(15, &drop).map_err(error_message)?;
            } else {
                put(RegisterClipboardFormatW(w!("PNG")), bytes).map_err(error_message)?;
                let image = image::load_from_memory(bytes).map_err(error_message)?;
                let mut bmp = std::io::Cursor::new(vec![]);
                image
                    .write_to(&mut bmp, image::ImageFormat::Bmp)
                    .map_err(error_message)?;
                put(8, &bmp.get_ref()[14..]).map_err(error_message)?;
            }
            Ok(())
        })();
        let _ = CloseClipboard();
        result?;
        Ok(sequence())
    }
}
