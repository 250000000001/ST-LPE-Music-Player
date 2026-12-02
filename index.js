import { createPlayer, localTracks } from './src/player.js';
import { createPlaylists } from './src/playlists.js';
import { loadYouTube } from './src/youtube.js';

const storageKey = 'st-lpe-music-player:v1';
const markup = `
<summary>LPE Music Player</summary>
<div class="lpe-music-layout">
    <section class="lpe-music-pane" aria-label="Player">
        <div class="lpe-music-now"><span aria-hidden="true">✦</span> <strong data-field="now">No track selected</strong></div>
        <p data-field="notice" role="status"></p>
        <a data-field="youtube" target="_blank" rel="noopener noreferrer" hidden>Open on YouTube ↗</a>
        <div data-field="embed" class="lpe-music-embed"></div>
        <audio preload="none"></audio>
        <div class="lpe-music-row">
            <button data-action="prev" type="button">Previous</button>
            <button data-action="play" type="button">Play</button>
            <button data-action="next" type="button">Next</button>
            <label><input type="checkbox" data-field="repeat"> Loop</label>
            <label><input type="checkbox" data-field="shuffle"> Shuffle</label>
        </div>
        <div class="lpe-music-row">
            <label class="lpe-music-progress">Seek <input data-field="seek" type="range" min="0" max="1" step="0.1" value="0" disabled></label>
            <output data-field="time">0:00 / —</output>
            <label>Volume <input data-field="volume" type="range" min="0" max="100" value="70"></label>
        </div>
        <label class="lpe-music-files">Load local audio <input data-field="files" type="file" accept="audio/*" multiple></label>
        <ol class="lpe-music-list" data-field="local" aria-label="Local audio queue"></ol>
    </section>
    <section class="lpe-music-pane" aria-label="Creator playlists">
        <label>Playlist <select data-field="lists"></select></label>
        <div class="lpe-music-row">
            <input data-field="name" aria-label="Playlist name" maxlength="100" placeholder="Playlist name">
            <button data-action="create" type="button">New</button>
            <button data-action="rename" type="button">Rename</button>
            <button data-action="delete" type="button">Delete playlist</button>
        </div>
        <ol class="lpe-music-list" data-field="tracks" aria-label="Curated tracks"></ol>
        <details data-field="editor">
            <summary>Add or edit a track</summary>
            <form class="lpe-music-form">
                <label>Source <select name="kind"><option value="youtube">YouTube</option><option value="audio">Direct audio URL</option></select></label>
                <label>URL or YouTube ID <input name="url" required maxlength="2048"></label>
                <label>Title <input name="title" maxlength="160"></label>
                <label>Mood <input name="mood" maxlength="80"></label>
                <label>Start (seconds) <input name="startSeconds" type="number" min="0" max="86400" step="any" value="0"></label>
                <label>Notes <textarea name="notes" maxlength="1000" rows="2"></textarea></label>
                <div class="lpe-music-row"><button type="submit">Add track</button><button data-action="reset" type="button">Clear form</button></div>
            </form>
        </details>
        <div class="lpe-music-row">
            <button data-action="export" type="button">Export playlists</button>
            <label>Import playlists <input data-field="import" type="file" accept=".json,application/json"></label>
        </div>
        <p data-field="feedback" role="status"></p>
    </section>
</div>`;

const time = value => Number.isFinite(value) && value >= 0
    ? Math.floor(value / 60) + ':' + String(Math.floor(value % 60)).padStart(2, '0') : '—';

export function mountMusicPlayer({ win, doc, host }) {
    win.__lpeMusicPlayerApi?.dispose?.();
    const root = doc.createElement('details');
    root.className = 'lpe-music-panel' + (host === doc.body ? ' lpe-music-standalone' : '');
    root.innerHTML = markup;
    const field = name => root.querySelector('[data-field="' + name + '"]');
    const action = name => root.querySelector('[data-action="' + name + '"]');
    const feedback = field('feedback');
    const form = root.querySelector('form');
    let initial, loadError = false;
    try { initial = JSON.parse(win.localStorage.getItem(storageKey) ?? 'null'); }
    catch { loadError = true; }
    const options = { initial, id: () => Array.from(win.crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join(''),
        save: data => win.localStorage.setItem(storageKey, JSON.stringify(data)) };
    let library;
    try { library = createPlaylists(options); }
    catch { loadError = true; library = createPlaylists({ ...options, initial: undefined }); }
    let queueType, picked = [], editing, disposed = false;
    const downloads = new Map();
    const events = new AbortController();
    const listen = (node, name, fn) => node.addEventListener(name, fn, { signal: events.signal });
    const safe = fn => async (...args) => {
        feedback.textContent = '';
        try { await fn(...args); }
        catch (error) { if (!disposed) feedback.textContent = error.message; }
    };
    const active = () => {
        const snapshot = library.snapshot();
        return snapshot.playlists.find(list => list.id === snapshot.activeId);
    };
    const player = createPlayer({
        audio: root.querySelector('audio'), objectUrls: win.URL, origin: win.location.origin,
        getYouTube: () => loadYouTube(win, doc),
        mount: () => {
            const surface = doc.createElement('div');
            // The IFrame API replaces its mount node. Retain an outer node to own cleanup.
            surface.append(doc.createElement('div'));
            field('embed').append(surface);
            return surface;
        },
        onChange: drawPlayback,
    });
    function drawPlayback(state) {
        field('now').textContent = state.track?.title || (state.track ? (state.track.kind === 'youtube' ? 'YouTube' : 'Audio track') : 'No track selected');
        field('notice').textContent = state.notice || (state.phase === 'loading' ? 'Loading…' : '');
        const link = field('youtube');
        link.hidden = !state.link;
        if (state.link) link.href = state.link;
        else link.removeAttribute('href');
        action('play').textContent = state.phase === 'playing' ? 'Pause' : 'Play';
        action('play').disabled = state.phase === 'loading' || (!picked.length && !active()?.tracks.length && !state.track);
        action('prev').disabled = action('next').disabled = state.length < 2;
        drawTime(state);
    }
    function drawTime({ duration, elapsed }) {
        const seek = field('seek');
        seek.disabled = !(Number.isFinite(duration) && duration > 0);
        if (doc.activeElement !== seek) {
            seek.max = seek.disabled ? 1 : duration;
            seek.value = seek.disabled ? 0 : elapsed;
        }
        field('time').textContent = time(elapsed) + ' / ' + time(duration);
    }
    function play(type, index) {
        if (queueType !== type) {
            queueType = type;
            player.setQueue(type === 'local' ? picked : active()?.tracks ?? []);
        }
        return player.playAt(index);
    }
    function resetForm() {
        editing = undefined;
        form.reset();
        form.querySelector('[type="submit"]').textContent = 'Add track';
    }
    function update(fn, reset = true) {
        fn();
        if (queueType === 'curated') { queueType = undefined; player.setQueue([]); }
        if (reset) resetForm();
        render();
    }
    function button(label, callback, disabled = false) {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.textContent = label;
        btn.disabled = disabled;
        btn.addEventListener('click', safe(callback));
        return btn;
    }
    function row(track, type, index, length) {
        const li = doc.createElement('li');
        const meta = doc.createElement('div');
        meta.className = 'lpe-music-track';
        const title = doc.createElement('strong');
        title.textContent = track.title || (track.kind === 'youtube' ? 'YouTube track' : track.url);
        meta.append(title);
        if (track.mood || track.notes || track.startSeconds) {
            const details = doc.createElement('small');
            details.textContent = [track.mood, track.startSeconds ? 'Starts at ' + time(track.startSeconds) : '', track.notes].filter(Boolean).join(' · ');
            meta.append(details);
        }
        li.append(meta, button('Play', () => play(type, index)));
        if (type === 'curated') {
            li.append(button('Edit', () => {
                editing = index;
                for (const [key, value] of Object.entries(track)) form.elements.namedItem(key).value = value;
                field('editor').open = true;
                form.querySelector('[type="submit"]').textContent = 'Save track';
                form.elements.url.focus();
            }), button('↑', () => update(() => library.moveTrack(index, index - 1)), index === 0),
            button('↓', () => update(() => library.moveTrack(index, index + 1)), index + 1 === length),
            button('Remove', () => update(() => library.removeTrack(index))));
            const controls = li.querySelectorAll('button');
            controls[2].setAttribute('aria-label', 'Move track up');
            controls[3].setAttribute('aria-label', 'Move track down');
        }
        return li;
    }
    function render() {
        const current = active();
        const select = field('lists');
        select.replaceChildren();
        for (const list of library.snapshot().playlists) {
            const option = doc.createElement('option');
            option.value = list.id;
            option.textContent = list.name;
            select.append(option);
        }
        if (current) select.value = current.id;
        field('name').value = current?.name ?? '';
        select.disabled = action('rename').disabled = action('delete').disabled = !current;
        form.querySelector('[type="submit"]').disabled = !current;
        const tracks = current?.tracks ?? [];
        field('tracks').replaceChildren(...tracks.map((track, index) => row(track, 'curated', index, tracks.length)));
        field('local').replaceChildren(...picked.map((track, index) => row(track, 'local', index, picked.length)));
        drawPlayback(player.snapshot());
    }

    for (const [name, fn] of [
        ['create', () => update(() => library.create(field('name').value))],
        ['rename', () => update(() => library.rename(field('name').value))],
        ['delete', () => { if (win.confirm('Delete this playlist?')) update(library.remove); }],
        ['reset', resetForm], ['prev', player.previous], ['next', player.next],
        ['play', () => {
            const state = player.snapshot();
            if (state.phase === 'playing') player.pause();
            else if (state.track) return player.resume();
            else return picked.length ? play('local', 0) : play('curated', 0);
        }],
        ['export', () => {
            const url = win.URL.createObjectURL(new Blob([library.exportJson()], { type: 'application/json' }));
            const link = doc.createElement('a');
            link.href = url;
            link.download = 'lpe-music-playlists.json';
            link.click();
            downloads.set(url, win.setTimeout(() => { win.URL.revokeObjectURL(url); downloads.delete(url); }, 1000));
        }],
    ]) listen(action(name), 'click', safe(fn));
    listen(field('lists'), 'change', safe(() => update(() => library.select(field('lists').value))));
    listen(form, 'submit', safe(event => {
        event.preventDefault();
        update(() => library.putTrack(Object.fromEntries(new FormData(form)), editing));
    }));
    listen(field('files'), 'change', safe(() => {
        picked = localTracks(field('files').files);
        field('files').value = '';
        if (queueType === 'local') { queueType = undefined; player.setQueue([]); }
        render();
        if (!picked.length) feedback.textContent = 'No supported audio files were selected.';
    }));
    listen(field('import'), 'change', safe(async () => {
        const input = field('import');
        const file = input.files[0];
        input.value = '';
        if (!file) return;
        if (file.size > 2_000_000) throw new Error('Playlist file is too large.');
        const json = await file.text();
        if (!disposed) update(() => library.importJson(json));
    }));
    listen(field('repeat'), 'change', event => player.setRepeat(event.target.checked));
    listen(field('shuffle'), 'change', event => player.setShuffle(event.target.checked));
    listen(field('volume'), 'input', event => player.setVolume(event.target.value / 100));
    listen(field('seek'), 'input', event => player.seek(event.target.value));
    const interval = win.setInterval(() => { if (root.open) drawTime(player.snapshot()); }, 300);
    const off = win.__lpeV2Api?.on?.('CHAT_LOADED', () => player.pause());
    const api = Object.freeze({
        version: 1, open() { root.open = true; }, getPlaylists: library.snapshot,
        getLpeState: () => win.__lpeApi?.getState?.() ?? null,
        dispose() {
            if (disposed) return;
            disposed = true;
            if (typeof off === 'function') off();
            events.abort();
            win.clearInterval(interval);
            player.dispose();
            for (const [url, timer] of downloads) { win.clearTimeout(timer); win.URL.revokeObjectURL(url); }
            downloads.clear();
            root.remove();
            if (win.__lpeMusicPlayerApi === api) delete win.__lpeMusicPlayerApi;
        },
    });
    win.__lpeMusicPlayerApi = api;
    listen(win, 'pagehide', event => { if (!event.persisted) api.dispose(); });
    host.append(root);
    render();
    if (loadError) feedback.textContent = 'Saved playlists could not be read. You can import a backup.';
    return api;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const start = () => mountMusicPlayer({
        win: window, doc: document,
        host: document.querySelector('#extensions_settings2, #extensions_settings') ?? document.body,
    });
    if (typeof window.jQuery === 'function') window.jQuery(start);
    else if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
}
