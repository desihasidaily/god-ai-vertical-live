// Vertical Live encoder 9:16 (720x1280) with voice shoutouts.
// - Schedule: 18:00-24:00 IST daily (Asia/Kolkata). Outside window it waits.
// - Events: POST /event {type:subscribe|gift|superchat|member|chat, name, amount}
//   header x-event-secret if EVENT_SECRET set. Test events only if ALLOW_TEST_EVENTS=1.
// - YouTube chat poller (optional): YT_API_KEY + YT_LIVE_CHAT_ID detects
//   Super Chat / Super Sticker / new member + "subscribed" chat messages.
//   Real new-subscriber push does not exist in YouTube API; chat keyword is
//   the honest route, plus optional subscriber-count polling (YT_CHANNEL_ID).
// - Voice: Edge neural Hindi (hi-IN-SwaraNeural) shoutouts mixed live over
//   music via a paced PCM pipe; music ducks under voice (sidechain).
// - Stream key ONLY from env YOUTUBE_STREAM_KEY, never logged.
// - DRY_RUN=1 writes sample MP4 with simulated subscribe+gift events.
'use strict';
const { spawn, spawnSync } = require('child_process');
const http = require('http'); const fs = require('fs'); const os = require('os');
const path = require('path'); const crypto = require('crypto');
let puppeteer = null; try { puppeteer = require('puppeteer-core'); } catch {}
const env = process.env;
const CFG = {
  // 9:16 halka encode; bada chahiye toh WIDTH=720 HEIGHT=1280 env
  width: +(env.WIDTH || 540), height: +(env.HEIGHT || 960), fps: +(env.FPS || 20),
  startMin: +(env.START_MIN || 18 * 60), endMin: +(env.END_MIN || 24 * 60), // IST
  dryRun: env.DRY_RUN === '1', drySeconds: +(env.DRY_SECONDS || 40),
  forceLive: env.FORCE_LIVE === '1',
  outputFile: env.OUTPUT_FILE || path.join(__dirname, 'sample-vertical-live.mp4'),
  rtmpBase: env.RTMP_URL || 'rtmp://a.rtmp.youtube.com/live2',
  key: env.YOUTUBE_STREAM_KEY || '',
  port: +(env.PORT || env.HEALTH_PORT || 8795),
  videoBitrate: env.VIDEO_BITRATE || '1800k',
  channel: env.CHANNEL_NAME || 'GOD AI',
  subsNow: +(env.SUBS_NOW || 1), subsGoal: +(env.SUBS_GOAL || 500),
  hostEverySec: +(env.HOST_EVERY_SEC || 240),
  eventSecret: env.EVENT_SECRET || '',
  allowTest: env.ALLOW_TEST_EVENTS === '1' || env.DRY_RUN === '1',
  ytKey: env.YT_API_KEY || '', ytChatId: env.YT_LIVE_CHAT_ID || '',
  ytChannelId: env.YT_CHANNEL_ID || '',
  musicFile: env.MUSIC_FILE || path.join(__dirname, 'music', 'ambient-loop.mp3'),
  voiceName: env.VOICE_NAME || 'hi-IN-SwaraNeural',
  // GOD server donation shoutouts: paisa confirm = naam live par.
  donationUrl: env.DONATION_SHOUTOUT_URL ||
    'https://god-ai-server.onrender.com/api/donation-shoutouts',
  donationPollSec: +(env.DONATION_POLL_SEC || 15),
};
const content = JSON.parse(fs.readFileSync(path.join(__dirname, 'content.json'), 'utf8'));
const state = { phase: 'starting', startedAt: new Date().toISOString(), frames: 0,
  restarts: 0, lastError: null, channel: CFG.channel, subsNow: CFG.subsNow,
  subsGoal: CFG.subsGoal, latestSub: null, topGifters: [], shoutout: null,
  queue: 0, eventsSeen: 0, shoutoutsDone: 0, schedule: '18:00-24:00 IST',
  ytChatPoller: !!(CFG.ytKey && (CFG.ytChatId || CFG.ytChannelId)), dryRun: CFG.dryRun };
const log = (...a) => console.log(new Date().toISOString(), ...a);
const redact = s => CFG.key ? String(s).split(CFG.key).join('[KEY]') : String(s);
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- schedule (IST) ---------- */
function istMinutes(d = new Date()) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata',
    hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d);
  const h = +p.find(x => x.type === 'hour').value % 24;
  const m = +p.find(x => x.type === 'minute').value;
  return h * 60 + m;
}
const inWindow = (min = istMinutes()) => min >= CFG.startMin && min < CFG.endMin;
function minutesUntilStart(min = istMinutes()) {
  return inWindow(min) ? 0 : (CFG.startMin - min + 1440) % 1440;
}

/* ---------- names / shoutout text ---------- */
function sanitizeName(raw) {
  let n = String(raw || '').normalize('NFC')
    .replace(/https?:\/\/\S+/gi, '').replace(/[<>{}[\]\\|@#$%^*_=+~`]/g, '')
    .replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!n || /^(.)\1{5,}$/.test(n)) return null;
  if (/\b(fuck|sex|porn|randi|madarchod|bhenchod|chutiya|gandu)\b/i.test(n)) return null;
  return n;
}
function shoutoutFor(ev) {
  const n = ev.name;
  switch (ev.type) {
    case 'gift': case 'superchat':
      return { label: '🎁 GIFT SHOUTOUT', priority: 1,
        message: ev.amount ? `${ev.amount} ka gift! Dil se dhanyavaad!` : 'Gift ke liye dil se dhanyavaad!',
        speech: `Wah ${n} ji! Aapne ${ev.amount ? ev.amount + ' ka ' : ''}gift bheja hai! Dil se dhanyavaad, aap hamare top supporter hain!` };
    case 'member':
      return { label: '👑 NEW MEMBER', priority: 1,
        message: 'Family member banne ke liye dhanyavaad!',
        speech: `Swagat hai ${n} ji! Aap hamari family ke member ban gaye hain. Bahut-bahut dhanyavaad!` };
    case 'subscribe':
      return { label: '⭐ NEW SUBSCRIBER', priority: 2,
        message: 'Subscribe karne ke liye dhanyavaad!',
        speech: `Dhanyavaad ${n} ji! Aapne subscribe kiya, aapka naam screen par aa gaya hai! GOD AI family me aapka swagat hai!` };
    default:
      return { label: '💬 SHOUTOUT', priority: 3, message: 'Live me aane ke liye dhanyavaad!',
        speech: `Namaste ${n} ji! Live me aane ke liye dhanyavaad!` };
  }
}

/* ---------- voice queue (paced PCM pipe into ffmpeg) ---------- */
const voiceQueue = []; let voicePlaying = null; let shoutSeq = 0;
const recentEvents = new Map(); // dedupe name+type 10 min
const giftTotals = new Map();
function enqueueEvent(ev, source = 'api') {
  const name = sanitizeName(ev.name);
  if (!name) return { ok: false, error: 'bad_name' };
  const type = ['subscribe', 'gift', 'superchat', 'member', 'chat'].includes(ev.type) ? ev.type : 'chat';
  const dedupeKey = ev.eventId ? type + ':ev:' + ev.eventId : type + ':' + name.toLowerCase();
  if (Date.now() - (recentEvents.get(dedupeKey) || 0) < 10 * 60 * 1000)
    return { ok: false, error: 'duplicate_recent' };
  recentEvents.set(dedupeKey, Date.now());
  if (voiceQueue.length > 30) return { ok: false, error: 'queue_full' };
  const s = shoutoutFor({ type, name, amount: ev.amount });
  voiceQueue.push({ ...s, name, type, source, id: ++shoutSeq });
  voiceQueue.sort((a, b) => a.priority - b.priority);
  state.queue = voiceQueue.length; state.eventsSeen++;
  if (type === 'subscribe') { state.latestSub = name; state.subsNow++; }
  if (type === 'gift' || type === 'superchat') {
    const amt = parseFloat(String(ev.amount || '').replace(/[^0-9.]/g, '')) || 1;
    giftTotals.set(name, (giftTotals.get(name) || 0) + amt);
    state.topGifters = [...giftTotals.entries()].sort((a, b) => b[1] - a[1])
      .slice(0, 3).map(([n]) => n);
  }
  processVoiceQueue();
  return { ok: true, queued: voiceQueue.length };
}
async function synthSpeech(text) {
  const cacheDir = path.join(os.tmpdir(), 'vertical-live-voice');
  fs.mkdirSync(cacheDir, { recursive: true });
  const file = path.join(cacheDir,
    crypto.createHash('sha256').update(CFG.voiceName + text).digest('hex') + '.mp3');
  if (fs.existsSync(file) && fs.statSync(file).size > 3000) return file;
  const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');
  const opts = {};
  const proxy = env.HTTPS_PROXY || env.https_proxy;
  if (proxy) { try { const { HttpsProxyAgent } = require('https-proxy-agent');
    opts.agent = new HttpsProxyAgent(proxy); } catch {} }
  const tts = new MsEdgeTTS(opts);
  await tts.setMetadata(CFG.voiceName, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
  const { audioStream } = tts.toStream(text, { rate: '+4%', pitch: '+2Hz' });
  await new Promise((resolve, reject) => {
    const ws = fs.createWriteStream(file);
    const timer = setTimeout(() => reject(new Error('tts_timeout')), 45000);
    audioStream.pipe(ws);
    ws.on('finish', () => { clearTimeout(timer); resolve(); });
    audioStream.on('error', e => { clearTimeout(timer); reject(e); });
  });
  if (!fs.existsSync(file) || fs.statSync(file).size < 3000) throw new Error('tts_empty');
  return file;
}
function mp3ToPcm(file) { // s16le 44100 stereo, loudness up
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file,
    '-af', 'loudnorm=I=-14:TP=-1.5,aresample=44100', '-f', 's16le', '-ac', '2', '-'],
    { maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0 || !r.stdout.length) throw new Error('pcm_decode_failed');
  return r.stdout;
}
let synthesizing = false;
async function processVoiceQueue() {
  if (synthesizing) return; synthesizing = true;
  while (voiceQueue.length) {
    const item = voiceQueue[0];
    if (!item.pcm) {
      try { item.pcm = mp3ToPcm(await synthSpeech(item.speech)); }
      catch (e) { log('voice synth failed, banner only:', e.message);
        item.pcm = Buffer.alloc(44100 * 4 * 3); } // 3s silence, banner still shows
    }
    if (voicePlaying) break; // pacer will pick it up when current ends
    voiceQueue.shift(); state.queue = voiceQueue.length;
    startVoiceItem(item);
  }
  synthesizing = false;
}
function startVoiceItem(item) {
  voicePlaying = { ...item, offset: 0, shownAt: Date.now() };
  state.shoutout = { id: item.id, label: item.label, name: item.name, message: item.message };
  state.shoutoutsDone++;
  log('shoutout:', item.label, item.name);
}
function hostLine() {
  const lines = content.hostLines;
  const text = lines[Math.floor(Math.random() * lines.length)];
  if (voiceQueue.length || voicePlaying) return;
  voiceQueue.push({ label: '🎙 HOST', name: 'Usha', message: '', speech: text,
    priority: 9, id: ++shoutSeq, type: 'host' });
  processVoiceQueue();
}

/* ---------- YouTube live chat poller (optional, honest limits) ---------- */
async function discoverChatId() {
  // Daily live = new broadcast = new chat id. Find it via channel search
  // (API key only, no OAuth) so no manual env change is needed each day.
  const s = await (await fetch('https://www.googleapis.com/youtube/v3/search' +
    `?part=id&channelId=${encodeURIComponent(CFG.ytChannelId)}&eventType=live&type=video&key=${CFG.ytKey}`)).json();
  const vid = s.items?.[0]?.id?.videoId;
  if (!vid) return '';
  const v = await (await fetch('https://www.googleapis.com/youtube/v3/videos' +
    `?part=liveStreamingDetails&id=${vid}&key=${CFG.ytKey}`)).json();
  return v.items?.[0]?.liveStreamingDetails?.activeLiveChatId || '';
}
async function ytChatPoller() {
  let pageToken = ''; let chatId = CFG.ytChatId;
  while (true) {
    try {
      if (!chatId) { chatId = await discoverChatId();
        if (!chatId) { await sleep(5 * 60 * 1000); continue; }
        log('yt chat discovered for live broadcast'); }
      const u = 'https://www.googleapis.com/youtube/v3/liveChat/messages' +
        `?liveChatId=${encodeURIComponent(chatId)}&part=snippet,authorDetails` +
        `&maxResults=200&key=${CFG.ytKey}` + (pageToken ? `&pageToken=${pageToken}` : '');
      const r = await fetch(u); const j = await r.json();
      if (j.error) { chatId = CFG.ytChatId; pageToken=''; throw new Error(j.error.message || 'yt_api_error'); }
      pageToken = j.nextPageToken || pageToken;
      for (const it of j.items || []) {
        const sn = it.snippet || {}; const author = it.authorDetails?.displayName;
        if (!author) continue;
        if (sn.type === 'superChatEvent')
          enqueueEvent({ type: 'superchat', name: author,
            amount: sn.superChatDetails?.amountDisplayString }, 'youtube');
        else if (sn.type === 'superStickerEvent')
          enqueueEvent({ type: 'gift', name: author,
            amount: sn.superStickerDetails?.amountDisplayString }, 'youtube');
        else if (sn.type === 'newSponsorEvent' || sn.type === 'memberMilestoneChatEvent')
          enqueueEvent({ type: 'member', name: author }, 'youtube');
        else if (sn.type === 'textMessageEvent' &&
            /\b(subscribed|subscribe\s*(kar|kiya|done)|sub\s*done)\b/i.test(sn.displayMessage || ''))
          enqueueEvent({ type: 'subscribe', name: author }, 'youtube-chat');
      }
      await sleep(Math.max(5000, j.pollingIntervalMillis || 10000));
    } catch (e) { log('yt chat poller error:', e.message); await sleep(60000); }
  }
}
async function ytSubsPoller() {
  while (true) {
    try {
      const r = await fetch('https://www.googleapis.com/youtube/v3/channels' +
        `?part=statistics&id=${encodeURIComponent(CFG.ytChannelId)}&key=${CFG.ytKey}`);
      const j = await r.json();
      const n = +(j.items?.[0]?.statistics?.subscriberCount);
      if (Number.isFinite(n) && n > 0) state.subsNow = n;
    } catch (e) { log('yt subs poller error:', e.message); }
    await sleep(5 * 60 * 1000);
  }
}


/* ---------- GOD AI donation shoutout poller ----------
   QR scan -> #donate page -> Razorpay -> server signature verify ->
   shoutout event. Encoder har 15s poll karta hai (sirf live window
   me); pehla poll purane events ko seen mark karta hai taaki purana
   naam dobara announce na ho, uske baad har naya donation ek baar
   banner + voice shoutout banta hai. */
const donationSeen = new Set();
let donationCursor = null; // ISO time; null = abhi baseline nahi liya
async function donationPollOnce(fetchImpl = fetch) {
  const u = CFG.donationUrl + (donationCursor
    ? '?since=' + encodeURIComponent(donationCursor) : '');
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 10000);
  let j;
  try {
    const r = await fetchImpl(u, { signal: ctl.signal, cache: 'no-store' });
    j = await r.json();
  } finally { clearTimeout(timer); }
  const events = Array.isArray(j.shoutouts) ? j.shoutouts : [];
  if (donationCursor === null) {
    for (const e of events) donationSeen.add(e.id);
    donationCursor = j.serverTime || new Date().toISOString();
    log('donation shoutout baseline:', events.length, 'purane event seen');
    return { baseline: true, announced: 0 };
  }
  let announced = 0;
  for (const e of events) {
    if (!e.id || donationSeen.has(e.id)) continue;
    donationSeen.add(e.id);
    const amt = Number(e.amountRupees);
    const res = enqueueEvent({ type: 'gift', name: e.name,
      amount: amt > 0 ? '₹' + amt.toLocaleString('en-IN') : '',
      eventId: e.id }, 'donation');
    if (res.ok) announced++;
    if (e.at && e.at > donationCursor) donationCursor = e.at;
  }
  return { baseline: false, announced };
}
async function donationPoller() {
  while (true) {
    try {
      if (CFG.dryRun || CFG.forceLive || inWindow()) await donationPollOnce();
      else donationCursor = null; // agle live par fresh baseline
    } catch (e) { log('donation poller error:', e.message); }
    await sleep(Math.max(5, CFG.donationPollSec) * 1000);
  }
}

/* ---------- page + API server ---------- */
function serve() {
  const pageFile = path.join(__dirname, 'local-page', 'index.html');
  http.createServer((req, res) => {
    const url = req.url.split('?')[0];
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(obj)); };
    if (url === '/' || url === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(fs.readFileSync(pageFile));
    } else if (url === '/support-qr.png' || url === '/upi-qr.png') {
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
      res.end(fs.readFileSync(path.join(__dirname, 'local-page', url.slice(1))));
    } else if (url === '/content.json') {
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(content));
    } else if (url === '/state') json(200, { channel: state.channel, subsNow: state.subsNow,
      subsGoal: state.subsGoal, latestSub: state.latestSub,
      topGifters: state.topGifters, shoutout: state.shoutout });
    else if (url === '/health') json(200, { ok: true, ...state,
      istMinutes: istMinutes(), inWindow: inWindow(),
      minutesUntilStart: minutesUntilStart(), uptimeSec: Math.round(process.uptime()) });
    else if (url === '/event' && req.method === 'POST') {
      if (CFG.eventSecret && req.headers['x-event-secret'] !== CFG.eventSecret)
        return json(401, { ok: false, error: 'bad_secret' });
      let body = ''; req.on('data', d => body += d);
      req.on('end', () => { try { json(200, enqueueEvent(JSON.parse(body || '{}'))); }
        catch { json(400, { ok: false, error: 'bad_json' }); } });
    } else if (url === '/test-event' && req.method === 'POST') {
      if (!CFG.allowTest) return json(403, { ok: false, error: 'test_events_disabled' });
      let body = ''; req.on('data', d => body += d);
      req.on('end', () => { try { json(200, enqueueEvent(JSON.parse(body || '{}'), 'test')); }
        catch { json(400, { ok: false, error: 'bad_json' }); } });
    } else json(404, { ok: false });
  }).listen(CFG.port, () => log('page+api on :' + CFG.port));
}

/* ---------- ffmpeg + chrome ---------- */
function findChrome() {
  if (env.CHROME_PATH) return env.CHROME_PATH;
  const roots = [path.join(__dirname, 'chrome-headless-shell'),
    path.join(__dirname, '..', 'ai-civilization', 'live-encoder', 'chrome-headless-shell'),
    '/usr/bin'];
  for (const root of roots) { try {
    const stack = [root];
    while (stack.length) { const d = stack.pop();
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) stack.push(p);
        else if (/^(chrome-headless-shell|chrome|chromium)$/.test(e.name)) return p;
      } }
  } catch {} }
  return null;
}
function startFfmpeg() {
  const fmt = 'aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo';
  const args = ['-hide_banner', '-loglevel', 'warning',
    '-use_wallclock_as_timestamps', '1', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-i', 'pipe:0',
    '-re', '-stream_loop', '-1', '-i', CFG.musicFile, // -re: music realtime pace, warna ffmpeg aage bhaagta hai
    '-f', 's16le', '-ar', '44100', '-ac', '2', '-i', 'pipe:3',
    '-filter_complex',
    `[1:a]volume=0.55,${fmt}[music];[2:a]${fmt},volume=1.4,asplit=2[voice][vsc];` +
    `[music][vsc]sidechaincompress=threshold=0.02:ratio=10:attack=120:release=800[ducked];` +
    `[ducked][voice]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,` +
    `alimiter=limit=0.95[a]`,
    '-map', '0:v', '-map', '[a]', '-r', String(CFG.fps),
    '-vf', `scale=${CFG.width}:${CFG.height},format=yuv420p`,
    '-c:v', 'libx264', '-preset', env.X264_PRESET || 'ultrafast', '-b:v', CFG.videoBitrate,
    '-maxrate', CFG.videoBitrate, '-bufsize', '5000k', '-g', String(CFG.fps * 2),
    '-c:a', 'aac', '-b:a', '128k', '-ar', '44100'];
  if (CFG.dryRun) args.push('-t', String(CFG.drySeconds), '-movflags', '+faststart', '-y', CFG.outputFile);
  else args.push('-f', 'flv', `${CFG.rtmpBase}/${CFG.key}`);
  const ff = spawn('ffmpeg', args, { stdio: ['pipe', 'ignore', 'pipe', 'pipe'] });
  ff.stderr.on('data', d => { const s = redact(d).trim(); if (s) log('[ffmpeg]', s.slice(0, 300)); });
  ff.stdin.on('error', () => {}); ff.stdio[3].on('error', () => {});
  // Paced voice pipe: 100ms PCM ticks, silence when nobody is speaking.
  const tickBytes = 44100 * 2 * 2 / 10; const silence = Buffer.alloc(tickBytes);
  let waitDrain = false;
  const pacer = setInterval(() => {
    if (waitDrain || ff.exitCode !== null) return;
    let chunk;
    if (voicePlaying) {
      chunk = voicePlaying.pcm.subarray(voicePlaying.offset, voicePlaying.offset + tickBytes);
      voicePlaying.offset += chunk.length;
      if (chunk.length < tickBytes) {
        const tail = Buffer.alloc(tickBytes); chunk.copy(tail); chunk = tail;
        const doneItem = voicePlaying; voicePlaying = null;
        const shownFor = Date.now() - (doneItem.shownAt || Date.now());
        setTimeout(() => { if (state.shoutout?.id === doneItem.id) state.shoutout = null; },
          Math.max(1500, 9000 - shownFor)); // banner kam se kam ~9s dikhe
        processVoiceQueue();
      }
    } else chunk = silence;
    if (!ff.stdio[3].write(chunk)) { waitDrain = true;
      ff.stdio[3].once('drain', () => waitDrain = false); }
  }, 100);
  ff.on('exit', () => clearInterval(pacer));
  return ff;
}
async function streamOnce(seconds) {
  if (!puppeteer) throw new Error('puppeteer-core not installed');
  const exe = findChrome();
  if (!exe) throw new Error('Chrome not found (npx @puppeteer/browsers install chrome-headless-shell@stable)');
  const proxy = env.HTTPS_PROXY || env.https_proxy || '';
  const browser = await puppeteer.launch({ executablePath: exe, headless: true,
    args: [...(proxy ? ['--proxy-server=' + proxy.replace(/\/\/[^@]*@/, '//'),
      '--proxy-bypass-list=127.0.0.1;localhost'] : []),
      '--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader',
      '--enable-unsafe-swiftshader', `--window-size=${CFG.width},${CFG.height}`] });
  const page = await browser.newPage();
  if (proxy) { try { const u = new URL(proxy);
    if (u.username) await page.authenticate({ username: decodeURIComponent(u.username),
      password: decodeURIComponent(u.password) }); } catch {} }
  await page.setViewport({ width: CFG.width, height: CFG.height });
  await page.goto(`http://127.0.0.1:${CFG.port}/?live=1`,
    { waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(3000);
  const ff = startFfmpeg();
  let ffDone = false; ff.on('exit', c => { ffDone = true; if (c) state.lastError = 'ffmpeg exit ' + c; });
  const client = await page.createCDPSession();
  let lastFrameAt = Date.now();
  let stdinReady = true;
  client.on('Page.screencastFrame', async ev => {
    lastFrameAt = Date.now();
    if (stdinReady) { state.frames++;
      try { if (!ff.stdin.write(Buffer.from(ev.data, 'base64'))) {
        stdinReady = false; ff.stdin.once('drain', () => stdinReady = true); } } catch {}
    } else state.framesDropped = (state.framesDropped || 0) + 1; // purane frame queue nahi, live peeche nahi hoga
    try { await client.send('Page.screencastFrameAck', { sessionId: ev.sessionId }); } catch {}
  });
  await client.send('Page.startScreencast', { format: 'jpeg', quality: 60,
    maxWidth: CFG.width, maxHeight: CFG.height, everyNthFrame: 1 });
  state.phase = CFG.dryRun ? 'dry-run' : 'live';
  log(state.phase, CFG.width + 'x' + CFG.height, 'for', seconds, 'seconds');
  if (CFG.dryRun) { // simulated events so sample proves shoutout voice+banner
    setTimeout(() => enqueueEvent({ type: 'subscribe', name: 'Rahul Sharma' }, 'test'), 4000);
    setTimeout(() => enqueueEvent({ type: 'gift', name: 'Priya Das', amount: '₹40' }, 'test'), 20000);
  } else {
    setTimeout(hostLine, 20000);
    var hostTimer = setInterval(hostLine, CFG.hostEverySec * 1000);
  }
  const t0 = Date.now();
  while ((Date.now() - t0) / 1000 < seconds && !ffDone) {
    await sleep(500);
    if (!CFG.dryRun && Date.now() - lastFrameAt > 60000) {
      state.lastError = 'freeze watchdog'; try { ff.kill('SIGKILL'); } catch {} break;
    }
  }
  if (typeof hostTimer !== 'undefined') clearInterval(hostTimer);
  try { await client.send('Page.stopScreencast'); } catch {}
  try { ff.stdin.end(); ff.stdio[3].end(); } catch {}
  await Promise.race([new Promise(r => ff.on('exit', r)), sleep(8000).then(() => ff.kill('SIGKILL'))]);
  await browser.close().catch(() => {});
}
async function main() {
  serve();
  if (CFG.ytKey && (CFG.ytChatId || CFG.ytChannelId)) ytChatPoller();
  if (CFG.ytKey && CFG.ytChannelId) ytSubsPoller();
  donationPoller();
  if (CFG.dryRun) { await streamOnce(CFG.drySeconds + 4); state.phase = 'done';
    log('dry-run file:', CFG.outputFile); process.exit(0); }
  if (!CFG.key) { console.error('YOUTUBE_STREAM_KEY not set. Refusing. Use DRY_RUN=1 to test.');
    process.exit(2); }
  let backoff = 5000;
  for (;;) {
    try {
      if (!CFG.forceLive && !inWindow()) {
        state.phase = 'waiting-schedule';
        const waitMin = minutesUntilStart();
        log('outside 18:00-24:00 IST, next live in', waitMin, 'minutes');
        await sleep(Math.min(waitMin, 5) * 60 * 1000); continue;
      }
      const remainSec = CFG.forceLive ? 3600 : (CFG.endMin - istMinutes()) * 60;
      await streamOnce(Math.max(60, remainSec));
      backoff = 5000; state.phase = 'rest';
    } catch (e) {
      state.restarts++; state.lastError = redact(e.message || e); state.phase = 'restarting';
      log('error:', state.lastError, '- retry in', backoff / 1000, 's');
      await sleep(backoff); backoff = Math.min(backoff * 2, 120000);
    }
  }
}
if (require.main === module) main().catch(e => { console.error(redact(e.stack || e)); process.exit(1); });
module.exports = { istMinutes, inWindow, minutesUntilStart, sanitizeName, shoutoutFor, enqueueEvent, state, donationPollOnce };
