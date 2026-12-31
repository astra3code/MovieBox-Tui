// Direct source handoffs keep provider tokens out of our server logs and storage.
const android = /Android/i.test(navigator.userAgent);
const ios =
  /iPad|iPhone|iPod/i.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const fileTypes = new Map([
  ["mp4", "video/mp4"],
  ["m4v", "video/mp4"],
  ["webm", "video/webm"],
  ["mkv", "video/x-matroska"],
  ["mov", "video/quicktime"],
  ["avi", "video/x-msvideo"],
]);
const types = new Map([
  ...fileTypes,
  ["mpd", "application/dash+xml"],
  ["m3u8", "application/vnd.apple.mpegurl"],
]);

function sourceInfo(source) {
  try {
    const url = new URL(source.url);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    url.hash = "";
    const ext = url.pathname.split(".").pop().toLowerCase();
    const file = fileTypes.has(ext);
    const mime = types.get(ext) || "video/*";
    const rank = file ? 1 : 0;
    return { ...source, url: url.href, ext, mime, file, rank };
  } catch {
    return null;
  }
}

function intent(source, pkg) {
  // Preserve signed query parameters exactly. Only the suffix is Android intent syntax.
  const target = pkg ? "package=" + pkg + ";" : "";
  return (
    "intent://" +
    source.url.slice(8) +
    "#Intent;scheme=https;action=android.intent.action.VIEW;" +
    target +
    "type=" +
    source.mime +
    ";end"
  );
}
function sourceLabel(source, index) {
  const bytes = Number(source.size_bytes);
  const size =
    bytes >= 1e9
      ? (bytes / 1e9).toFixed(2) + " GB"
      : bytes >= 1e6
        ? Math.round(bytes / 1e6) + " MB"
        : "";
  const format = types.has(source.ext) ? source.ext.toUpperCase() : "Stream";
  return [
    source.quality || "Source " + (index + 1),
    format,
    source.file ? size : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
function safeName(text) {
  return (
    text
      .replace(/[^\p{Letter}\p{Number} ._-]/gu, "_")
      .trim()
      .slice(0, 120) || "Playbox"
  );
}

export function setupPlayer({ $, icon, art, facts, api, details, syncSave }) {
  const viewer = $("#viewer"),
    feedback = $("#feedback");
  const season = $("#season"),
    episode = $("#episode"),
    quality = $("#quality");
  const download = $("#downloadBtn"),
    player = $("#playerBtn");
  const manual = $("#manual");
  let controller,
    streamRequest,
    playlistUrl,
    item,
    sources = [],
    activePanel;
  const selected = () => sources[quality.selectedIndex];
  const say = (message) => (feedback.textContent = message);
  const syncControls = () => {
    const source = selected();
    player.disabled = !source;
    download.disabled = !source?.file;
    download.title =
      source && !source.file ? "Select a video file to download" : "Download";
  };
  function panel(id) {
    activePanel = id;
    for (const button of [download, player]) {
      const target = button.getAttribute("aria-controls");
      button.setAttribute("aria-expanded", String(target === id));
      $("#" + target).hidden = target !== id;
    }
    manual.hidden = true;
    if (id) $("#" + id).scrollIntoView({ block: "nearest" });
  }
  function reset() {
    streamRequest?.abort();
    if (playlistUrl) URL.revokeObjectURL(playlistUrl);
    playlistUrl = null;
    for (const a of viewer.querySelectorAll("#options a"))
      a.removeAttribute("href");
    sources = [];
    manual.value = "";
    panel(null);
    quality.replaceChildren();
    quality.parentElement.hidden =
      $("#links").hidden =
      $("#retry").hidden =
        true;
    syncControls();
    say("");
  }
  function close() {
    controller?.abort();
    reset();
    item = null;
  }
  function syncProfile() {
    if (item?.title) syncSave($("#save"), item, true);
  }
  async function copyLink() {
    const source = selected();
    if (!source) return;
    try {
      await navigator.clipboard.writeText(source.url);
      if (source === selected())
        say("Video link copied. Use it before it expires.");
    } catch {
      if (source !== selected()) return;
      manual.value = source.url;
      manual.hidden = false;
      manual.focus();
      manual.select();
      say("Copy this link and paste it into your player or download manager.");
    }
  }
  $("#copy").onclick = copyLink;
  $("#send").hidden = !navigator.share;
  $("#send").onclick = async () => {
    try {
      await navigator.share({ title: item.title, url: selected().url });
    } catch (error) {
      if (error.name !== "AbortError")
        say("Sharing is unavailable. Try Copy link.");
    }
  };
  const filename = () => {
    const ep = episode.parentElement.hidden
      ? ""
      : " S" + season.value + "E" + episode.value;
    return safeName(item.title + ep + " " + (selected().quality || ""));
  };

  function selectSource() {
    const source = selected();
    syncControls();
    if (!source) return;
    manual.hidden = true;
    manual.value = "";
    say(
      source.file
        ? ""
        : "Streaming manifest only. Select a video file for downloads.",
    );
    if (activePanel === "downloads" && !source.file) panel(null);
    if (playlistUrl) URL.revokeObjectURL(playlistUrl);
    playlistUrl = URL.createObjectURL(
      new Blob(["#EXTM3U\n" + source.url + "\n"], { type: "audio/x-mpegurl" }),
    );
    const playlist = $("#playlist");
    playlist.href = playlistUrl;
    playlist.download = filename() + ".m3u";
    const vlc = $("#vlc");
    vlc.hidden = !android && !ios;
    vlc.href = ios
      ? "vlc-x-callback://x-callback-url/stream?url=" +
        encodeURIComponent(source.url)
      : intent(source, "org.videolan.vlc");
    $("#mx").hidden = $("#other").hidden = !android;
    $("#mx").href = intent(source, "com.mxtech.videoplayer.ad");
    $("#other").href = intent(source);
    $("#playerHelp").textContent =
      android || ios
        ? "Choose an installed app. If nothing opens, copy the link and open it as a network stream."
        : "Open the playlist in VLC or another media player, or paste the link into Open Network Stream.";
    if (source.file) {
      $("#dm").href = intent(source, "idm.internet.download.manager");
      $("#dmPlus").href = intent(source, "idm.internet.download.manager.plus");
    } else {
      for (const a of $("#downloads").querySelectorAll("a"))
        a.removeAttribute("href");
    }
    $("#dm").hidden = $("#dmPlus").hidden = !android;
    $("#downloadHelp").textContent = android
      ? "Choose your installed 1DM app. If it doesn’t open, copy the link, tap + in 1DM and paste it."
      : "1DM runs on Android. Copy the link, then tap + in 1DM on your Android device.";
  }

  for (const [button, id] of [
    [download, "downloads"],
    [player, "players"],
  ]) {
    button.onclick = () => {
      panel(activePanel === id ? null : id);
    };
  }
  quality.onchange = selectSource;
  async function loadSources(action) {
    reset();
    const { signal } = (streamRequest = new AbortController());
    say("Finding available qualities…");
    try {
      const data = await api(
        "streams",
        {
          id: item.id.value,
          season: season.parentElement.hidden ? 0 : season.value,
          episode: episode.parentElement.hidden ? 0 : episode.value,
        },
        signal,
      );
      if (signal.aborted) return;
      sources = data
        .map(sourceInfo)
        .filter(Boolean)
        .sort((a, b) => b.rank - a.rank);
      if (!sources.length) throw new Error("No sources");
      quality.replaceChildren(
        ...sources.map((s, i) => new Option(sourceLabel(s, i), i)),
      );
      quality.parentElement.hidden = $("#links").hidden = false;
      selectSource();
      if (action === "downloads") {
        if (selected().file) panel("downloads");
        else say("No downloadable video files are available for this title.");
      } else if (action === "players") panel("players");
    } catch {
      if (signal.aborted) return;
      say("No sources available. Try again or pick another episode.");
      retry(() => loadSources(action));
    }
  }
  function retry(callback) {
    $("#retry").hidden = false;
    $("#retry").onclick = callback;
  }
  $("#refresh").onclick = () => loadSources(activePanel);
  function describe(entry, info) {
    // Store only catalog metadata in My list, never trailers or source URLs.
    item = {
      id: entry.id,
      media_type:
        entry.media_type === "series" || info?.seasons?.length
          ? "series"
          : info?.media_type || entry.media_type,
      title: info?.title || entry.title,
      year: info?.year || entry.year,
      poster_url: info?.poster_url || entry.poster_url,
    };
    document.title = item.title ? item.title + " · Playbox" : "Playbox";
    $("#title").textContent = item.title || "Loading…";
    $("#kind").textContent =
      item.media_type === "series" ? "TV show" : item.media_type ? "Movie" : "";
    $("#cover").replaceChildren(art(item, true));
    $("#synopsis").textContent = info?.description || "";
    $("#credits").textContent = [
      info?.director && "Directed by " + info.director,
      info?.stars && "Starring " + info.stars,
    ]
      .filter(Boolean)
      .join(" · ");
    if (item.title) facts($("#meta"), info || item, false);
    else $("#meta").replaceChildren();
    $(".titleActions").hidden = !item.title;
    $("#trailerBtn").onclick = () => showTrailer(item, details);
    syncProfile();
  }
  async function show(entry, action) {
    controller?.abort();
    const { signal } = (controller = new AbortController());
    reset();
    describe(entry);
    season.parentElement.hidden = episode.parentElement.hidden = true;
    say("Loading details…");
    const info = await details(entry, signal).catch(() => null);
    if (signal.aborted) return;
    if (!info?.title && !entry.title) {
      $("#title").textContent = "Title unavailable";
      say("We couldn’t load these details. Please try again.");
      retry(() => show(entry, action));
      return;
    }
    if (info) describe(entry, info);
    const seasons = info?.seasons?.filter((s) => s.episodes.length) || [];
    if (item.media_type === "series") {
      if (!seasons.length) {
        say("Episode details are currently unavailable.");
        retry(() => show(entry, action));
        return;
      }
      season.parentElement.hidden = episode.parentElement.hidden = false;
      season.replaceChildren(
        ...seasons.map((s) => new Option("Season " + s.number, s.number)),
      );
      const populate = () => {
        const entries = seasons[season.selectedIndex].episodes;
        episode.replaceChildren(
          ...entries.map(
            (e) =>
              new Option(
                ["Episode " + e.number, e.title].filter(Boolean).join(" · "),
                e.number,
              ),
          ),
        );
      };
      populate();
      season.onchange = () => {
        populate();
        loadSources(activePanel);
      };
      episode.onchange = () => loadSources(activePanel);
    }
    loadSources(action);
  }
  return { show, close, syncProfile };
}

// The trailer viewer is independent of episode and full-length source selection.
// Only the dedicated, validated trailer field can enter the local frame.
function nativeTrailer(raw) {
  try {
    const url = new URL(raw);
    if (
      url.protocol === "https:" &&
      url.hostname.endsWith(".aoneroom.com") &&
      !url.username &&
      !url.password &&
      !url.port &&
      /\.mp4$/i.test(url.pathname)
    )
      return url.href;
  } catch {
    /* No native trailer. */
  }
  return null;
}

async function youtubeTrailer(item, signal) {
  const kind = item.media_type === "series" ? "series" : "movie";
  const title = item.title.replace(/\s*\[[^\]]+\]\s*$/, "").trim();
  if (!title || !item.year) return null;
  const normalize = (str) =>
    str.toLowerCase().replace(/[^\p{Letter}\p{Number}]/gu, "");
  const metadata = async (path) => {
    const response = await fetch(
      "https://v3-cinemeta.strem.io/" + path + ".json",
      { signal, credentials: "omit", referrerPolicy: "no-referrer" },
    );
    if (!response.ok) throw new Error("Trailer lookup failed");
    return response.json();
  };
  const { metas } = await metadata(
    "catalog/" + kind + "/top/search=" + encodeURIComponent(title),
  );
  const match = metas.find(
    (candidate) =>
      normalize(candidate.name) === normalize(title) &&
      String(candidate.releaseInfo || candidate.year).slice(0, 4) ===
        String(item.year) &&
      /^tt[0-9]+$/.test(candidate.id),
  );
  if (!match) return null;
  const { meta } = await metadata("meta/" + kind + "/" + match.id);
  return meta.trailers?.find(
    (t) => t.type === "Trailer" && /^[\w-]{11}$/.test(t.source),
  )?.source;
}

export async function showTrailer(item, details) {
  const modal = document.querySelector("#trailer");
  const status = document.querySelector("#trailerStatus");
  const screen = document.querySelector("#screen");
  const controller = new AbortController();
  const { signal } = controller;
  const title = item.title + " · Trailer";
  document.querySelector("#trailerTitle").textContent = title;
  screen.replaceChildren();
  status.textContent = "Looking for a trailer…";
  modal.onclose = () => {
    controller.abort();
    screen.replaceChildren();
    status.textContent = "";
  };
  modal.showModal();
  function frame() {
    const node = document.createElement("iframe");
    node.title = title;
    node.allow = "autoplay; fullscreen; picture-in-picture";
    node.allowFullscreen = true;
    return node;
  }
  async function fallback() {
    if (signal.aborted) return;
    screen.replaceChildren();
    status.textContent = "Looking for a trailer…";
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const id = await youtubeTrailer(item, signal);
      if (id && !signal.aborted) {
        const node = frame();
        node.referrerPolicy = "strict-origin-when-cross-origin";
        node.src =
          "https://www.youtube-nocookie.com/embed/" +
          id +
          "?playsinline=1&rel=0&autoplay=1";
        screen.replaceChildren(node);
        status.textContent = "";
        return;
      }
    } catch {
      /* Keep the title's other actions available. */
    } finally {
      clearTimeout(timer);
    }
    if (modal.open && modal.onclose === closeHandler)
      status.textContent = "No matching trailer is available right now.";
  }
  const closeHandler = modal.onclose;
  const info = await details(item, signal).catch(() => null);
  if (signal.aborted) return;
  const url = nativeTrailer(info?.trailer_url);
  if (!url) return fallback();
  const node = frame();
  node.setAttribute("sandbox", "allow-same-origin");
  node.srcdoc =
    '<!doctype html><html><head><link rel="stylesheet" href="/app.css"></head><body class="preview"><video playsinline controls></video></body></html>';
  node.onload = () => {
    if (signal.aborted) return;
    const clip = node.contentDocument?.querySelector("video");
    if (!clip) return fallback();
    clip.onerror = fallback;
    clip.src = url;
    clip.play().catch(() => {
      /* The viewer can start it with the native controls. */
    });
  };
  status.textContent = "";
  screen.replaceChildren(node);
}
