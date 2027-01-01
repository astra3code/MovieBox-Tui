# Playbox Android downloads

This branch serves the Android release on Render. Build with `node build.mjs` and publish `public/`. Preview with `python3 -m http.server --directory public 8080 --bind 127.0.0.1`.

The app reads the signed update location from the separate `playbox-config` branch and requests `/v1/app` without redirects. Android opens `/v1/apk/13` in the browser for build 13. The user selects Download APK and approves installation on the device. The Live TV directory ships inside the app. The public site has no database, install tracking, or administration endpoints.

## Publish another build

1. Sign the new APK with the original key in a private workspace. Check the signing certificate and the Android version code. The code must increase.
2. Add the APK, its SHA-256 file, the TV screenshot and the PDF under `public/`, following the existing filenames. Update `release.json` with the verified code, version, notes, checksum and bytes. Update the channel count and minimum Android version in `page.html` if they change.
3. Run the build and test the page, feed, and download. Publish only the release files to `playbox-release`. Keep signing keys, databases, logins, and the portable admin archive private.
4. Verify the Render deployment and compare the downloaded APK checksum to the original. The signed location only needs changing when the update host moves.

## Verify a live deployment

Run `node verify.mjs` with Node 22 or later. This checks the signed location using the public key extracted from the Android signing certificate, the exact feed route without redirects, both browser entry points, the guide and the APK bytes. It exits with an error on any failed check. Render also runs the same checks against the currently live site during the next build. A network failure during that diagnostic does not prevent a corrective deployment.
