# Adbreak Mute (hardened Chrome extension)

Detect a broadcaster logo on a locally playing Chrome video and reduce audio during ad breaks. This general-purpose fork replaces the original IPL-only fixed region. No casting, native companion app or Windows mixer access is required.

## Install on Windows 10/11

Requires Chrome 116+ (current Chrome recommended). Download the source ZIP, extract, open `chrome://extensions`, enable Developer mode, select **Load unpacked**, and choose the folder. Remove or disable earlier copies to avoid competing audio controls.

## Fullscreen workflow

1. Open the stream and enter fullscreen if desired. Wait until the broadcaster logo is visible.
2. Press **Alt+Shift+C** (or click **New profile** / **Recalibrate** in the toolbar popup). The reference screenshot is captured before the editor opens, so exiting fullscreen does not change the calibration image.
3. Accept the detected video boundaries (green), or draw the video boundary manually if the player cannot be inspected. Drag a tight rectangle around the persistent logo (amber), name the calibration, and save.
4. Return to the stream, enter fullscreen if desired, then press **Alt+Shift+M** to start monitoring. Use the same shortcut to stop.
5. **Alt+Shift+U** toggles manual override (normal volume). In the popup, set ad volume (0–100% of normal), fade out/in in milliseconds, and optionally adjust detection threshold and hysteresis. Save audio and detection settings separately.

Shortcuts can be customized through `chrome://extensions/shortcuts`. Chrome may reserve some combinations; if unavailable, use the toolbar or choose different keys.

## How it works

- Automatic geometry reads the selected page's visible video element and checks captured pixels for letterboxing and pillarboxing, including a centered picture inside a full-width player. The viewport is mapped into tab capture even when their aspect ratios differ. Logo coordinates are relative to the detected video, so they can be remapped between windowed and fullscreen playback. Manual boundaries are a fallback for inaccessible/cross-origin players; use the same layout and aspect ratio, or recalibrate after changing layout. A layout mismatch or blank frame restores normal volume.
- Chrome's tabCapture API captures only the selected tab's live audio/video. The extension routes that audio through an adjustable Web Audio gain to the local default audio output. It does not adjust the system mixer or other tabs. A Chrome capture indicator may appear. Stopping releases all media tracks and restores normal browser playback. Manual native tab muting stops the session.
- The calibration also learns a distinctive saturated colour mask when available. When the grayscale logo score falls below the threshold, a stricter colour-and-shape comparison (precompiled exact hue intervals, bounded RGB memoization, exact early rejection and sparse bitsets) can independently recognize the same logo against low-contrast backgrounds (for example, a red logo next to white text against clouds). Recalibrate after updating from earlier versions to enable this; the popup identifies the captured colour anchor. Colour rejection may report zero without calculating a non-passing score; passing scores and decisions are unchanged. Run `node tests/benchmark-color.cjs` to compare the colour fallback with v0.3.3 on synthetic inputs. The edge-template detector targets one distinct video frame every 70 ms (up to ~14 Hz), while expensive geometry and full-frame layout checks run approximately once per second. Matching uses cached template energy and reusable typed arrays, and combines the two image crops into one small canvas readback. Consecutive matches/nonmatches remain configurable; at 70 ms the same frame counts respond about ten times sooner, so increase them if brief logo changes cause false decisions. It is heuristic, not a guarantee of ad detection. Tune the threshold if the broadcaster logo is translucent or the stream changes overlays.
## Profiles and settings

- Create a named profile for each broadcaster or distinct logo layout. Select one from **Active logo profile** in the popup; selection persists across browser restarts. Start monitoring after switching profiles.
- **New profile** captures a separate calibration. **Recalibrate** replaces only the selected profile's logo and geometry, retaining its name (editable in the editor) and detection settings. Rename or delete profiles directly from the popup. Up to 50 profiles can be saved locally.
- Detection threshold, absent frames and present frames are stored per profile. Ad volume and fade timings are global. Saving either group updates an active session immediately. The fullscreen calibration shortcut recalibrates the selected profile, or creates the first profile if none exists.
- Updating from v0.3.x automatically migrates the existing calibration and settings into the first saved profile. No recalibration is required merely to migrate.

## Security and privacy

- No blanket host permissions, persistent page access, external networking, telemetry or runtime dependencies. The extension uses activeTab, scripting (read video dimensions in the selected tab), tabCapture, storage and offscreen processing.
- Screenshot only for explicit calibration, temporarily in session storage. Full frames are not stored persistently. The screenshot is discarded on save/cancel/editor close; stale drafts expire on next access.
- Monitoring uses a tab-specific stream, not window capture. The worker verifies tab identity and origin; navigation, closing the tab, manual native mute, or browser restart ends monitoring. If video geometry cannot be mapped safely, the audio returns to normal.
- CSP blocks network connections. Only the logo template, relative coordinates and settings persist locally.
- DRM/protected streams may return black frames or disallow capture. Compatibility with actual streaming services, fullscreen and local audio devices must be verified in Chrome. No Chromecast or remote casting support.

## Tests

Run `node --test tests/security.test.cjs` using Node.js 20+; the tests cover geometry, detection, gain target decisions, and simulated extension permissions/session logic. The real Chrome capture/audio pipeline requires a browser smoke test.

## License

Apache-2.0. The hardened 0.4.1 fork substantially modifies the upstream implementation while retaining its license.
