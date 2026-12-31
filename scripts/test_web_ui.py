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
        if query.get("kind")==["series"] and not query.get("q"):
            start = 0 if query["page"]==["1"] else 12
            return route.fulfill(json=[dict(SERIES, title=f"Show {n}", id={"value":str(n+3)})
                                       for n in range(start,start+14)])
        return route.fulfill(json=[SERIES] if query.get("q") else [MOVIE, SERIES])
    if url.path == "/api/details":
        if query["id"] == ["999"]:
            return route.fulfill(status=502)
        if query["id"] == ["1"]:
            return route.fulfill(json=dict(MOVIE, description="A sample synopsis.", seasons=[], trailer_url="https://macdn.aoneroom.com/preview.mp4"))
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


def check_preview(page):
    for _ in range(50):
        if page.frame_locator("#screen iframe").locator("video").evaluate("el => el.currentTime > 0"):
            return
        page.wait_for_timeout(100)
    raise AssertionError(page.inner_text("#feedback"))


def check_splash(browser):
    page = browser.new_page(viewport=dict(width=390, height=844), has_touch=True,
                            color_scheme="light", reduced_motion="no-preference")
    page.set_default_timeout(5000)
    page.add_init_script("localStorage.setItem('playbox-theme', 'dark')")
    # The intro must finish while the first catalog request is still pending.
    pending = []
    page.route("**/api/**", mock_api)
    page.route("**/api/catalog?*", lambda route: pending.append(route))
    page.goto(BASE, wait_until="domcontentloaded")
    splash = page.locator("#splash")
    splash.wait_for()
    assert splash.bounding_box() == dict(x=0, y=0, width=390, height=844)
    assert splash.evaluate("el => getComputedStyle(el).backgroundColor") == "rgb(16, 16, 16)"
    splash.wait_for(state="hidden")
    assert page.is_hidden("#hero")
    page.unroute("**/api/catalog?*")
    mock_api(pending[0])
    page.click("#featureLink")
    page.wait_for_selector("#viewer")
    assert not splash.count()
    page.click("#back")
    page.wait_for_selector("#hero")
    assert not splash.count()
    page.reload(wait_until="domcontentloaded")
    splash.tap()
    assert not splash.count()
    page.emulate_media(reduced_motion="reduce")
    page.reload(wait_until="domcontentloaded")
    assert page.locator("#splash img").evaluate("img => !img.getAnimations().length")
    page.keyboard.press("Escape")
    assert not splash.count()
    page.close()


def check_appearance(browser):
    page = browser.new_page(viewport=dict(width=390, height=844), color_scheme="dark",
                            reduced_motion="no-preference", has_touch=True, is_mobile=True)
    page.set_default_timeout(5000)
    page.route("**/api/**", mock_api)
    page.clock.install()
    page.goto(BASE)
    page.wait_for_selector("#featured")
    assert page.title() == "Playbox"
    assert page.locator(".brand img").evaluate("img => img.naturalWidth > 0")
    assert page.is_visible("#theme .sun") and not page.is_visible("#theme .moon")
    page.emulate_media(color_scheme="light")
    page.wait_for_selector("#theme .moon")
    page.click("#theme")
    page.click("#add")
    page.reload()
    page.wait_for_selector("#featured")
    assert page.get_attribute("html", "data-theme") == "dark"
    assert page.get_attribute("#add", "aria-pressed") == "true"
    assert page.get_attribute("#theme", "aria-label") == "Switch to light mode"
    page.click("#theme")
    assert page.get_attribute("html", "data-theme") == "light"
    assert page.is_hidden("#carousel")
    assert page.locator("#hero #rotation, #browseDown").count() == 0
    assert page.evaluate("""() => {
        const bottom = selector => document.querySelector(selector).getBoundingClientRect().bottom;
        return bottom('#hero') - bottom('.actions') <= 28;
    }""")

    # Let IntersectionObserver report that the spotlight is on screen.
    page.wait_for_timeout(200)
    assert page.inner_text("#featured") == "Sample film"
    page.clock.fast_forward(7100)
    assert page.inner_text("#featured") == "Sample series"
    page.click("#profile")
    page.click("#rotation")
    page.click("#profiles .close")
    page.clock.fast_forward(8000)
    assert page.inner_text("#featured") == "Sample series"
    # The last slide wraps to the first without a preview strip.
    assert not page.locator("#thumbs, .thumb").count()
    page.click("#profile")
    page.click("#rotation")
    page.click("#profiles .close")
    page.clock.fast_forward(7100)
    assert page.inner_text("#featured") == "Sample film"
    page.click("#profile")
    assert page.is_disabled("#settings")
    assert "Coming soon" in page.inner_text("#settings")
    page.clock.fast_forward(8000)
    assert page.inner_text("#featured") == "Sample film"
    page.click("#profiles .close")
    page.clock.fast_forward(7100)
    assert page.inner_text("#featured") == "Sample series"
    page.emulate_media(reduced_motion="reduce")
    page.click("#profile")
    page.get_by_role("button", name="Resume slideshow").wait_for()
    page.click("#profiles .close")
    page.clock.fast_forward(8000)
    assert page.inner_text("#featured") == "Sample series"
    page.press("#featureLink", "ArrowRight")
    assert page.inner_text("#featured") == "Sample film"
    page.press("#featureLink", "ArrowLeft")
    assert page.inner_text("#featured") == "Sample series"
    page.close()


def exercise(browser, video, android):
    device = dict(is_mobile=True, has_touch=True, user_agent="Mozilla/5.0 (Linux; Android 13) Chrome/131.0 Mobile") if android else {}
    page = browser.new_page(viewport=dict(width=375, height=780) if android else
                            dict(width=1366, height=850), reduced_motion="reduce", **device)
    page.set_default_timeout(7000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("**/api/**", mock_api)
    def block_full_media(route):
        errors.append("attempted full-length media request")
        route.abort()
    page.route("https://media.invalid/**", block_full_media)
    page.route("https://macdn.aoneroom.com/preview.mp4", lambda route:
               route.fulfill(path=video, content_type="video/webm"))
    page.route("https://v3-cinemeta.strem.io/**", lambda route: route.fulfill(
        headers={"Access-Control-Allow-Origin":"*"},
        json={"metas":[dict(name="Sample series", releaseInfo="2024",id="tt002")],
              "meta":{"trailers":[dict(type="Trailer",source="123456789ab")]}}))
    page.route("https://www.youtube-nocookie.com/**", lambda route:
               route.fulfill(body="<p>Trailer frame</p>", content_type="text/html"))
    page.goto(BASE)
    page.wait_for_selector("#featured")
    assert page.evaluate("document.body.scrollWidth<=innerWidth")
    ids = page.locator("[id]").evaluate_all("nodes => nodes.map(node => node.id)")
    assert len(ids) == len(set(ids))
    assert page.locator("video,#watch,#file,#direct").count() == 0
    assert page.locator("#hero #rotation, #browseDown").count() == 0
    assert page.is_visible("#carousel") == (not android)
    assert page.locator("#hero").bounding_box()["y"] == 0
    assert page.locator("header").bounding_box()["y"] == 0
    assert page.locator("#hero").bounding_box()["height"] >= page.viewport_size["height"] - (70 if android else 0)
    page.click("#featureLink")
    page.wait_for_url(BASE + "/title/1")
    page.wait_for_selector("#synopsis")
    assert page.title() == "Sample film · Playbox"
    assert page.inner_text("#synopsis") == "A sample synopsis."
    assert page.is_hidden("#browse") and page.is_visible("main#viewer")
    page.go_back()
    page.wait_for_selector("#hero")
    page.go_forward()
    page.wait_for_selector("#quality")
    assert page.inner_text("#title") == "Sample film"
    page.reload()
    page.wait_for_selector("#quality")
    assert page.inner_text("#kind").lower() == "movie"
    page.click("#back")
    page.wait_for_selector(".tvRow .poster")
    assert page.locator(".tvRow .poster").count() == 14
    page.click("[data-view=series]")
    page.wait_for_selector(".grid .poster")
    assert page.locator(".grid .poster").count() == 14
    page.click("#more")
    page.wait_for_selector(".grid .card:nth-child(26)")
    assert page.locator(".grid .poster").count() == 26
    card = page.locator(".grid .poster").nth(18)
    card.evaluate("node => node.scrollIntoView({block:'center'})")
    scroll = page.evaluate("scrollY")
    assert scroll > 0
    card.click()
    page.wait_for_selector("#episode")
    assert page.inner_text("#kind").lower() == "tv show"
    page.click("#back")
    page.wait_for_selector(".grid .card:nth-child(26)")
    assert abs(page.evaluate("scrollY") - scroll) < 2
    page.click("[data-view=home]")
    page.click("#heroTrailer")
    check_preview(page)
    page.click("#trailer .close")
    page.wait_for_selector("#screen iframe",state="detached")
    page.click("#openPlayer")
    page.wait_for_selector("#players")
    assert page.locator("video,iframe").count() == 0
    page.click("#back")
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
    page.wait_for_selector("#downloads")
    assert page.locator("#quality option").count() == 3
    assert page.locator("#direct").count()==0
    if android:
        for button, package in [("#dm", "idm.internet.download.manager"),
                                ("#dmPlus", "idm.internet.download.manager.plus")]:
            uri = page.get_attribute(button, "href")
            assert page.is_visible(button)
            assert uri.startswith("intent://media.invalid/test.webm?sign=a%2Fb&t=12#Intent;")
            assert f"package={package};" in uri
    else:
        assert not page.is_visible("#dm")
        assert "Android" in page.inner_text("#downloadHelp")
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
    assert not page.get_attribute("#dm", "href")
    page.select_option("#quality", index=0)
    assert page.locator("video,iframe").count() == 0
    page.click("#back")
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
    assert "?ep=3#Intent;" in page.get_attribute("#dm", "href")
    assert "S2E3" in page.get_attribute("#playlist", "download")
    page.click("#trailerBtn")
    page.wait_for_selector("#screen iframe")
    assert page.get_attribute("#screen iframe","src").startswith("https://www.youtube-nocookie.com/embed/123456789ab?")
    page.click("#trailer .close")
    page.wait_for_selector("#screen iframe",state="detached")
    page.click("#back")
    page.fill("#query", "error")
    page.press("#query", "Enter")
    page.wait_for_selector("#status button")
    page.goto(BASE + "/title/999")
    page.wait_for_selector("#retry")
    assert page.is_disabled("#playerBtn")
    assert page.is_hidden("#trailerBtn")
    page.click("#back")
    page.wait_for_selector("#hero")
    assert not errors, errors
    page.close()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder, sync_playwright() as p:
        sample = Path(folder) / "sample.webm"
        subprocess.run(["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i",
                        "testsrc=size=320x180:rate=12", "-t", "3", "-c:v", "libvpx",
                        "-pix_fmt", "yuv420p", str(sample)], check=True)
        browser = p.chromium.launch(executable_path=shutil.which("chromium"))
        check_splash(browser)
        print("PASS launch screen and skip controls")
        check_appearance(browser)
        print("PASS Playbox themes and slideshow")
        for mobile in [False, True]:
            exercise(browser, sample, mobile)
            print("PASS", "Android browser emulation" if mobile else "desktop")
        browser.close()
