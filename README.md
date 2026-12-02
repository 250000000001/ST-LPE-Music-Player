# ST-LPE-Music-Player

A standalone SillyTavern extension for curated playlists and browser-local audio. LPE is optional.

## Install and use

Install the repository through SillyTavern's extension installer or place it in the instance's third-party extensions directory. Open **LPE Music Player** in Extensions. If an extension settings container is unavailable, the panel appears at the lower right.

- Use **New** to create a named playlist. Select a playlist to make it active. Add YouTube videos, YouTube playlists or direct HTTP(S) audio. Each entry can have a title, mood, notes and a start time in seconds. Edit, remove or move entries with the row controls.
- Use **Export playlists** to download the library. **Import playlists** validates the whole file before adding it to your library. Imported playlists receive new IDs so existing playlists are preserved. The library is saved in browser storage for this origin.
- Use **Load local audio** to pick multiple audio files and build a separate playback queue. Those files and their temporary URLs are session-only and are excluded from playlist exports.
- Use the shared play, pause, seek, volume, previous, next, loop and shuffle controls. Previous and Next move between entries in the current queue. A YouTube playlist entry can also be navigated with its embedded controls.

The official YouTube IFrame API loads when a YouTube entry is played. Use **Open on YouTube** when the embed is unavailable, the uploader disallows embedding or the browser blocks playback. Playlist and video URLs are normalized to YouTube HTTPS URLs. Direct audio is requested by the browser only when played. Browser mixed-content rules can block HTTP audio on an HTTPS SillyTavern page. [YouTube IFrame API reference](https://developers.google.com/youtube/iframe_api_reference)

When LPE is present, `window.__lpeMusicPlayerApi.getLpeState()` can read its public state. The player pauses on LPE v2 chat-load events when that API is available at mount. Playlist editing and playback work without LPE. The music API also exposes `open()`, `getPlaylists()` and `dispose()`.

## Tests

```sh
node --test test/*.test.mjs
```
