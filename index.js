import { createPlayer, localTracks } from './src/player.js';
import { createPlaylists } from './src/playlists.js';
import { parseYouTubePlaylist } from './src/media.js';
import { loadYouTube } from './src/youtube.js';

const storageKey = 'st-lpe-music-player:v1';
const fabPosKey = 'st-lpe-music-player:fab-pos:v1';
const markup = `
<div class="lpe-music-popover-bar" data-role="popover-bar">
    <div class="lpe-music-brand">
        <span class="lpe-music-crest" aria-hidden="true">✦</span>
        <div>
            <strong>Aetherius Music Box</strong>
            <small>Curated Playlists &amp; Local Audio</small>
        </div>
    </div>
    <button data-action="close-popover" type="button" class="lpe-music-close" aria-label="Close Music Player" title="Close Music Player">×</button>
</div>
<div class="lpe-music-yt-import" role="region" aria-label="One-click YouTube playlist import">
    <input data-field="yt-playlist-url" type="url" maxlength="2048" placeholder="Paste YouTube playlist URL (youtube.com/playlist?list=…, watch?v=…&amp;list=…, or PL… / OLAK… ID)" aria-label="YouTube playlist URL or ID">
    <button data-action="import-yt-playlist" type="button" class="lpe-music-btn-gold">Import YouTube Playlist</button>
</div>
<div class="lpe-music-layout">
    <section class="lpe-music-pane" aria-label="Player">
        <div class="lpe-music-now"><span aria-hidden="true">✦</span> <strong data-field="now">No track selected</strong></div>
        <p data-field="notice" role="status"></p>
        <a data-field="youtube" class="lpe-music-yt-fallback" target="_blank" rel="noopener noreferrer" hidden>Open on YouTube ↗</a>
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

export function mountMusicPlayer({ win, doc, host, lpeApi } = {}) {
    win.__lpeMusicPlayerApi?.dispose?.();
    const popover = doc.createElement('section');
    popover.id = 'lpe_music_popover';
    popover.className = 'lpe-music-popover';
    popover.setAttribute('aria-label', 'LPE Music Player');
    popover.hidden = true;

    const root = doc.createElement('div');
    root.className = 'lpe-music-panel';
    root.innerHTML = markup;
    popover.append(root);

    const fab = doc.createElement('button');
    fab.id = 'lpe_music_fab';
    fab.type = 'button';
    fab.className = 'lpe-music-fab';
    fab.title = 'Toggle LPE Music Player';
    fab.setAttribute('aria-label', 'Toggle LPE Music Player');
    fab.setAttribute('aria-expanded', 'false');
    fab.setAttribute('aria-controls', 'lpe_music_popover');
    fab.innerHTML = '<span class="lpe-music-fab-icon" aria-hidden="true">♪</span><span class="lpe-music-fab-label">Music</span>';

    const field = name => root.querySelector('[data-field="' + name + '"]');
    const action = name => root.querySelector('[data-action="' + name + '"]');
    const feedback = field('feedback');
    const form = root.querySelector('form');
    let initial, loadError = false;
    try { initial = JSON.parse(win.localStorage.getItem(storageKey) ?? 'null'); }
    catch { loadError = true; }
    const idGen = () => {
        if (win.crypto?.getRandomValues) {
            return Array.from(win.crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
        }
        return String(Date.now()) + '-' + Math.random().toString(16).slice(2);
    };
    const options = { initial, id: idGen,
        save: data => { try { win.localStorage.setItem(storageKey, JSON.stringify(data)); } catch { /* ignore */ } } };
    let library;
    try { library = createPlaylists(options); }
    catch { loadError = true; library = createPlaylists({ ...options, initial: undefined }); }
    let queueType, picked = [], editing, disposed = false;
    const downloads = new Map();
    const events = new AbortController();
    const listen = (node, name, fn, opts) => node.addEventListener(name, fn, { signal: events.signal, ...(opts || {}) });
    const safe = fn => async (...args) => {
        feedback.textContent = '';
        try { return await fn(...args); }
        catch (error) { if (!disposed) feedback.textContent = error.message; return false; }
    };
    const active = () => {
        const snapshot = library.snapshot();
        return snapshot.playlists.find(list => list.id === snapshot.activeId);
    };
    const isOpen = () => !popover.hidden;
    const getLpe = () => lpeApi ?? win.__lpeApi;
    const syncRail = () => {
        try { getLpe()?.syncRailExtensions?.(); } catch { /* ignore */ }
    };
    function setOpen(nextOpen) {
        const wantOpen = Boolean(nextOpen);
        popover.hidden = !wantOpen;
        fab.setAttribute('aria-expanded', String(wantOpen));
        fab.classList.toggle('is-open', wantOpen);
        if (wantOpen) {
            try {
                const lpe = getLpe();
                lpe?.notifyPanelOpened?.('music-player');
                lpe?.bringPanelToFront?.('music-player');
            } catch { /* ignore */ }
        }
        syncRail();
    }
    const player = createPlayer({
        audio: root.querySelector('audio'), objectUrls: win.URL, origin: win.location?.origin || 'http://127.0.0.1',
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
        action('prev').disabled = action('next').disabled = state.length < 2 && !state.isPlaylist;
        fab.classList.toggle('is-playing', state.phase === 'playing');
        drawTime(state);
    }
    function drawTime({ duration, elapsed }) {
        const seek = field('seek');
        seek.disabled = !(Number.isFinite(duration) && duration > 0);
        seek.max = seek.disabled ? 1 : duration;
        if (seek.disabled || doc.activeElement !== seek) {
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
    async function importYouTubePlaylist(rawUrl) {
        const parsed = parseYouTubePlaylist(rawUrl);
        const label = 'YouTube Playlist · ' + parsed.playlistId.slice(0, 14);
        let targetIndex = 0;
        update(() => {
            const snap = library.snapshot();
            let listId = snap.playlists.find(l => l.tracks.some(t => t.kind === 'youtube' && t.url === parsed.url))?.id;
            if (!listId) {
                listId = library.create(label);
                library.putTrack({ kind: 'youtube', url: parsed.url, title: label, mood: 'Playlist' });
                targetIndex = 0;
            } else {
                library.select(listId);
                const listObj = library.snapshot().playlists.find(l => l.id === listId);
                targetIndex = Math.max(0, listObj.tracks.findIndex(t => t.kind === 'youtube' && t.url === parsed.url));
            }
        });
        feedback.textContent = 'Playlist queued: ' + label;
        setOpen(true);
        const ok = await play('curated', targetIndex);
        return { ok, url: parsed.url, playlistId: parsed.playlistId };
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
        ['close-popover', () => setOpen(false)],
        ['import-yt-playlist', () => importYouTubePlaylist(field('yt-playlist-url').value)],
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
    listen(field('yt-playlist-url'), 'keydown', event => {
        if (event.key === 'Enter') {
            event.preventDefault();
            safe(() => importYouTubePlaylist(field('yt-playlist-url').value))();
        }
    });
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
    let importSeq = 0;
    listen(field('import'), 'change', safe(async () => {
        const input = field('import');
        const file = input.files[0];
        input.value = '';
        if (!file) return;
        if (file.size > 2_000_000) throw new Error('Playlist file is too large.');
        const seq = ++importSeq;
        const json = await file.text();
        if (!disposed && seq === importSeq) update(() => library.importJson(json));
    }));
    listen(field('repeat'), 'change', event => player.setRepeat(event.target.checked));
    listen(field('shuffle'), 'change', event => player.setShuffle(event.target.checked));
    listen(field('volume'), 'input', event => player.setVolume(event.target.value / 100));
    listen(field('seek'), 'input', event => player.seek(event.target.value));
    listen(doc, 'keydown', event => {
        if (event.key === 'Escape' && isOpen()) setOpen(false);
    });
    listen(win, 'lpe:panel-open', event => {
        const openedId = String(event?.detail?.id || '').trim();
        if (openedId && openedId !== 'music-player' && isOpen()) setOpen(false);
    });
    listen(popover, 'pointerdown', () => {
        try { getLpe()?.bringPanelToFront?.('music-player'); } catch { /* ignore */ }
    });
    const popoverBar = root.querySelector('[data-role="popover-bar"]');
    let popoverDrag = null;
    if (popoverBar) {
        listen(popoverBar, 'pointerdown', event => {
            if (event.button !== 0 || event.isPrimary === false) return;
            if (event.target?.closest?.('button, input, select, textarea, a, label')) return;
            const rect = popover.getBoundingClientRect?.();
            if (!rect) return;
            popoverDrag = {
                id: event.pointerId,
                sx: event.clientX,
                sy: event.clientY,
                left: rect.left,
                top: rect.top,
                width: rect.width || popover.offsetWidth || 480,
                height: rect.height || popover.offsetHeight || 420,
                moved: false,
            };
            popoverBar.setPointerCapture?.(event.pointerId);
        });
        listen(popoverBar, 'pointermove', event => {
            if (!popoverDrag || event.pointerId !== popoverDrag.id) return;
            const dx = event.clientX - popoverDrag.sx;
            const dy = event.clientY - popoverDrag.sy;
            if (!popoverDrag.moved && Math.hypot(dx, dy) < 5) return;
            popoverDrag.moved = true;
            popover.classList.add('is-dragging', 'is-dragged');
            popover.style.right = 'auto';
            popover.style.bottom = 'auto';
            const w = win.innerWidth || 1280;
            const h = win.innerHeight || 720;
            const curRect = popover.getBoundingClientRect?.();
            const curW = Math.max(popover.offsetWidth || 0, curRect?.width || 0) || popoverDrag.width;
            const curH = Math.max(popover.offsetHeight || 0, curRect?.height || 0) || popoverDrag.height;
            const maxLeft = Math.floor(Math.max(8, w - curW - 8));
            const maxTop = Math.floor(Math.max(8, h - curH - 8));
            popover.style.left = Math.floor(Math.max(8, Math.min(maxLeft, popoverDrag.left + dx))) + 'px';
            popover.style.top = Math.floor(Math.max(8, Math.min(maxTop, popoverDrag.top + dy))) + 'px';
        });
        const finishPopoverDrag = event => {
            if (!popoverDrag || event.pointerId !== popoverDrag.id) return;
            popover.classList.remove('is-dragging');
            popoverDrag = null;
        };
        listen(popoverBar, 'pointerup', finishPopoverDrag);
        listen(popoverBar, 'pointercancel', finishPopoverDrag);
        listen(popoverBar, 'lostpointercapture', finishPopoverDrag);
        listen(popoverBar, 'dblclick', event => {
            if (event.target?.closest?.('button, input, a')) return;
            popover.classList.remove('is-dragging', 'is-dragged');
            popover.style.left = '';
            popover.style.top = '';
            popover.style.right = '';
            popover.style.bottom = '';
        });
    }

    // Draggable FAB with persistent viewport coordinates
    const clampFabPos = () => {
        if (!fab.style.left && !fab.style.bottom) return;
        const w = win.innerWidth || 1280;
        const h = win.innerHeight || 720;
        const curLeft = Number.parseFloat(fab.style.left);
        const curBottom = Number.parseFloat(fab.style.bottom);
        if (!Number.isFinite(curLeft) || !Number.isFinite(curBottom)) return;
        const nextLeft = Math.round(Math.max(8, Math.min(w - (fab.offsetWidth || 88) - 8, curLeft)));
        const nextBottom = Math.round(Math.max(8, Math.min(h - (fab.offsetHeight || 40) - 8, curBottom)));
        fab.style.left = nextLeft + 'px';
        fab.style.bottom = nextBottom + 'px';
        fab.style.right = 'auto';
    };
    try {
        const savedPos = JSON.parse(win.localStorage.getItem(fabPosKey) || 'null');
        if (savedPos && Number.isFinite(savedPos.left) && Number.isFinite(savedPos.bottom)) {
            fab.style.left = savedPos.left + 'px';
            fab.style.bottom = savedPos.bottom + 'px';
            fab.style.right = 'auto';
        }
    } catch { /* ignore */ }
    let dragState = null;
    let suppressFabClick = false;
    listen(fab, 'pointerdown', event => {
        suppressFabClick = false;
        if (event.button !== 0 || event.isPrimary === false) return;
        const rect = fab.getBoundingClientRect?.();
        if (!rect) return;
        dragState = { id: event.pointerId, sx: event.clientX, sy: event.clientY, left: rect.left, bottom: Math.max(8, (win.innerHeight || 720) - rect.bottom), moved: false };
        fab.setPointerCapture?.(event.pointerId);
    });
    listen(fab, 'pointermove', event => {
        if (!dragState || event.pointerId !== dragState.id) return;
        const dx = event.clientX - dragState.sx;
        const dy = event.clientY - dragState.sy;
        if (!dragState.moved && Math.hypot(dx, dy) < 5) return;
        dragState.moved = true;
        const w = win.innerWidth || 1280;
        const h = win.innerHeight || 720;
        const nextLeft = Math.round(Math.max(8, Math.min(w - (fab.offsetWidth || 88) - 8, dragState.left + dx)));
        const nextBottom = Math.round(Math.max(8, Math.min(h - (fab.offsetHeight || 40) - 8, dragState.bottom - dy)));
        fab.style.left = nextLeft + 'px';
        fab.style.bottom = nextBottom + 'px';
        fab.style.right = 'auto';
    });
    const finishFabDrag = event => {
        if (!dragState || event.pointerId !== dragState.id) return;
        if (event.type === 'pointerup' && dragState.moved) {
            suppressFabClick = true;
            try {
                win.localStorage.setItem(fabPosKey, JSON.stringify({
                    left: parseInt(fab.style.left, 10) || 18,
                    bottom: parseInt(fab.style.bottom, 10) || 18,
                }));
            } catch { /* ignore */ }
        }
        dragState = null;
    };
    listen(fab, 'pointerup', finishFabDrag);
    listen(fab, 'pointercancel', finishFabDrag);
    listen(fab, 'lostpointercapture', finishFabDrag);
    listen(win, 'resize', clampFabPos);
    listen(fab, 'click', () => {
        if (suppressFabClick) { suppressFabClick = false; return; }
        setOpen(!isOpen());
    });

    const interval = win.setInterval(() => { if (isOpen()) drawTime(player.snapshot()); }, 300);
    const off = win.__lpeV2Api?.on?.('CHAT_LOADED', () => player.pause());

    let fallbackSettings = null;
    let panelRegistered = false;
    const registerPanelBridge = () => {
        const lpe = getLpe();
        if (panelRegistered || typeof lpe?.registerPanel !== 'function') return false;
        panelRegistered = lpe.registerPanel({
            id: 'music-player',
            close: () => setOpen(false),
            getElement: () => popover,
        }) !== false;
        return panelRegistered;
    };
    const registerOnRail = () => {
        const lpe = getLpe();
        if (typeof lpe?.registerRailAction !== 'function') return false;
        registerPanelBridge();
        lpe.registerRailAction({
            id: 'music-player',
            title: 'Music Player',
            icon: 'fa-music',
            order: 30,
            onClick: () => api.toggle(),
            isActive: () => isOpen(),
        });
        fallbackSettings?.remove();
        fallbackSettings = null;
        return true;
    };

    const api = Object.freeze({
        version: 2,
        open() { setOpen(true); },
        close() { setOpen(false); },
        toggle() { setOpen(!isOpen()); },
        isOpen,
        importYouTubePlaylist,
        getPlaylists: library.snapshot,
        playCue(index) {
            if (!Number.isInteger(index) || index < 0 || !active()?.tracks?.[index]) throw new Error('Choose a track in the active playlist.');
            return play('curated', index);
        },
        getLpeState: () => getLpe()?.getState?.() ?? null,
        dispose() {
            if (disposed) return;
            disposed = true;
            try { getLpe()?.unregisterPanel?.('music-player'); } catch { /* ignore */ }
            try { getLpe()?.unregisterRailAction?.('music-player'); } catch { /* ignore */ }
            if (typeof off === 'function') off();
            events.abort();
            win.clearInterval(interval);
            player.dispose();
            for (const [url, timer] of downloads) { win.clearTimeout(timer); win.URL.revokeObjectURL(url); }
            downloads.clear();
            fallbackSettings?.remove();
            popover.remove();
            fab.remove();
            if (win.__lpeMusicPlayerApi === api) delete win.__lpeMusicPlayerApi;
        },
    });
    win.__lpeMusicPlayerApi = api;
    listen(win, 'pagehide', event => { if (!event.persisted) api.dispose(); });
    listen(win, 'lpe:rail-ready', registerOnRail);
    listen(win, 'lpe:control-center-ready', registerPanelBridge);

    const mountTarget = doc.body ?? host;
    mountTarget.append(fab, popover);
    clampFabPos();
    registerPanelBridge();
    if (!registerOnRail() && host && host !== doc.body) {
        fallbackSettings = doc.createElement('details');
        fallbackSettings.className = 'lpe-music-fallback-settings';
        fallbackSettings.innerHTML = '<summary>LPE Music Player</summary><p>Standalone mode: open the floating Music Player widget.</p><button type="button" class="menu_button">Open Music Player</button>';
        fallbackSettings.querySelector('button').addEventListener('click', () => setOpen(true), { signal: events.signal });
        host.append(fallbackSettings);
    }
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
