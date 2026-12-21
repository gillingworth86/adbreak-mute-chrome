# Development guidance

Preserve least privilege: only user-authorized tab access, no broad host permissions, no network telemetry or remote code. Keep frame processing and Web Audio gain local. Fail open to normal audio when geometry, media or session identity is unavailable. Stop and release all streams on navigation, native mute, close or explicit stop. Test using the Node regression suite and real Chrome playback before claiming streaming-service compatibility. Preserve the Apache-2.0 license.
