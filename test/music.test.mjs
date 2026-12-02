import test from 'node:test';
import assert from 'node:assert/strict';
import { parseYouTube, httpUrl, normalizeTrack } from '../src/media.js';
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
