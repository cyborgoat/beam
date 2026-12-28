//! Bounded first-frame decoding shared by local document previews and chat.
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader, Limits};
use std::io::Cursor;
use tokio::sync::Semaphore;

pub(crate) const INVALID: &str = "Cannot read this image. Choose a PNG, JPEG, WebP or GIF.";
pub(crate) const TOO_LARGE: &str = "Image is too large. Choose a smaller image.";
pub(crate) static SLOT: Semaphore = Semaphore::const_new(1);

pub(crate) fn still(
    bytes: &[u8],
    max_edge: Option<u32>,
) -> Result<(ImageFormat, DynamicImage), &'static str> {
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
    if let Some(edge) = max_edge.filter(|&edge| width.max(height) > edge) {
        image = image.thumbnail(edge, edge);
    }
    if let Some(orientation) = orientation {
        image.apply_orientation(orientation);
    }

    Ok((format, image))
}
