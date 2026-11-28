# Vendored pi-tool-display

Source: https://github.com/MasuRii/pi-tool-display

- Upstream version: `0.5.0`
- Commit: `91cef7580078371f8dc49a8607222807ad6a424d` (2026-07-03)
- License: MIT, see `LICENSE`

## Local changes

- Exposed as the `toolDisplay` Spark feature; configuration lives in `spark.json` instead of `extensions/pi-tool-display/config.json`.
- The old standalone config is read only as a legacy fallback when spark config omits `toolDisplay`.
- Removed the `/tool-display` command; settings open through `/config:spark` → Tool display.
- Added `@kevinhao/pi-spark/tool-display-api-consumer` as the equivalent of upstream's `pi-tool-display/tool-display-api-consumer` subpath export.
- Debug logging is opt-in through `PI_TOOL_DISPLAY_DEBUG=1` and writes to `<agent-dir>/pi-tool-display-debug.log`.
- Fixed pending previews resolving relative paths under symlinked workspaces on macOS.
- Kept upstream relative `.js` import specifiers to simplify future re-vendoring; TypeScript and tsx resolve them to the `.ts` sources.

Tests live in `packages/pi-spark/tests/tool-display-*.test.ts`.
