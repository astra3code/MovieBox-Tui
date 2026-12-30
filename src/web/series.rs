//! The movie tab only includes a few incidental series. Use the TV feed first.
use moviebox_tui::providers::{
    CatalogItem, MediaType,
    moviebox::{adapt, client::MovieBoxClient},
};
use serde_json::{Value, json};
use std::collections::HashSet;
use std::time::Duration;

pub async fn browse(client: &MovieBoxClient, page: usize) -> Result<Vec<CatalogItem>, ()> {
    let feed = tokio::time::timeout(Duration::from_secs(9), client.get_homepage("3", page)).await;
    let mut shows = match feed {
        Ok(Ok(data)) => adapt::moviebox_homepage_json_to_catalog(&data).0,
        _ if page == 1 => Vec::new(),
        _ => return Err(()),
    };
    shows.retain(|item| item.media_type == MediaType::Series);

    // Some regions return a sparse or unavailable TV tab. The provider's
    // public homepage also carries structured TV shelves, independently of it.
    if page == 1 && shows.len() < 14 {
        if let Ok(Ok(extra)) =
            tokio::time::timeout(Duration::from_secs(5), public_shelves(client)).await
        {
            shows.extend(extra);
        }
        if shows.is_empty() {
            return Err(());
        }
    }
    let mut seen = HashSet::new();
    shows.retain(|item| seen.insert(item.id.value.clone()));
    Ok(shows)
}

async fn public_shelves(client: &MovieBoxClient) -> Result<Vec<CatalogItem>, ()> {
    let mut response = client
        .http_client()
        .get("https://moviebox.ph/")
        .send()
        .await
        .map_err(|_| ())?;
    if !response.status().is_success() {
        return Err(());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| ())? {
        if bytes.len() + chunk.len() > 4 * 1024 * 1024 {
            return Err(());
        }
        bytes.extend_from_slice(&chunk);
    }
    let html = String::from_utf8(bytes).map_err(|_| ())?;
    tokio::task::spawn_blocking(move || parse_shelves(&html))
        .await
        .map_err(|_| ())
}

fn parse_shelves(html: &str) -> Vec<CatalogItem> {
    let document = scraper::Html::parse_document(html);
    let selector = scraper::Selector::parse("script#__NUXT_DATA__").unwrap();
    let Some(script) = document.select(&selector).next() else {
        return vec![];
    };
    let Ok(pool) = serde_json::from_str::<Vec<Value>>(&script.inner_html()) else {
        return vec![];
    };

    // Nuxt serializes fields as indices. Resolve only catalog metadata.
    let field = |row: &Value, key: &str| -> Option<&Value> {
        let index = usize::try_from(row.get(key)?.as_u64()?).ok()?;
        pool.get(index)
    };
    pool.iter()
        .filter_map(|row| {
            if field(row, "subjectType")?.as_u64() != Some(2)
                || field(row, "hasResource").is_some_and(|v| v == false)
            {
                return None;
            }
            let id = field(row, "subjectId")?.as_str()?;
            if id.is_empty() || !id.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
            let poster = field(row, "cover").and_then(|v| field(v, "url"));
            adapt::moviebox_subject_json_to_catalog_item(&json!({
                "subjectType": 2,
                "subjectId": id,
                "title": field(row,"title")?.as_str()?,
                "coverUrl": poster,
                "releaseDate": field(row,"releaseDate")
            }))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_tv_metadata_only() {
        let shows = parse_shelves(
            r#"<script id="__NUXT_DATA__" type="application/json">[
            {"subjectType":1,"subjectId":2,"title":3,"cover":4,"releaseDate":6},
            2,"123","Sample",{"url":5},"https://example.com/image.jpg","2025-06-23",
            {"subjectType":8,"subjectId":2,"title":3},1,{"subjectType":1000}
        ]</script>"#,
        );
        assert_eq!(shows.len(), 1);
        assert_eq!(shows[0].year.as_deref(), Some("2025"));
        assert_eq!(
            shows[0].poster_url.as_deref(),
            Some("https://example.com/image.jpg")
        );
        assert!(parse_shelves("<html></html>").is_empty());
    }
}
