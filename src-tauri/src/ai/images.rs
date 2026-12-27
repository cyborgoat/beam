//! Prepare stills in memory. Neither the original file nor its metadata is saved.
use base64::{engine::general_purpose::STANDARD, Engine};
use image::{
    codecs::jpeg::JpegEncoder, DynamicImage, ImageDecoder, ImageFormat, ImageReader, Limits,
};
use serde::Serialize;
use specta::Type;
use std::io::Cursor;
use tokio::sync::Semaphore;

const MAX_INPUT: usize = 16 * 1024 * 1024;
const MAX_OUTPUT: usize = 320 * 1024;
const MAX_EDGE: u32 = 2048;
const INVALID: &str = "Cannot read this image. Choose a PNG, JPEG, WebP or GIF.";
const TOO_LARGE: &str = "Image is too large. Choose a smaller image.";
static SLOT: Semaphore = Semaphore::const_new(1);

#[derive(Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct PreparedChatImage {
    data_url: String,
    thumbnail: String,
    width: u32,
    height: u32,
}

#[tauri::command]
#[specta::specta]
pub async fn prepare_chat_image(
    window: tauri::WebviewWindow,
    data: String,
) -> Result<PreparedChatImage, String> {
    super::chat_window(&window)?;
    if data.len() > MAX_INPUT.div_ceil(3) * 4 {
        return Err(TOO_LARGE.into());
    }
    let permit = SLOT.acquire().await.map_err(|_| INVALID)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        let bytes = STANDARD.decode(data).map_err(|_| INVALID)?;
        prepare(&bytes)
    })
    .await
    .map_err(|_| INVALID)?
    .map_err(str::to_owned)
}

fn prepare(bytes: &[u8]) -> Result<PreparedChatImage, &'static str> {
    if bytes.len() > MAX_INPUT {
        return Err(TOO_LARGE);
    }
    let format = image::guess_format(bytes).map_err(|_| INVALID)?;
    if !matches!(
        format,
        ImageFormat::Png | ImageFormat::Jpeg | ImageFormat::WebP | ImageFormat::Gif
    ) {
        return Err(INVALID);
    }
    let mut reader = ImageReader::with_format(Cursor::new(bytes), format);
    let mut limits = Limits::default();
    limits.max_image_width = Some(16384);
    limits.max_image_height = Some(16384);
    limits.max_alloc = Some(192 * 1024 * 1024);
    reader.limits(limits);
    let mut decoder = reader.into_decoder().map_err(|error| match error {
        image::ImageError::Limits(_) => TOO_LARGE,
        _ => INVALID,
    })?;
    let (width, height) = decoder.dimensions();
    if width == 0
        || height == 0
        || u64::from(width) * u64::from(height) > 32_000_000
        || decoder.total_bytes() > 128 * 1024 * 1024
    {
        return Err(TOO_LARGE);
    }
    let orientation = decoder.orientation().ok();
    // A still decoder reads the first frame, even for animated input.
    let mut image = DynamicImage::from_decoder(decoder).map_err(|_| INVALID)?;
    if width.max(height) > MAX_EDGE {
        image = image.thumbnail(MAX_EDGE, MAX_EDGE);
    }
    if let Some(orientation) = orientation {
        image.apply_orientation(orientation);
    }

    // Preserve sharp screenshot text and transparency when a lossless still fits.
    if format != ImageFormat::Jpeg {
        let mut png = Cursor::new(Vec::new());
        image
            .write_to(&mut png, ImageFormat::Png)
            .map_err(|_| INVALID)?;
        if png.get_ref().len() <= MAX_OUTPUT {
            return prepared(&image, "png", png.into_inner());
        }
    }
    // Composite transparency on white before switching to JPEG.
    if image.color().has_alpha() {
        let mut rgba = image.into_rgba8();
        for pixel in rgba.pixels_mut() {
            let alpha = u16::from(pixel[3]);
            for channel in &mut pixel.0[..3] {
                *channel = (255 - (255 - u16::from(*channel)) * alpha / 255) as u8;
            }
            pixel[3] = 255;
        }
        image = DynamicImage::ImageRgba8(rgba);
    }
    let source = DynamicImage::ImageRgb8(image.into_rgb8());
    for (edge, quality) in [(MAX_EDGE, 88), (1536, 82), (1152, 78), (864, 74), (640, 70)] {
        let smaller;
        let image = if source.width().max(source.height()) > edge {
            smaller = source.thumbnail(edge, edge);
            &smaller
        } else {
            &source
        };
        let mut jpeg = Vec::new();
        JpegEncoder::new_with_quality(&mut jpeg, quality)
            .encode_image(image)
            .map_err(|_| INVALID)?;
        if jpeg.len() <= MAX_OUTPUT {
            return prepared(image, "jpeg", jpeg);
        }
    }
    Err(TOO_LARGE)
}

fn prepared(
    image: &DynamicImage,
    mime: &str,
    data: Vec<u8>,
) -> Result<PreparedChatImage, &'static str> {
    let thumbnail = if image.width() > 156 || image.height() > 112 {
        image.thumbnail(156, 112)
    } else {
        image.clone()
    };
    let thumbnail = DynamicImage::ImageRgba8(thumbnail.into_rgba8());
    let mut preview = Cursor::new(Vec::new());
    thumbnail
        .write_to(&mut preview, ImageFormat::Png)
        .map_err(|_| INVALID)?;
    Ok(PreparedChatImage {
        data_url: format!("data:image/{mime};base64,{}", STANDARD.encode(data)),
        thumbnail: format!(
            "data:image/png;base64,{}",
            STANDARD.encode(preview.into_inner())
        ),
        width: image.width(),
        height: image.height(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{codecs::gif::GifEncoder, Frame, GenericImageView, ImageEncoder, Rgba, RgbaImage};

    fn encoded(width: u32, height: u32, format: ImageFormat) -> Vec<u8> {
        let mut data = Cursor::new(Vec::new());
        DynamicImage::new_rgb8(width, height)
            .write_to(&mut data, format)
            .unwrap();
        data.into_inner()
    }

    fn decode(url: &str) -> DynamicImage {
        let bytes = STANDARD.decode(url.split_once(',').unwrap().1).unwrap();
        assert!(bytes.len() <= MAX_OUTPUT);
        image::load_from_memory(&bytes).unwrap()
    }

    #[test]
    fn supported_files_become_bounded_stills_with_previews() {
        for format in [
            ImageFormat::Png,
            ImageFormat::Jpeg,
            ImageFormat::WebP,
            ImageFormat::Gif,
        ] {
            let image = prepare(&encoded(320, 160, format)).unwrap();
            assert_eq!(decode(&image.data_url).dimensions(), (320, 160));
            assert_eq!(decode(&image.thumbnail).dimensions(), (156, 78));
        }
        let image = prepare(&encoded(4096, 64, ImageFormat::Png)).unwrap();
        assert_eq!((image.width, image.height), (2048, 32));
    }

    #[test]
    fn corrects_exif_orientation_without_copying_metadata() {
        let mut bytes = Vec::new();
        let mut encoder = JpegEncoder::new(&mut bytes);
        // A little-endian TIFF header with orientation 6 (rotate 90 degrees).
        let exif = b"II\x2a\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0\x06\0\0\0\0\0\0\0";
        encoder.set_exif_metadata(exif.to_vec()).unwrap();
        encoder
            .encode_image(&DynamicImage::new_rgb8(120, 60))
            .unwrap();
        let image = prepare(&bytes).unwrap();
        assert_eq!(decode(&image.data_url).dimensions(), (60, 120));
        let jpeg = STANDARD
            .decode(image.data_url.split_once(',').unwrap().1)
            .unwrap();
        assert!(!jpeg.windows(4).any(|chunk| chunk == b"Exif"));
    }

    #[test]
    fn keeps_only_the_first_frame_of_an_animation() {
        let mut bytes = Vec::new();
        let mut encoder = GifEncoder::new(&mut bytes);
        for color in [Rgba([255, 0, 0, 255]), Rgba([0, 0, 255, 255])] {
            encoder
                .encode_frame(Frame::new(RgbaImage::from_pixel(8, 8, color)))
                .unwrap();
        }
        drop(encoder);
        let image = prepare(&bytes).unwrap();
        assert!(image.data_url.starts_with("data:image/png;base64,"));
        assert_eq!(
            decode(&image.data_url).get_pixel(0, 0),
            Rgba([255, 0, 0, 255])
        );
    }

    #[test]
    fn rejects_corrupt_unsupported_and_oversized_inputs() {
        assert_eq!(prepare(b"<svg/>").err(), Some(INVALID));
        assert_eq!(prepare(b"GIF89a").err(), Some(INVALID));
        assert_eq!(
            prepare(&encoded(16385, 1, ImageFormat::Png)).err(),
            Some(TOO_LARGE)
        );
        assert_eq!(prepare(&vec![0; MAX_INPUT + 1]).err(), Some(TOO_LARGE));
    }
}
