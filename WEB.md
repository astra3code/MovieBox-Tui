# MovieBox browser mode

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
disk is required. Check the deploy log for “MovieBox web listening on
0.0.0.0” and the assigned port. GET /healthz returns 200 with body "ok"
even if the external catalog is temporarily unavailable.

## What works in a browser

- Browse the featured carousel and genre information, search with the search
  button or the slash key, and choose a season, episode and source quality.
  The avatar switches between local profiles with separate watchlists.
- Select **Download** on a title or tap the arrow on the featured banner.
  Choose a direct file such as MP4. DASH and HLS manifests are playlists,
  not single downloadable videos. Sizes are shown when the provider reports them.
- **Save file** streams to a file on supported desktop browsers when the media
  host permits cross-origin reads. Otherwise the browser opens the link directly.
  Use Save video as if the browser starts playback instead. Keep the tab open
  while saving. Downloads go directly from the media host to the device.
- On Android, tap **1DM** or **1DM+** with the corresponding app installed.
  If the browser blocks the handoff, use **Copy link**, then + in 1DM.
- **External player** offers VLC, MX Player and an app chooser on Android,
  VLC on iOS, and an M3U playlist for desktop players. **Copy link** is
  available everywhere. The playlist refers to the online video, so open it
  before the signed URL expires. Use **Refresh links** to get a fresh source.
  Send media links only to trusted apps and download only authorized content.
- Open a local video without uploading it. Playback uses the browser's codecs.
- The player requests HTTPS sources directly from the provider. Links that
  require custom headers, cookies, a native player or unsupported codecs can
  fail. Try another source or a local file. The web server does not relay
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
