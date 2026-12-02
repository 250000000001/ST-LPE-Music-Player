import { httpUrl, parseYouTube } from './media.js';
import { youtubeError } from './youtube.js';

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

export function createPlayer({ audio, mount, getYouTube, objectUrls = URL, origin, random = Math.random,
    onChange = () => {}, readyTimeout = 12000 }) {
    let queue = [], index = -1, volume = 0.7, repeat = false, shuffle = false, disposed = false;
    let epoch = 0, yt, surface, blob, detachAudio, timer, activePlaylistId = null;
    let phase = 'idle', notice = '', link = null, wantsPlayback = false;
    const current = () => queue[index];
    const snapshot = () => ({ track: current(), index, length: queue.length, phase, notice, link,
        isPlaylist: Boolean(activePlaylistId),
        volume, repeat, shuffle, elapsed: yt?.getCurrentTime?.() ?? (current()?.kind === 'youtube' ? 0 : audio.currentTime),
        duration: yt?.getDuration?.() ?? (current()?.kind === 'youtube' ? 0 : audio.duration) });
    const emit = () => { if (!disposed) onChange(snapshot()); };
    const state = (next, message = '') => { phase = next; notice = message; emit(); };
    function release() {
        epoch++;
        clearTimeout(timer);
        detachAudio?.();
        detachAudio = undefined;
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
        yt?.destroy?.();
        yt = undefined;
        activePlaylistId = null;
        surface?.remove();
        surface = undefined;
        if (blob) objectUrls.revokeObjectURL(blob);
        blob = undefined;
        link = null;
    }
    function ended() {
        if (repeat) {
            seek(current()?.startSeconds ?? 0);
            resume();
        } else if (queue.length > 1 && (shuffle || index + 1 < queue.length)) {
            step(1);
        } else state('ended');
    }
    function startAudio(track, request) {
        const listen = (event, fn) => {
            const guarded = () => { if (request === epoch) fn(); };
            audio.addEventListener(event, guarded);
            return () => audio.removeEventListener(event, guarded);
        };
        const listeners = [
            listen('playing', () => state('playing')),
            listen('pause', () => { if (phase === 'playing') state('paused'); }),
            listen('ended', ended),
            listen('error', () => state('error', 'This audio source could not be played.')),
            listen('loadedmetadata', () => { if (track.startSeconds) seek(track.startSeconds); emit(); }),
        ];
        detachAudio = () => listeners.forEach(off => off());
        if (track.file) blob = objectUrls.createObjectURL(track.file);
        audio.src = blob ?? httpUrl(track.url).href;
        audio.volume = volume;
        return resume();
    }
    async function startYouTube(track, request) {
        const parsed = parseYouTube(track.url);
        activePlaylistId = parsed.playlistId;
        link = parsed.url;
        emit();
        const YT = await getYouTube();
        if (request !== epoch) return;
        surface = mount();
        const fail = message => {
            if (request !== epoch) return;
            release();
            link = parsed.url;
            state('error', message);
        };
        timer = setTimeout(() => fail('The YouTube embed did not respond.'), readyTimeout);
        yt = new YT.Player(surface.firstElementChild ?? surface, {
            videoId: parsed.videoId ?? undefined,
            playerVars: { playsinline: 1, origin,
                ...(parsed.playlistId ? { listType: 'playlist', list: parsed.playlistId } : {}),
                ...(track.startSeconds ? { start: track.startSeconds } : {}) },
            events: {
                onReady: ({ target }) => {
                    if (request !== epoch) return;
                    clearTimeout(timer);
                    target.setVolume?.(Math.round(volume * 100));
                    if (parsed.playlistId) {
                        target.setLoop?.(repeat);
                        target.setShuffle?.(shuffle);
                        if (!parsed.videoId) {
                            if (wantsPlayback && typeof target.loadPlaylist === 'function') {
                                target.loadPlaylist({ list: parsed.playlistId, listType: 'playlist' });
                            } else if (!wantsPlayback && typeof target.cuePlaylist === 'function') {
                                target.cuePlaylist({ list: parsed.playlistId, listType: 'playlist' });
                            }
                        }
                    }
                    if (wantsPlayback) target.playVideo?.();
                    if (phase === 'loading') state('paused');
                },
                onAutoplayBlocked: () => {
                    if (request === epoch) state('paused', 'Use Play or the YouTube player controls to start.');
                },
                onError: ({ data }) => fail(youtubeError(data)),
                onStateChange: ({ data, target }) => {
                    if (request !== epoch) return;
                    if (data === 1) state('playing');
                    if (data === 2) state('paused');
                    if (data === 0) {
                        const count = target.getPlaylist?.()?.length ?? 0;
                        if (parsed.playlistId && count && (repeat || target.getPlaylistIndex() < count - 1)) return;
                        ended();
                    }
                },
            },
        });
    }
    async function playAt(next) {
        if (disposed || !queue[next]) return false;
        release();
        index = next;
        wantsPlayback = true;
        const request = epoch;
        state('loading');
        const track = current();
        try {
            if (track.kind === 'youtube') await startYouTube(track, request);
            else await startAudio(track, request);
            return request === epoch;
        } catch {
            if (request === epoch) {
                const fallback = link;
                release();
                link = fallback;
                state('error', track.kind === 'youtube' ? 'The YouTube embed could not load.' : 'This audio source could not load.');
            }
            return false;
        }
    }
    async function resume() {
        if (disposed || !current()) return false;
        if (phase === 'error') return playAt(index);
        wantsPlayback = true;
        if (yt) { yt.playVideo?.(); return true; }
        if (current().kind === 'youtube') return false;
        const request = epoch;
        try {
            await audio.play();
            return request === epoch;
        } catch {
            if (request === epoch && phase !== 'error') state('paused', 'Press Play to start audio.');
            return false;
        }
    }
    function seek(value) {
        const time = Number(value);
        if (!current() || !Number.isFinite(time)) return;
        const duration = snapshot().duration;
        const position = clamp(time, 0, Number.isFinite(duration) && duration > 0 ? duration : Number.MAX_SAFE_INTEGER);
        if (yt) yt.seekTo?.(position, true);
        else if (current().kind !== 'youtube') audio.currentTime = position;
        emit();
    }
    function step(direction) {
        if (!queue.length || disposed) return;
        if (yt && activePlaylistId) {
            const items = yt.getPlaylist?.();
            const plIdx = yt.getPlaylistIndex?.();
            const hasInternalNext = !Array.isArray(items) || !Number.isInteger(plIdx)
                || (direction > 0 ? plIdx < items.length - 1 : plIdx > 0);
            if (queue.length === 1 || hasInternalNext) {
                if (direction > 0 && typeof yt.nextVideo === 'function') {
                    yt.nextVideo();
                    return true;
                }
                if (direction < 0 && typeof yt.previousVideo === 'function') {
                    yt.previousVideo();
                    return true;
                }
            }
        }
        const next = shuffle && direction > 0 && queue.length > 1
            ? (index + 1 + Math.floor(random() * (queue.length - 1))) % queue.length
            : index < 0 ? (direction < 0 ? queue.length - 1 : 0) : (index + direction + queue.length) % queue.length;
        return playAt(next);
    }
    return {
        snapshot,
        setQueue(tracks) {
            if (disposed) return;
            release();
            queue = [...tracks];
            index = -1;
            state('idle');
        },
        playAt, resume, seek,
        pause() {
            wantsPlayback = false;
            if (yt) yt.pauseVideo?.();
            else audio.pause();
        },
        next: () => step(1), previous: () => step(-1),
        setVolume(value) {
            const level = Number(value);
            if (!Number.isFinite(level)) return;
            volume = clamp(level, 0, 1);
            audio.volume = volume;
            yt?.setVolume?.(Math.round(volume * 100));
            emit();
        },
        setRepeat(value) { repeat = Boolean(value); yt?.setLoop?.(repeat); emit(); },
        setShuffle(value) { shuffle = Boolean(value); yt?.setShuffle?.(shuffle); emit(); },
        dispose() { if (!disposed) { disposed = true; release(); queue = []; index = -1; } },
    };
}

export function localTracks(files) {
    return Array.from(files).filter(file => file.type?.startsWith('audio/') ||
        (!file.type && /\.(mp3|wav|ogg|oga|opus|flac|m4a|aac|webm|aiff?)$/i.test(file.name)))
        .map(file => ({ kind: 'local', file, title: file.name, startSeconds: 0 }));
}
