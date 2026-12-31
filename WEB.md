# Playbox browser mode

With Rust 1.90+ installed, run `cargo run --locked -- --web` and open
http://localhost:10000. The server listens on all interfaces. Set PORT to
another free TCP port if needed. Running without arguments still starts
the original terminal client outside Render.

## Existing Render service

Push the updated source to the linked branch. The existing Render Rust
build and start commands work because Render sets RENDER=true. When
started without arguments in that environment the binary opens the web
server before any terminal setup. You can also set these explicit options:

| Render setting | Value |
| --- | --- |
| Type | Web Service |
| Runtime | Rust |
| Build command | `cargo build --release --locked` |
| Start command | `./target/release/moviebox-tui --web` |
| Health check path | `/healthz` |

The static files are compiled into the binary. No Node server or persistent
disk is required. Check the deploy log for “Playbox web listening on
0.0.0.0” and the assigned port. GET /healthz returns 200 with body "ok"
even if the external catalog is temporarily unavailable.

## What works in a browser

- Opening or reloading Playbox shows a short, theme-matched intro. Tap it
  or press a key to skip. With reduced motion, the logo stays still.
  Navigating within the app does not replay the intro.
- Playbox starts with the device theme. Use the sun or moon in the header to
  switch themes. The choice is saved in this browser, as are existing profiles
  and watchlists from the previous web interface.
- The full-screen spotlight loops every seven seconds while it is visible.
  Swipe to change titles or use the desktop arrows. Open the avatar menu
  to pause or resume the slideshow. It starts paused with reduced motion enabled.
- Tap the featured artwork or a catalog poster to open a title page.
  The /title/{id} address can be shared or opened directly. Back returns
  to the catalog, keeping loaded items and scroll position during navigation.
- Browse the featured carousel and genre information, search with the search
  button or the slash key, and choose a season, episode and source quality.
  The avatar switches between local profiles with separate watchlists.
  User settings is a disabled placeholder for a future release.
- TV shows have a separate feed for the TV tab and home row. The first
  page combines 39 curated MovieBox listings from `src/web/featured-tv.json`
  with live TV-filtered searches. Load more requests subsequent pages.
  Episodes, qualities and app links always come from the live provider.
  Search with the TV filter for a specific series.
- Only trailers play inside the site. Tap the play icon on a featured title
  or **Trailer** in its details. This embeds a provider trailer in an isolated
  frame. If unavailable, the browser looks for a matching title, year and
  format through Cinemeta and embeds its trailer on YouTube's privacy-enhanced
  domain. These third-party trailer requests happen only on demand.
- **1DM download** works with direct files such as MP4. DASH and HLS
  playlists are excluded. Sizes are shown when the provider reports them.
- On Android, tap **1DM** or **1DM+** with the corresponding app installed.
  If the browser blocks the handoff, use **Copy link**, then + in 1DM.
- **Open in player** offers VLC, MX Player and an app chooser on Android,
  VLC on iOS, and an M3U playlist for desktop players. **Copy link** is
  available everywhere. The playlist refers to the online video, so open it
  before the signed URL expires. Use **Refresh links** to get a fresh source.
  Send media links only to trusted apps and download only authorized content.
- External apps request media directly from the provider. Some links require
  custom headers or cookies and may fail. The web server does not relay
  media or return provider request headers.
- The terminal-only integrations (other providers, live TV, batch downloads,
  subtitles, native players and add-ons) remain in the CLI.

This is a public, unauthenticated UI. Visitors can query the catalog through
a shared server-side provider session. Searches appear in query strings.
Only deploy content you have rights to offer. For private use, restrict
access before making the service public.

## Checks

Run `cargo test --locked --bin moviebox-tui` to check the startup decision,
UI assets, health endpoint and request validation without external services.
A 502 or 504 from /api/catalog indicates a provider error or timeout.
Check the service's outbound network and provider availability. A successful
health check alone does not confirm that a particular source will play.


For optional desktop and Android browser emulation, install Playwright for
Python, Chromium and ffmpeg, start the web server and run
`python scripts/test_web_ui.py`. Set `MOVIEBOX_BASE` to override the default
http://127.0.0.1:10000. This uses a generated silent clip and mock catalog.
It validates intent URLs without launching native apps.
