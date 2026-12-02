const apiUrl = 'https://www.youtube.com/iframe_api';
const requests = new WeakMap();

export function loadYouTube(win, doc, timeout = 12000) {
    if (win.YT?.Player) return Promise.resolve(win.YT);
    if (requests.has(win)) return requests.get(win);
    const pending = new Promise((resolve, reject) => {
        const existing = Array.from(doc.scripts).find(node => node.src === apiUrl);
        const script = existing || doc.createElement('script');
        const poll = setInterval(() => {
            if (win.YT?.Player) finish();
        }, 50);
        const timer = setTimeout(() => finish(new Error('YouTube player API timed out.')), timeout);
        const fail = () => finish(new Error('YouTube player API could not load.'));
        function finish(error) {
            clearInterval(poll);
            clearTimeout(timer);
            script.removeEventListener('error', fail);
            if (error) {
                if (!existing) script.remove();
                reject(error);
            } else resolve(win.YT);
        }
        script.addEventListener('error', fail);
        if (!existing) {
            script.src = apiUrl;
            script.async = true;
            doc.head.append(script);
        }
    });
    requests.set(win, pending);
    pending.catch(() => requests.delete(win));
    return pending;
}

export function youtubeError(code) {
    if (code === 101 || code === 150) return 'The uploader has disabled embedding for this video.';
    if (code === 100) return 'This video is unavailable or private.';
    if (code === 153) return 'YouTube could not identify this embed.';
    return 'YouTube playback is unavailable' + (Number.isInteger(code) ? ' (error ' + code + ').' : '.');
}
