import test from 'node:test';
import assert from 'node:assert/strict';
import { parseYouTube, parseYouTubePlaylist, httpUrl, normalizeTrack } from '../src/media.js';
import { createPlaylists } from '../src/playlists.js';
import { createPlayer, localTracks } from '../src/player.js';

const video = 'dQw4w9WgXcQ';
const list = 'PL0123456789abcdef';
const youtube = { kind: 'youtube', url: video, title: 'Night' };
const direct = { kind: 'audio', url: 'https://example.test/a.mp3', title: 'River' };

test('parses raw video IDs, watch links, shorts, embeds and short links', () => {
    for (const value of [video, 'https://www.youtube.com/watch?v=' + video, 'https://youtu.be/' + video,
        'http://youtube.com/shorts/' + video, 'https://www.youtube-nocookie.com/embed/' + video]) {
        assert.deepEqual(parseYouTube(value), { videoId: video, playlistId: null, url: 'https://www.youtube.com/watch?v=' + video });
    }
});

test('preserves playlist IDs in raw IDs and combined video or playlist URLs', () => {
    for (const value of [list, 'https://youtube.com/playlist?list=' + list, 'https://youtube.com/embed/videoseries?list=' + list]) {
        assert.equal(parseYouTube(value).url, 'https://www.youtube.com/playlist?list=' + list);
    }
    assert.deepEqual(parseYouTube('https://youtu.be/' + video + '?list=' + list), {
        videoId: video, playlistId: list, url: 'https://www.youtube.com/watch?v=' + video + '&list=' + list,
    });
});

test('rejects unsafe and malformed URLs, deceptive YouTube hosts and invalid IDs', () => {
    for (const value of ['javascript:alert(1)', 'data:audio/ogg;base64,AAAA', 'file:///music.mp3',
        'blob:https://localhost/a', '//example.test/a', 'http:example.test/a', 'http:///example.test/a',
        'https://user:pass@example.test/a', 'https://example.test/a\nb']) assert.throws(() => httpUrl(value));
    for (const value of ['https://youtube.com.example.test/watch?v=' + video, 'https://youtu.be:444/' + video,
        'https://youtu.be/foo', 'https://youtube.com/watch?v=' + video + '&list=!',
        'https://www.youtube.com/channel/' + list]) assert.throws(() => parseYouTube(value));
    assert.throws(() => normalizeTrack({ ...direct, startSeconds: -1 }));
});

test('creates, switches, renames and deletes playlists and edits track order and metadata', () => {
    let n = 0, saved;
    const library = createPlaylists({ id: () => String(++n), save: value => { saved = value; } });
    const a = library.create(' Night ');
    const b = library.create('River');
    library.select(a);
    library.rename('Evening');
    library.putTrack(youtube);
    library.putTrack(direct);
    library.moveTrack(1, 0);
    library.putTrack({ ...direct, mood: 'Calm', notes: 'Rain', startSeconds: 7 }, 0);
    assert.deepEqual(library.snapshot().playlists[0].tracks.map(track => track.title), ['River', 'Night']);
    assert.equal(saved.playlists[0].tracks[0].startSeconds, 7);
    library.removeTrack(1);
    library.remove();
    assert.equal(library.snapshot().activeId, b);
    library.remove();
    assert.equal(library.snapshot().activeId, null);
});

test('imports and exports versioned playlists atomically and keeps existing playlists', () => {
    const source = createPlaylists({ id: () => 'source' });
    source.create('Evening');
    source.putTrack(youtube);
    let key = 0;
    const dest = createPlaylists({ id: () => String(++key) });
    dest.create('Existing');
    dest.importJson(source.exportJson());
    const snapshot = dest.snapshot();
    assert.equal(snapshot.activeId, '2');
    assert.equal(snapshot.playlists[1].tracks[0].url, parseYouTube(video).url);
    const bad = JSON.parse(source.exportJson());
    bad.playlists[0].tracks.push({ kind: 'audio', url: 'file:///not-allowed.mp3' });
    assert.throws(() => dest.importJson(JSON.stringify(bad)));
    assert.deepEqual(dest.snapshot(), snapshot);
    assert.deepEqual(createPlaylists({ initial: JSON.parse(dest.exportJson()) }).snapshot(), snapshot);
});

class Audio extends EventTarget {
    currentTime = 0;
    duration = 120;
    load() {}
    removeAttribute() { this.src = ''; }
    pause() { this.dispatchEvent(new Event('pause')); }
    async play() { this.dispatchEvent(new Event('playing')); }
}

function setup(options = {}) {
    const audio = new Audio();
    const frames = [];
    class Player {
        constructor(element, config) {
            this.element = element;
            this.config = config;
            frames.push(this);
        }
        playVideo() { this.played = true; }
        pauseVideo() { this.paused = true; }
        setVolume(value) { this.volume = value; }
        seekTo(value) { this.seek = value; }
        setLoop(value) { this.loop = value; }
        setShuffle(value) { this.shuffle = value; }
        destroy() { this.destroyed = true; }
    }
    const player = createPlayer({ audio, mount: () => ({ remove() { this.removed = true; } }), getYouTube: async () => ({ Player }), ...options });
    return { audio, player, frames };
}

for (const code of [100, 101, 150]) {
    test('YouTube error ' + code + ' keeps a safe Open on YouTube fallback', async () => {
        const { player, frames } = setup();
        player.setQueue([youtube]);
        await player.playAt(0);
        frames[0].config.events.onError({ data: code });
        assert.equal(player.snapshot().phase, 'error');
        assert.match(player.snapshot().notice, code === 100 ? /unavailable/ : /disabled embedding/);
        assert.equal(player.snapshot().link, parseYouTube(video).url);
        assert.equal(frames[0].destroyed, true);
        player.dispose();
    });
}

test('YouTube API rejection offers a fallback and late loads cannot replace a new track', async () => {
    const unavailable = setup({ getYouTube: async () => { throw Error('unavailable'); } }).player;
    unavailable.setQueue([youtube]);
    assert.equal(await unavailable.playAt(0), false);
    assert.equal(unavailable.snapshot().link, parseYouTube(video).url);
    assert.equal(unavailable.snapshot().phase, 'error');
    unavailable.dispose();

    let resolve;
    const delayed = setup({ getYouTube: () => new Promise(done => { resolve = done; }) });
    delayed.player.setQueue([youtube, direct]);
    const pending = delayed.player.playAt(0);
    await delayed.player.playAt(1);
    resolve({ Player() { assert.fail('Stale YouTube player constructed'); } });
    assert.equal(await pending, false);
    assert.equal(delayed.player.snapshot().track.title, direct.title);
    delayed.player.dispose();
});

test('an embed that never signals readiness retains the fallback and releases its player', async () => {
    const { player, frames } = setup({ readyTimeout: 5 });
    player.setQueue([youtube]);
    await player.playAt(0);
    await new Promise(resolve => setTimeout(resolve, 15));
    assert.equal(player.snapshot().phase, 'error');
    assert.match(player.snapshot().notice, /did not respond/);
    assert.equal(player.snapshot().link, parseYouTube(video).url);
    assert.equal(frames[0].destroyed, true);
    player.dispose();
});

test('YouTube playlist player receives origin, start, loop, shuffle, seek and volume', async () => {
    const { player, frames } = setup({ origin: 'http://127.0.0.1:8010' });
    player.setQueue([{ ...youtube, url: 'https://youtu.be/' + video + '?list=' + list, startSeconds: 17 }]);
    player.setRepeat(true);
    player.setShuffle(true);
    await player.playAt(0);
    const frame = frames[0];
    assert.equal(frame.config.videoId, video);
    assert.deepEqual(frame.config.playerVars, { playsinline: 1, origin: 'http://127.0.0.1:8010', listType: 'playlist', list, start: 17 });
    frame.config.events.onReady({ target: frame });
    assert.equal(frame.played, true);
    assert.equal(frame.loop, true);
    assert.equal(frame.shuffle, true);
    player.setVolume(0.25);
    player.seek(33);
    player.pause();
    assert.equal(frame.volume, 25);
    assert.equal(frame.seek, 33);
    assert.equal(frame.paused, true);
    player.dispose();
    assert.equal(frame.destroyed, true);
});

test('local playback releases the old object URL on navigation, queue replacement and disposal', async () => {
    const revoked = [];
    const { player, audio } = setup({ objectUrls: { createObjectURL: file => 'blob:' + file.name,
        revokeObjectURL: url => revoked.push(url) } });
    const tracks = localTracks([{ type: 'audio/flac', name: 'a.flac' }, { type: '', name: 'b.mp3' }, { type: 'text/html', name: 'bad.mp3' }]);
    assert.equal(tracks.length, 2);
    player.setQueue(tracks);
    await player.playAt(0);
    player.seek(40);
    player.setVolume(.4);
    assert.equal(audio.currentTime, 40);
    assert.equal(audio.volume, .4);
    assert.equal(audio.src, 'blob:a.flac');
    await player.next();
    assert.equal(audio.src, 'blob:b.mp3');
    await player.previous();
    player.setQueue(tracks);
    await player.playAt(1);
    player.dispose();
    player.dispose();
    assert.deepEqual(revoked, ['blob:a.flac', 'blob:b.mp3', 'blob:a.flac', 'blob:b.mp3']);
    assert.equal(audio.src, '');
});

test('parseYouTubePlaylist accepts playlist URLs/IDs and rejects unsafe schemes or single videos', () => {
    assert.deepEqual(parseYouTubePlaylist('https://www.youtube.com/playlist?list=' + list), {
        videoId: null, playlistId: list, url: 'https://www.youtube.com/playlist?list=' + list,
    });
    assert.deepEqual(parseYouTubePlaylist('https://music.youtube.com/watch?v=' + video + '&list=' + list), {
        videoId: video, playlistId: list, url: 'https://www.youtube.com/watch?v=' + video + '&list=' + list,
    });
    assert.deepEqual(parseYouTubePlaylist('https://youtu.be/' + video + '?list=OLAK5uy_abcDEF12345'), {
        videoId: video, playlistId: 'OLAK5uy_abcDEF12345', url: 'https://www.youtube.com/watch?v=' + video + '&list=OLAK5uy_abcDEF12345',
    });
    assert.equal(parseYouTubePlaylist('PL0123456789abcdef').playlistId, 'PL0123456789abcdef');
    for (const bad of ['javascript:alert(1)', 'data:text/html,hi', 'file:///playlist', 'https://www.youtube.com/watch?v=' + video, video]) {
        assert.throws(() => parseYouTubePlaylist(bad));
    }
});

test('playlist next() and previous() step through YouTube playlist items cleanly', async () => {
    const { player, frames } = setup({ origin: 'http://127.0.0.1:8010' });
    class PlaylistPlayer extends frames.constructor {}
    const { player: plPlayer, frames: plFrames } = (() => {
        const audio = new Audio();
        const created = [];
        class Player {
            constructor(element, config) {
                this.config = config;
                this.calls = [];
                created.push(this);
            }
            playVideo() { this.calls.push('playVideo'); }
            pauseVideo() { this.calls.push('pauseVideo'); }
            setVolume() {}
            seekTo() {}
            setLoop() {}
            setShuffle() {}
            loadPlaylist(arg) { this.loadedPlaylist = arg; }
            nextVideo() { this.calls.push('nextVideo'); }
            previousVideo() { this.calls.push('previousVideo'); }
            destroy() { this.destroyed = true; }
        }
        return {
            player: createPlayer({ audio, mount: () => ({ remove() {} }), getYouTube: async () => ({ Player }) }),
            frames: created,
        };
    })();
    plPlayer.setQueue([{ kind: 'youtube', url: 'https://www.youtube.com/playlist?list=' + list, title: 'Mix' }]);
    await plPlayer.playAt(0);
    assert.equal(plPlayer.snapshot().isPlaylist, true);
    const frame = plFrames[0];
    frame.config.events.onReady({ target: frame });
    assert.deepEqual(frame.loadedPlaylist, { list, listType: 'playlist' });
    plPlayer.next();
    plPlayer.previous();
    assert.ok(frame.calls.includes('nextVideo'));
    assert.ok(frame.calls.includes('previousVideo'));
    plPlayer.dispose();
    player.dispose();
});

test('mountMusicPlayer registers #lpe_rail, floating FAB/popover, and imports YouTube playlists safely', async () => {
    const { mountMusicPlayer } = await import('../index.js');
    class FakeEl extends EventTarget {
        constructor(tag) {
            super();
            this.tagName = tag.toUpperCase();
            this.children = [];
            this.attributes = new Map();
            this.dataset = {};
            this.style = {};
            this.hidden = false;
            this.disabled = false;
            this.value = '';
            this.textContent = '';
            this.id = '';
            this.className = '';
            this.classList = {
                _set: new Set(),
                add: (...c) => c.forEach(x => this.classList._set.add(x)),
                remove: (...c) => c.forEach(x => this.classList._set.delete(x)),
                toggle: (c, force) => {
                    const has = force === undefined ? !this.classList._set.has(c) : Boolean(force);
                    if (has) this.classList._set.add(c); else this.classList._set.delete(c);
                    return has;
                },
                contains: c => this.classList._set.has(c),
            };
        }
        set href(v) { this.setAttribute('href', v); }
        get href() { return this.getAttribute('href') ?? ''; }
        setAttribute(k, v) {
            this.attributes.set(k, String(v));
            if (k.startsWith('data-')) this.dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(v);
            if (k === 'id') this.id = String(v);
        }
        getAttribute(k) { return this.attributes.get(k) ?? null; }
        removeAttribute(k) { this.attributes.delete(k); }
        append(...nodes) { for (const n of nodes) { if (n) { n.parentNode = this; this.children.push(n); } } }
        replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
        remove() {
            if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(c => c !== this);
        }
        querySelectorAll(sel) {
            const out = [];
            const walk = node => {
                for (const c of node.children || []) {
                    if (matches(c, sel)) out.push(c);
                    walk(c);
                }
            };
            walk(this);
            return out;
        }
        querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
        set innerHTML(markup) {
            this.children = [];
            // Minimal parser sufficient for finding [data-field], [data-action], audio, form, elements
            const addFake = (tag, attrs = {}) => {
                const el = new FakeEl(tag);
                for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
                this.append(el);
                return el;
            };
            for (const m of String(markup).matchAll(/data-(field|action)="([^"]+)"/g)) {
                const tag = m[1] === 'action' ? 'button' : (m[2] === 'youtube' ? 'a' : (m[2] === 'lists' ? 'select' : (m[2] === 'tracks' || m[2] === 'local' ? 'ol' : 'input')));
                addFake(tag, { [`data-${m[1]}`]: m[2] });
            }
            const audioEl = addFake('audio');
            audioEl.pause = () => {};
            audioEl.load = () => {};
            const f = addFake('form');
            f.reset = () => {};
            f.elements = { url: { focus() {} }, namedItem: () => ({ value: '' }) };
            const sub = new FakeEl('button');
            sub.setAttribute('type', 'submit');
            f.append(sub);
        }
        get innerHTML() { return ''; }
    }
    function matches(el, sel) {
        if (/^[a-z]+$/i.test(sel)) return el.tagName.toLowerCase() === sel.toLowerCase();
        if (sel === '[type="submit"]') return el.getAttribute('type') === 'submit';
        const attr = sel.match(/^\[([^=\]]+)="([^"]*)"\]$/);
        if (attr) return el.getAttribute(attr[1]) === attr[2];
        return false;
    }
    const body = new FakeEl('body');
    const doc = Object.assign(new EventTarget(), {
        body,
        activeElement: null,
        scripts: [],
        head: new FakeEl('head'),
        createElement: tag => new FakeEl(tag),
    });
    const storage = new Map();
    const railActions = new Map();
    const win = Object.assign(new EventTarget(), {
        location: { origin: 'http://127.0.0.1:8010' },
        localStorage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)) },
        URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
        setInterval: () => 1, clearInterval() {},
        setTimeout, clearTimeout,
        confirm: () => true,
        YT: { Player: class { constructor(_, c) { this.c = c; queueMicrotask(() => c?.events?.onReady?.({ target: this })); } setVolume() {} setLoop() {} setShuffle() {} loadPlaylist() {} playVideo() {} destroy() {} } },
        __lpeApi: {
            registerRailAction: spec => railActions.set(spec.id, spec),
            unregisterRailAction: id => railActions.delete(id),
            syncRailExtensions() {},
            getState: () => ({ world: { ct: 1 } }),
        },
    });
    const api = mountMusicPlayer({ win, doc, host: body });
    assert.ok(railActions.has('music-player'));
    assert.equal(api.isOpen(), false);
    const fab = body.children.find(n => n.id === 'lpe_music_fab');
    assert.ok(fab);
    fab.dispatchEvent(new Event('click'));
    assert.equal(api.isOpen(), true);

    const impRes = await api.importYouTubePlaylist('https://www.youtube.com/playlist?list=' + list);
    assert.equal(impRes.ok, true);
    assert.equal(impRes.url, 'https://www.youtube.com/playlist?list=' + list);

    const popover = body.children.find(n => n.id === 'lpe_music_popover');
    const ytLink = popover.querySelector('[data-field="youtube"]');
    assert.equal(ytLink.hidden, false);
    assert.equal(ytLink.getAttribute('href'), 'https://www.youtube.com/playlist?list=' + list);

    await assert.rejects(() => api.importYouTubePlaylist('javascript:alert(1)'));
    api.dispose();
    assert.equal(railActions.has('music-player'), false);
    assert.equal(win.__lpeMusicPlayerApi, undefined);
});

test('music popover integrates shared panel mutual exclusion and header pointer dragging', async () => {
    const { mountMusicPlayer } = await import('../index.js');
    class FakeEl extends EventTarget {
        constructor(tag) {
            super();
            this.tagName = tag.toUpperCase();
            this.children = [];
            this.attrs = {};
            this.style = {};
            this.hidden = false;
            this.classList = {
                set: new Set(),
                add: c => this.classList.set.add(c),
                remove: c => this.classList.set.delete(c),
                toggle: (c, f) => (f ? this.classList.set.add(c) : this.classList.set.delete(c)),
                contains: c => this.classList.set.has(c),
            };
        }
        setAttribute(k, v) { this.attrs[k] = String(v); }
        getAttribute(k) { return this.attrs[k]; }
        removeAttribute(k) { delete this.attrs[k]; }
        append(...nodes) { this.children.push(...nodes); }
        replaceChildren(...nodes) { this.children = nodes; }
        remove() { this.removed = true; }
        getBoundingClientRect() { return { left: 100, top: 80, width: 420, height: 360 }; }
        querySelector(sel) {
            const attrMatch = sel.match(/^\[([^=\]]+)="([^"]*)"\]$/);
            for (const c of this.children) {
                if (attrMatch && c.getAttribute?.(attrMatch[1]) === attrMatch[2]) return c;
                if (sel === 'audio' && c.tagName === 'AUDIO') return c;
                if (sel === 'form' && c.tagName === 'FORM') return c;
                const found = c.querySelector?.(sel);
                if (found) return found;
            }
            return null;
        }
        querySelectorAll() { return []; }
        set innerHTML(_v) {
            const bar = new FakeEl('div');
            bar.setAttribute('data-role', 'popover-bar');
            this.children.push(bar);
            const f = new FakeEl('form');
            f.reset = () => {};
            f.elements = { url: { focus() {} }, namedItem: () => ({ value: '' }) };
            const sub = new FakeEl('button');
            sub.setAttribute('type', 'submit');
            f.append(sub);
            this.children.push(f);
            const a = new FakeEl('audio');
            a.pause = () => {};
            a.load = () => {};
            this.children.push(a);
            for (const field of ['close-popover', 'editor', 'feedback', 'now', 'notice', 'youtube', 'embed', 'play', 'prev', 'next', 'seek', 'time', 'volume', 'lists', 'name', 'tracks', 'local', 'repeat', 'shuffle', 'rename', 'delete', 'yt-playlist-url', 'import', 'import-yt-playlist', 'create', 'reset', 'export', 'files']) {
                const tag = field === 'youtube' ? 'a' : (field === 'lists' ? 'select' : 'input');
                const el = new FakeEl(tag);
                el.setAttribute('data-field', field);
                el.setAttribute('data-action', field);
                this.children.push(el);
            }
        }
    }
    const body = new FakeEl('body');
    const doc = Object.assign(new EventTarget(), { body, activeElement: null, createElement: t => new FakeEl(t) });
    const panels = new Map();
    const calls = [];
    const win = Object.assign(new EventTarget(), {
        innerWidth: 1280,
        innerHeight: 720,
        location: { origin: 'http://127.0.0.1:8010' },
        localStorage: { getItem: () => null, setItem() {} },
        URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
        setInterval: () => 1, clearInterval() {}, setTimeout, clearTimeout,
        __lpeApi: {
            registerPanel: spec => { panels.set(spec.id, spec); return true; },
            unregisterPanel: id => panels.delete(id),
            notifyPanelOpened: id => calls.push(['notify', id]),
            bringPanelToFront: id => calls.push(['front', id]),
            registerRailAction() {}, unregisterRailAction() {}, syncRailExtensions() {},
        },
    });
    const api = mountMusicPlayer({ win, doc, host: body });
    assert.ok(panels.has('music-player'));

    api.open();
    assert.equal(api.isOpen(), true);
    assert.ok(calls.some(([k, v]) => k === 'notify' && v === 'music-player'));

    // Header drag >= 5px updates clamped coordinates; dblclick resets
    const popover = body.children.find(c => c.id === 'lpe_music_popover');
    const bar = popover.querySelector('[data-role="popover-bar"]');
    bar.dispatchEvent(Object.assign(new Event('pointerdown'), { button: 0, pointerId: 1, clientX: 150, clientY: 100 }));
    bar.dispatchEvent(Object.assign(new Event('pointermove'), { pointerId: 1, clientX: 240, clientY: 160 }));
    assert.equal(popover.style.left, '190px');
    assert.equal(popover.style.top, '140px');
    assert.equal(popover.style.right, 'auto');
    bar.dispatchEvent(Object.assign(new Event('pointerup'), { pointerId: 1 }));
    bar.dispatchEvent(new Event('dblclick'));
    assert.equal(popover.style.left, '');
    assert.equal(popover.style.top, '');

    // Mutual exclusion closes popover when another panel opens
    win.dispatchEvent(new CustomEvent('lpe:panel-open', { detail: { id: 'rpg' } }));
    assert.equal(api.isOpen(), false);

    api.dispose();
    assert.equal(panels.has('music-player'), false);
});
