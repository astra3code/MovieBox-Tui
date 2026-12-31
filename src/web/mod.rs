//! HTTP entry point. The TUI, local player and sidecar never run in this mode.
mod series;
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::{StatusCode, header},
    response::Html,
    routing::get,
};
use moviebox_tui::providers::{
    CatalogItem, MediaDetails, MediaType, Provider,
    moviebox::{adapt, client::MovieBoxClient},
};
use serde::{Deserialize, Serialize};
use std::{sync::Arc, time::Duration};
use tokio::sync::Semaphore;

pub fn requested(args: &[String], render: Option<&str>) -> bool {
    matches!(args, [flag] if flag == "--web") || (args.is_empty() && render == Some("true"))
}

#[derive(Clone)]
struct App {
    client: MovieBoxClient,
    slots: Arc<Semaphore>,
}

pub async fn serve() -> std::io::Result<()> {
    let port = std::env::var("PORT")
        .unwrap_or_else(|_| "10000".into())
        .parse::<u16>()
        .ok()
        .filter(|&p| p > 0)
        .ok_or_else(|| std::io::Error::other("PORT must be in 1..=65535"))?;
    let listener = tokio::net::TcpListener::bind((std::net::Ipv4Addr::UNSPECIFIED, port)).await?;
    println!("Playbox web listening on {}", listener.local_addr()?);
    axum::serve(listener, routes()).await
}

fn routes() -> Router {
    Router::new()
        .route("/", get(async || Html(include_str!("index.html"))))
        .route(
            "/title/{id}",
            get(async |Path(id): Path<String>| {
                validate_id(&id)?;
                Ok::<_, StatusCode>(Html(include_str!("index.html")))
            }),
        )
        .route(
            "/app.js",
            get(async || {
                (
                    [(header::CONTENT_TYPE, "text/javascript; charset=utf-8")],
                    include_str!("app.js"),
                )
            }),
        )
        .route(
            "/app.css",
            get(async || {
                (
                    [(header::CONTENT_TYPE, "text/css")],
                    include_str!("app.css"),
                )
            }),
        )
        .route(
            "/horizon.svg",
            get(async || {
                (
                    [(header::CONTENT_TYPE, "image/svg+xml")],
                    include_str!("horizon.svg"),
                )
            }),
        )
        .route(
            "/outfit.woff2",
            get(async || {
                (
                    [(header::CONTENT_TYPE, "font/woff2")],
                    &include_bytes!("outfit.woff2")[..],
                )
            }),
        )
        .route(
            "/Outfit-OFL.txt",
            get(async || include_str!("Outfit-OFL.txt")),
        )
        .route(
            "/player.js",
            get(async || {
                (
                    [(header::CONTENT_TYPE, "text/javascript; charset=utf-8")],
                    include_str!("player.js"),
                )
            }),
        )
        .route(
            "/playbox.svg",
            get(async || {
                (
                    [(header::CONTENT_TYPE, "image/svg+xml")],
                    include_str!("playbox.svg"),
                )
            }),
        )
        .route(
            "/theme.js",
            get(async || {
                (
                    [(header::CONTENT_TYPE, "text/javascript; charset=utf-8")],
                    include_str!("theme.js"),
                )
            }),
        )
        .route("/healthz", get(async || "ok"))
        .route("/api/catalog", get(catalog))
        .route("/api/details", get(details))
        .route("/api/streams", get(streams))
        .with_state(App {
            client: MovieBoxClient::new(),
            slots: Arc::new(Semaphore::new(8)),
        })
}

type Api<T> = Result<Json<T>, StatusCode>;

impl App {
    // Bound upstream load independently of static assets and health checks.
    async fn fetch<T, E>(&self, task: impl Future<Output = Result<T, E>>) -> Api<T> {
        let _slot = self
            .slots
            .try_acquire()
            .map_err(|_| StatusCode::TOO_MANY_REQUESTS)?;
        tokio::time::timeout(Duration::from_secs(15), task)
            .await
            .map_err(|_| StatusCode::GATEWAY_TIMEOUT)?
            .map(Json)
            .map_err(|_| StatusCode::BAD_GATEWAY)
    }
}

#[derive(Deserialize)]
struct Search {
    #[serde(default)]
    q: String,
    page: Option<usize>,
    kind: Option<MediaType>,
}

async fn catalog(State(app): State<App>, Query(search): Query<Search>) -> Api<Vec<CatalogItem>> {
    let q = search.q.trim();
    let page = search.page.unwrap_or(1);
    if q.len() > 400 || !(1..=100).contains(&page) {
        return Err(StatusCode::BAD_REQUEST);
    }
    if search.kind == Some(MediaType::Series) {
        if q.is_empty() {
            return app.fetch(series::browse(&app.client, page)).await;
        }
        return app.fetch(series::search(&app.client, q, page)).await;
    }
    if q.is_empty() {
        let Json(data) = app.fetch(app.client.get_homepage("2", page)).await?;
        Ok(Json(adapt::moviebox_homepage_json_to_catalog(&data).0))
    } else {
        app.fetch(Provider::search(&app.client, q, page)).await
    }
}

#[derive(Deserialize)]
struct Title {
    id: String,
    #[serde(default)]
    season: usize,
    #[serde(default)]
    episode: usize,
}

fn validate_id(id: &str) -> Result<(), StatusCode> {
    if id.is_empty() || id.len() > 32 || !id.bytes().all(|b| b.is_ascii_digit()) {
        return Err(StatusCode::BAD_REQUEST);
    }
    Ok(())
}

impl Title {
    fn validate(&self) -> Result<(), StatusCode> {
        validate_id(&self.id)?;
        if self.season > 10000 || self.episode > 100000 {
            return Err(StatusCode::BAD_REQUEST);
        }
        Ok(())
    }
}

#[derive(Serialize)]
struct WebDetails {
    #[serde(flatten)]
    details: MediaDetails,
    trailer_url: Option<String>,
}

// Only use the provider's published trailer field. Never fall back to a full video.
fn trailer_url(subject: &serde_json::Value) -> Option<String> {
    let raw = subject
        .pointer("/trailer/videoAddress/url")
        .or_else(|| subject.pointer("/trailer/url"))?
        .as_str()?;
    let url = url::Url::parse(raw).ok()?;
    if url.scheme() != "https"
        || !url.host_str()?.ends_with(".aoneroom.com")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || !url.path().to_ascii_lowercase().ends_with(".mp4")
    {
        return None;
    }
    Some(url.into())
}

async fn details(State(app): State<App>, Query(title): Query<Title>) -> Api<WebDetails> {
    title.validate()?;
    let Json(payload) = app.fetch(app.client.get_details(&title.id)).await?;
    let mut details = adapt::moviebox_details_json_to_media_details(&payload)
        .map_err(|_| StatusCode::BAD_GATEWAY)?;
    // Some provider responses use a comma-separated genre string.
    let subject = payload
        .pointer("/data/subject")
        .or_else(|| payload.get("subject"))
        .unwrap_or(&payload);
    if details.genres.is_empty()
        && let Some(text) = subject
            .get("genre")
            .or_else(|| subject.get("genres"))
            .and_then(|v| v.as_str())
    {
        details.genres = text
            .split([',', '|'])
            .map(str::trim)
            .filter(|g| !g.is_empty())
            .map(String::from)
            .collect();
    }
    Ok(Json(WebDetails {
        details,
        trailer_url: trailer_url(subject),
    }))
}

#[derive(Serialize)]
struct Stream {
    quality: Option<String>,
    size_bytes: Option<u64>,
    url: String,
}

async fn streams(State(app): State<App>, Query(title): Query<Title>) -> Api<Vec<Stream>> {
    title.validate()?;
    let Json(releases) = app
        .fetch(
            app.client
                .episode_streams(&title.id, title.season, title.episode),
        )
        .await?;
    // Only expose direct HTTPS links, never provider cookies or request headers.
    let sources = releases
        .into_iter()
        .filter_map(|release| {
            let url = url::Url::parse(release.direct_url()?).ok()?;
            if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() {
                return None;
            }
            Some(Stream {
                quality: release.quality,
                size_bytes: release.size_bytes,
                url: url.into(),
            })
        })
        .collect();
    Ok(Json(sources))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn web_mode_is_opt_in_except_on_render() {
        assert!(requested(&[], Some("true")));
        assert!(requested(&["--web".into()], None));
        assert!(!requested(&[], None));
        assert!(!requested(&["--doctor".into()], Some("true")));
        assert!(!requested(&["--web".into(), "extra".into()], None));
    }

    #[tokio::test]
    async fn serves_ui_and_validates_inputs_without_contacting_provider() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move { axum::serve(listener, routes()).await.unwrap() });
        let client = reqwest::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap();
        for (path, expected) in [
            ("/healthz", "ok"),
            ("/", "<title>Playbox</title>"),
            ("/title/123", "id=\"viewer\""),
            ("/playbox.svg", "<title>Playbox</title>"),
            ("/theme.js", "playbox-theme"),
            ("/app.js", "showFeature"),
            ("/player.js", "intent://"),
            ("/app.css", "#hero"),
            ("/horizon.svg", "<svg"),
        ] {
            let response = client
                .get(format!("http://{addr}{path}"))
                .send()
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::OK);
            assert!(response.text().await.unwrap().contains(expected));
        }
        for path in [
            "/title/invalid",
            "/api/catalog?page=0",
            "/api/details?id=x",
            "/api/streams?id=123&episode=100001",
        ] {
            let response = client
                .get(format!("http://{addr}{path}"))
                .send()
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        }
        server.abort();
    }

    #[test]
    fn trailers_cannot_be_full_sources_or_arbitrary_embeds() {
        let url = "https://macdn.aoneroom.com/clip.mp4?x=1";
        assert_eq!(
            trailer_url(&serde_json::json!({"trailer":{"videoAddress":{"url":url}}})).as_deref(),
            Some(url)
        );
        for value in [
            serde_json::json!({"url":url}),
            serde_json::json!({"trailer":{"url":"https://aoneroom.com.example.org/clip.mp4"}}),
            serde_json::json!({"trailer":{"url":"javascript:alert(1)"}}),
        ] {
            assert!(trailer_url(&value).is_none());
        }
    }

    #[test]
    fn only_numeric_subject_ids() {
        for (raw, valid) in [
            ("12345678901234567890", true),
            ("", false),
            ("https://example.org", false),
            ("1&x=2", false),
        ] {
            let title = Title {
                id: raw.into(),
                episode: 0,
                season: 0,
            };
            assert_eq!(title.validate().is_ok(), valid);
        }
    }
}
