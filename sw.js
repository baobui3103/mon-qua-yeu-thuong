/* =====================================================================
   Service worker cho "Món quà yêu thương"
   - Lưu sẵn trò chơi, ảnh, nhạc, phông chữ vào máy -> mạng yếu / mất mạng vẫn chơi được.
   - Mỗi khi sửa file (đổi ảnh, đổi nhạc, sửa HTML...) hãy ĐỔI SỐ VERSION bên dưới
     rồi tải lại lên hosting, máy các em sẽ tự cập nhật ở lần mở sau.
   ===================================================================== */
const VERSION = 'v1';                       // <-- đổi thành 'v2', 'v3'... khi có thay đổi
const CACHE = 'mqyt-' + VERSION;
const FONT_CACHE = 'mqyt-fonts';

// Bắt buộc phải tải được thì mới cài (file nhỏ)
const CORE = ['./', 'index.html', 'manifest.json', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png'];
// Ảnh + nhạc: cố gắng tải, thiếu cũng không sao (sẽ tự thử lại khi có mạng).
// Giữ khớp với GIFT_IMGS, START_IMG, BACKGROUND_MUSIC_SRC trong index.html.
const MEDIA = ['mon-qua1.png', 'mon-qua2.png', 'mon-qua3.png', 'mon-qua4.png', 'mon-qua5.png', 'mon-qua6.png', 'anh-bat-dau.jpg', 'background-music.mp3'];
// Phải giống HỆT đường dẫn phông chữ trong index.html
const FONT_CSS = 'https://fonts.googleapis.com/css2?family=Nunito:wght@700;800;900&display=swap';

const INDEX_URL = new URL('index.html', self.registration.scope).href;

// ---------- Cài đặt ----------
self.addEventListener('install', event => {
    event.waitUntil((async () => {
        const cache = await caches.open(CACHE);
        await Promise.all(CORE.map(u => addFresh(cache, u)));              // thiếu file cốt lõi -> cài lại lần sau
        await Promise.allSettled(MEDIA.map(u => addFresh(cache, u)));      // ảnh/nhạc: thiếu thì bỏ qua
        await self.skipWaiting();
    })());
});

self.addEventListener('activate', event => {
    event.waitUntil((async () => {
        const keys = await caches.keys();
        await Promise.all(keys.filter(k => k.startsWith('mqyt-') && k !== CACHE && k !== FONT_CACHE).map(k => caches.delete(k)));
        await self.clients.claim();
    })());
});

// Trang gửi 'warm' mỗi lần mở / khi có mạng lại: tải bù những file còn thiếu
self.addEventListener('message', event => {
    if (event.data === 'warm') event.waitUntil(warm());
});

async function addFresh(cache, url) {
    const res = await fetch(new Request(url, { cache: 'reload' }));       // bỏ qua cache HTTP của trình duyệt
    if (!res.ok || res.redirected) throw new Error('Không tải được ' + url);
    await cache.put(url, res);
}

async function warm() {
    const cache = await caches.open(CACHE);
    await Promise.allSettled([...CORE, ...MEDIA].map(async u => { if (!(await cache.match(u))) await addFresh(cache, u); }));
    await warmFonts();
}

// Tải sẵn phông Nunito (chỉ bộ ký tự tiếng Việt + Latin) để không phụ thuộc Google khi offline
async function warmFonts() {
    try {
        const fc = await caches.open(FONT_CACHE);
        let cssRes = await fc.match(FONT_CSS, { ignoreVary: true });
        if (!cssRes) {
            cssRes = await fetch(FONT_CSS, { mode: 'cors' });
            if (!cssRes.ok) return;
            await fc.put(FONT_CSS, cssRes.clone());
        }
        const css = await cssRes.text();
        const urls = new Set();
        css.split('/*').forEach(block => {                                // mỗi khối bắt đầu bằng "/* vietnamese */"
            const m = block.match(/^\s*([\w-]+)\s*\*\//);
            if (!m || !/^(vietnamese|latin|latin-ext)$/.test(m[1])) return;
            (block.match(/url\((https:[^)]+)\)/g) || []).forEach(x => urls.add(x.slice(4, -1)));
        });
        await Promise.allSettled([...urls].map(async u => {
            if (await fc.match(u, { ignoreVary: true })) return;
            const r = await fetch(u, { mode: 'cors' });
            if (r.ok) await fc.put(u, r);
        }));
    } catch (e) { /* offline: lần sau thử lại */ }
}

// ---------- Xử lý yêu cầu ----------
self.addEventListener('fetch', event => {
    const req = event.request;
    if (req.method !== 'GET') return;                                      // POST gửi kết quả lên Google: để nguyên
    const url = new URL(req.url);

    if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
        event.respondWith(fontStrategy(event, url.hostname === 'fonts.gstatic.com'));
        return;
    }
    if (url.origin !== self.location.origin) return;                       // script.google.com, v.v.: không can thiệp

    if (req.mode === 'navigate') { event.respondWith(navigate(event)); return; }
    if (req.headers.has('range')) { event.respondWith(rangeResponse(event)); return; }   // Safari đòi từng đoạn nhạc
    event.respondWith(cacheFirst(event));
});

// Trang chính: mở ngay từ máy, đồng thời âm thầm kiểm tra bản mới
async function navigate(event) {
    const req = event.request;
    const cache = await caches.open(CACHE);
    const u = new URL(req.url); u.search = ''; u.hash = '';
    const key = u.href;
    const cached = (await cache.match(req, { ignoreSearch: true })) || (await cache.match(INDEX_URL));

    const refresh = fetch(key, { cache: 'no-cache' }).then(async res => {
        if (res.ok && !res.redirected) await cache.put(key, res.clone());
        return res;
    });
    if (cached) { event.waitUntil(refresh.catch(() => {})); return cached; }
    try { return await refresh; }
    catch (e) {
        return new Response('<meta charset="utf-8"><meta name="viewport" content="width=device-width"><body style="font:20px sans-serif;padding:24px">Chưa có dữ liệu offline. Hãy mở trò chơi một lần khi có mạng.</body>',
            { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    }
}

// Ảnh, nhạc, icon...: có trong máy thì dùng luôn, chưa có thì tải rồi lưu lại
async function cacheFirst(event) {
    const req = event.request;
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req);
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok && res.status === 200) event.waitUntil(cache.put(req, res.clone()));
    return res;
}

// Safari/iOS phát nhạc bằng yêu cầu "Range": phải trả về đúng đoạn (206) thì mới phát được từ cache
async function rangeResponse(event) {
    const req = event.request;
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req.url);
    if (!hit) {
        event.waitUntil(cache.add(req.url).catch(() => {}));               // lần đầu: phát từ mạng, đồng thời lưu lại cả file
        return fetch(req);
    }
    const blob = await hit.blob();
    const size = blob.size;
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('range') || '');
    if (!m || (m[1] === '' && m[2] === '')) return hit;
    let start, end;
    if (m[1] === '') { start = Math.max(0, size - Number(m[2])); end = size - 1; }   // "bytes=-500": 500 byte cuối
    else { start = Number(m[1]); end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1); }
    if (start >= size || start > end) {
        return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } });
    }
    return new Response(blob.slice(start, end + 1), {
        status: 206, statusText: 'Partial Content',
        headers: {
            'Content-Type': hit.headers.get('Content-Type') || 'audio/mpeg',
            'Content-Range': `bytes ${start}-${end}/${size}`,
            'Content-Length': String(end - start + 1),
            'Accept-Ranges': 'bytes'
        }
    });
}

// Phông chữ Google: file phông (gstatic) dùng cache trước; file CSS thì dùng bản cũ ngay và cập nhật ngầm
async function fontStrategy(event, immutable) {
    const req = event.request;
    const fc = await caches.open(FONT_CACHE);
    const hit = await fc.match(req, { ignoreVary: true });
    if (hit && immutable) return hit;
    const net = fetch(req).then(res => {
        if (res.ok) event.waitUntil(fc.put(req, res.clone()));
        return res;
    });
    if (hit) { event.waitUntil(net.catch(() => {})); return hit; }
    return net;                                                            // offline + chưa có: trình duyệt dùng phông dự phòng
}
