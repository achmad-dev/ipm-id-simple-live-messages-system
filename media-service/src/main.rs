use axum::{body::Bytes, http::{header, StatusCode}, response::IntoResponse, routing::{get, post}, Router};
use image::{imageops::FilterType, ImageFormat};
use std::io::Cursor;
use tokio::net::TcpListener;

async fn health() -> &'static str { "ok" }

async fn process_image(body: Bytes) -> Result<impl IntoResponse, (StatusCode, String)> {
    let max_bytes = std::env::var("MAX_IMAGE_BYTES").ok().and_then(|v| v.parse::<usize>().ok()).unwrap_or(10 * 1024 * 1024);
    if body.is_empty() || body.len() > max_bytes {
        return Err((StatusCode::PAYLOAD_TOO_LARGE, "Image is empty or exceeds configured size limit".into()));
    }
    let image = image::load_from_memory(&body).map_err(|_| (StatusCode::UNSUPPORTED_MEDIA_TYPE, "Unsupported or invalid image".into()))?;
    let max_dimension = std::env::var("MAX_IMAGE_DIMENSION").ok().and_then(|v| v.parse::<u32>().ok()).unwrap_or(800);
    let resized = image.resize(max_dimension, max_dimension, FilterType::Lanczos3);
    let mut output = Cursor::new(Vec::new());
    resized.write_to(&mut output, ImageFormat::WebP).map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Image processing failed".into()))?;
    Ok(([(header::CONTENT_TYPE, "image/webp")], output.into_inner()))
}

#[tokio::main]
async fn main() {
    let host = std::env::var("HOST").unwrap_or_else(|_| "0.0.0.0".into());
    let port = std::env::var("PORT").ok().and_then(|v| v.parse::<u16>().ok()).unwrap_or(3002);
    let app = Router::new().route("/health", get(health)).route("/process", post(process_image))
        .layer(axum::extract::DefaultBodyLimit::max(10 * 1024 * 1024));
    let listener = TcpListener::bind(format!("{host}:{port}")).await.expect("bind media service");
    axum::serve(listener, app).await.expect("serve media service");
}
