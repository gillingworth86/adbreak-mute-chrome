# Development guidance

Use the toolbar popup on the intended streaming tab to test calibration and monitoring. Never add network telemetry, broad host permissions, or automatic tab switching. Keep image matching local. Run `node --test tests/security.test.cjs` before changes. The Chrome screenshot API targets a window, so validate the tab before and after capture and discard uncertain frames. Do not log tab titles or URLs. Preserve the Apache-2.0 license.
