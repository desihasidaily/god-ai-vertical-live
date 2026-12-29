# Vertical Live 9:16 — Voice Shoutout System

Banaya: 28 Dec 2026. Default channel: **GOD AI** (CHANNEL_NAME env se badal sakte ho).
Sample: `sample-god-ai-live.mp4` (40s, 540x960) — subscribe shoutout (Rahul Sharma) +
gift shoutout (Priya Das ₹40) dono awaaz + banner ke saath test hue. Ye **test naam** hain, asli viewer nahi.

## Kya hai isme
- **Vertical 9:16** page (540x960 default, halka encode; 720x1280 chahiye toh WIDTH/HEIGHT env).
  LIVE badge, channel naam, IST clock, host avatar (CSS drawing, asli insaan nahi),
  GOD AI/quiz/shoutout card jo 45s me badalta hai, subscriber goal bar,
  Latest Subscriber + Top Supporters panel, neeche ticker.
- **Voice shoutout**: Edge neural Hindi awaaz (hi-IN-SwaraNeural, human-like, asli insaan nahi).
  Naam screen par bade banner + confetti ke saath aata hai aur awaaz me bola jata hai.
  Gift/member ko pehle priority, phir subscribe, phir chat. Music awaaz ke neeche dab jata hai.
  Har 4 minute me host awaaz bolti hai: "Subscribe karke chat me SUBSCRIBED likho..."
- **Schedule**: roz **18:00–24:00 IST** live, baaki time encoder khud wait karta hai.
  24:00 (12 baje raat) par khud band. FORCE_LIVE=1 se kabhi bhi test.
- Naam safety: link/gaali wala naam reject, ek hi naam 10 minute me dobara shoutout nahi,
  queue max 30. Koi fake viewer/subscriber count nahi dikhaya jata.

## Asli event kahan se aayenge (sach)
1. **Gift / Super Chat / Member**: YouTube live chat API se asli event milta hai.
   Env: `YT_API_KEY` + `YT_LIVE_CHAT_ID` (live shuru hone par Studio/API se milta hai).
   Super Chat, Super Sticker, new member apne aap shoutout honge.
2. **New subscriber**: YouTube API me turant "naya subscriber" push **nahi** hota.
   Isliye wohi tareeka jo bade vertical live wale use karte hain: viewer subscribe karke
   chat me **SUBSCRIBED** likhta hai, system naam pakad kar shoutout deta hai.
   Subscriber count `YT_CHANNEL_ID` + API key se 5 minute me asli update hota hai.
3. Manual/test: `POST /event {"type":"subscribe","name":"..."}` header `x-event-secret`
   (EVENT_SECRET env). Test event sirf ALLOW_TEST_EVENTS=1 par.

## Chalane ke liye chahiye (parent/browser step, abhi live nahi hua)
- YouTube channel par vertical live schedule + stream key (env `YOUTUBE_STREAM_KEY`, kabhi chat me nahi).
- Server par ye folder deploy (Dockerfile ready hai) — Railway par naya service ya bada server.
- `YT_API_KEY` (Google Cloud, YouTube Data API v3) + live ka `YT_LIVE_CHAT_ID` har live par.
- **Cost sach**: 6 ghante roz, 1800k video ≈ **5.2 GB bandwidth roz** + server compute.
  Railway trial ($4.18 bacha tha 28 Dec) isse jaldi khatm hoga; Bhakti + Civilization live
  pehle se chal rahe hain. Teeno ek saath trial par nahi chalenge — ya toh din baantne honge
  ya bada server lena hoga jab paisa aaye.

## Monetisation ka sach (guarantee nahi)
- Vertical live se monetisation **jaldi pakka nahi** hota. YouTube ke niyam:
  - **500 subscriber** + 3,000 watch hours (12 mahine) ya 3M Shorts views (90 din) + 3 upload
    → Super Chat / membership wala fan-funding tier khulta hai. **Usse pehle gift se paisa nahi aa sakta**,
    gift shoutout abhi sirf subscribe/chat ke liye hai.
  - **1,000 subscriber** + 4,000 watch hours ya 10M Shorts views → ad wala paisa.
  - Official: https://support.google.com/youtube/answer/72857?hl=en-in
- Public live ka watch time watch-hours me jud sakta hai, par "qualified" YouTube decide karta hai.
- **Risk**: sirf loop wala automated content "reused/mass-produced" bol kar monetisation
  reject ho sakta hai. Isliye asli interaction zaroori hai;
  abhi card par GOD AI/quiz text ghumta hai, boli hui host lines aur chat interaction agla step hai.

## Support QR (29 Dec 2026)
- Card rotation me SUPPORT card: QR (`local-page/support-qr.png`, locally generated, koi external QR service nahi)
  → https://desihasidaily.github.io/god-ai/#pricing (Donate/Support, Razorpay secure page).
- Personal UPI QR nahi hai, personal naam nahi dikhta.
- Sach: Razorpay abhi Test Mode me hai (friend activation pending) — real payment abhi confirm nahi hota.
  Payment se live overlay tak auto-verification wired nahi hai; naam payment confirm hone ke baad
  manual/event route se bola jayega, instant automatic nahi. Card text yahi kehta hai.

## Test
- `node test.js` — schedule window, naam safety, shoutout priority: PASS (28 Dec 2026).
- Dry run: `DRY_RUN=1 node encoder.js` — 40s sample, dono shoutout awaaz+banner verify,
  banner time par aaya aur gaya, music awaaz ke neeche daba, koi silence gap nahi.
- Asli YouTube live par abhi **nahi** chalaya gaya. Pehle user ko sample dikha kar
  channel + server/cost ka faisla lena hai.
