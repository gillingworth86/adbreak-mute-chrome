# Adbreak Mute (hardened Chrome extension)

A Manifest V3 extension that locally detects IPL/team logo disappearance and mutes the selected streaming tab. Based on the upstream Apache-2.0 project.

## Install

Download or clone this fork, open `chrome://extensions`, enable Developer mode, click **Load unpacked**, and select this repository folder.

## Use

1. Open an HTTP(S) streaming tab and click the toolbar extension.
2. Capture the IPL logo; optionally capture the home-team logo.
3. Click **Start monitoring**. Keep the selected tab active in its window.
4. Stop monitoring from the popup or disable the extension toggle.

## Security and privacy

- Temporary `activeTab` access only; no blanket website permissions or persistent tab metadata permission.
- Captures are gated on the selected active tab and website. Frames are discarded if a tab switch or navigation is detected during capture, and monitoring stops on navigation or browser restart. Chrome's screenshot API is window-scoped, so a narrow capture race cannot be eliminated entirely; unrelated frames are not intentionally processed.
- No external or localhost telemetry. Screenshot decoding and matching run locally; CSP blocks network connections.
- Only derived template data and limited debug/status information are stored locally. Full screenshots are not persistently stored.
- User-muted tabs are not intentionally unmuted; extension mute ownership is checked.
- DRM/protected streams may produce blank frames. Chrome may also throttle sampling.

## Tests

Run `node --test tests/security.test.cjs` with Node.js 20 or newer. The tests simulate Chrome APIs; live Chrome testing is still recommended.

## License

Apache-2.0; see LICENSE. This fork modifies the original extension for security and privacy.
