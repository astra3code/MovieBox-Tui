//! Series discovery is independent of the movie feed. Use only metadata
//! for the featured shelf. Episodes and sources are always resolved live.
use moviebox_tui::providers::{
    CatalogItem, MediaType,
    moviebox::{adapt, client::MovieBoxClient},
};
use serde_json::{Value, json};
use std::{collections::HashSet, sync::LazyLock, time::Duration};

static FEATURED: LazyLock<Vec<CatalogItem>> = LazyLock::new(|| {
    // Curated from MovieBox's TV shelves and checked against its episode API.
    let titles: Vec<Value> = serde_json::from_str(include_str!("featured-tv.json"))
        .expect("valid bundled series metadata");
    titles
        .iter()
        .filter_map(adapt::moviebox_subject_json_to_catalog_item)
        .collect()
});

pub async fn search(
    client: &MovieBoxClient,
    query: &str,
    page: usize,
) -> Result<Vec<CatalogItem>, ()> {
    let payload = client
        .post(
            "/wefeed-mobile-bff/subject-api/search/v2",
            &json!({"keyword":query,"page":page,"perPage":15,"subjectType":2}),
        )
        .await
        .map_err(|_| ())?;
    let mut entries = adapt::moviebox_search_json_to_catalog(&payload);
    entries.retain(|entry| entry.media_type == MediaType::Series);
    Ok(entries)
}

fn combine(page: usize, mut live: Vec<CatalogItem>) -> Vec<CatalogItem> {
    let mut shows = if page == 1 {
        FEATURED.clone()
    } else {
        Vec::new()
    };
    shows.append(&mut live);
    let mut seen = HashSet::new();
    shows.retain(|entry| seen.insert(entry.id.value.clone()));
    shows
}

pub async fn browse(client: &MovieBoxClient, page: usize) -> Result<Vec<CatalogItem>, ()> {
    // With this provider the TV tab itself can be empty, but TV-filtered
    // searches remain paginated. Keep the first page usable during outages.
    let limit = Duration::from_secs(if page == 1 { 4 } else { 12 });
    let fetch = |query| tokio::time::timeout(limit, search(client, query, page));
    let (a, b) = tokio::join!(fetch("TV Series"), fetch("series"));
    let mut live = Vec::new();
    let mut available = false;
    for result in [a, b] {
        if let Ok(Ok(entries)) = result {
            live.extend(entries);
            available = true;
        }
    }
    if !available && page > 1 {
        return Err(());
    }
    Ok(combine(page, live))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn featured_titles_are_unique_series_on_page_one_only() {
        let first = combine(1, vec![FEATURED[0].clone()]);
        assert!(first.len() >= 30);
        assert_eq!(first.len(), FEATURED.len());
        assert!(first.iter().all(|item| {
            item.media_type == MediaType::Series
                && !item.title.is_empty()
                && !item.id.value.is_empty()
                && item.id.value.bytes().all(|b| b.is_ascii_digit())
                && item
                    .poster_url
                    .as_deref()
                    .is_some_and(|u| u.starts_with("https://"))
        }));
        assert!(combine(2, vec![]).is_empty());
        assert_eq!(
            combine(2, vec![FEATURED[0].clone(), FEATURED[0].clone()]).len(),
            1
        );
    }
}
