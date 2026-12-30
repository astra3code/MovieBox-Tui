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
    const supported = !!document.createElement("video").canPlayType(mime);
    const rank = (file ? 2 : 0) + (supported ? 1 : 0);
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
      .slice(0, 120) || "MovieBox"
  );
}

export function setupPlayer({ $, icon, art, facts, api, details, syncSave }) {
  const dialog = $("#viewer"),
    video = $("video"),
    feedback = $("#feedback");
  const season = $("#season"),
    episode = $("#episode"),
    quality = $("#quality");
  const watch = $("#watch"),
    download = $("#downloadBtn"),
    player = $("#playerBtn");
  const direct = $("#direct"),
    manual = $("#manual");
  let controller,
    streamRequest,
    localUrl,
    playlistUrl,
    item,
    sources = [],
    activePanel;
  const selected = () => sources[quality.selectedIndex];
  const say = (message) => (feedback.textContent = message);
  const syncControls = () => {
    const source = selected();
    watch.disabled = player.disabled = !source;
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
  function clearVideo() {
    video.pause();
    video.removeAttribute("src");
    video.load();
    video.hidden = true;
  }
  function reset() {
    streamRequest?.abort();
    clearVideo();
    if (playlistUrl) URL.revokeObjectURL(playlistUrl);
    playlistUrl = null;
    for (const a of dialog.querySelectorAll("a")) a.removeAttribute("href");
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
  dialog.onclose = () => {
    controller?.abort();
    reset();
    if (localUrl) URL.revokeObjectURL(localUrl);
    localUrl = null;
    dialog.classList.remove("local");
  };
  video.onerror = () => {
    if (!video.hasAttribute("src")) return;
    say(
      localUrl
        ? "Your browser cannot play this file format."
        : "This source could not play here. Try another quality or an external player.",
    );
  };
  function play(url) {
    say("");
    panel(null);
    video.hidden = false;
    video.src = url;
    dialog.scrollTop = 0;
    video.play().catch((error) => {
      if (error.name === "NotAllowedError")
        say("Press play on the video to start.");
    });
  }
  $("#open").onclick = () => $("#file").click();
  $("#file").onchange = (event) => {
    const file = event.target.files[0];
    if (!file) return;
    event.target.value = "";
    dialog.classList.add("local");
    $("#title").textContent = file.name;
    $("#meta").textContent = "Local file · Stays on this device";
    $("#synopsis").textContent = "";
    dialog.showModal();
    localUrl = URL.createObjectURL(file);
    play(localUrl);
  };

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
  // Stream large files to disk where the browser and CDN support it.
  // Other browsers handle the direct link themselves, without buffering a movie in RAM.
  let saving = false;
  direct.onclick = async (e) => {
    const source = selected();
    if (!source?.file || saving) {
      e.preventDefault();
      if (saving) say("Another file is saving. Wait for it to finish.");
      return;
    }
    const fallback =
      "If the video opens in a tab, use its menu to save it or choose 1DM on Android.";
    if (
      !window.showSaveFilePicker ||
      android ||
      ios ||
      direct.dataset.native === "yes"
    ) {
      say(fallback);
      return;
    }
    e.preventDefault();
    const report = (msg) => {
      if (selected() === source) say(msg);
    };
    saving = true;
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: direct.download,
      });
      report("Saving file… Keep this tab open.");
      const response = await fetch(source.url, {
        credentials: "omit",
        referrerPolicy: "no-referrer",
      });
      if (
        response.status !== 200 ||
        !response.body ||
        /text\/|json|xml/i.test(response.headers.get("content-type") || "")
      )
        throw new Error("No video");
      await response.body.pipeTo(await handle.createWritable());
      report("Download complete.");
    } catch (error) {
      if (error.name === "AbortError") report("Save cancelled.");
      else if (source === selected()) {
        direct.dataset.native = "yes";
        report(
          "Direct saving is unavailable. Select Save file again to open the video in a tab, then use Save video as.",
        );
      }
    } finally {
      saving = false;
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
    direct.dataset.native = "no";
    if (source.file) {
      direct.href = source.url;
      direct.download = filename() + "." + source.ext;
      $("#dm").href = intent(source, "idm.internet.download.manager");
      $("#dmPlus").href = intent(source, "idm.internet.download.manager.plus");
    } else {
      for (const a of $("#downloads").querySelectorAll("a"))
        a.removeAttribute("href");
    }
    $("#dm").hidden = $("#dmPlus").hidden = !android;
    $("#downloadHelp").textContent = android
      ? "Choose your installed 1DM app. If it doesn’t open, copy the link, tap + in 1DM and paste it."
      : "If the video opens in a tab, use Save video as. On Android you can send the file directly to 1DM.";
  }

  watch.onclick = () => play(selected().url);
  for (const [button, id] of [
    [download, "downloads"],
    [player, "players"],
  ]) {
    button.onclick = () => {
      video.pause();
      panel(activePanel === id ? null : id);
    };
  }
  quality.onchange = () => {
    const resume = !video.hidden && !video.paused;
    const position = video.currentTime;
    clearVideo();
    selectSource();
    if (resume) {
      play(selected().url);
      video.currentTime = position;
    }
  };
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
      } else if (action === "play") play(selected().url);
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
  async function show(entry, action) {
    controller?.abort();
    const { signal } = (controller = new AbortController());
    item = entry;
    reset();
    $("#cover").replaceChildren(art(item, true));
    $("#title").textContent = item.title;
    facts($("#meta"), item);
    $("#synopsis").textContent = "";
    syncSave($("#save"), item, true);
    season.parentElement.hidden = episode.parentElement.hidden = true;
    say("Loading details…");
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    let info;
    try {
      info = await details(item, signal);
      if (signal.aborted) return;
      facts($("#meta"), info);
      $("#synopsis").textContent = info.description;
    } catch {
      if (signal.aborted) return;
    }
    const seasons = info?.seasons?.filter((s) => s.episodes.length) || [];
    if (
      item.media_type === "series" ||
      info?.media_type === "series" ||
      seasons.length
    ) {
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
  return show;
}
