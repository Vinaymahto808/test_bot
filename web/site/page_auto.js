/* Simli (Arjun / Neha) on an offer page, opening by itself and fast (owner 2026-12-21: "page scroll karte hi Simli
   popup mein khule aur bolne lage ... Gemini aur Simli dono combine karke jo ho sakta hai wo karo").

   Mobile UI (owner 2026-12-22: "popup khule par user ko website scroll karne me koi dikkat na ho, friendly, smooth"):
   - MINI: it opens as a small video tile in the bottom corner (like a video call's picture-in-picture), above the
     site's own bottom bar, with a speech bubble beside it that types his greeting. The page stays fully usable and
     scrollable. The bubble folds away once the visitor scrolls on, the tile stays. The tile can be dragged to the
     other side.
   - FULL: a tap on the tile or the bubble opens him as a bottom sheet (about two thirds of a phone screen; a floating
     panel on a computer). No dark backdrop and no scroll lock: the page above still scrolls. The grabber on top
     (tap, or drag down) folds him back into the tile and the call goes on.
   - A tap anywhere else on the page still starts his voice (owner 2026-12-21), but in the tile: nothing jumps open.

   Browsers never let a page play sound before the visitor's first tap, so:
   1. The popup loads the card behind his recorded greeting clip (sound off, subtitles). The card waits in standby:
      nothing is connected, nothing is billed.
   2. The first scroll asks the card for a warm session: Simli and Gemini connect with the sound off, no mic.
   3. The first tap replays the greeting WITH sound and connects behind it; when the clip ends the live card takes
      over without greeting again (go + noGreeting).
   The cross closes it for this page view; the corner bubble (bubble.js) still opens a normal card later.
   Settings come from the script tag: data-car, data-name, data-hello, data-photo, data-warm ("0" = no warm start),
   data-clip-greet, data-clip-idle, data-clip-poster (optional). */
(function () {
  if (window.__pbSimli) return; window.__pbSimli = 1;
  var tag = document.currentScript;
  var ME = tag && tag.src ? tag.src.replace(/\/(__pagebot\/|lina\/api\/site\/auto).*$/, "") : "";
  var attr = function (k, d) { return (tag && tag.getAttribute(k)) || d; };
  var CAR = attr("data-car", ""), NAME = attr("data-name", "Neha"), PHOTO = attr("data-photo", ME + "/lina/lina.jpg");
  var HELLO = attr("data-hello", "Namaste! Main " + NAME + ", Galaxy Toyota se. Kya main aapki madad karoon?");
  var WARM = attr("data-warm", "1") !== "0";
  var CLIP_GREET = attr("data-clip-greet", ""), CLIP_IDLE = attr("data-clip-idle", ""), CLIP_POSTER = attr("data-clip-poster", "");
  try { localStorage.setItem("lina_teased", "1"); } catch (x) {}           // this popup replaces the small teaser

  var EASE = "cubic-bezier(.22,1,.36,1)";
  var ICON_SPK = '<svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M4 9v6h4l5 4V5L8 9z"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/></svg>';
  var ICON_TICK = '<svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true"><path fill="#eb0a1e" d="M12 1 15 4h4v4l3 4-3 4v4h-4l-3 3-3-3H5v-4l-3-4 3-4V4h4z"/><path d="m8 12 3 3 5-6" stroke="#fff" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var ICON_X = '<svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>';

  var css = document.createElement("style");
  css.textContent =
    // --pb-b: distance from the bottom (the site's own sticky bar + safe area), --pb-y: where the visitor dragged it
    "#pb-p{--tw:104px;--th:150px;position:fixed;z-index:2147483002;right:calc(var(--pb-r,0px) + 12px);bottom:calc(var(--pb-b,12px) + var(--pb-k,0px) + var(--pb-y,0px));" +
    "width:var(--tw);height:var(--th);border-radius:18px;overflow:hidden;background:#0e1013;" +
    "box-shadow:0 12px 32px rgba(0,0,0,.30),0 0 0 2px #fff;" +
    "transition:right .45s " + EASE + ",bottom .45s " + EASE + ",width .45s " + EASE + ",height .45s " + EASE + ",border-radius .45s " + EASE + ",transform .45s " + EASE + ",opacity .35s ease,box-shadow .3s}" +
    "#pb-p.enter{opacity:0;transform:translateY(24px) scale(.9)}" +
    "#pb-p.left{right:auto;left:12px}" +
    "#pb-p.drag{transition:none}" +
    "#pb-p.full{right:calc(var(--pb-r,0px) + 22px);bottom:calc(var(--pb-k,0px) + 22px);width:min(380px,calc(var(--pb-vw,100vw) - 44px));height:min(640px,calc(var(--pb-vh,100vh) - 44px));border-radius:22px;box-shadow:0 18px 50px rgba(0,0,0,.35)}" +
    "@media (max-width:560px){#pb-p.full{right:var(--pb-r,0px);bottom:var(--pb-k,0px);width:var(--pb-vw,100vw);height:min(68dvh,640px,calc(var(--pb-vh,100dvh) - 12px));border-radius:22px 22px 0 0;box-shadow:0 -10px 40px rgba(0,0,0,.28)}}" +
    "@media (min-width:561px){#pb-p{--tw:124px;--th:180px;right:calc(var(--pb-r,0px) + 22px)}#pb-p.left{right:auto;left:22px}}" +
    "#pb-p iframe{position:absolute;inset:0;width:100%;height:100%;border:0;display:block}" +
    "#pb-p .ov{position:absolute;inset:0;z-index:2;display:flex;flex-direction:column;color:#fff;font:15px/1.4 system-ui,sans-serif;background:#0e1013;transition:opacity .4s}" +
    "#pb-p .ov.hide{opacity:0;pointer-events:none}" +
    "#pb-p .st{position:relative;flex:1;overflow:hidden}" +
    "#pb-p .ph{position:absolute;inset:0;background:center 22%/cover no-repeat}" +
    "#pb-p video.cl{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:50% 26%;background:#0e1013}" +
    "#pb-p .sh{position:absolute;inset:auto 0 0 0;height:55%;background:linear-gradient(transparent,rgba(0,0,0,.85))}" +
    "#pb-p .nm{position:absolute;left:18px;top:26px;font:800 19px system-ui;text-shadow:0 2px 8px rgba(0,0,0,.6)}" +
    "#pb-p .nm small{display:flex;align-items:center;gap:6px;font:500 12px system-ui;opacity:.9}" +
    "#pb-p .nm small i{width:8px;height:8px;border-radius:50%;background:#22c55e}" +
    "#pb-p .cap{position:absolute;left:18px;right:18px;bottom:22px;font:600 17px/1.4 system-ui;text-shadow:0 2px 6px rgba(0,0,0,.7)}" +
    // in the tile only his face shows
    "#pb-p:not(.full) .sh,#pb-p:not(.full) .nm,#pb-p:not(.full) .cap{display:none}" +
    // tile: the whole tile is the button (and the drag handle); a small label at its foot
    "#pb-p .hit{position:absolute;inset:0;z-index:4;cursor:pointer;touch-action:none;background:linear-gradient(transparent 62%,rgba(0,0,0,.6));border:0;padding:0;margin:0;width:100%;height:100%}" +
    "#pb-p.full .hit{display:none}#pb-p.opening iframe{pointer-events:none}" +
    "#pb-p .tl{position:absolute;left:0;right:0;bottom:8px;z-index:5;display:flex;justify-content:center;pointer-events:none}" +
    "#pb-p .tl span{display:flex;align-items:center;gap:5px;padding:4px 9px;border-radius:999px;background:rgba(0,0,0,.5);color:#fff;font:700 11.5px system-ui;backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px)}" +
    "#pb-p .tl b{width:7px;height:7px;border-radius:50%;background:#eb0a1e;box-shadow:0 0 0 0 rgba(235,10,30,.6);animation:pb-dot 1.6s infinite}" +
    "#pb-p.full .tl{display:none}" +
    "@keyframes pb-dot{70%{box-shadow:0 0 0 6px rgba(235,10,30,0)}}" +
    // close (x): a small badge on the tile's corner; in the sheet before he is live, top right
    "#pb-p .x{position:absolute;z-index:6;top:6px;right:6px;width:26px;height:26px;border-radius:50%;border:0;padding:0;display:grid;place-items:center;background:rgba(0,0,0,.55);color:#fff;cursor:pointer}" +
    "#pb-p.full .x{top:14px;right:14px;width:36px;height:36px}" +
    "#pb-p .x::before,#pb-f .fm::before{content:'';position:absolute;inset:-9px}" +
    "html.pb-typing #pb-f,html.pb-typing #pb-c{opacity:0!important;pointer-events:none!important}" +
    "#pb-p.full.ovoff .x{display:none}" +
    // grabber: tap or drag down to fold him back into the tile
    "#pb-p .gr{display:none;position:absolute;z-index:6;left:50%;top:0;width:120px;height:40px;margin-left:-60px;border:0;padding:0;background:transparent;cursor:grab;touch-action:none}" +
    "#pb-p .gr::after{content:'';position:absolute;left:40px;top:9px;width:40px;height:5px;border-radius:5px;background:rgba(255,255,255,.75)}" +
    "#pb-p.full .gr{display:block}" +
    // speech bubble beside the tile
    "#pb-bub{--tw:104px;position:fixed;z-index:2147483001;right:calc(var(--pb-r,0px) + 12px + var(--tw) + 10px);bottom:calc(var(--pb-b,12px) + var(--pb-k,0px) + var(--pb-y,0px) + 18px);" +
    "width:min(250px,calc(var(--pb-vw,100vw) - var(--tw) - 46px));padding:12px 14px 11px;border-radius:16px 16px 4px 16px;background:#fff;color:#111;" +
    "font:14.5px/1.4 system-ui,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.18),0 0 0 1px rgba(0,0,0,.05);cursor:pointer;text-align:left;" +
    "transition:opacity .3s ease,transform .35s " + EASE + ";transform-origin:100% 100%}" +
    "#pb-bub.left{right:auto;left:calc(12px + var(--tw) + 10px);border-radius:16px 16px 16px 4px;transform-origin:0 100%}" +
    "#pb-bub.off{opacity:0;transform:translateY(8px) scale(.92);pointer-events:none}" +
    "#pb-bub .hd{display:flex;align-items:center;gap:5px;margin:0 22px 4px 0;font:700 13px system-ui;color:#111}" +
    "#pb-bub .hd small{font:500 12px system-ui;color:#6b7280}" +
    "#pb-bub .tx{margin:0;min-height:40px;display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden}" +
    "#pb-bub .cta{display:flex;align-items:center;gap:6px;margin-top:8px;color:#eb0a1e;font:700 13px system-ui}" +
    "#pb-bub .bx{position:absolute;top:6px;right:6px;width:28px;height:28px;border:0;border-radius:50%;background:transparent;color:#9ca3af;display:grid;place-items:center;cursor:pointer;padding:0}" +
    // owner 2026-12-22 "uppar niche jo likh rahi hai usko band karo": no typed greeting bubble, no subtitles
    "#pb-bub,#pb-p .cap{display:none!important}" +
    "#pb-p button:focus-visible,#pb-bub:focus-visible,#pb-bub .bx:focus-visible{outline:3px solid #eb0a1e;outline-offset:2px}" +
    "@media (min-width:561px){#pb-bub{--tw:124px;right:calc(22px + var(--tw) + 12px)}#pb-bub.left{left:calc(22px + var(--tw) + 12px)}}" +
    // LOOK (owner 2026-12-22 "girl attractive lage, customer website pe aate hi Neha ki taraf attract ho"): no text bubble
    // (the owner turned the texts off); the tile itself draws the eye: a little bigger, a turning Toyota-red ring, a soft
    // glow that breathes, a LIVE badge, moving voice bars on "Baat karein", a small hello-nudge now and then until the
    // visitor reacts, and a warmer, fresher picture of her (light and colour only, her face is unchanged)
    "@property --pb-a{syntax:'<angle>';inherits:false;initial-value:0deg}" +
    "#pb-p:not(.full){--tw:132px;--th:190px;border:3px solid transparent;border-radius:22px;" +
    "background:linear-gradient(#0e1013,#0e1013) padding-box,conic-gradient(from var(--pb-a),#eb0a1e,#ff6b6b,#ffb347,#eb0a1e 55%,#ff3b5c,#eb0a1e) border-box;" +
    "animation:pb-spin 4s linear infinite,pb-glow 2.6s ease-in-out infinite}" +
    "@media (min-width:561px){#pb-p:not(.full){--tw:168px;--th:242px}}" +
    "@keyframes pb-spin{to{--pb-a:360deg}}" +
    "@keyframes pb-glow{0%,100%{box-shadow:0 12px 30px rgba(0,0,0,.28),0 0 0 0 rgba(235,10,30,.45)}50%{box-shadow:0 14px 34px rgba(0,0,0,.3),0 0 0 9px rgba(235,10,30,0),0 0 26px 4px rgba(235,10,30,.35)}}" +
    "#pb-p:not(.full).nudge{animation:pb-spin 4s linear infinite,pb-glow 2.6s ease-in-out infinite,pb-hi .9s " + EASE + "}" +
    "@keyframes pb-hi{0%,100%{transform:none}25%{transform:translateY(-8px) rotate(-3deg) scale(1.05)}50%{transform:translateY(-4px) rotate(2.5deg) scale(1.04)}75%{transform:translateY(-2px) rotate(-1deg)}}" +
    "#pb-p .ph,#pb-p video.cl{filter:brightness(1.05) saturate(1.12) contrast(1.03)}" +
    "#pb-p .lv{position:absolute;z-index:5;top:7px;left:7px;display:flex;align-items:center;gap:4px;padding:2px 7px 2px 6px;border-radius:999px;" +
    "background:#eb0a1e;color:#fff;font:800 9.5px/1.5 system-ui;letter-spacing:.06em;pointer-events:none;box-shadow:0 2px 8px rgba(235,10,30,.45)}" +
    "#pb-p .lv b{width:6px;height:6px;border-radius:50%;background:#fff;animation:pb-blink 1.2s infinite}" +
    "@keyframes pb-blink{50%{opacity:.25}}" +
    "#pb-p.full .lv{display:none}" +
    "#pb-p .tl span{background:linear-gradient(135deg,#eb0a1e,#c80818);padding:5px 10px;font:800 12px system-ui;box-shadow:0 4px 12px rgba(235,10,30,.45)}" +
    "#pb-p .tl i{display:inline-flex;align-items:flex-end;gap:2px;height:11px}" +
    "#pb-p .tl i u{width:2.5px;border-radius:2px;background:#fff;animation:pb-bar .9s ease-in-out infinite}" +
    "#pb-p .tl i u:nth-child(1){height:5px}#pb-p .tl i u:nth-child(2){height:11px;animation-delay:.15s}#pb-p .tl i u:nth-child(3){height:7px;animation-delay:.3s}" +
    "@keyframes pb-bar{50%{transform:scaleY(.4)}}" +
    "@media (prefers-reduced-motion:reduce){#pb-p:not(.full),#pb-p:not(.full).nudge{animation:none}#pb-p .tl i u,#pb-p .lv b{animation:none}}" +
    "@media (prefers-reduced-motion:reduce){#pb-p,#pb-bub{transition:opacity .2s}#pb-p .tl b{animation:none}}";
  css.textContent += "#pb-wait{position:absolute;left:50%;top:42%;transform:translateX(-50%);z-index:6;display:flex;align-items:center;gap:8px;padding:9px 14px;border-radius:999px;background:rgba(0,0,0,.72);color:#fff;font:600 13px/1.2 system-ui,sans-serif;white-space:nowrap;pointer-events:none}" +
    "#pb-wait i{width:12px;height:12px;border-radius:50%;border:2px solid rgba(255,255,255,.35);border-top-color:#fff;animation:pb-wspin .8s linear infinite}@keyframes pb-wspin{to{transform:rotate(360deg)}}";
  document.head.appendChild(css);

  var panel = null, frame = null, ov = null, bub = null, ready = false, gone = false, warmAsked = false, talking = false, queued = [];
  var vid = null, live = false, warmReady = false, clipTalk = false, clipDone = false, full = false, bubGone = false, openedAt = 0, openY = 0;
  var MOBILE = function () { return window.innerWidth <= 560; };
  // slow network (2026-12-23 QA): a tap before the card is ready used to show nothing for a minute; say she is coming
  var waitT = 0;
  function waitNote(on) {
    var w = document.getElementById("pb-wait");
    if (!on) { clearTimeout(waitT); waitT = 0; if (w) w.remove(); return; }
    if (w || waitT || !panel) return;
    waitT = setTimeout(function () { waitT = 0; if (ready || !panel || document.getElementById("pb-wait")) return;
      var d = document.createElement("div"); d.id = "pb-wait"; d.setAttribute("role", "status");
      d.innerHTML = "<i></i>Neha aa rahi hain\u2026 network thoda slow hai"; panel.appendChild(d); }, 2500);
  }
  function send(msg) { if (ready && frame && frame.contentWindow) frame.contentWindow.postMessage(msg, location.origin); else { queued.push(msg); if (msg && msg.type === "lina:go") waitNote(true); } }
  function launcher(show) { var b = document.getElementById("lina-b"); if (b) b.style.display = show ? "" : "none"; }

  // The site's own bar fixed to the bottom of the screen (WhatsApp / Enquire / Call on these pages): stay above it.
  function bottomBar() {
    var h = 0, H = window.innerHeight, W = window.innerWidth, all = document.body.getElementsByTagName("*");
    for (var i = 0; i < all.length; i++) {
      var e = all[i]; if (e === panel || e === bub || (panel && panel.contains(e)) || (bub && bub.contains(e))) continue;
      var s = getComputedStyle(e); if (s.position !== "fixed" && s.position !== "sticky") continue;
      var r = e.getBoundingClientRect();
      if (r.width >= W * 0.6 && r.height > 0 && r.height < 140 && r.bottom >= H - 2 && r.top > H / 2) h = Math.max(h, H - r.top);
    }
    return h;
  }
  // 2026-12-23 mobile: phones keep fixed elements on the LAYOUT viewport. In landscape the Galaxy Toyota page is wider
  // than the screen (1113 px layout on an 844 px phone), so the tile sat off-screen; and the keyboard covers the bottom of
  // the screen without moving fixed elements, so the card's text box hid behind it. Everything here now follows the
  // VISIBLE screen (visualViewport): right gap, keyboard height, visible width and height, as CSS variables.
  function fitView() {
    var vv = window.visualViewport, root = document.documentElement.style;
    if (!vv) return;
    var right = Math.max(0, window.innerWidth - (vv.offsetLeft + vv.width));
    var kb = Math.max(0, window.innerHeight - (vv.offsetTop + vv.height));
    root.setProperty("--pb-r", Math.round(right) + "px");
    root.setProperty("--pb-k", Math.round(kb) + "px");
    // keyboard open on a phone (the visible screen lost > 25%): while the customer types, the Call card and the details
    // note step aside (they covered Neha's name and the close button); they come back when the keyboard closes
    var typing = kb > window.innerHeight * 0.25 && MOBILE();
    document.documentElement.classList.toggle("pb-typing", typing);
    root.setProperty("--pb-vw", Math.round(vv.width) + "px");
    root.setProperty("--pb-vh", Math.round(vv.height) + "px");
  }
  function visTop() { var vv = window.visualViewport; return vv ? vv.offsetTop : 0; }

  function place() {
    fitView();
    var b = 12 + bottomBar();
    document.documentElement.style.setProperty("--pb-b", "calc(" + b + "px + env(safe-area-inset-bottom, 0px))");
  }

  function setMode(f) {
    full = f;
    if (f) bubGone = true;                             // once he is opened, the bubble has done its job
    if (!panel) return;
    panel.classList.toggle("full", f);
    send({ type: "lina:mode", mode: f ? (MOBILE() ? "sheet" : "panel") : "mini" });
    showBubble(!f && !bubGone);
    posForm(); setTimeout(posForm, 480);
  }
  function showBubble(on) { if (bub) bub.classList.toggle("off", !on); }
  function foldBubble() { bubGone = true; showBubble(false); }
  function tileLabel(t, dot) {
    var s = panel && panel.querySelector(".tl span"); if (!s) return;
    s.innerHTML = dot ? "<b></b>" : "<i aria-hidden=\"true\"><u></u><u></u><u></u></i>"; s.appendChild(document.createTextNode(t));
  }
  function bubbleText(t) { var e = bub && bub.querySelector(".tx"); if (e) e.textContent = t; }
  function bubbleCta(voiced) {
    var c = bub && bub.querySelector(".cta"); if (!c) return;
    c.innerHTML = ICON_SPK;
    c.appendChild(document.createTextNode(voiced ? "Tap karke baat karein" : "Sunne ke liye tap karein"));
  }

  // owner 2026-12-22: "website pe aate hi Neha apne aap bolne lage, jaise Arjun". Arjun tried his greeting clip WITH sound
  // at once and spoke wherever the browser allowed it. Neha has no clip, so the page asks the browser the same question:
  // may this page play sound before a tap? (Chrome says yes on a site the visitor uses often, or after a tap earlier in
  // this visit.) Yes: she starts talking at once, greeting aloud. No: her lips say the greeting silently with subtitles
  // and her voice starts at the visitor's first tap or click, whatever they touch (no browser lets a page do more).
  function soundAllowed() {
    try {
      if (navigator.getAutoplayPolicy) return navigator.getAutoplayPolicy("audiocontext") === "allowed";
      var ua = navigator.userActivation;
      if (ua && ua.hasBeenActive) return true;           // the visitor already tapped this page
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      var c = new AC(), ok = c.state === "running";
      try { c.close(); } catch (x) {}
      return ok;
    } catch (x) { return false; }
  }
  function autoVoice() {
    if (!panel || talking || gone) return;
    if (soundAllowed()) { console.info("[neha] sound allowed: she greets aloud without a tap"); go(false); }
    else console.info("[neha] the browser holds sound until the first tap: silent greeting with subtitles");
  }
  var needTap = false;
  function resumeTap() {
    if (!needTap) return;
    var ua = navigator.userActivation;
    if (ua && !ua.isActive) return;
    needTap = false;
    FIRST.forEach(function (n) { document.removeEventListener(n, resumeTap, true); });
    send({ type: "lina:resume" });
  }
  function warmUp() {
    if (!WARM || warmAsked || talking || !panel) return;
    warmAsked = true;
    send({ type: "lina:warm" });
  }
  // The visitor wants him: sound on (and, when `open`, the sheet opens). A tap elsewhere on the page keeps the tile.
  function go(open) {
    if (!panel) return;
    if (open && !full) setMode(true);
    if (talking) return;
    talking = true;
    unlisten();
    tileLabel("Live", true); bubbleCta(true);
    if (vid && CLIP_GREET && !warmReady && playGreeting(true)) {
      clipTalk = true;                                  // the clip speaks; the live session connects behind it
      send({ type: "lina:warm" });                       // ignored by the card if it is already connecting
      return;
    }
    hideOv();
    send({ type: "lina:go" });
  }
  function hideOv() { if (ov) ov.classList.add("hide"); if (panel) panel.classList.add("ovoff"); }
  function showOv() { if (ov) ov.classList.remove("hide"); if (panel) panel.classList.remove("ovoff"); }
  function caption(t) { var c = ov && ov.querySelector(".cap"); if (c) c.textContent = t; bubbleText(t); }
  function playGreeting(voiced) {                        // the recorded greeting; voiced only from a tap
    if (!vid) return false;
    vid.loop = false; vid.muted = !voiced;
    if (vid.getAttribute("src") !== CLIP_GREET) vid.src = CLIP_GREET;
    try { vid.currentTime = 0; } catch (x) {}
    var p = vid.play();
    if (p && p.catch) p.catch(function () { if (voiced && clipTalk) { clipTalk = false; hideOv(); send({ type: "lina:go" }); } });
    if (voiced) caption(HELLO);
    return true;
  }
  // Popup opens: try the greeting WITH sound first. Browsers allow that where the visitor already engaged with the
  // site; elsewhere play() is refused and he greets silently with subtitles until the first tap.
  function autoGreet() {
    if (!vid) return;
    vid.loop = false; vid.muted = false; vid.src = CLIP_GREET;
    var p = vid.play();
    var voiced = function () {
      if (talking || !panel) return;
      talking = true; clipTalk = true; unlisten();
      tileLabel("Live", true); bubbleCta(true);
      caption(HELLO);
      send({ type: "lina:warm" });                       // the live session connects behind the clip
    };
    if (p && p.then) p.then(voiced, function () { playGreeting(false); });
    else voiced();
  }
  function playIdle() {
    if (!vid || !CLIP_IDLE) return;
    vid.muted = true; vid.loop = true; vid.src = CLIP_IDLE;
    var p = vid.play(); if (p && p.catch) p.catch(function () {});
  }
  function clipEnded() {
    if (!clipTalk) { playIdle(); return; }              // the silent preview greeting: loop the idle face
    clipDone = true;
    send({ type: "lina:go", noGreeting: true, said: HELLO });         // live: sound + mic, no second greeting
    if (live) handOver(); else { playIdle(); caption("Ek second… " + NAME + " aapse jud rahi hain"); }
  }
  function handOver() { hideOv(); if (vid) vid.pause(); }
  function anyTap(e) {
    var t = e.target;
    if ((panel && panel.contains(t)) || (bub && bub.contains(t)) || (fm && fm.contains(t)) || (cc && cc.contains(t))) return;
    if (t && t.closest && t.closest("input,select,textarea,option,[contenteditable]")) return;   // typing stays typing
    go(false);
  }
  // owner 2026-12-22: "page open hote hi bolna shuru kare". Browsers allow sound only after the visitor's first
  // touch/click/key. So his voice starts at the very first one, whatever it is: a finger lifted after starting to
  // scroll, a mouse button, a key. Only when the browser says the page may play sound now (userActivation), so a
  // refused attempt never breaks the silent preview; a browser without that check waits for a tap as before.
  var FIRST = ["pointerdown", "pointerup", "touchend", "mousedown", "keydown"];
  function firstTouch(e) {
    if (talking || !panel) return;
    var t = e.target;
    if ((panel && panel.contains(t)) || (bub && bub.contains(t))) return;     // the tile / bubble handle their own taps
    if (t && t.closest && t.closest("input,select,textarea,option,[contenteditable]")) return;   // typing stays typing
    var ua = navigator.userActivation;
    if (!ua || !ua.isActive) return;
    go(false);
  }
  function onScroll() {
    warmUp();
    // he has said his line and the visitor reads on: fold the bubble away, the tile stays
    if (!bubGone && !full && Date.now() - openedAt > 2500 && Math.abs(window.scrollY - openY) > 220) foldBubble();
  }
  function unlisten() {
    document.removeEventListener("click", anyTap, true);
    FIRST.forEach(function (n) { document.removeEventListener(n, firstTouch, true); });
    window.removeEventListener("wheel", warmUp, true);
    window.removeEventListener("touchmove", warmUp, true);
  }
  function close() {
    gone = true; unlisten();
    window.removeEventListener("scroll", onScroll, true);
    try { if (frame && frame.contentWindow) frame.contentWindow.postMessage({ type: "lina:stop" }, location.origin); } catch (x) {}
    if (panel) { panel.remove(); panel = null; frame = null; }
    if (bub) { bub.remove(); bub = null; }
    if (fm) { fm.remove(); fm = null; }
    if (cc) { cc.remove(); cc = null; }
    launcher(true);
  }

  // Tile: tap = open the sheet; drag = move it (it snaps to the nearer side). Grabber: tap or drag down = back to tile.
  function dragTile(hit) {
    var sx = 0, sy = 0, moved = false, on = false, y0 = 0;
    hit.addEventListener("pointerdown", function (e) {
      on = true; moved = false; sx = e.clientX; sy = e.clientY;
      y0 = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--pb-y")) || 0;
      try { hit.setPointerCapture(e.pointerId); } catch (x) {}
    });
    hit.addEventListener("pointermove", function (e) {
      if (!on) return;
      var dx = e.clientX - sx, dy = e.clientY - sy;
      if (!moved && Math.abs(dx) + Math.abs(dy) < 8) return;
      if (!moved) { moved = true; panel.classList.add("drag"); showBubble(false); }
      panel.style.transform = "translate(" + dx + "px," + dy + "px)";
    });
    hit.addEventListener("pointerup", function () {
      if (!on) return; on = false;
      // the tap that opens the card must not also land in it: the browser's click of the same tap comes after this
      // pointerup, when the tile is already the full card, and pressed a chip under the finger ("On-road price batao")
      if (!moved) { panel.classList.add("opening"); setTimeout(function () { if (panel) panel.classList.remove("opening"); }, 500); go(true); return; }
      var r = panel.getBoundingClientRect(), left = r.left + r.width / 2 < window.innerWidth / 2;
      var base = parseFloat(getComputedStyle(panel).bottom) - y0;              // bottom without the visitor's offset
      var y = Math.max(0, Math.min(window.innerHeight - r.height - base - 70, window.innerHeight - r.bottom - base));
      panel.classList.remove("drag");
      panel.style.transform = "";
      panel.classList.toggle("left", left); if (bub) bub.classList.toggle("left", left);
      document.documentElement.style.setProperty("--pb-y", y + "px");
      try { sessionStorage.setItem("pb_tile", JSON.stringify({ left: left, y: y })); } catch (x) {}
      setTimeout(function () { if (!full) showBubble(!bubGone); posForm(); }, 300);
    });
    hit.addEventListener("pointercancel", function () { on = false; panel.classList.remove("drag"); panel.style.transform = ""; });
    hit.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(true); } });
  }
  function dragGrabber(gr) {
    var sy = 0, on = false, dy = 0;
    gr.addEventListener("pointerdown", function (e) { on = true; sy = e.clientY; dy = 0; try { gr.setPointerCapture(e.pointerId); } catch (x) {} });
    gr.addEventListener("pointermove", function (e) {
      if (!on) return; dy = Math.max(0, e.clientY - sy);
      if (dy > 4) { panel.classList.add("drag"); panel.style.transform = "translateY(" + dy + "px)"; }
    });
    var up = function () {
      if (!on) return; on = false;
      panel.classList.remove("drag"); panel.style.transform = "";
      if (dy < 4 || dy > 70) setMode(false);            // a tap, or a real pull down: back to the tile
    };
    gr.addEventListener("pointerup", up);
    gr.addEventListener("pointercancel", up);
    gr.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " " || e.key === "Escape") { e.preventDefault(); setMode(false); } });
  }

  // ------------------------------------------------------------------ details popup (owner 2026-12-23)
  // "customer Neha ko details bataye, Neha bharti jaaye; website ka form bhar sake to woh; warna side me naya popup;
  //  attractive, transparent, user ko na lage form khul raha hai; phone me chhota; smooth". The card (leadForm.ts) sends
  // lina:form {op: fill | sending | submit | done | failed, fields}. Here: a small frosted-glass note beside Neha that
  // writes each detail in as she hears it, the same details written into the website's own form live, and on submit
  // the website's form is sent in the background (no page reload) when it has everything it needs; else the card files
  // the lead through /lina/api/lead (Bitrix). Tap a value to correct it.
  var fm = null, fmData = {}, fmShown = {}, fmMin = false, fmState = "", fmTimer = 0;
  var FM_ROWS = [["interest", "Interest"], ["name", "Naam"], ["mobile", "Mobile"], ["email", "Email"], ["showroom", "Showroom"],
    ["variant", "Variant"], ["budget", "Budget"], ["fuel", "Fuel"], ["appointment", "Preferred date"], ["timeline", "Kab tak"], ["finance", "Finance"], ["exchange", "Exchange"]];
  var FM_CAR = { uchyryder: "Urban Cruiser Hyryder", hyryder: "Urban Cruiser Hyryder" };
  var ICON_OK = '<svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#16a34a"/><path d="m7 12.5 3.2 3.2L17 9" stroke="#fff" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  css.textContent +=
    "#pb-f{position:fixed;z-index:2147483003;width:292px;max-width:calc(var(--pb-vw,100vw) - 20px);color:#111;font:13px/1.35 system-ui,-apple-system,Segoe UI,sans-serif;" +
    "background:linear-gradient(160deg,rgba(255,255,255,.80),rgba(255,255,255,.60));-webkit-backdrop-filter:blur(18px) saturate(1.5);backdrop-filter:blur(18px) saturate(1.5);" +
    "border:1px solid rgba(255,255,255,.7);border-radius:18px;box-shadow:0 12px 36px rgba(17,24,39,.22),inset 0 1px 0 rgba(255,255,255,.8);overflow:hidden;" +
    "transition:opacity .35s " + EASE + ",transform .45s " + EASE + ",left .45s " + EASE + ",bottom .45s " + EASE + ",width .45s " + EASE + "}" +
    "#pb-f.off{opacity:0;transform:translateY(14px) scale(.96);pointer-events:none}" +
    "#pb-f .fh{display:flex;align-items:center;gap:9px;padding:10px 10px 8px 12px}" +
    "#pb-f .av{width:28px;height:28px;border-radius:50%;object-fit:cover;object-position:50% 20%;box-shadow:0 0 0 2px #fff,0 0 0 3.5px #eb0a1e;flex:none}" +
    "#pb-f .fh div{flex:1;min-width:0}#pb-f .fh b{display:block;font:700 13px system-ui}" +
    "#pb-f .fh small{display:block;color:#4b5563;font:500 11px system-ui;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
    "#pb-f .fm{position:relative;width:26px;height:26px;border:0;border-radius:50%;background:rgba(17,24,39,.07);color:#374151;cursor:pointer;font:700 15px/1 system-ui;flex:none}" +
    "#pb-f .fr{display:flex;flex-direction:column;gap:2px;padding:0 8px 4px}" +
    "#pb-f .r{display:flex;align-items:baseline;gap:8px;padding:5px 6px;border-radius:10px;animation:pb-fin .5s " + EASE + "}" +
    "#pb-f .r span{width:66px;flex:none;color:#6b7280;font:600 10.5px system-ui;text-transform:uppercase;letter-spacing:.03em}" +
    "#pb-f .r b{flex:1;min-width:0;font:650 14px system-ui;color:#111;outline:0;border-radius:6px;padding:1px 4px;margin:-1px -4px;overflow-wrap:anywhere}" +
    "#pb-f .r b[contenteditable]:focus{background:#fff;box-shadow:0 0 0 2px rgba(235,10,30,.35)}" +
    "#pb-f .r.new{background:rgba(235,10,30,.08)}#pb-f .r.new b{color:#b90718}" +
    "#pb-f .r.wait b{color:#9ca3af;font-weight:500;font-style:italic}" +
    "#pb-f .r.wait b::after{content:'';display:inline-block;width:14px;height:3px;margin-left:5px;vertical-align:middle;border-radius:3px;background:linear-gradient(90deg,#eb0a1e 30%,transparent 30%);background-size:200% 100%;animation:pb-fdots 1s linear infinite}" +
    "#pb-f .ff{padding:6px 10px 11px}" +
    "#pb-f .go{width:100%;border:0;border-radius:12px;padding:9px 10px;background:linear-gradient(135deg,#eb0a1e,#c80818);color:#fff;font:700 13px system-ui;cursor:pointer;box-shadow:0 6px 16px rgba(235,10,30,.32);transition:transform .15s}" +
    "#pb-f .go:active{transform:scale(.97)}#pb-f .go[disabled]{opacity:.75;cursor:default}" +
    "#pb-f .ok{display:flex;gap:7px;align-items:flex-start;color:#14532d;font:600 12.5px/1.35 system-ui}#pb-f .ok svg{flex:none;margin-top:1px}" +
    "#pb-f .bad{color:#b91c1c;font:600 12px system-ui;margin-bottom:6px}" +
    "#pb-f .tst{display:inline-block;margin-left:6px;padding:0 5px;border-radius:4px;background:#fde68a;color:#78350f;font:700 9.5px/16px system-ui;letter-spacing:.04em}" +
    "#pb-f.min{width:auto!important;border-radius:999px;cursor:pointer}#pb-f.min .fr,#pb-f.min .ff,#pb-f.min .fh div small,#pb-f.min .fm{display:none}" +
    "#pb-f.min .fh{padding:5px 12px 5px 5px}#pb-f.min .av{width:24px;height:24px}" +
    "@media (max-width:560px){#pb-f{font-size:12px;border-radius:16px}" +
    "#pb-f .fh{padding:7px 8px 5px 9px}#pb-f .av{width:24px;height:24px}" +
    "#pb-f .fr{display:grid;grid-template-columns:1fr 1fr;gap:3px;padding:0 6px 2px}" +
    "#pb-f .r{flex-direction:column;gap:0;padding:4px 6px}#pb-f .r span{width:auto;font-size:11px}#pb-f .r b{font-size:13px}" +
    "#pb-f .ff{padding:4px 8px 8px}#pb-f .go{padding:8px}}" +
    "@keyframes pb-fin{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}" +
    "@keyframes pb-fdots{to{background-position:-200% 0}}" +
    "@media (prefers-reduced-motion:reduce){#pb-f,#pb-f .r{transition:opacity .2s;animation:none}}" +
    ".pb-filled{transition:box-shadow .6s!important;box-shadow:0 0 0 2px rgba(235,10,30,.45)!important}";

  function fmBuild() {
    if (fm) return;
    fm = document.createElement("div");
    fm.id = "pb-f"; fm.className = "off"; fm.setAttribute("role", "region"); fm.setAttribute("aria-live", "polite");
    fm.setAttribute("aria-label", NAME + " ne aapki details note ki");
    fm.innerHTML = '<div class="fh"><img class="av" alt=""><div><b></b><small></small></div><button class="fm" type="button" aria-label="Chhota karein">&#8211;</button></div>' +
      '<div class="fr"></div><div class="ff"></div>';
    fm.querySelector(".av").src = PHOTO;
    fm.querySelector(".fh b").textContent = NAME + " · aapki details";
    fm.querySelector(".fm").onclick = function (e) { e.stopPropagation(); fmMinimise(true); };
    fm.addEventListener("click", function () { if (fm.classList.contains("min")) { fm._expanded = true; fmMinimise(false); } });
    document.body.appendChild(fm);
  }
  function fmMinimise(on) {
    if (on) fm._expanded = false;
    fmMin = on; if (!fm) return;
    fm.classList.toggle("min", on);
    var n = FM_ROWS.filter(function (r) { return fmData[r[0]] && r[0] !== "interest"; }).length;
    fm.querySelector(".fh b").textContent = on ? (fmState === "done" ? "Details bhej di" : n + " details note ki") : NAME + " · aapki details";
    posForm();
  }
  function fmRender(changed) {
    fmBuild();
    var car = FM_CAR[CAR.replace(/^offer_/, "")] || FM_CAR[CAR.replace(/^offer_/, "uc")] || "Toyota";
    fm.querySelector(".fh small").textContent = car + " · " + (fmData.interest || "Test drive");
    var fr = fm.querySelector(".fr"), html = [];
    FM_ROWS.forEach(function (r) {
      var k = r[0], v = fmData[k];
      if (k === "interest") return;
      if (!v && k !== "name" && k !== "mobile") return;             // only what was said, plus the two that are needed
      html.push(k);
    });
    fr.innerHTML = "";
    html.forEach(function (k) {
      var lab = FM_ROWS.filter(function (r) { return r[0] === k; })[0][1], v = fmData[k];
      var row = document.createElement("div"); row.className = "r" + (v ? (changed[k] ? " new" : "") : " wait"); row.dataset.f = k;
      var s = document.createElement("span"); s.textContent = lab;
      var b = document.createElement("b");
      if (v) {
        b.textContent = k === "mobile" ? String(v).replace(/(\d{5})(\d{5})/, "$1 $2") : v;
        if (fmState !== "done" && fmState !== "sending") {
          b.contentEditable = "true"; b.spellcheck = false; b.setAttribute("role", "textbox"); b.setAttribute("aria-label", lab + " theek karein");
          if (k === "mobile") b.setAttribute("inputmode", "numeric");
          b.onkeydown = function (e) { if (e.key === "Enter") { e.preventDefault(); b.blur(); } };
          b.onblur = function () { var nv = b.textContent.trim(); if (nv && nv.replace(/\s/g, "") !== String(fmData[k]).replace(/\s/g, "")) send({ type: "lina:form-edit", field: k, value: nv }); };
        }
      } else b.textContent = "bolkar bataiye";
      row.appendChild(s); row.appendChild(b); fr.appendChild(row);
    });
    setTimeout(function () { if (fm) [].forEach.call(fm.querySelectorAll(".r.new"), function (x) { x.classList.remove("new"); }); }, 1800);
    fmFoot();
    fm.classList.remove("off");
    posForm();
  }
  function fmFoot(test) {
    var ff = fm.querySelector(".ff"), ready = fmData.name && fmData.mobile;
    if (fmState === "done") {
      ff.innerHTML = '<div class="ok">' + ICON_OK + "<span></span></div>";
      ff.querySelector(".ok span").textContent = "Details Galaxy Toyota team ko mil gayi. Team jald hi aapko call karegi.";
      if (test) ff.querySelector(".ok span").insertAdjacentHTML("beforeend", '<i class="tst">TEST</i>');
      return;
    }
    if (!ready) { ff.innerHTML = ""; return; }
    ff.innerHTML = (fmState === "failed" ? '<div class="bad">Nahi gaya. Ek baar dobara bhejiye.</div>' : "") + '<button class="go" type="button"></button>';
    var go = ff.querySelector(".go");
    go.textContent = fmState === "sending" ? "Bhej rahi hoon…" : "Sahi hai, bhej dijiye";
    go.disabled = fmState === "sending";
    go.onclick = function (e) { e.stopPropagation(); send({ type: "lina:ask", text: "Haan, sab sahi hai. Details team ko bhej dijiye." }); };
  }
  // beside Neha: left of the panel / tile on a computer; above the sheet, or beside the tile, on a phone
  function posForm() {
    posCall();
    if (!fm || !panel) return;
    fm.style.maxHeight = "";
    fm.style.overflowY = "";
    fm.classList.toggle("min", fmMin);
    var r = panel.getBoundingClientRect(), W = window.innerWidth, H = window.innerHeight, st = fm.style;
    st.right = "auto"; st.top = "auto";
    var onLeft = r.left + r.width / 2 < W / 2;
    if (MOBILE()) {
      if (full) { st.left = "10px"; st.width = (W - 20) + "px"; st.bottom = (H - r.top + 8) + "px"; }
      else { var w = Math.min(292, W - r.width - 36); st.width = w + "px"; st.left = (onLeft ? r.right + 10 : r.left - 10 - w) + "px"; st.bottom = (H - r.bottom) + "px"; }
    } else {
      st.width = "292px";
      st.left = (onLeft ? r.right + 14 : r.left - 14 - 292) + "px";
      st.bottom = (H - r.bottom) + "px";
    }
    // keyboard open (or a short landscape screen): no room above the sheet for the whole note -> its small pill, back
    // to full size when the room returns (fmMin, the visitor's own choice, is not touched)
    if (MOBILE() && full) {
      var room = r.top - 8 - (visTop() + 6);
      if (!fm.classList.contains("min")) fm._fullH = fm.offsetHeight;    // its full height, measured while full
      var tight = (fm._fullH || 0) > room;
      if (tight && fm._expanded && !fmMin) {
        st.maxHeight = Math.max(100, Math.floor((H - visTop()) * 0.68)) + "px";
        st.overflowY = "auto";
        st.bottom = Math.max(0, H - visTop() - fm.offsetHeight - 8) + "px";
        return;
      }
      fm.classList.toggle("min", fmMin || tight);
      if (!fmMin && tight) st.width = "auto";
      var maxBottom = H - visTop() - fm.offsetHeight - 6;
      if (parseFloat(st.bottom) > maxBottom) st.bottom = Math.max(0, maxBottom) + "px";
    }
    if (fmMin) {                                       // the small pill hugs Neha's side
      st.width = "auto";
      if (!onLeft && !(MOBILE() && full)) st.left = (r.left - (MOBILE() ? 10 : 14) - fm.offsetWidth) + "px";
    }
  }
  // the Call card: the same spot as the details note, just above it when that is open
  function posCall() {
    if (!cc || !panel) return;
    var r = panel.getBoundingClientRect(), W = window.innerWidth, H = window.innerHeight, st = cc.style;
    var onLeft = r.left + r.width / 2 < W / 2, w, left, bottom = H - r.bottom;
    if (MOBILE()) {
      if (full) { w = W - 20; left = 10; bottom = H - r.top + 8; }
      else { w = Math.min(292, W - r.width - 36); left = onLeft ? r.right + 10 : r.left - 10 - w; }
    } else { w = 350; left = onLeft ? r.right + 14 : r.left - 14 - 350; }
    if (fm && !fm.classList.contains("off")) bottom += fm.offsetHeight + 8;
    bottom = Math.max(0, Math.min(bottom, H - visTop() - cc.offsetHeight - 6));   // never above the visible screen
    st.width = w + "px"; st.left = left + "px"; st.bottom = bottom + "px"; st.right = "auto"; st.top = "auto";
  }
  // the website's own form(s) on this page: the same details go in, live (no focus, no scrolling)
  function siteForms() {
    return [].slice.call(document.querySelectorAll("form")).filter(function (f) { return f.querySelector("[name=mobile]") && !(panel && panel.contains(f)); });
  }
  function setVal(el, v) {
    if (!el || v == null || v === "") return;
    if (el.tagName === "SELECT") {
      // exact value / text first; else the option sharing the most real words ("In this Month" = "Within 1 month")
      var want = String(v).toLowerCase(), key = function (x) { return x.toLowerCase().split(/[^a-z0-9]+/).filter(function (w) { return w.length > 2 && !/^(this|the|showroom|with|within|in)$/.test(w); }); };
      var o = [].filter.call(el.options, function (o) { return o.value.toLowerCase() === want || o.text.trim().toLowerCase() === want; })[0];
      if (!o) {
        var best = 0, kw = key(want);
        [].forEach.call(el.options, function (op) {
          if (!op.value) return;
          var ow = key(op.text + " " + op.value), n = kw.filter(function (w) { return ow.some(function (q) { return q.indexOf(w) === 0 || w.indexOf(q) === 0; }); }).length;
          if (n > best) { best = n; o = op; }
        });
      }
      if (!o) return; v = o.value;
    }
    if (el.value === v) return;
    el.value = v;
    el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true }));
    el.classList.add("pb-filled"); setTimeout(function () { el.classList.remove("pb-filled"); }, 1600);
  }
  function fillSite(d) {
    siteForms().forEach(function (f) {
      setVal(f.querySelector("[name=name]"), d.name); setVal(f.querySelector("[name=email]"), d.email);
      setVal(f.querySelector("[name=mobile]"), d.mobile);
      setVal(f.querySelector("[name=finance_required]"), d.finance); setVal(f.querySelector("[name=exchange_required]"), d.exchange);
      setVal(f.querySelector("[name=buying_timeline]"), d.timeline);
      if (d.showroom) {
        var loc = f.querySelector("input[name=location]"); if (loc) loc.value = d.showroom;
        setVal(f.querySelector("select[name=location_display]") || f.querySelector("select:not([name])"), d.showroom);
        [].forEach.call(f.querySelectorAll(".showroom-btn"), function (b) {
          var on = b.getAttribute("data-val") === d.showroom;
          b.classList.toggle("showroom-active", on); b.classList.toggle("bg-[#EB0A1E]", on); b.classList.toggle("border-[#EB0A1E]", on);
          b.classList.toggle("text-white", on); b.classList.toggle("bg-white", !on); b.classList.toggle("border-gray-200", !on);
        });
      }
    });
  }
  // send the website's own form in the background, only when it has everything that form asks for
  function submitSite(d, done) {
    var f = siteForms()[0], page = "";
    // on the real site the full address (with the ad's utm tags, as the website's own leads carry); on a test copy the form's own url
    var u = f && f.querySelector("[name=formurl]"); page = /(^|\.)galaxytoyota\.in$/.test(location.hostname) ? location.href : ((u && u.value) || location.href);
    if (!f || !(d.name && d.mobile && d.email && d.finance && d.exchange && d.timeline)) { done(false, page); return; }
    // only to this site's own address (never another domain); otherwise the card files it through the CRM API
    var dest; try { dest = new URL(f.action, location.href); } catch (x) { dest = null; }
    if (!dest || dest.origin !== location.origin) { done(false, page); return; }
    fillSite(d);
    var c = f.querySelector("input[type=checkbox][required]"); if (c) c.checked = true;   // the customer said yes to sending
    var fd = new FormData(f), sb = f.querySelector("[type=submit][name]"); if (sb) fd.append(sb.name, sb.value || "");
    fetch(f.action, { method: "POST", body: fd, credentials: "same-origin" })
      .then(function (r) { done(r.ok, page); }, function () { done(false, page); });
  }
  function formMsg(m) {
    var d = m.fields || {}, changed = {};
    FM_ROWS.forEach(function (r) { if (d[r[0]] && d[r[0]] !== fmShown[r[0]]) changed[r[0]] = 1; });
    fmData = d; fmShown = Object.assign({}, d);
    if (m.op === "fill") { if (fmState !== "sending") fmState = ""; fillSite(d); }
    else if (m.op === "sending") fmState = "sending";
    else if (m.op === "submit") {
      submitSite(d, function (ok, page) { send({ type: "lina:form-done", ok: ok, via: ok ? "website" : "", page: page }); });
      return;
    }
    else if (m.op === "done") fmState = "done";
    else if (m.op === "failed") fmState = "failed";
    if (fmMin && m.op === "fill") fmMinimise(false);
    fmRender(changed);
    if (m.op === "done") { fmFoot(m.test); clearTimeout(fmTimer); fmTimer = setTimeout(function () { fmMinimise(true); }, 9000); }
  }

  // ------------------------------------------------------------------ Call card (owner 2026-12-23)
  // "Moti Nagar se connect karo": like Arjun's, but small and in this board's style (Arjun's big sheet covered the
  // screen): one frosted-glass row beside Neha, the place, number and hours, and a green Call button that opens the
  // phone's dialer with the number. It sits above the details note when that is open; it never covers her face.
  var cc = null, ccTimer = 0;
  var ICON_PH = '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M6.6 10.8a15.2 15.2 0 0 0 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1A17 17 0 0 1 3 4c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1z"/></svg>';
  var ICON_PIN = '<svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z"/></svg>';
  css.textContent +=
    "#pb-c{position:fixed;z-index:2147483004;width:292px;display:flex;align-items:center;gap:9px;padding:8px 8px 8px 9px;color:#111;font:13px/1.3 system-ui,-apple-system,Segoe UI,sans-serif;" +
    "background:linear-gradient(160deg,rgba(255,255,255,.84),rgba(255,255,255,.64));-webkit-backdrop-filter:blur(18px) saturate(1.5);backdrop-filter:blur(18px) saturate(1.5);" +
    "border:1px solid rgba(255,255,255,.7);border-radius:18px;box-shadow:0 12px 32px rgba(17,24,39,.22),inset 0 1px 0 rgba(255,255,255,.8);" +
    "transition:opacity .35s " + EASE + ",transform .45s " + EASE + ",left .45s " + EASE + ",bottom .45s " + EASE + "}" +
    "#pb-c.off{opacity:0;transform:translateY(12px) scale(.96);pointer-events:none}" +
    "#pb-c .ci{position:relative;flex:none;width:34px;height:34px;border-radius:50%;display:grid;place-items:center;color:#fff;background:linear-gradient(135deg,#22c55e,#15803d)}" +
    "#pb-c .ci::after{content:'';position:absolute;inset:-4px;border-radius:50%;border:2px solid rgba(34,197,94,.55);animation:pb-ring 1.6s ease-out infinite}" +
    "#pb-c .ct{flex:1;min-width:0}#pb-c .ct b{display:block;font:700 13.5px system-ui;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
    "#pb-c .ct small{display:block;color:#4b5563;font:500 11px system-ui;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
    "#pb-c .cm{flex:none;width:32px;height:32px;border-radius:50%;display:grid;place-items:center;color:#374151;background:rgba(17,24,39,.07)}" +
    "#pb-c .cb{flex:none;display:flex;align-items:center;gap:5px;height:34px;padding:0 13px;border-radius:999px;color:#fff;text-decoration:none;font:700 13px system-ui;" +
    "background:linear-gradient(135deg,#22c55e,#16a34a);box-shadow:0 6px 16px rgba(22,163,74,.38);transition:transform .15s}#pb-c .cb:active{transform:scale(.95)}" +
    "#pb-c .cx{position:absolute;top:-8px;right:-8px;width:22px;height:22px;border:0;border-radius:50%;padding:0;display:grid;place-items:center;background:#111;color:#fff;cursor:pointer;box-shadow:0 2px 6px rgba(0,0,0,.3)}" +
    "#pb-c .cx svg{width:9px;height:9px}" +
    "@keyframes pb-ring{0%{transform:scale(.85);opacity:1}100%{transform:scale(1.35);opacity:0}}" +
    "@media (max-width:560px){#pb-c{padding:7px 7px 7px 8px;border-radius:16px}#pb-c .ci{width:30px;height:30px}#pb-c .cb{height:32px;padding:0 12px}}" +
    "@media (prefers-reduced-motion:reduce){#pb-c{transition:opacity .2s}#pb-c .ci::after{animation:none}}";
  function callCard(m) {
    var acts = m.acts || [], dial = acts.filter(function (a) { return /^tel:\+?\d{10,13}$/.test(a.href); })[0];
    if (!dial) return;
    var map = acts.filter(function (a) { return /^https:\/\//.test(a.href); })[0];
    if (!cc) {
      cc = document.createElement("div");
      cc.id = "pb-c"; cc.className = "off"; cc.setAttribute("role", "region"); cc.setAttribute("aria-live", "polite");
      cc.innerHTML = '<span class="ci">' + ICON_PH + '</span><div class="ct"><b></b><small></small></div>' +
        '<a class="cm" target="_blank" rel="noopener noreferrer" aria-label="Map par dekhein">' + ICON_PIN + '</a>' +
        '<a class="cb">' + ICON_PH + '<span>Call</span></a><button class="cx" type="button" aria-label="Band karein">' + ICON_X + "</button>";
      cc.querySelector(".cx").onclick = function (e) { e.stopPropagation(); hideCall(); };
      document.body.appendChild(cc);
    }
    var num = dial.href.slice(4), pretty = num.replace(/^\+91(\d{5})(\d{5})$/, "+91 $1 $2");
    cc.querySelector(".ct b").textContent = dial.label || "Galaxy Toyota";         // the place in full; the brand is in the voice
    cc.querySelector(".ct small").textContent = pretty + (m.hours ? " · " + m.hours : "");
    var cb = cc.querySelector(".cb"); cb.href = dial.href; cb.setAttribute("aria-label", (dial.label || "") + " ko call karein, " + pretty);
    var cm = cc.querySelector(".cm"); if (map) { cm.href = map.href; cm.style.display = ""; } else cm.style.display = "none";
    cc.classList.remove("off");
    posForm();
    clearTimeout(ccTimer); ccTimer = setTimeout(hideCall, 90000);
  }
  function hideCall() { if (cc) cc.classList.add("off"); }

  window.addEventListener("message", function (e) {
    if (!frame || e.source !== frame.contentWindow || !e.data) return;
    var t = e.data.type;
    if (t === "lina:standby-ready") { ready = true; waitNote(false); queued.splice(0).forEach(send); }
    else if (t === "lina:warm-ready") {                 // live face, waiting for a tap
      warmReady = true; if (!clipTalk) { hideOv(); if (vid) vid.pause(); }
      if (!vid) autoVoice();                             // Neha (no clip): talk at once where the browser allows sound
    }
    else if (t === "lina:need-tap") {                    // started without a tap but the browser still holds her sound
      needTap = true; bubbleCta(false); showBubble(true);
      FIRST.forEach(function (n) { document.addEventListener(n, resumeTap, { capture: true, passive: true }); });
    }
    else if (t === "lina:warm-ended") { warmReady = false; if (!talking) { showOv(); playIdle(); } }
    else if (t === "lina:live") { live = true; if (clipTalk && clipDone) handOver(); }
    else if (t === "lina:close") close();
    else if (t === "lina:form") formMsg(e.data);
    else if (t === "lina:call") callCard(e.data);
  });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && full && panel) setMode(false); });

  function open() {
    if (gone || panel || document.getElementById("lina-p")) return;
    place();
    var saved = null;
    try { saved = JSON.parse(sessionStorage.getItem("pb_tile") || "null"); } catch (x) {}
    if (saved && typeof saved.y === "number") document.documentElement.style.setProperty("--pb-y", saved.y + "px");

    panel = document.createElement("div");
    panel.id = "pb-p";
    panel.className = "enter" + (saved && saved.left === false ? "" : " left");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", NAME + ", Galaxy Toyota virtual assistant");
    frame = document.createElement("iframe");
    frame.title = NAME;
    frame.allow = "microphone; autoplay";
    frame.src = ME + "/lina/embed?car=" + encodeURIComponent(CAR) + "&standby=1&mode=mini";
    panel.appendChild(frame);
    ov = document.createElement("div");
    ov.className = "ov";
    ov.innerHTML = '<div class="st"><div class="ph"></div><div class="sh"></div><div class="nm"></div><div class="cap"></div></div>';
    ov.querySelector(".ph").style.backgroundImage = "url(" + (CLIP_POSTER || PHOTO) + ")";
    if (CLIP_GREET) {                                    // his own recorded face: greeting (silent + subtitles), then idle
      vid = document.createElement("video");
      vid.className = "cl"; vid.muted = true; vid.playsInline = true; vid.setAttribute("playsinline", ""); vid.preload = "auto";
      if (CLIP_POSTER) vid.poster = CLIP_POSTER;
      vid.onended = clipEnded;
      ov.querySelector(".st").insertBefore(vid, ov.querySelector(".sh"));
    }
    ov.querySelector(".nm").innerHTML = "<span></span><small><i></i>Galaxy Toyota · Online</small>";
    ov.querySelector(".nm span").textContent = NAME;
    ov.onclick = function () { go(true); };
    panel.appendChild(ov);

    var hit = document.createElement("button");
    hit.className = "hit"; hit.type = "button"; hit.setAttribute("aria-label", NAME + " se baat karein");
    panel.appendChild(hit); dragTile(hit);
    var tl = document.createElement("div"); tl.className = "tl"; tl.innerHTML = "<span></span>"; panel.appendChild(tl);
    var gr = document.createElement("button");
    gr.className = "gr"; gr.type = "button"; gr.setAttribute("aria-label", "Chhota karein");
    panel.appendChild(gr); dragGrabber(gr);
    var x = document.createElement("button");
    x.className = "x"; x.type = "button"; x.setAttribute("aria-label", "Band karein"); x.innerHTML = ICON_X;
    x.onclick = function (e) { e.stopPropagation(); close(); };
    panel.appendChild(x);
    document.body.appendChild(panel);
    tileLabel("Baat karein", false);
    var lv = document.createElement("div"); lv.className = "lv"; lv.innerHTML = "<b></b>LIVE"; panel.appendChild(lv);
    [2500, 12000, 30000, 60000].forEach(function (ms) {
      setTimeout(function () {
        if (!panel || full || talking) return;
        panel.classList.remove("nudge"); void panel.offsetWidth; panel.classList.add("nudge");
        setTimeout(function () { if (panel) panel.classList.remove("nudge"); }, 950);
      }, ms);
    });

    bub = document.createElement("div");
    bub.id = "pb-bub"; bub.className = "off" + (saved && saved.left === false ? "" : " left");
    bub.setAttribute("role", "button"); bub.tabIndex = 0;
    bub.setAttribute("aria-label", NAME + " ka message. Tap karke baat karein");
    bub.innerHTML = '<div class="hd"><span></span>' + ICON_TICK + '<small>· Galaxy Toyota</small></div><p class="tx"></p><div class="cta"></div>' +
      '<button class="bx" type="button" aria-label="Message band karein">' + ICON_X + "</button>";
    bub.querySelector(".hd span").textContent = NAME;
    bubbleCta(false);
    bub.onclick = function () { go(true); };
    bub.onkeydown = function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(true); } };
    bub.querySelector(".bx").onclick = function (e) { e.stopPropagation(); foldBubble(); };
    document.body.appendChild(bub);

    launcher(false);
    openedAt = Date.now(); openY = window.scrollY;
    requestAnimationFrame(function () { requestAnimationFrame(function () { if (panel) panel.classList.remove("enter"); }); });
    setTimeout(function () { if (!full && !bubGone) showBubble(true); }, 350);
    if (vid) autoGreet();
    else warmUp();   // Neha (2026-12-22): no recorded clip; the card warms at once and her lips say the greeting silently
    var i = 0;
    (function type() {
      if (!panel || talking) return;
      var t = HELLO.slice(0, ++i); bubbleText(t); var c = ov && ov.querySelector(".cap"); if (c) c.textContent = t;
      if (i < HELLO.length) setTimeout(type, 34);
      else setTimeout(function () { if (!talking && !full) foldBubble(); }, 8000);   // said once; then only the tile
    })();
    document.addEventListener("click", anyTap, true);
    FIRST.forEach(function (n) { document.addEventListener(n, firstTouch, { capture: true, passive: true }); });
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("wheel", warmUp, { capture: true, passive: true });
    window.addEventListener("touchmove", warmUp, { capture: true, passive: true });
    window.addEventListener("resize", function () { if (panel) { place(); posForm(); } });
    // the keyboard and pinch zoom change only the visual viewport (no window resize on Android Chrome or iOS Safari)
    if (window.visualViewport) {
      var vvT = 0, onVV = function () { cancelAnimationFrame(vvT); vvT = requestAnimationFrame(function () { fitView(); if (panel) { posForm(); setTimeout(posForm, 480); } }); };   // again after the card has moved (.45 s)
      window.visualViewport.addEventListener("resize", onVV);
      window.visualViewport.addEventListener("scroll", onVV);
    }
    // Neha (2026-12-22): no Simli, so a warm session is free (Gemini only): connect right away, silent and without a mic,
    // so her greeting starts the moment the visitor first touches the page
    warmUp();
  }
  // open as soon as the page is parsed (not after every image and ad script has loaded: that was slow on these pages)
  // owner 2026-12-22 "quick popup khule": she opens the moment the page body exists (no wait for the corner bubble
  // script, no extra delay); the corner bubble, when it arrives later, stays hidden while she is on the page
  function whenReady() {
    if (!document.body) { setTimeout(whenReady, 30); return; }
    open();
    var n = 0, iv = setInterval(function () { if (panel) launcher(false); if (++n > 40) clearInterval(iv); }, 250);
  }
  // open now (the body is enough); the site's own bottom bar may come later, so her place is checked again then
  whenReady();
  document.addEventListener("DOMContentLoaded", function () { if (panel) place(); }, { once: true });
  window.addEventListener("load", function () { if (panel) place(); }, { once: true });
})();
