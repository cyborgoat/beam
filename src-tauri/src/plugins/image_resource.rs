pub(super) fn normalize_icon(bytes: &[u8]) -> Result<Vec<u8>, String> {
    use image::{ImageFormat, ImageReader};
    use std::io::Cursor;
    if bytes.len() > 512 * 1024 {
        return Err("Choose an image up to 512 KB.".into());
    }
    let bad = "Choose a static PNG, JPEG or WebP image.";
    let format = image::guess_format(bytes).map_err(|_| bad)?;
    match format {
        ImageFormat::Png
            if !image::codecs::png::PngDecoder::new(Cursor::new(bytes))
                .map_err(|_| bad)?
                .is_apng()
                .map_err(|_| bad)? =>
        {
            ()
        }
        ImageFormat::WebP
            if !image::codecs::webp::WebPDecoder::new(Cursor::new(bytes))
                .map_err(|_| bad)?
                .has_animation() =>
        {
            ()
        }
        ImageFormat::Jpeg => (),
        _ => return Err(bad.into()),
    }
    let mut reader = ImageReader::with_format(Cursor::new(bytes), format);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(2048);
    limits.max_image_height = Some(2048);
    reader.limits(limits);
    let img = reader
        .decode()
        .map_err(|_| "Choose a valid image up to 2048 × 2048 pixels.")?
        .thumbnail(128, 128)
        .to_rgba8();
    let mut canvas = image::RgbaImage::new(128, 128);
    image::imageops::overlay(
        &mut canvas,
        &img,
        ((128 - img.width()) / 2).into(),
        ((128 - img.height()) / 2).into(),
    );
    let mut out = Cursor::new(Vec::new());
    canvas
        .write_to(&mut out, ImageFormat::Png)
        .map_err(|_| bad)?;
    Ok(out.into_inner())
}

#[test]
fn icon_limits_and_padding() {
    assert!(normalize_icon(&[0; 10]).is_err());
    assert!(normalize_icon(&vec![0; 524289]).is_err());
    let mut out = std::io::Cursor::new(Vec::new());
    image::RgbImage::new(200, 100)
        .write_to(&mut out, image::ImageFormat::Png)
        .unwrap();
    let img = image::load_from_memory(&normalize_icon(out.get_ref()).unwrap())
        .unwrap()
        .to_rgba8();
    assert_eq!(img.dimensions(), (128, 128));
    assert_eq!(img.get_pixel(0, 0)[3], 0);
    assert_eq!(img.get_pixel(64, 64)[3], 255);
}
