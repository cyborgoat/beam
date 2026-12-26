use std::{mem::size_of, path::Path, ptr};

use ::windows::{
    core::{w, Interface, PCWSTR, PWSTR},
    Win32::{
        Foundation::SIZE,
        Graphics::{
            Gdi::{
                DeleteObject, GetDC, GetDIBits, GetObjectW, ReleaseDC, BITMAP, BITMAPINFO,
                BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP, HGDIOBJ,
            },
            Imaging::{
                CLSID_WICImagingFactory, GUID_WICPixelFormat32bppRGBA, IWICImagingFactory,
                IWICPalette, WICBitmapDitherTypeNone, WICBitmapPaletteTypeCustom,
            },
        },
        Storage::EnhancedStorage::PKEY_AppUserModel_ID,
        System::Com::{
            CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, IBindCtx,
            IPersistFile, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, STGM_READ,
        },
        UI::{
            Shell::{
                BHID_AssociationArray, BHID_LinkTargetItem, ExtractIconExW, FOLDERID_AppsFolder,
                IQueryAssociations, IShellItem, IShellItem2, IShellItemImageFactory, IShellLinkW,
                SHCreateItemFromParsingName, SHCreateItemInKnownFolder, ShellLink, ASSOCF,
                ASSOCSTR, ASSOCSTR_APPID, ASSOCSTR_EXECUTABLE, KF_FLAG_DEFAULT, SIGDN_FILESYSPATH,
                SIIGBF_BIGGERSIZEOK, SIIGBF_ICONONLY,
            },
            WindowsAndMessaging::{DestroyIcon, HICON},
        },
    },
};

use super::{IconSource, ICON_SIZE};
use crate::core::search::{ItemKind, ItemRecord};

pub(crate) struct ComApartment;

impl ComApartment {
    pub(crate) fn new() -> Option<Self> {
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

struct EmbeddedIcon(HICON);

impl Drop for EmbeddedIcon {
    fn drop(&mut self) {
        if !self.0.is_invalid() {
            let _ = unsafe { DestroyIcon(self.0) };
        }
    }
}

fn normalize_win_path(path: &str) -> String {
    path.replace('/', "\\")
}

fn shell_item(path: &str) -> Option<IShellItem> {
    let normalized = normalize_win_path(path);
    let wide: Vec<u16> = normalized.encode_utf16().chain([0]).collect();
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

pub(crate) fn take_string(value: PWSTR) -> Option<String> {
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

pub(super) fn sources(item: &ItemRecord) -> Vec<IconSource> {
    let normalized_path = normalize_win_path(&item.path);
    match item.kind {
        ItemKind::Folder => vec![IconSource::Path(normalized_path)],
        ItemKind::File => file_source(&normalized_path).into_iter().collect(),
        ItemKind::App if normalized_path.to_ascii_lowercase().ends_with(".lnk") => {
            let mut sources = shortcut_targets(&normalized_path).unwrap_or_default();
            // The shortcut can have its own artwork even when the shell cannot bind to its target.
            let direct = IconSource::Path(normalized_path);
            if !sources.contains(&direct) {
                sources.push(direct);
            }
            sources
        }
        ItemKind::App => vec![IconSource::Executable(normalized_path)],
    }
}

pub(crate) fn load_link(path: &str) -> Option<IShellLinkW> {
    let link: IShellLinkW =
        unsafe { CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER) }.ok()?;
    let persist: IPersistFile = link.cast().ok()?;
    let wide: Vec<u16> = path.encode_utf16().chain([0]).collect();
    unsafe { persist.Load(PCWSTR(wide.as_ptr()), STGM_READ) }.ok()?;

    Some(link)
}

fn shortcut_icon_location(path: &str) -> Option<IconSource> {
    let link = load_link(path)?;
    let mut buffer = [0u16; 1024];
    let mut index: i32 = 0;
    unsafe { link.GetIconLocation(&mut buffer, &mut index) }.ok()?;
    let end = buffer
        .iter()
        .position(|&ch| ch == 0)
        .unwrap_or(buffer.len());
    if end == 0 {
        return None;
    }
    let raw = String::from_utf16(&buffer[..end]).ok()?;
    let trimmed = raw.trim().trim_matches('"');
    if trimmed.is_empty() {
        return None;
    }
    let expanded = normalize_win_path(&super::expand_windows_env(trimmed));
    if !Path::new(&expanded).is_file() {
        return None;
    }
    Some(IconSource::Resource {
        path: expanded,
        index,
    })
}

pub(crate) fn packaged_link_id(path: &str) -> Option<String> {
    match packaged_source(&shell_item(path)?)? {
        IconSource::Packaged(id) => Some(id),
        _ => None,
    }
}

fn shortcut_targets(path: &str) -> Option<Vec<IconSource>> {
    let _apartment = ComApartment::new()?;
    let mut sources = Vec::new();
    if let Some(custom) = shortcut_icon_location(path) {
        sources.push(custom);
    }
    let shell = shell_item(path)?;
    if let Some(packaged) = packaged_source(&shell) {
        if !sources.contains(&packaged) {
            sources.push(packaged);
        }
    }
    if let Ok(target) =
        unsafe { shell.BindToHandler::<_, IShellItem>(None::<&IBindCtx>, &BHID_LinkTargetItem) }
    {
        if let Some(source) = packaged_source(&target) {
            if !sources.contains(&source) {
                sources.push(source);
            }
        }
        if let Some(path) = unsafe { target.GetDisplayName(SIGDN_FILESYSPATH) }
            .ok()
            .and_then(take_string)
            .filter(|path| is_application_target(path))
        {
            let exe = IconSource::Executable(normalize_win_path(&path));
            if !sources.contains(&exe) {
                sources.push(exe);
            }
        }
    }
    Some(sources)
}

fn is_application_target(path: &str) -> bool {
    let path = Path::new(path);
    let Some(name) = path
        .file_name()
        .and_then(|name| name.to_str())
        .map(str::to_ascii_lowercase)
    else {
        return false;
    };
    name.ends_with(".exe")
        && !matches!(
            name.as_str(),
            "cmd.exe"
                | "explorer.exe"
                | "launchwinapp.exe"
                | "openwith.exe"
                | "powershell.exe"
                | "rundll32.exe"
                | "wscript.exe"
        )
}

fn file_source(path: &str) -> Option<IconSource> {
    let _apartment = ComApartment::new()?;
    let shell = shell_item(path)?;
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

pub(super) fn render(source: &IconSource) -> Option<Vec<u8>> {
    let _apartment = ComApartment::new()?;
    match source {
        IconSource::Packaged(id) => render_shell_item(&packaged_item(id)?),
        IconSource::Path(path) => render_shell_item(&shell_item(path)?),
        IconSource::Executable(path) => shell_item(path)
            .and_then(|item| render_shell_item(&item))
            .or_else(|| render_executable_icon(path, 0)),
        IconSource::Resource { path, index } => {
            render_executable_icon(path, *index).or_else(|| {
                (*index == 0)
                    .then(|| shell_item(path))
                    .flatten()
                    .and_then(|item| render_shell_item(&item))
            })
        }
    }
}

fn render_shell_item(item: &IShellItem) -> Option<Vec<u8>> {
    let factory: IShellItemImageFactory = item.cast().ok()?;
    let edge = ICON_SIZE as i32;
    // Prefer an icon at the result size, but accept a larger system glyph when
    // Windows cannot resize in-place (high-DPI shells often return 256px).
    let bitmap = ShellBitmap {
        handle: unsafe {
            factory.GetImage(
                SIZE { cx: edge, cy: edge },
                SIIGBF_ICONONLY | SIIGBF_BIGGERSIZEOK,
            )
        }
        .ok()?,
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
    if read == 0 || !(1..=1024).contains(&width) || !(1..=1024).contains(&height) {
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
    encode_png(width as u32, height as u32, &pixels)
}

fn render_executable_icon(path: &str, index: i32) -> Option<Vec<u8>> {
    let normalized = normalize_win_path(path);
    let wide: Vec<u16> = normalized.encode_utf16().chain([0]).collect();
    let mut icon = EmbeddedIcon(HICON::default());
    unsafe { ExtractIconExW(PCWSTR(wide.as_ptr()), index, Some(&mut icon.0), None, 1) };
    if icon.0.is_invalid() {
        unsafe { ExtractIconExW(PCWSTR(wide.as_ptr()), index, None, Some(&mut icon.0), 1) };
    }
    if icon.0.is_invalid() {
        return None;
    }
    let factory: IWICImagingFactory =
        unsafe { CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER) }.ok()?;
    let bitmap = unsafe { factory.CreateBitmapFromHICON(icon.0) }.ok()?;
    let converter = unsafe { factory.CreateFormatConverter() }.ok()?;
    unsafe {
        converter.Initialize(
            &bitmap,
            &GUID_WICPixelFormat32bppRGBA,
            WICBitmapDitherTypeNone,
            None::<&IWICPalette>,
            0.0,
            WICBitmapPaletteTypeCustom,
        )
    }
    .ok()?;
    let (mut width, mut height) = (0, 0);
    unsafe { converter.GetSize(&mut width, &mut height) }.ok()?;
    if !(1..=1024).contains(&width) || !(1..=1024).contains(&height) {
        return None;
    }
    let stride = width * 4;
    let mut pixels = vec![0; (stride * height) as usize];
    unsafe { converter.CopyPixels(ptr::null(), stride, &mut pixels) }.ok()?;
    encode_png(width, height, &pixels)
}

fn encode_png(width: u32, height: u32, pixels: &[u8]) -> Option<Vec<u8>> {
    let mut bytes = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut bytes, width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        encoder.write_header().ok()?.write_image_data(pixels).ok()?;
    }
    Some(bytes)
}
