const videoPattern = /^[A-Za-z0-9_-]{11}$/;
const listPattern = /^[A-Za-z0-9_-]{12,100}$/;
const youtubeHosts = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com',
    'youtube-nocookie.com', 'www.youtube-nocookie.com', 'youtu.be']);

export function httpUrl(value) {
    const input = typeof value === 'string' ? value.trim() : '';
    if (!/^https?:\/\/[^/?#]/i.test(input) || /[\s\\\u0000-\u001f\u007f]/.test(input) || input.length > 2048) {
        throw new Error('Enter a valid HTTP or HTTPS URL.');
    }
    const url = new URL(input);
    if (url.username || url.password) throw new Error('Media URLs cannot contain credentials.');
    return url;
}

export function parseYouTube(value) {
    const input = typeof value === 'string' ? value.trim() : '';
    let videoId, playlistId;
    if (videoPattern.test(input)) videoId = input;
    else if (listPattern.test(input)) playlistId = input;
    else {
        const url = httpUrl(input);
        if (!youtubeHosts.has(url.hostname.toLowerCase()) || url.port) throw new Error('Enter a YouTube link or ID.');
        const parts = url.pathname.split('/').filter(Boolean);
        if (url.hostname === 'youtu.be' && parts.length === 1) videoId = parts[0];
        else if (url.pathname === '/watch') videoId = url.searchParams.get('v');
        else if (['embed', 'shorts'].includes(parts[0]) && parts.length === 2 && parts[1] !== 'videoseries') videoId = parts[1];
        else if (url.pathname !== '/playlist' && url.pathname !== '/embed/videoseries') throw new Error('Unsupported YouTube link.');
        playlistId = url.searchParams.get('list');
    }
    if ((videoId != null && !videoPattern.test(videoId)) || (playlistId != null && !listPattern.test(playlistId)) ||
        (!videoId && !playlistId)) throw new Error('Invalid YouTube video or playlist ID.');
    const url = new URL(videoId ? 'https://www.youtube.com/watch' : 'https://www.youtube.com/playlist');
    if (videoId) url.searchParams.set('v', videoId);
    if (playlistId) url.searchParams.set('list', playlistId);
    return { videoId: videoId || null, playlistId: playlistId || null, url: url.href };
}

export function parseYouTubePlaylist(value) {
    const parsed = parseYouTube(value);
    if (!parsed.playlistId) {
        throw new Error('Enter a YouTube playlist URL or playlist ID.');
    }
    return parsed;
}

export function normalizeTrack(input) {
    if (!input || !['youtube', 'audio'].includes(input.kind)) throw new Error('Choose YouTube or direct audio.');
    const url = input.kind === 'youtube' ? parseYouTube(input.url).url : httpUrl(input.url).href;
    const start = Number(input.startSeconds ?? 0);
    if (!Number.isFinite(start) || start < 0 || start > 86400) throw new Error('Start time must be 0–86400 seconds.');
    const field = (name, limit) => typeof input[name] === 'string' ? input[name].trim().slice(0, limit) : '';
    return { kind: input.kind, url, title: field('title', 160), mood: field('mood', 80),
        notes: field('notes', 1000), startSeconds: start };
}
