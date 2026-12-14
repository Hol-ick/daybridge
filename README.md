# Daybridge

Turn agent session notes and session-selected work into a focused, calendar-aware Windows desktop task board.

[한국어 사용 가이드](docs/USER_GUIDE_KO.md) · [Latest Release (v0.3.259)](https://github.com/Hol-ick/daybridge/releases/latest) · [Architecture](docs/ARCHITECTURE.md) · [Contributing](CONTRIBUTING.md)

Daybridge is a local-first desktop companion built with Tauri, Rust, TypeScript, and a bundled Node.js local bridge. It turns session notes or date-scoped Markdown inbox entries into a short list of actionable items on an always-on-top Windows widget while keeping source notes read-only and traceable.

## Key Features

- **Compact always-on-top Windows widget** with system tray controls, hover fade, and a global fade-hold shortcut (`Ctrl+Alt+D`)
- **Actionable task cards** with a concrete first step, completion condition, and one-click complete, defer-to-tomorrow, resume, and blocked states
- **Direct agent session handoff**: write normalized work items into a date-scoped Markdown inbox (`%LOCALAPPDATA%\Daybridge\inbox\schedule-YYYY-MM-DD.md`), and Daybridge automatically re-plans when the inbox fingerprint changes
- **Optional timetable mode**: leave work hours blank for a lightweight untimed to-do list, or configure start/end times to schedule 50-minute (`HH:00–HH:50`) focus blocks around lunch and Google Calendar busy slots
- **Quick Memo (`Ctrl+D`)**: local-only scratchpad and archive (`memos/state.json` and `memos/archive/`, UTF-8 up to 1 MiB) with crash recovery and one-click promotion to today's task list
- **Local-first traceability & signed updates**: atomic local state + idempotency receipts, optional sanitized MARU handoff outbox, and signed Windows NSIS releases with Ed25519 update manifests

## Install (Windows)

Download the latest Windows installer (`Daybridge_<version>_x64-setup.exe`) from [GitHub Releases](https://github.com/Hol-ick/daybridge/releases/latest).

- The `.sig` file and `latest.json` published alongside each release are used by the built-in Tauri updater to verify Ed25519 signatures.
- Each release packages a verified Node.js bridge runtime with SHA-256 checksums and third-party license notices (`THIRD_PARTY_NOTICES.md`).

## Quick Start: Send a Task from a Session

1. Start Daybridge (or run `pnpm bridge` during local development).
2. Write or upsert a date-scoped inbox file at `%LOCALAPPDATA%\Daybridge\inbox\schedule-YYYY-MM-DD.md` following the [Action-list contract](docs/INTEGRATION_CONTRACT.md) (for example via the `daybridge-schedule-writer` skill).
3. Verify ingestion against the local bridge:
   - `GET http://127.0.0.1:39393/api/schedule/inbox?date=YYYY-MM-DD` returns `valid`, `tasks`, `excluded`, `errors`, and `fingerprint`.
   - `POST http://127.0.0.1:39393/api/schedule/rebuild` immediately refreshes the board (the widget also polls automatically).

For detailed Korean usage instructions on Quick Memo (`Ctrl+D`), memo archive behavior, untimed vs. timetable mode, and motion smoke tests, see [docs/USER_GUIDE_KO.md](docs/USER_GUIDE_KO.md).

## Local Development

Requirements: Node.js 22.12+ (CI builds against Node.js 24.19.0) and pnpm 11. Running or packaging the native Windows widget additionally requires Rust (MSVC target), Microsoft C++ Build Tools with the Windows SDK, and WebView2.

```bash
pnpm install --frozen-lockfile
pnpm dev
```

- `pnpm dev` starts the Vite browser preview for rapid UI iteration.
- `pnpm bridge` compiles quests and starts the local bridge on a separate terminal when testing state receipts or MARU handoff.
- `pnpm dev:widget` launches the native Tauri always-on-top shell in development mode.
- `pnpm build:widget` builds the release Windows executable and NSIS installer; `pnpm verify:package` and `pnpm verify:installer` verify the packaged runtime and extracted installer payload in isolated temp folders (7-Zip required for installer payload checks).

## Verification & CI

The Windows CI workflow (`.github/workflows/verify.yml`) runs strict TypeScript checks, the full Node regression test suite, a production web build, and locked Rust tests:

```bash
pnpm install --frozen-lockfile
pnpm check
pnpm test
pnpm build
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

Bridge and compiler tests run against temporary directories and isolated ports and do not require live Google Calendar credentials or personal data. See the [Debugging guide](docs/DEBUGGING.md) for isolated UI and mock checks.

## Data Boundary & Documentation

Daybridge never edits source daily notes. Direct sessions write only a validated date-scoped inbox, and Daybridge records local status receipts without syncing private memos to external notes.

- [Korean User Guide](docs/USER_GUIDE_KO.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Action-list contract](docs/INTEGRATION_CONTRACT.md)
- [Privacy boundary](docs/PRIVACY.md)
- [Google Calendar connection](docs/GOOGLE_CALENDAR.md)
- [Automatic updates](docs/AUTOMATIC_UPDATES.md)
- [Roadmap](docs/ROADMAP.md)
- [Debugging guide](docs/DEBUGGING.md)
- [Activity log](docs/ACTIVITY_LOG.md)
- [Contributing](CONTRIBUTING.md)
- [Security policy](SECURITY.md)
- [Third-party notices](THIRD_PARTY_NOTICES.md)

## Release Status

Active Windows desktop releases are published on [GitHub Releases](https://github.com/Hol-ick/daybridge/releases) (latest: `v0.3.259`, six signed releases published via `.github/workflows/release.yml`). Each automated release builds the signed NSIS installer, verifies unpacked runtime execution, and publishes an Ed25519 signature alongside `latest.json`.

## License

Daybridge is licensed under the [MIT License](LICENSE). Third-party attributions and upstream license notices (including Node.js and `todometer` assets) are documented in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
