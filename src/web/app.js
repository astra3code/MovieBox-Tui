import { setupPlayer, showTrailer } from "./player.js";

const $ = (selector) => document.querySelector(selector);
const splash = $("#splash");
splash.onclick = () => splash.remove();
document.addEventListener("keydown", () => splash.remove(), { once: true });
splash.onanimationend = (event) => {
  if (event.target === splash) splash.remove();
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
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
function label(button, text) {
  button.setAttribute("aria-label", text);
  button.title = text;
}

let toastTimer;
function notice(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.hidden = true), 2300);
}
function read(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}
function store(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    notice("Changes will only last for this session.");
    return false;
  }
}
const people = read("moviebox-profiles", ["Me"]);
let profile = read("moviebox-profile", 0);
if (!people[profile]) profile = 0;
const key = (index) => (index ? "moviebox-list-" + index : "moviebox-list");
const lists = people.map(
  (_, i) =>
    new Map(
      read(key(i), [])
        .filter((item) => item?.id?.value)
        .map((item) => [item.id.value, item]),
    ),
);
const has = (item) => lists[profile].has(item.id.value);
function avatar(index) {
  const face = icon("avatar");
  face.classList.add("face" + (index % 6));
  return face;
}
function updateProfile() {
  $("#profile").replaceChildren(avatar(profile));
  label($("#profile"), people[profile] + " · Switch profile");
}
function selectProfile(index) {
  profile = index;
  store("moviebox-profile", index);
  updateProfile();
  $("#profiles").close();
  if (!viewer.hidden) player.syncProfile();
  if (catalogRequest || view === "saved") render();
  notice("Watching as " + people[index]);
}
$("#profile").onclick = () => {
  $("#createProfile").hidden = true;
  const cards = people.map((person, i) => {
    const button = el("button");
    button.append(avatar(i), el("span", "", person));
    button.setAttribute("aria-pressed", String(i === profile));
    button.onclick = () => selectProfile(i);
    return button;
  });
  if (people.length < 6) {
    const add = el("button");
    add.append(icon("plus"), el("span", "", "New"));
    add.onclick = () => {
      $("#createProfile").hidden = false;
      $("#createProfile input").focus();
    };
    cards.push(add);
  }
  $("#people").replaceChildren(...cards);
  $("#profiles").showModal();
};
$("#createProfile").onsubmit = (e) => {
  e.preventDefault();
  const input = $("#createProfile input");
  const name = input.value.trim();
  if (!name || people.length >= 6) return;
  people.push(name);
  lists.push(new Map());
  store("moviebox-profiles", people);
  input.value = "";
  selectProfile(people.length - 1);
};
updateProfile();

function syncSave(button, item, withText = false) {
  const active = has(item);
  button.setAttribute("aria-pressed", String(active));
  label(
    button,
    (active ? "Remove from my list: " : "Add to my list: ") + item.title,
  );
  button.replaceChildren(icon(active ? "check" : "plus"));
  if (withText) button.append(active ? "In my list" : "My list");
  button.onclick = () => {
    const list = lists[profile];
    if (active) list.delete(item.id.value);
    else list.set(item.id.value, item);
    if (store(key(profile), [...list.values()]))
      notice(active ? "Removed from my list" : "Added to my list");
    syncSave(button, item, withText);
    if (view === "saved") render();
    for (const mark of document.querySelectorAll("[data-mark]")) {
      if (mark.id !== "save" && mark.dataset.mark === item.id.value)
        syncSave(mark, item);
    }
  };
  button.dataset.mark = item.id.value;
}

function art(item, eager = false) {
  const node = el("span", "art");
  const fallback = () => node.replaceChildren(icon("movies"));
  if (/^https:\/\//i.test(item.poster_url)) {
    const img = new Image();
    img.alt = "";
    img.loading = eager ? "eager" : "lazy";
    img.decoding = eager ? "sync" : "async";
    img.onerror = fallback;
    img.src = item.poster_url;
    node.append(img);
  } else fallback();
  return node;
}
function facts(node, item, showType = true) {
  const tokens = [];
  if (Number(item.imdb_rating) > 0) {
    const rating = el("span", "rating");
    rating.append(icon("star"), String(item.imdb_rating));
    tokens.push(rating);
  }
  const genres = item.genres?.slice(0, 2).join(", ");
  for (const value of [
    item.year,
    genres ||
      (showType && (item.media_type === "series" ? "TV show" : "Movie")),
    item.duration,
  ]) {
    if (value) tokens.push(el("span", "", value));
  }
  node.replaceChildren(...tokens);
}
async function api(path, params, signal) {
  const res = await fetch("/api/" + path + "?" + new URLSearchParams(params), {
    signal,
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Request failed: " + res.status);
  return res.json();
}
const detailsCache = new Map();
async function details(item, signal) {
  const id = item.id.value;
  if (!detailsCache.has(id)) {
    const info = await api("details", { id }, signal);
    if (detailsCache.size >= 40)
      detailsCache.delete(detailsCache.keys().next().value);
    detailsCache.set(id, info);
  }
  return detailsCache.get(id);
}
const player = setupPlayer({ $, icon, art, facts, api, details, syncSave });
for (const button of document.querySelectorAll("dialog .close"))
  button.onclick = () => button.closest("dialog").close();
for (const dialog of document.querySelectorAll("dialog"))
  dialog.onclick = (e) => {
    if (e.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    )
      dialog.close();
  };

const viewer = $("#viewer"),
  browse = $("#browse");
const hero = $("#hero"),
  library = $("#library"),
  statusLine = $("#status"),
  more = $("#more");
let view = "home",
  items = [],
  page = 0,
  query = "",
  filter = "all",
  catalogRequest,
  featureRequest;
let lineup = [],
  current = 0;
const curated = [
  "Wildwood",
  "The Odyssey",
  "The Beast",
  "Ray Gunn",
  "Omega",
  "Street Fighter",
];
const rotation = $("#rotation");
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let paused = reduced.matches,
  inView = false,
  touching = false,
  hovering = false,
  timer;

function scheduleRotation() {
  clearTimeout(timer);
  if (
    paused ||
    touching ||
    hovering ||
    !inView ||
    document.hidden ||
    hero.hidden ||
    browse.hidden ||
    lineup.length < 2 ||
    document.querySelector("dialog[open]") ||
    hero.querySelector(":focus-visible:not(#rotation)")
  )
    return;
  timer = setTimeout(() => showFeature(current + 1), 7000);
}

function setPaused(value) {
  paused = value;
  label(rotation, paused ? "Resume slideshow" : "Pause slideshow");
  rotation.replaceChildren(icon(paused ? "play" : "pause"));
  $("#featured").setAttribute("aria-live", paused ? "polite" : "off");
  scheduleRotation();
}
setPaused(paused);
rotation.onclick = () => setPaused(!paused);
reduced.addEventListener("change", () => setPaused(reduced.matches));
new IntersectionObserver(
  ([entry]) => {
    inView = entry.isIntersecting && entry.intersectionRatio >= 0.25;
    scheduleRotation();
  },
  { threshold: 0.25 },
).observe(hero);
document.addEventListener("visibilitychange", scheduleRotation);
const dialogs = new MutationObserver(scheduleRotation);
for (const dialog of document.querySelectorAll("dialog")) {
  dialogs.observe(dialog, { attributes: true, attributeFilter: ["open"] });
}
hero.addEventListener("focusin", scheduleRotation);
hero.addEventListener("focusout", () => queueMicrotask(scheduleRotation));
$(".actions").addEventListener("pointerenter", (event) => {
  hovering = event.pointerType === "mouse";
  scheduleRotation();
});
$(".actions").addEventListener("pointerleave", () => {
  hovering = false;
  scheduleRotation();
});

function features() {
  const movies = items.filter(
    (item) => item.media_type === "movie" && item.poster_url,
  );
  const picks = curated
    .map((name) => movies.find((item) => item.title === name))
    .filter(Boolean);
  const illustrated = items.filter((item) => item.poster_url);
  lineup =
    illustrated.length > 1
      ? [...new Set([...picks, ...movies, ...illustrated])]
      : items;
  if (!lineup.length) return;
  hero.hidden = false;
  $("#carousel").hidden = lineup.length === 1;
  showFeature(current % lineup.length, false);
}
const upcoming = new Image();
upcoming.fetchPriority = "low";
async function showFeature(index, animate = true) {
  const direction = index < current ? -1 : 1;
  featureRequest?.abort();
  const { signal } = (featureRequest = new AbortController());
  current = (index + lineup.length) % lineup.length;
  const item = lineup[current];
  const image = art(item, true);
  const poster = image.querySelector("img");
  if (poster) poster.fetchPriority = "high";
  const backdrop = $("#backdrop");
  const previous = backdrop.lastElementChild;
  backdrop.replaceChildren(image);
  if (animate && !reduced.matches && previous) {
    backdrop.prepend(previous);
    const timing = { duration: 650, easing: "cubic-bezier(.32,.72,0,1)" };
    const shifted = (percent) => ({
      transform: "translateX(" + direction * percent + "%)",
    });
    previous.getAnimations().forEach((animation) => animation.cancel());
    previous.animate([shifted(0), shifted(-100)], timing);
    const slide = image.animate([shifted(100), shifted(0)], timing);
    slide.onfinish = () => previous.remove();
    $(".feature").animate(
      [
        { opacity: 0, transform: "translateY(16px)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 460, easing: "ease-out" },
    );
  }
  const next = lineup[(current + 1) % lineup.length];
  if (lineup.length > 1 && /^https:\/\//i.test(next.poster_url))
    upcoming.src = next.poster_url;
  scheduleRotation();
  const link = $("#featureLink");
  link.textContent = item.title;
  titleLink(link, item);
  $("#featured").classList.toggle("long", item.title.length > 20);
  facts($("#facts"), item);
  $("#blurb").textContent = "";
  $("#openPlayer").onclick = () => show(item, "players");
  $("#heroTrailer").onclick = () => showTrailer(item, details);
  $("#get").onclick = () => show(item, "downloads");
  syncSave($("#add"), item);
  try {
    const info = await details(item, signal);
    if (signal.aborted) return;
    facts($("#facts"), info);
    $("#blurb").textContent = info.description || "";
  } catch {
    /* Keep the title and controls available if metadata is delayed. */
  }
}
$("#browseDown").onclick = () => {
  $(".content").focus({ preventScroll: true });
  $(".content").scrollIntoView({
    behavior: reduced.matches ? "instant" : "smooth",
  });
};
$(".prev").onclick = () => showFeature(current - 1);
$(".next").onclick = () => showFeature(current + 1);
hero.addEventListener("keydown", (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey || lineup.length < 2)
    return;
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  event.preventDefault();
  showFeature(current + (event.key === "ArrowRight" ? 1 : -1));
});
let touch;
hero.addEventListener(
  "touchstart",
  (event) => {
    touch = event.touches[0];
    touching = true;
    scheduleRotation();
  },
  {
    passive: true,
  },
);
hero.addEventListener(
  "touchend",
  (event) => {
    if (!touch || !lineup.length) return endTouch();
    const delta = event.changedTouches[0].clientX - touch.clientX;
    if (
      Math.abs(delta) > 55 &&
      Math.abs(event.changedTouches[0].clientY - touch.clientY) < 45
    )
      showFeature(current + (delta < 0 ? 1 : -1));
    endTouch();
  },
  { passive: true },
);

function endTouch() {
  touch = null;
  touching = false;
  scheduleRotation();
}
hero.addEventListener("touchcancel", endTouch);

function card(item) {
  const box = el("article", "card"),
    button = el("a", "poster"),
    mark = el("button", "mark round");
  button.title = item.title;
  button.append(
    art(item),
    el("strong", "", item.title),
    el(
      "small",
      "",
      [item.year, item.media_type === "movie" ? "Movie" : "TV show"]
        .filter(Boolean)
        .join("  ·  "),
    ),
  );
  titleLink(button, item);
  syncSave(mark, item);
  box.append(button, mark);
  return box;
}
function shelf(title, entries, route, parent = library) {
  if (!entries.length) return;
  const section = el("section", "shelf"),
    top = el("div", "row"),
    rail = el("div", "rail");
  const all = el("button", "see", "See all");
  all.onclick = () => navigate(route);
  label(all, "See all " + title.toLowerCase());
  const arrows = el("div", "arrows");
  for (const direction of [-1, 1]) {
    const btn = el("button", "round");
    label(btn, (direction === 1 ? "Next " : "Previous ") + title.toLowerCase());
    btn.append(icon("next"));
    btn.onclick = () =>
      rail.scrollBy({
        left: direction * rail.clientWidth * 0.82,
        behavior: reduced.matches ? "instant" : "smooth",
      });
    arrows.append(btn);
  }
  function update() {
    arrows.hidden = rail.scrollWidth <= rail.clientWidth + 1;
    arrows.firstChild.disabled = rail.scrollLeft <= 1;
    arrows.lastChild.disabled =
      rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 1;
  }
  rail.onscroll = update;
  observer.observe(rail);
  top.append(el("h2", "", title), all, arrows);
  rail.append(...entries.slice(0, 14).map(card));
  section.append(top, rail);
  parent.append(section);
  rail.update = update;
}
const observer = new ResizeObserver((changes) =>
  changes.forEach((entry) => entry.target.update()),
);
function render() {
  observer.disconnect();
  library.replaceChildren();
  more.hidden = true;
  statusLine.textContent = "";
  if (view === "home" && items.length) {
    features();
    const movies = items.filter((item) => item.media_type === "movie");
    shelf("Trending movies", movies, "movie");
    const tvRow = el("div", "tvRow");
    library.append(tvRow);
    loadTvRow(tvRow, catalogRequest.signal);
    shelf(
      "From the archives",
      movies.filter(
        (item) => item.year && Number(item.year) < new Date().getFullYear() - 3,
      ),
      "archive",
    );
    return;
  }
  if (view === "home") return;
  const title = {
    movie: "Movies",
    series: "TV shows",
    archive: "From the archives",
    saved: "My list",
    search: query ? "Results for “" + query + "”" : "Explore",
  }[view];
  const top = el("div", "row");
  top.append(el("h1", "", title));
  const all = view === "saved" ? [...lists[profile].values()].reverse() : items;
  if (["saved", "search"].includes(view)) {
    const filters = el("div", "filters");
    for (const [value, name] of [
      ["all", "All"],
      ["movie", "Movies"],
      ["series", "TV shows"],
    ]) {
      const btn = el("button", "", name);
      btn.setAttribute("aria-pressed", String(filter === value));
      btn.onclick = () => {
        const changedFeed = (filter === "series") !== (value === "series");
        filter = value;
        if (view === "search" && changedFeed) load();
        else render();
      };
      filters.append(btn);
    }
    top.append(filters);
  }
  const visible = all.filter((item) =>
    view === "archive"
      ? item.year &&
        item.media_type === "movie" &&
        Number(item.year) < new Date().getFullYear() - 3
      : filter === "all" || item.media_type === filter,
  );
  const grid = el("div", "grid");
  grid.append(...visible.map(card));
  library.append(top, grid);
  if (!visible.length) {
    statusLine.textContent =
      view === "saved" && !all.length
        ? "Use + on a title to save it to your list."
        : "No matching titles. Try another search or filter.";
  }
  more.hidden =
    view === "saved" || page >= 100 || !items.length || !canLoadMore;
}
const pageCache = new Map();
async function catalogPage(term, number, series, signal) {
  const kind = series ? "series" : "";
  const cacheKey = JSON.stringify([kind, term, number]);
  if (pageCache.has(cacheKey)) return pageCache.get(cacheKey);
  const params = { q: term, page: number };
  if (kind) params.kind = kind;
  const data = await api("catalog", params, signal);
  if (!signal.aborted) {
    if (pageCache.size >= 20) pageCache.delete(pageCache.keys().next().value);
    pageCache.set(cacheKey, data);
  }
  return data;
}
async function loadTvRow(row, signal) {
  try {
    const shows = await catalogPage("", 1, true, signal);
    if (signal.aborted || !row.isConnected) return;
    shelf("TV shows", shows, "series", row);
  } catch {
    if (signal.aborted || !row.isConnected) return;
    const retry = el("button", "secondary", "Browse TV shows");
    retry.onclick = () => navigate("series");
    row.append(retry);
  }
}
let canLoadMore = true;
async function load(next = 1) {
  catalogRequest?.abort();
  const { signal } = (catalogRequest = new AbortController());
  more.hidden = true;
  if (next === 1) {
    items = [];
    page = 0;
    canLoadMore = true;
    observer.disconnect();
    library.replaceChildren();
    const ghost = el("div", "grid");
    for (let i = 0; i < 6; i++) ghost.append(el("div", "placeholder"));
    library.append(ghost);
  }
  statusLine.textContent = "Loading titles…";
  try {
    const data = await catalogPage(query, next, filter === "series", signal);
    if (signal.aborted) return;
    const ids = new Set(items.map((item) => item.id.value));
    const added = data.filter(
      (item) => !ids.has(item.id.value) && ids.add(item.id.value),
    );
    items.push(...added);
    page = next;
    canLoadMore = added.length > 0;
    render();
    if (!canLoadMore) {
      more.hidden = true;
      if (next > 1) statusLine.textContent = "End of results.";
      else if (view === "home")
        statusLine.textContent = "No titles available right now.";
    }
  } catch {
    if (signal.aborted) return;
    render();
    more.hidden = true;
    statusLine.textContent = "The catalog is temporarily unavailable.";
    const retry = el("button", "secondary", "Retry");
    retry.onclick = () => load(next);
    statusLine.append(retry);
  }
}
more.onclick = () => load(page + 1);

// Preserve loaded pages and scroll positions while a title is open.
history.scrollRestoration = "manual";
const header = $("header");
new IntersectionObserver(
  ([entry]) => {
    header.classList.toggle("compact", !viewer.hidden && !entry.isIntersecting);
  },
  { rootMargin: "-95px 0px 0px 0px" },
).observe($("#cover"));
let returnTo;
function titlePath(entry) {
  return "/title/" + encodeURIComponent(entry.id.value);
}
function titleLink(link, entry) {
  link.href = titlePath(entry);
  link.onclick = (event) => {
    if (
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      event.metaKey ||
      event.button !== 0
    )
      return;
    event.preventDefault();
    show(entry);
  };
}
function show(entry, action) {
  history.replaceState({ destination: view, term: query }, "", "/");
  history.pushState({ fromBrowse: true }, "", titlePath(entry));
  enterTitle(entry, action);
}
function enterTitle(entry, action) {
  if (!browse.hidden && (catalogRequest || view === "saved")) {
    returnTo = { scroll: window.scrollY, focus: document.activeElement };
  }
  featureRequest?.abort();
  clearTimeout(timer);
  touching = hovering = false;
  browse.hidden = true;
  viewer.hidden = false;
  header.classList.remove("compact");
  $(".brand").hidden = true;
  $("#back").hidden = false;
  document.body.classList.remove("home");
  document.body.classList.add("detail");
  window.scrollTo(0, 0);
  player.show(entry, action);
  $("#title").focus({ preventScroll: true });
}
function leaveTitle() {
  if (viewer.hidden) return;
  player.close();
  viewer.hidden = true;
  browse.hidden = false;
  $("#back").hidden = true;
  $(".brand").hidden = false;
  document.title = "Playbox";
  document.body.classList.remove("detail");
  document.body.classList.toggle("home", view === "home");
}
$("#back").onclick = () => {
  if (history.state?.fromBrowse) history.back();
  else {
    history.replaceState(null, "", "/");
    navigate("home", "", false);
  }
};
function navigate(destination, term = "", remember = true) {
  if (remember && (!viewer.hidden || destination !== view || query !== term)) {
    history.pushState({ destination, term }, "", "/");
  }
  returnTo = null;
  leaveTitle();
  featureRequest?.abort();
  catalogRequest?.abort();
  view = destination;
  query = term;
  filter = ["movie", "series"].includes(view) ? view : "all";
  for (const btn of document.querySelectorAll("nav button"))
    btn.setAttribute("aria-pressed", String(btn.dataset.view === view));
  hero.hidden = true;
  hovering = touching = false;
  clearTimeout(timer);
  document.body.classList.toggle("home", view === "home");
  $("#searchForm").hidden = view !== "search";
  $("#query").value = term;
  window.scrollTo(0, 0);
  if (view === "saved") render();
  else load();
  if (view === "search" && !term) $("#query").focus();
}
for (const btn of document.querySelectorAll("nav button"))
  btn.onclick = () => navigate(btn.dataset.view);
$(".brand").onclick = (e) => {
  e.preventDefault();
  navigate("home");
};
$("#find").onclick = () => navigate("search");
$("#searchForm").onsubmit = (e) => {
  e.preventDefault();
  $("#query").blur();
  navigate("search", $("#query").value.trim());
};
$("#query").onsearch = () => {
  if (query && !$("#query").value) navigate("search");
};
document.addEventListener("keydown", (e) => {
  if (
    e.key === "/" &&
    !e.ctrlKey &&
    !e.metaKey &&
    !document.querySelector("dialog[open]") &&
    e.target.tagName !== "INPUT"
  ) {
    e.preventDefault();
    navigate("search");
  }
});
function route() {
  for (const dialog of document.querySelectorAll("dialog[open]"))
    dialog.close();
  const match = location.pathname.match(/^\/title\/(\d{1,32})$/);
  if (match) {
    enterTitle({ id: { value: match[1] } });
    return;
  }
  const { destination = "home", term = "" } = history.state || {};
  if (!viewer.hidden && returnTo && destination === view && term === query) {
    leaveTitle();
    returnTo.focus?.focus({ preventScroll: true });
    window.scrollTo(0, returnTo.scroll);
    returnTo = null;
    if (!hero.hidden) showFeature(current, false);
    if (!reduced.matches)
      browse.animate([{ opacity: 0.5 }, { opacity: 1 }], { duration: 240 });
  } else navigate(destination, term, false);
}
window.addEventListener("popstate", route);
route();
