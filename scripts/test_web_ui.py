"""Optional offline Playwright smoke test. Run with the web server already listening.

Requires Python Playwright, Chromium and ffmpeg. The catalog and all remote media
are intercepted, so this never downloads a provider's movie or opens a native app.
"""

import os
import shutil
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import sync_playwright

BASE = os.getenv("MOVIEBOX_BASE", "http://127.0.0.1:10000").rstrip("/")
MOVIE = dict(id={"value": "1"}, title="Sample film", media_type="movie", year="2026")
SERIES = dict(id={"value": "2"}, title="Sample series", media_type="series", year="2024")
MEDIA = "https://media.invalid/test.webm?sign=a%2Fb&t=12"


def mock_api(route):
    url = urlparse(route.request.url)
    query = parse_qs(url.query)
    if url.path == "/api/catalog":
        if query.get("q") == ["error"]:
            return route.fulfill(status=502)
        return route.fulfill(json=[SERIES] if query.get("q") else [MOVIE, SERIES])
    if url.path == "/api/details":
        if query["id"] == ["1"]:
            return route.fulfill(json=dict(MOVIE, seasons=[]))
        return route.fulfill(json=dict(SERIES, seasons=[
            dict(number=1, episodes=[dict(number=1), dict(number=2)]),
            dict(number=2, episodes=[dict(number=3)]),
        ]))
    if url.path == "/api/streams":
        ep = query["episode"][0]
        return route.fulfill(json=[
            dict(url="https://media.invalid/index.mpd", quality="1080p"),
            dict(url=MEDIA, quality="720p", size_bytes=276000000),
            dict(url=f"https://media.invalid/low.webm?ep={ep}", quality="480p"),
            dict(url="javascript:void(0)", quality="invalid"),
        ])
    return route.abort()


def check_playback(page):
    for _ in range(50):
        if page.locator("video").evaluate("el => el.currentTime > 0"):
            return
        page.wait_for_timeout(100)
    raise AssertionError(page.inner_text("#feedback"))


def exercise(browser, video, android):
    device = dict(is_mobile=True, has_touch=True, user_agent="Mozilla/5.0 (Linux; Android 13) Chrome/131.0 Mobile") if android else {}
    page = browser.new_page(viewport=dict(width=375, height=780) if android else
                            dict(width=1366, height=850), **device)
    page.set_default_timeout(7000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("**/api/**", mock_api)
    page.route("https://media.invalid/**", lambda route: route.fulfill(
        path=video, content_type="video/webm", headers={
            "Access-Control-Allow-Origin": "*",
            "Content-Disposition": "attachment; filename=sample.webm",
        }))
    page.goto(BASE)
    page.wait_for_selector("#featured")
    assert page.evaluate("document.body.scrollWidth<=innerWidth")
    ids = page.locator("[id]").evaluate_all("nodes => nodes.map(node => node.id)")
    assert len(ids) == len(set(ids))
    page.click("#add")
    page.reload()
    page.click("[data-view=saved]")
    assert page.inner_text(".card strong") == MOVIE["title"]
    page.click("#profile")
    page.click("#people button:last-child")
    page.fill("#createProfile input", "Alex")
    page.click("#createProfile button")
    assert page.locator(".card").count() == 0
    page.click("[data-view=home]")
    page.click("#get")
    page.wait_for_selector("#direct")
    assert page.locator("#quality option").count() == 3
    assert page.get_attribute("#direct", "href") == MEDIA
    if android:
        for button, package in [("#dm", "idm.internet.download.manager"),
                                ("#dmPlus", "idm.internet.download.manager.plus")]:
            uri = page.get_attribute(button, "href")
            assert page.is_visible(button)
            assert uri.startswith("intent://media.invalid/test.webm?sign=a%2Fb&t=12#Intent;")
            assert f"package={package};" in uri
    else:
        assert not page.is_visible("#dm")
        # Exercise the streaming file picker branch without OS interaction.
        page.evaluate("""() => {window.savedBytes=0;
          window.showSaveFilePicker=async()=>({createWritable:async()=>new WritableStream({
            write(chunk){window.savedBytes+=chunk.byteLength}
          })})}""")
        page.click("#direct")
        page.get_by_text("Download complete.").wait_for()
        assert page.evaluate("window.savedBytes") == video.stat().st_size
    # Capture the exact clipboard argument without changing the host clipboard.
    page.evaluate("""Object.defineProperty(navigator, "clipboard", {value: {
        writeText: async text => { window.testClipboard = text; }
    }})""")
    page.click("#copy")
    assert page.evaluate("window.testClipboard") == MEDIA
    page.click("#playerBtn")
    if android:
        assert "package=org.videolan.vlc;" in page.get_attribute("#vlc", "href")
        assert "package=com.mxtech.videoplayer.ad;" in page.get_attribute("#mx", "href")
    with page.expect_download() as saved:
        page.click("#playlist")
    assert saved.value.path().read_text().splitlines() == ["#EXTM3U", MEDIA]
    page.select_option("#quality", index=2)
    assert page.is_disabled("#downloadBtn")
    assert not page.get_attribute("#direct", "href")
    page.select_option("#quality", index=0)
    page.click("#watch")
    check_playback(page)
    page.click("#viewer .close")
    page.click("[data-view=search]" if android else "#find")
    page.fill("#query", "movie & show")
    page.press("#query", "Enter")
    page.wait_for_selector(".grid .poster")
    page.click(".grid .poster")
    page.select_option("#season", "2")
    page.wait_for_selector("#quality")
    assert page.input_value("#episode") == "3"
    page.select_option("#quality", index=1)
    page.click("#downloadBtn")
    assert page.get_attribute("#direct", "href").endswith("ep=3")
    assert "S2E3" in page.get_attribute("#direct", "download")
    page.click("#viewer .close")
    page.fill("#query", "error")
    page.press("#query", "Enter")
    page.wait_for_selector("#status button")
    page.set_input_files("#file", video)
    check_playback(page)
    assert not page.is_visible("#controls")
    assert not errors, errors
    page.close()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder, sync_playwright() as p:
        sample = Path(folder) / "sample.webm"
        subprocess.run(["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i",
                        "testsrc=size=320x180:rate=12", "-t", "3", "-c:v", "libvpx",
                        "-pix_fmt", "yuv420p", str(sample)], check=True)
        browser = p.chromium.launch(executable_path=shutil.which("chromium"))
        for mobile in [False, True]:
            exercise(browser, sample, mobile)
            print("PASS", "Android browser emulation" if mobile else "desktop")
        browser.close()
