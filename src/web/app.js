"use strict";
const $ = (selector) => document.querySelector(selector);
const list = new Map();
try {
  for (const item of JSON.parse(localStorage.getItem("moviebox-list") || "[]"))
    list.set(item.id.value, item);
} catch {
  /* Session-only list if storage is blocked. */
}

const grid = $("#grid"),
  statusLine = $("#status"),
  more = $("#more");
let items = [],
  page = 0,
  query = "",
  filter = "all",
  saved = false,
  catalogRequest;
const mediaType = (item) =>
  item.media_type === "series" ? "TV show" : "Movie";
const join = (values) => values.filter(Boolean).join(" · ");

async function api(path, params, signal) {
  const response = await fetch(
    "/api/" + path + "?" + new URLSearchParams(params),
    { signal, cache: "no-store" },
  );
  if (!response.ok) throw new Error("Request failed: " + response.status);
  return response.json();
}

function icon(id) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg"),
    use = document.createElementNS(ns, "use");
  use.setAttribute("href", "#" + id);
  svg.setAttribute("aria-hidden", "true");
  svg.append(use);
  return svg;
}

function toggle(item) {
  if (list.has(item.id.value)) list.delete(item.id.value);
  else list.set(item.id.value, item);
  try {
    localStorage.setItem("moviebox-list", JSON.stringify([...list.values()]));
  } catch {
    statusLine.textContent = "Your list is only available for this session.";
  }
  render();
}

function card(item) {
  const box = document.createElement("article");
  box.className = "card";
  const button = document.createElement("button");
  button.className = "poster";
  const art = document.createElement("span");
  art.className = "art";
  if (/^https:\/\//i.test(item.poster_url)) {
    const img = new Image();
    img.alt = "";
    img.loading = "lazy";
    img.onerror = () => art.replaceChildren(icon("play"));
    img.src = item.poster_url;
    art.append(img);
  } else art.append(icon("play"));
  const name = document.createElement("strong"),
    info = document.createElement("small");
  name.textContent = name.title = item.title;
  info.textContent = join([item.year, mediaType(item)]);
  button.append(art, name, info);
  button.onclick = () => show(item);
  const mark = document.createElement("button");
  mark.className = "mark";
  const active = list.has(item.id.value);
  mark.setAttribute("aria-pressed", String(active));
  mark.setAttribute(
    "aria-label",
    (active ? "Remove from my list: " : "Save to my list: ") + item.title,
  );
  mark.append(icon("bookmark"));
  mark.onclick = () => toggle(item);
  box.append(button, mark);
  return box;
}

function render() {
  const all = saved ? [...list.values()].reverse() : items;
  const visible = all.filter(
    (item) => filter === "all" || item.media_type === filter,
  );
  grid.replaceChildren(...visible.map(card));
  statusLine.textContent = visible.length
    ? ""
    : all.length
      ? "No matching titles in this selection."
      : saved
        ? "Use the bookmark on a title to save it here."
        : "No titles found. Try another search.";
  for (const btn of $("#filters").children)
    btn.setAttribute("aria-pressed", String(btn.dataset.type === filter));
}

async function load(next = 1) {
  catalogRequest?.abort();
  const controller = (catalogRequest = new AbortController());
  if (next === 1) {
    items = [];
    render();
    for (let i = 0; i < 6; i++) {
      const tile = document.createElement("div");
      tile.className = "placeholder";
      grid.append(tile);
    }
  }
  more.hidden = true;
  $("#filters").hidden = true;
  statusLine.textContent = "Loading titles…";
  try {
    const data = await api(
      "catalog",
      { q: query, page: next },
      controller.signal,
    );
    if (controller.signal.aborted) return;
    const ids = new Set(items.map((item) => item.id.value));
    const added = data.filter(
      (item) => !ids.has(item.id.value) && ids.add(item.id.value),
    );
    items.push(...added);
    $("#filters").hidden = false;
    page = next;
    render();
    more.hidden = !added.length || page >= 100;
    if (next > 1 && !added.length) statusLine.textContent = "End of results.";
  } catch {
    if (controller.signal.aborted) return;
    render();
    statusLine.textContent =
      "The catalog is unavailable. You can still open a video from your device.";
    const retry = document.createElement("button");
    retry.textContent = "Retry";
    retry.className = "outline";
    retry.onclick = () => load(next);
    statusLine.append(retry);
  }
}

function navigate(toList, term = "") {
  catalogRequest?.abort();
  saved = toList;
  query = term;
  filter = "all";
  $("#discover").setAttribute("aria-pressed", String(!saved));
  $("#saved").setAttribute("aria-pressed", String(saved));
  $("#hero").hidden = saved;
  $("#query").value = term;
  $("#heading").textContent = saved
    ? "My list"
    : query
      ? "Results for “" + term + "”"
      : "Trending now";
  more.hidden = true;
  $("#filters").hidden = false;
  if (saved) render();
  else load();
}

$("#discover").onclick = () => navigate(false);
$("#saved").onclick = () => navigate(true);
$("form").onsubmit = (event) => {
  event.preventDefault();
  navigate(false, $("#query").value.trim());
};
$("#query").onsearch = () => {
  if (query && !$("#query").value) navigate(false);
};
more.onclick = () => load(page + 1);
for (const button of $("#filters").children)
  button.onclick = () => {
    filter = button.dataset.type;
    render();
  };

const dialog = $("dialog"),
  video = $("video"),
  feedback = $("#feedback");
const season = $("#season"),
  episode = $("#episode"),
  quality = $("#quality"),
  watch = $("#watch");
let detailRequest, fileUrl;
function resetVideo() {
  video.pause();
  video.removeAttribute("src");
  video.load();
  video.hidden = quality.hidden = true;
  feedback.textContent = "";
}
dialog.onclose = () => {
  detailRequest?.abort();
  resetVideo();
  if (fileUrl) URL.revokeObjectURL(fileUrl);
  fileUrl = null;
};
$(".close").onclick = () => dialog.close();
video.onerror = () => {
  if (video.hasAttribute("src"))
    feedback.textContent = fileUrl
      ? "This browser cannot play this file format."
      : "This source could not be played in your browser. Try another quality or a local file.";
};
function play(url) {
  feedback.textContent = "";
  video.hidden = false;
  video.src = url;
  video.play().catch((error) => {
    if (error.name === "NotAllowedError")
      feedback.textContent = "Press play on the video to start.";
  });
}
$("#open").onclick = () => $("#file").click();
$("#file").onchange = (event) => {
  const file = event.target.files[0];
  if (!file) return;
  event.target.value = "";
  $("#title").textContent = file.name;
  $("#options").hidden = true;
  $("#meta").textContent = "Local file · Stays on this device";
  $("#synopsis").textContent = "";
  dialog.showModal();
  fileUrl = URL.createObjectURL(file);
  play(fileUrl);
};

async function show(item) {
  const { signal } = (detailRequest = new AbortController());
  const id = item.id.value;
  $("#title").textContent = item.title;
  $("#meta").textContent = join([mediaType(item), item.year]);
  $("#synopsis").textContent = "";
  $("#options").hidden = false;
  season.hidden = episode.hidden = true;
  watch.disabled = true;
  const save = $("#save");
  const label = () =>
    (save.textContent = list.has(id) ? "Remove from my list" : "+ My list");
  label();
  save.onclick = () => {
    toggle(item);
    label();
  };
  feedback.textContent = "Loading details…";
  dialog.showModal();
  let series = item.media_type === "series";
  try {
    const details = await api("details", { id }, signal);
    if (signal.aborted) return;
    $("#meta").textContent = join([
      mediaType(details),
      details.year,
      details.duration,
      ...details.genres,
    ]);
    $("#synopsis").textContent = details.description;
    feedback.textContent = "";
    const seasons = details.seasons.filter((s) => s.episodes.length);
    series = series || details.media_type === "series" || seasons.length > 0;
    if (series) {
      if (!seasons.length) {
        feedback.textContent = "No episodes are available.";
        return;
      }
      season.hidden = episode.hidden = false;
      season.replaceChildren(
        ...seasons.map((s) => new Option("Season " + s.number, s.number)),
      );
      season.onchange = () => {
        resetVideo();
        const episodes = seasons[season.selectedIndex].episodes;
        episode.replaceChildren(
          ...episodes.map(
            (e) => new Option(join(["Episode " + e.number, e.title]), e.number),
          ),
        );
      };
      season.onchange();
      episode.onchange = resetVideo;
    }
  } catch {
    if (signal.aborted) return;
    feedback.textContent = "Details are unavailable. Try reopening this title.";
    if (series) return;
  }
  watch.disabled = season.disabled = episode.disabled = false;
  watch.onclick = async () => {
    resetVideo();
    feedback.textContent = "Looking for playable sources…";
    watch.disabled = season.disabled = episode.disabled = true;
    try {
      const sources = await api(
        "streams",
        {
          id,
          season: series ? season.value : 0,
          episode: series ? episode.value : 0,
        },
        signal,
      );
      if (signal.aborted) return;
      if (!sources.length) throw new Error("No sources");
      quality.replaceChildren(
        ...sources.map(
          (s, i) => new Option(join(["Source " + (i + 1), s.quality]), i),
        ),
      );
      quality.hidden = sources.length < 2;
      quality.onchange = () => play(sources[quality.selectedIndex].url);
      quality.onchange();
    } catch {
      if (!signal.aborted)
        feedback.textContent =
          "No browser-ready source available. Try again later.";
    } finally {
      if (!signal.aborted)
        watch.disabled = season.disabled = episode.disabled = false;
    }
  };
}
navigate(false);
