# Playbox Android downloads

This branch serves the Android release on Render. Build with `node build.mjs` and publish `public/`. Preview with `python3 -m http.server --directory public 8080 --bind 127.0.0.1`.

Render hosts the download page, APK, checksum and channel guide. The Android app reads a signed address from the separate `playbox-config` branch and requests `/v1/app` with redirects disabled. Playbox Admin on Lovable Cloud serves that feed, including published announcements and feature switches. For build 13, the Android browser opens `/v1/apk/13` at the signed origin. The Lovable route redirects to Render's APK. Android requires approval on the device to install it. The Live TV directory ships in the APK.

Render's static `/v1/app` remains the release reference. Keep Render and Lovable available. To switch back to the static feed in an emergency, sign a fresh address for the Render site using the same original Android key in a private workspace, with a timestamp newer than the Cloud configuration. Older address files are rejected on devices that have already accepted a newer signature. Verify the file against `android-public.pem`, then put only the new public JSON on `playbox-config`. The static feed has no announcements or install reporting.

## Publish another build

The current Lovable feed advertises build 13. A release draft in the console stays private. For the next version, add the new build and APK redirect to the Lovable server before announcing it. Keep the existing build 13 route available. Changes on Render alone do not change what Android advertises.

1. Sign the new APK with the original key in a private workspace. Check the signing certificate and the Android version code. The code must increase.
2. Add the APK, its SHA-256 file, the TV screenshot and the PDF under `public/`, following the existing filenames. Update `release.json` with the verified code, version, notes, checksum and bytes. Update the channel count and minimum Android version in `page.html` if they change.
3. Run the build and test the page, feed, and download. Publish only the release files to `playbox-release`. Keep signing keys, databases, logins, and the portable admin archive private.
4. Verify the Render deployment and compare the downloaded APK checksum to the original. Confirm that Lovable's Android endpoint returns the intended release and that its version-specific link works. Keep older signed files available for phones checking a previously cached feed. The signed address only needs changing when the update host moves.

## Verify a live deployment

Run `node verify.mjs` with Node 22 or later. This checks the signed location using the public key extracted from the Android signing certificate, the exact feed route without redirects, both browser entry points, the guide and the APK bytes. It exits with an error on any failed check. Render also runs the same checks against the currently live site during the next build. A network failure during that diagnostic does not prevent a corrective deployment.
