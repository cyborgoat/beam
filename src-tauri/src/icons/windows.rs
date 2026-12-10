use std::{mem::size_of, path::Path};

use ::windows::{
    core::{w, Interface, PCWSTR, PWSTR},
    Win32::{
        Foundation::SIZE,
        Graphics::Gdi::{
            DeleteObject, GetDC, GetDIBits, GetObjectW, ReleaseDC, BITMAP, BITMAPINFO,
            BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP, HGDIOBJ,
        },
        Storage::EnhancedStorage::PKEY_AppUserModel_ID,
        System::Com::{
            CoInitializeEx, CoTaskMemFree, CoUninitialize, IBindCtx, COINIT_APARTMENTTHREADED,
        },
        UI::Shell::{
            BHID_AssociationArray, BHID_LinkTargetItem, FOLDERID_AppsFolder, IQueryAssociations,
            IShellItem, IShellItem2, IShellItemImageFactory, SHCreateItemFromParsingName,
            SHCreateItemInKnownFolder, ASSOCF, ASSOCSTR, ASSOCSTR_APPID, ASSOCSTR_EXECUTABLE,
            KF_FLAG_DEFAULT, SIGDN_FILESYSPATH, SIIGBF_ICONONLY,
        },
    },
};

use super::{IconSource, ICON_SIZE};
use crate::core::search::{ItemKind, ItemRecord};

struct ComApartment;

impl ComApartment {
    fn new() -> Option<Self> {
        // This worker owns the COM apartment and balances every successful initialization.
        unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok().ok()? };
        Some(Self)
    }
}

impl Drop for ComApartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() };
    }
}

struct ShellBitmap {
    handle: HBITMAP,
}

impl Drop for ShellBitmap {
    fn drop(&mut self) {
        let _ = unsafe { DeleteObject(HGDIOBJ(self.handle.0)) };
    }
}

fn shell_item(path: &str) -> Option<IShellItem> {
    let wide: Vec<u16> = path.encode_utf16().chain([0]).collect();
    unsafe { SHCreateItemFromParsingName(PCWSTR(wide.as_ptr()), None::<&IBindCtx>) }.ok()
}

fn packaged_item(id: &str) -> Option<IShellItem> {
    let wide: Vec<u16> = id.encode_utf16().chain([0]).collect();
    unsafe {
        SHCreateItemInKnownFolder(&FOLDERID_AppsFolder, KF_FLAG_DEFAULT, PCWSTR(wide.as_ptr()))
    }
    .ok()
    .or_else(|| shell_item(&format!("shell:AppsFolder\\{id}")))
}

fn take_string(value: PWSTR) -> Option<String> {
    if value.is_null() {
        return None;
    }
    let text = unsafe { value.to_string().ok() };
    unsafe { CoTaskMemFree(Some(value.0.cast())) };
    text.filter(|value| !value.is_empty())
}

fn packaged_source(item: &IShellItem) -> Option<IconSource> {
    let details: IShellItem2 = item.cast().ok()?;
    let id = take_string(unsafe { details.GetString(&PKEY_AppUserModel_ID) }.ok()?)?;
    packaged_item(&id)?;
    Some(IconSource::Packaged(id))
}

fn association(associations: &IQueryAssociations, kind: ASSOCSTR) -> Option<String> {
    let mut length = 0;
    let flags = ASSOCF(0);
    let verb = if kind == ASSOCSTR_EXECUTABLE {
        w!("open")
    } else {
        PCWSTR::null()
    };
    let _ = unsafe { associations.GetString(flags, kind, verb, None, &mut length) };
    if !(2..=32768).contains(&length) {
        return None;
    }
    let mut buffer = vec![0; length as usize];
    unsafe {
        associations.GetString(
            flags,
            kind,
            verb,
            Some(PWSTR(buffer.as_mut_ptr())),
            &mut length,
        )
    }
    .ok()?;
    let end = buffer
        .iter()
        .position(|character| *character == 0)
        .unwrap_or(buffer.len());
    String::from_utf16(&buffer[..end])
        .ok()
        .filter(|text| !text.is_empty())
}

pub fn source(item: &ItemRecord) -> Option<IconSource> {
    match item.kind {
        ItemKind::Folder => return Some(IconSource::Path(item.path.clone())),
        ItemKind::App if !item.path.to_ascii_lowercase().ends_with(".lnk") => {
            return Some(IconSource::Path(item.path.clone()));
        }
        _ => {}
    }

    let _apartment = ComApartment::new()?;
    let shell = shell_item(&item.path)?;
    if item.kind == ItemKind::App {
        if let Some(source) = packaged_source(&shell) {
            return Some(source);
        }
        let target: IShellItem =
            unsafe { shell.BindToHandler(None::<&IBindCtx>, &BHID_LinkTargetItem) }.ok()?;
        if let Some(source) = packaged_source(&target) {
            return Some(source);
        }
        return unsafe { target.GetDisplayName(SIGDN_FILESYSPATH) }
            .ok()
            .and_then(take_string)
            .map(IconSource::Path);
    }

    let associations: IQueryAssociations =
        unsafe { shell.BindToHandler(None::<&IBindCtx>, &BHID_AssociationArray) }.ok()?;
    if let Some(id) = association(&associations, ASSOCSTR_APPID) {
        if packaged_item(&id).is_some() {
            return Some(IconSource::Packaged(id));
        }
    }
    let executable = association(&associations, ASSOCSTR_EXECUTABLE)?;
    let name = Path::new(&executable)
        .file_name()?
        .to_str()?
        .to_ascii_lowercase();
    if matches!(
        name.as_str(),
        "openwith.exe" | "launchwinapp.exe" | "rundll32.exe"
    ) {
        return None;
    }
    Some(IconSource::Path(executable))
}

pub fn render(source: &IconSource) -> Option<Vec<u8>> {
    let _apartment = ComApartment::new()?;
    let item = match source {
        IconSource::Packaged(id) => packaged_item(id),
        IconSource::Path(path) => shell_item(path),
    }?;
    let factory: IShellItemImageFactory = item.cast().ok()?;
    let edge = ICON_SIZE as i32;
    let bitmap = ShellBitmap {
        handle: unsafe { factory.GetImage(SIZE { cx: edge, cy: edge }, SIIGBF_ICONONLY) }.ok()?,
    };
    let mut metadata = BITMAP::default();
    let read = unsafe {
        GetObjectW(
            HGDIOBJ(bitmap.handle.0),
            size_of::<BITMAP>() as i32,
            Some((&mut metadata as *mut BITMAP).cast()),
        )
    };
    let (width, height) = (metadata.bmWidth, metadata.bmHeight);
    if read == 0 || !(1..=edge).contains(&width) || !(1..=edge).contains(&height) {
        return None;
    }
    let mut info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: width,
            biHeight: -height,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        },
        ..Default::default()
    };
    let mut pixels = vec![0u8; (width * height * 4) as usize];
    let dc = unsafe { GetDC(None) };
    if dc.is_invalid() {
        return None;
    }
    let read = unsafe {
        GetDIBits(
            dc,
            bitmap.handle,
            0,
            height as u32,
            Some(pixels.as_mut_ptr().cast()),
            &mut info,
            DIB_RGB_COLORS,
        )
    };
    unsafe { ReleaseDC(None, dc) };
    if read != height {
        return None;
    }

    // The shell bitmap is BGRA. PNG expects straight RGBA.
    let has_alpha = pixels.chunks_exact(4).any(|pixel| pixel[3] != 0);
    for pixel in pixels.chunks_exact_mut(4) {
        pixel.swap(0, 2);
        if !has_alpha {
            pixel[3] = 255;
        } else if pixel[3] != 0 && pixel[3] != 255 {
            let alpha = u32::from(pixel[3]);
            for channel in &mut pixel[..3] {
                *channel = ((u32::from(*channel) * 255 + alpha / 2) / alpha).min(255) as u8;
            }
        }
    }
    let mut bytes = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut bytes, width as u32, height as u32);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        encoder
            .write_header()
            .ok()?
            .write_image_data(&pixels)
            .ok()?;
    }
    Some(bytes)
}
