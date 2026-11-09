# Windows movie library

Prepared: 2026-11-08. Status: planning only.

Build a local movie and TV library inside Life for Windows. Save a root such as
`D:\Entertaiment`, browse its folders as titles, and watch inside Life with resume,
watch history, track selection, and a collapsible next-up sidebar.

This is a **medium-sized desktop feature**. Folder discovery and library labels
are straightforward; reliable embedded video playback, codec packaging, local
watch-state persistence, and Windows window integration account for most of the
work. All eleven requested behaviors belong in the first complete release.
Implement them in stages, proving the player integration first. All library data
stays local, and losing it after reinstall is acceptable.

## 1. Fit with the existing app

Repository findings:

- `desktop/` is a Tauri 2 application with a Rust background worker and bundled
  HTML/CSS/JavaScript settings UI. Its main Life window loads the hosted website.
- The hosted `life` window has no native capabilities. Existing native commands
  additionally verify the local `settings` window and origin.
- The existing `/movies` module is a TMDB-backed watchlist shared with Android
  through `movies/data.json`. It tracks statuses, notes, and watched/skipped
  episodes; it does not index Windows files or play them.
- Desktop already has a tray and an installer/update pipeline. Reuse those
  facilities for opening and distributing the local library.

Add a bundled **Movie library** window, opened from the tray and Desktop settings.
The library and player must work with the internet disconnected, including before
notification credentials are configured. Use local Rust commands for directory
selection, indexing, playback, and persistence. Keep the existing hosted Life
window's privilege boundary intact. Tauri supports capabilities scoped to bundled
windows. [Tauri capabilities](https://v2.tauri.app/security/capabilities/).

Windows owns the entire library: roots, names, classifications, ordering, playback,
resume points, watched flags, track preferences, and watch logs. The existing
web/Android watchlist remains independent. Importing and playing use local folder
and file information without an account, metadata service, or backend connection.

## 2. Root, folders, and classification

### Save a root and scan

1. Choose **Movie library → Add root**, then select `D:\Entertaiment` with a native
   folder picker. Save the root in local app data and restore it after restart.
2. Every immediate child folder becomes one movie entry by default. Use the
   folder name as its initial title, retaining year and edition information.
3. Look inside that movie folder, including nested media directories, for video
   candidates. A subtitle, poster, or video file is not another movie card.
4. A folder without a video remains visible as **No video found**. Multiple
   substantial videos produce a file/edition chooser; remember the selected
   primary file. Filter obvious samples/trailers from the suggested primary,
   while keeping them accessible in the file list. Allow manual correction.
5. Scan in the background with progress, cancellation, and incremental results.
   Reconcile results into existing entries so rescanning preserves personal data.

Offer **Movie**, **Franchise**, and **Show** in each folder entry's menu. Suggest
classification when season folders or several child movie folders are found;
explicit user classification wins on every subsequent scan.

### Standalone movie

```text
D:\Entertaiment\
└── Gifted (2017)\                  → one movie
    ├── Gifted.2017.mkv             → primary video
    └── Gifted.2017.en.srt          → selectable subtitle
```

### Franchise

Choose **Set as franchise** for the parent folder. Its child movie folders become
individual titles grouped under one franchise card:

```text
D:\Entertaiment\The Lord of the Rings - Complete\
├── The Lord Of The Rings The Fellowship Of The Ring (2001) [EXTENDED]\
│   └── Fellowship.mkv
└── The Lord Of The Rings The Return Of The King (2003) [EXTENDED]\
    └── Return.mkv
```

- Preserve `[EXTENDED]` as an edition label while allowing a shorter display name.
- Initially suggest order by parsed release year, then natural name order. Allow
  manual ordering for story order, prequels, and names that cannot be parsed.
- The sidebar uses the saved order of the movies actually present. An absent
  sequel is not invented as a playable item.
- Reclassification removes the parent's old playable representation without
  duplicating children or throwing away already-associated progress/history.

### Show and seasons

Choose **Set as show** for `Game of Thrones`:

```text
D:\Entertaiment\Game of Thrones\
├── Season 01\
│   ├── Game.of.Thrones.S01E01.mkv
│   └── Game.of.Thrones.S01E02.mkv
└── Season 02\
    └── Game.of.Thrones.S02E01.mkv
```

- Parse season numbers and common episode forms such as `S01E02`, `1x02`, or
  numbered files within a known season. Support episode subfolders too.
- Use numeric/natural sorting so episode 10 follows episode 9. Allow correction
  of season, episode number, name, and order when filenames are ambiguous.
- Keep specials in season 0. Combined episodes need an explicit episode range;
  do not guess that one ambiguous file is two separately playable episodes.
- Store progress per episode file. A show's **Continue** opens its last unfinished
  episode, otherwise the next unwatched available episode in the saved order.

### Refresh and missing files

Scan when adding a root, on library startup/resume, on **Rescan**, and after
debounced Windows filesystem notifications while the library is active. Use
filesystem events for disk changes rather than routine rescans or network polling.

Distinguish an unavailable root, permission failure, interrupted scan, and a
successful scan that confirms a file is missing. Failed scans never empty the
library. Mark missing titles unavailable and retain their labels and history.
Provide **Relocate root/file** for drive-letter changes or moved folders. Removing
a library entry/root removes its registration, without deleting media from disk.

## 3. Player and supported media

Use **libmpv** as the proposed playback engine, wrapped by a small Rust player
service. Its client API controls an embedded player and reports playback events.
[libmpv API](https://github.com/mpv-player/mpv/blob/master/include/mpv/client.h).

First prove a native video surface alongside the bundled web UI. Test a dedicated
Win32 child surface using mpv's `wid` embedding, with the controls and sidebar in
adjacent regions. Do not assume HTML can overlay that surface. If focus, sizing,
or layering is unreliable, evaluate the render API before building the full UI.
Upstream describes both methods and generally recommends the render API.
[Embedding methods](https://github.com/mpv-player/mpv-examples/blob/master/libmpv/README.md).

The deliverable is one Life player window containing video, controls, and the
sidebar. A separately launched player does not satisfy that experience.

### Compatibility target

Support common local containers such as MKV, MP4, AVI, MOV, M4V, WMV, WebM,
MPG/MPEG, TS/M2TS, VOB, FLV, and 3GP using the bundled engine. Treat extension
recognition and actual decoding as separate checks; offer **Choose video file**
to probe a file the scanner did not recognize. mpv documents broad format, codec,
and subtitle support. [mpv manual](https://mpv.io/manual/stable/).

“All video types” means broad local-file compatibility, not a guarantee for every
codec, damaged file, or encrypted source. Verify the exact shipped build against
H.264, HEVC/10-bit, AV1, VP9, and MPEG-2 plus representative audio/subtitle tracks.
Try hardware decoding with software fallback. Check 4K/HDR output on the target
PC rather than promising it from a filename or container extension.

### Playback controls

| Control | Behavior |
| --- | --- |
| Play / Pause; Space | Toggle playback without losing the current position. |
| Back 10s; Left arrow | Seek exactly ten seconds backward, clamped at zero. |
| Forward 10s; Right arrow | Seek exactly ten seconds forward, clamped to duration. |
| Timeline | Drag/scrub with an elapsed/total-time display. |
| Volume / Mute | Adjust volume and remember the local preference. |
| Fullscreen; F / Escape | Enter fullscreen; Escape returns to windowed playback. |
| Next | Open the next episode or sequel from the saved queue. |
| Sidebar toggle | Collapse/expand next-up content while video continues. |

Map the ten-second actions to `seek -10 relative+exact` and
`seek 10 relative+exact`, retaining pause state. Serialize rapid seek requests so
repeated clicks have predictable results. Use the engine's reported position for
the timeline and saved progress. [Seek commands](https://mpv.io/manual/stable/#playback-control).

Ignore player shortcuts when a text field is focused. Test shortcuts with focus
on the video surface as well as the sidebar. On sleep or closing the player,
pause and save before the existing close-to-tray behavior hides its window.
Quit flushes state and destroys the player. Prevent display sleep only during
active playback and release that request on pause/stop.

### Audio and subtitles

- Expose embedded audio and subtitle tracks with available language, title, codec,
  and channel information; distinguish commentary and forced tracks when tagged.
- Include **Subtitles off**, matching sidecar subtitle discovery, and **Load
  subtitle file**. Cover SRT, ASS/SSA, and embedded text/bitmap subtitles in QA.
- Restore the selected audio/subtitle track for the same file. Match saved
  selections against the current track list, falling back to language/default
  preferences if a file changes. Never apply one file's numeric track ID blindly
  to another episode. mpv exposes track selection through `track-list`, `aid`,
  and `sid`. [Track properties](https://mpv.io/manual/stable/#properties).

## 4. Resume, watch logs, and stable identity

Use a versioned local SQLite database in Tauri's app-local-data directory. Keep
catalog changes, progress, watched flags, and watch sessions transactional. The
database persists across normal app restarts, updates, and root rescans within
the installation. A reinstall may reset this state; recovery is not required.

| Entity | Main information |
| --- | --- |
| Root | Stable ID, selected Windows path, availability, last successful scan. |
| Library entry | Stable UUID, kind, display name, original folder name, parent/group, saved order, watched flag. |
| Media asset | Stable UUID, entry/episode mapping, root-relative path, file identity/fingerprint, edition, duration. |
| Playback state | Asset ID, position, duration, last played time, finished state, audio/subtitle preferences. |
| Watch session | Session UUID, asset/title snapshot, start/end timestamps, start/end positions, active watched seconds, end reason. |

Do not derive permanent IDs from editable display names or paths. Use filesystem
identity where available and a bounded fingerprint for relocation candidates;
ask the user to confirm ambiguous matches. Different cuts/encodes have separate
asset progress. A materially replaced file must not inherit an unrelated resume
position. Reclassification migrates associations rather than resetting them.

### Resume behavior

- **Play** starts immediately at the saved position for that asset after loading
  and restoring its tracks. Show **Resume at 00:42:18** and **Start over**.
- Checkpoint locally approximately every five seconds while playing, and on
  pause, completed seek, title switch, stop, close, and suspend. These are local
  disk writes to this installation's database.
- Use one writer and session/sequence checks so delayed callbacks from an old
  file cannot overwrite the new file's state. An abrupt crash loses at most the
  last unflushed checkpoint under normal disk operation.
- A finished title offers **Watch again**, starting at zero while preserving
  previous sessions. A file-load error does not replace a valid saved position.

### Watch history and completion

Create a session when frames actually begin playing, not when a card is clicked.
Pause/resume stays in that session; reopening later creates a new one. Save UTC
timestamps and display them in the configured timezone, initially
`Asia/Ulaanbaatar`. Each title has **Watch history** with when it was watched,
positions, active watch duration, and finished/interrupted state.

Measure watch time from active playback intervals, excluding pauses, buffering,
and sleep. A seek changes position without adding watched time. Track covered
playback intervals separately from the furthest position so seeking to the end
does not count as watching the whole title.

Proposed default: reaching normal EOF with at least 90% coverage marks the local
title/episode finished. Provide **Mark watched/unwatched** for credits, unusual
edits, and manual correction. Manual changes do not fabricate a playback session.
Recovery after a crash marks an unfinished session interrupted, without adding
time since the last checkpoint. Rewatches remain separate history entries.

## 5. Library names and next-up sidebar

Rename movies, franchises, shows, seasons, and episodes through **Rename in
library**. This edits a display label and preserves the filesystem name, stable
ID, watch history, and resume point. Offer **Reset to folder/file name**. Rescans
preserve custom labels.

The library provides search, Movies / Franchises / Shows, and Continue watching.
Cards show name, year/edition when known, progress, and availability. Use a local
poster image when present, with a placeholder otherwise. Importing and playing
work with plain folder names and no metadata service.

During playback, a right sidebar shows the current title and the next items:

- **Show:** episodes grouped by season, with the current episode highlighted;
  continue into the next numbered season and keep specials separate by default.
- **Franchise:** sequels in the saved franchise order, including watched/progress
  indicators.
- Clicking a playable item checkpoints and closes the current session, then
  resumes the chosen item at its own position. Keep a visible **Play next** action.
- Collapse the sidebar to give the video more room, and remember that local UI
  preference. Expanding/collapsing must not reload or pause the video.
- Default autoplay is off. At EOF offer the next available item. Optional autoplay
  uses a cancelable countdown and never silently skips an unavailable file.

## 6. Local storage and reinstall behavior

Keep all library state in this Windows installation's local app-data directory:
saved roots, catalog, custom names, franchises, seasons, episode order, resume
positions, watched flags, watch history, and player preferences. Store media and
existing local posters/subtitles in their original folders.

Persist state across everyday use, restarts, and rescans. A fresh installation or
reinstall may start empty: select the root again and rebuild the library from
disk. Losing resume points, watched flags, history, and other library settings in
that case is acceptable. Backup, export/import, and reinstall recovery are not
requirements; media folders need no added persistence sidecars.

The library has no cloud writes, shared-watchlist link, synchronization queue, or
Pusher events. Its local changes do not affect web or Android. The repository's
cross-platform synchronization rules continue to apply to the existing shared
features; this explicitly local feature does not add a shared document or modify
their consumers. App-update downloads remain part of the existing desktop updater
and are independent of library storage and playback.

## 7. Implementation order

| Stage | Deliverable and exit condition |
| --- | --- |
| 1. Native playback proof | Pin a redistributable libmpv build and Rust API boundary. Play representative files inside Life with adjacent controls/sidebar; prove resizing, fullscreen, DPI scaling, focus, tracks, seeking, and pause on real Windows. Resolve rendering approach before proceeding. |
| 2. Local catalog | Add the bundled library window, root picker, versioned SQLite storage, scanner, classification, rename, rescan, missing-file handling, and relocation. The supplied folder examples produce the intended hierarchy without duplicates. |
| 3. Watching and records | Finish controls, per-asset resume, track preferences, watch-session logs, completion rules, crash/suspend recovery, and close-to-tray behavior. Offline restart restores a partly watched movie. |
| 4. Franchise/show navigation | Finish season/episode parsing and corrections, explicit ordering, Continue watching, next-up sidebar, collapse/expand, next-item handoff, and optional autoplay. Switching items preserves both resume points. |
| 5. Installer and release QA | Bundle the pinned runtime and dependencies, validate clean installation and upgrade, verify local-only operation and acceptable reset after reinstall, run focused automated checks and real Windows playback tests, then prepare the normal signed updater artifacts. |

Likely changes:

- `desktop/ui/`: bundled library/player views and their local state handling.
- `desktop/src-tauri/src/`: a platform-independent library model and new native
  scanner, SQLite repository, and player wrapper.
- `desktop/src-tauri/src/native/{windows,commands,mod}.rs`: window/tray entry
  points, scoped commands, and player lifecycle handling.
- `desktop/src-tauri/{Cargo.toml,tauri.conf.json,capabilities/}`: Windows runtime
  dependencies/resources and a narrowly scoped local `library` capability.
- Desktop tests, release scripts, and `.github/workflows/desktop-release.yml`:
  local behavior, compatibility, and runtime packaging. Implementation is confined
  to the desktop app and its build pipeline.

Restrict media commands to the bundled library caller and registered asset IDs.
Resolve paths natively beneath approved roots, reject traversal, and avoid
following junctions/symlinks outside them. A subtitle selected separately gets
only its explicit file grant. Filenames and saved display labels never become
shell commands or HTML. Load the media runtime from the packaged application
directory with fixed search rules and disable unneeded player scripts/config.

Pin runtime versions and checksums; include dependency notices and corresponding
source/build information required by the actual distributed artifacts. mpv's
license depends on its build configuration and linked components, so verify the
selected libmpv/FFmpeg build rather than assuming a download is covered by the
app's MIT license. [mpv distribution notes](https://github.com/mpv-player/mpv/blob/master/Copyright).

## 8. Acceptance checks

1. Save `D:\Entertaiment`, quit/reopen Life, and see the same root and library
   while offline. Every immediate folder starts as one movie entry.
2. Import `Gifted (2017)` with a video, subtitles, and a sample. One movie appears;
   its primary file is correct or selectable. Rescanning creates no duplicates.
3. Watch part of the movie, pause/close/reopen, and resume at its saved position.
   **Start over** and **Watch again** preserve prior history.
4. Watch on two occasions and see two accurate sessions. Pauses, buffering,
   sleep, seeking, crashes, and failed loads do not invent watch time or duplicate
   sessions. Seeking near EOF alone does not mark the whole title watched.
5. Classify the supplied Lord of the Rings parent as a franchise. Its child movie
   folders appear in editable order, with edition labels and separate progress.
6. Classify Game of Thrones as a show. Season 01 and later seasons group episodes
   correctly; episode 10 sorts after 9, ambiguous names can be corrected, and the
   next episode can cross a normal season boundary.
7. Switch embedded audio/subtitle tracks, disable subtitles, load a sidecar, and
   reopen the file. Selection restores or falls back sensibly if tracks changed.
8. Test ten-second rewind/forward at the start, middle, and end, while paused and
   playing, including rapid input. Timeline and saved position follow the engine.
9. Verify the bundled format/codec matrix on Windows, including multi-track MKV,
   long files, Unicode paths, software decoding fallback, and useful load errors.
10. Rename a title and group in the library, then rescan and relocate the root.
    Custom labels, identity, history, and progress survive; disk names stay intact.
11. Watch with the episode/sequel sidebar expanded and collapsed, windowed and
    fullscreen. Switching items saves the previous item's progress and resumes
    the chosen item. Missing next files remain visible and cannot be played.
12. Disconnect a drive or deny a scan midway: existing records remain available,
    marked appropriately. Reconnecting/rescanning restores playback associations.
13. With internet disconnected and notification credentials unset, scan, rename,
    classify, play, resume, and mark watched. Verify that library actions make no
    backend requests or Pusher publications. Reinstall with local data removed,
    choose the root again, and verify that a fresh catalog works with reset
    progress/history and intact media files; recovery is not an acceptance goal.
14. Verify a clean Windows install and upgrade with no separately installed media
    player. Run meaningful scanner/model/session tests, mocked library UI tests,
    and existing desktop release checks. Real Windows playback/window tests are
    required in addition to browser mocks and WSL/Rust checks.
