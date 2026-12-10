use std::ptr;

use objc2::{rc::autoreleasepool, AnyThread};
use objc2_app_kit::{
    NSBitmapImageFileType, NSBitmapImageRep, NSCalibratedRGBColorSpace, NSCompositingOperation,
    NSGraphicsContext, NSImageInterpolation, NSRectFillUsingOperation, NSWorkspace,
};
use objc2_foundation::{NSDictionary, NSPoint, NSRect, NSSize, NSString, NSURL};

use super::{IconSource, ICON_SIZE};
use crate::core::search::{ItemKind, ItemRecord};

pub fn source(item: &ItemRecord) -> Option<IconSource> {
    if item.kind != ItemKind::File {
        return Some(IconSource::Path(item.path.clone()));
    }
    autoreleasepool(|_| {
        let url = NSURL::fileURLWithPath(&NSString::from_str(&item.path));
        let handler = NSWorkspace::sharedWorkspace().URLForApplicationToOpenURL(&url)?;
        Some(IconSource::Path(handler.path()?.to_string()))
    })
}

pub fn render(source: &IconSource) -> Option<Vec<u8>> {
    let IconSource::Path(path) = source;
    autoreleasepool(|_| {
        let image = NSWorkspace::sharedWorkspace().iconForFile(&NSString::from_str(path));
        let edge = ICON_SIZE as isize;
        let bitmap = unsafe {
            NSBitmapImageRep::initWithBitmapDataPlanes_pixelsWide_pixelsHigh_bitsPerSample_samplesPerPixel_hasAlpha_isPlanar_colorSpaceName_bytesPerRow_bitsPerPixel(
                NSBitmapImageRep::alloc(), ptr::null_mut(), edge, edge, 8, 4, true, false,
                NSCalibratedRGBColorSpace, 0, 0,
            )
        }?;
        let context = NSGraphicsContext::graphicsContextWithBitmapImageRep(&bitmap)?;
        let size = image.size();
        if size.width <= 0.0 || size.height <= 0.0 {
            return None;
        }
        let edge = f64::from(ICON_SIZE);
        let scale = edge / size.width.max(size.height);
        let size = NSSize::new(size.width * scale, size.height * scale);
        let origin = NSPoint::new((edge - size.width) / 2.0, (edge - size.height) / 2.0);
        NSGraphicsContext::saveGraphicsState_class();
        NSGraphicsContext::setCurrentContext(Some(&context));
        NSRectFillUsingOperation(
            NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(edge, edge)),
            NSCompositingOperation::Clear,
        );
        context.setImageInterpolation(NSImageInterpolation::High);
        image.drawInRect(NSRect::new(origin, size));
        NSGraphicsContext::restoreGraphicsState_class();

        let data = unsafe {
            bitmap.representationUsingType_properties(
                NSBitmapImageFileType::PNG,
                &NSDictionary::new(),
            )
        }?;
        Some(data.to_vec())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn draws_an_application_icon_at_result_size() {
        let artwork = render(&IconSource::Path(
            "/System/Applications/Calculator.app".into(),
        ))
        .unwrap();
        assert_eq!(&artwork[..8], b"\x89PNG\r\n\x1a\n");
        assert_eq!(&artwork[16..24], &[0, 0, 0, 48, 0, 0, 0, 48]);
    }

    #[test]
    #[ignore = "requires access to macOS Launch Services"]
    fn resolves_a_text_files_default_application() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("beam-note.txt");
        std::fs::write(&path, "Beam").unwrap();
        let item = ItemRecord {
            name: "beam-note.txt".into(),
            path: path.to_str().unwrap().into(),
            kind: ItemKind::File,
        };
        let source = source(&item).expect("macOS should have an opener for a text file");
        let IconSource::Path(application) = &source;
        assert!(application.ends_with(".app"));
        assert!(render(&source).is_some());
    }
}
