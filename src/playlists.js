import { normalizeTrack } from './media.js';

const maxLists = 100;
const maxTracks = 300;
const maxImport = 2_000_000;
const nameOf = value => {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > 100) {
        throw new Error('Playlist names must have 1–100 characters.');
    }
    return value.trim();
};

export function createPlaylists({ initial, save = () => {}, id = () => globalThis.crypto.randomUUID() } = {}) {
    let data = { version: 1, activeId: null, playlists: [] };
    function validated(input, freshIds) {
        if (input?.version !== 1 || !Array.isArray(input.playlists) || input.playlists.length > maxLists) {
            throw new Error('Expected a version 1 music playlist file.');
        }
        const ids = new Set();
        let activeId = null;
        const playlists = input.playlists.map(list => {
            if (!list || typeof list.id !== 'string' || !list.id || list.id.length > 128 || ids.has(list.id) ||
                !Array.isArray(list.tracks) || list.tracks.length > maxTracks) throw new Error('Invalid playlist in file.');
            ids.add(list.id);
            const nextId = freshIds ? id() : list.id;
            if (list.id === input.activeId) activeId = nextId;
            return { id: nextId, name: nameOf(list.name), tracks: list.tracks.map(normalizeTrack) };
        });
        return { version: 1, playlists, activeId: activeId ?? playlists[0]?.id ?? null };
    }
    if (initial != null) data = validated(initial, false);
    function change(update) {
        const next = structuredClone(data);
        const result = update(next);
        const json = JSON.stringify(next);
        if (new TextEncoder().encode(json).length > maxImport) throw new Error('Playlist library is too large.');
        save(structuredClone(next));
        data = next;
        return result;
    }
    function list(next, key = next.activeId) {
        const item = next.playlists.find(item => item.id === key);
        if (!item) throw new Error('Select a playlist first.');
        return item;
    }
    function inRange(tracks, index) {
        if (!Number.isInteger(index) || index < 0 || index >= tracks.length) throw new Error('Track does not exist.');
    }
    return {
        snapshot: () => structuredClone(data),
        create: name => change(next => {
            if (next.playlists.length >= maxLists) throw new Error('Playlist limit reached.');
            const key = id();
            next.playlists.push({ id: key, name: nameOf(name), tracks: [] });
            next.activeId = key;
            return key;
        }),
        select: key => change(next => { next.activeId = list(next, key).id; }),
        rename: name => change(next => { list(next).name = nameOf(name); }),
        remove: () => change(next => {
            const index = next.playlists.indexOf(list(next));
            next.playlists.splice(index, 1);
            next.activeId = next.playlists[Math.min(index, next.playlists.length - 1)]?.id ?? null;
        }),
        putTrack: (input, index) => change(next => {
            const { tracks } = list(next);
            const track = normalizeTrack(input);
            if (index === undefined) {
                if (tracks.length >= maxTracks) throw new Error('Track limit reached.');
                tracks.push(track);
            } else {
                inRange(tracks, index);
                tracks[index] = track;
            }
        }),
        removeTrack: index => change(next => {
            const { tracks } = list(next);
            inRange(tracks, index);
            tracks.splice(index, 1);
        }),
        moveTrack: (from, to) => change(next => {
            const { tracks } = list(next);
            inRange(tracks, from);
            inRange(tracks, to);
            tracks.splice(to, 0, tracks.splice(from, 1)[0]);
        }),
        exportJson: () => JSON.stringify(data),
        importJson: text => change(next => {
            if (typeof text !== 'string' || text.length > maxImport) throw new Error('Playlist file is too large.');
            const incoming = validated(JSON.parse(text), true);
            if (!incoming.playlists.length) throw new Error('No playlists to import.');
            if (next.playlists.length + incoming.playlists.length > maxLists) throw new Error('Playlist limit reached.');
            next.playlists.push(...incoming.playlists);
            next.activeId = incoming.activeId;
        }),
    };
}
