/* Lina's website bubble (Galaxy Toyota test, 2026-12-20), laid out like Neha's: gate_lina.mjs adds this script to the
   dealer site mirror. A round photo of Lina sits in the corner; a click opens her card (/lina/embed, in an iframe) and the
   "Lina se poochhiye..." board of questions over the dimmed page. Close removes the iframe, which ends the Simli and
   Gemini sessions (the card cleans up on pagehide). */
(function () {
  if (window.__linaBubble) return; window.__linaBubble = 1;
  var Q = [
    ["₹", "Hyryder ka offer kya hai?"], ["⚙", "Hyryder test drive book karni hai"],
    ["\u{1F697}", "Sabse sasta variant kaunsa hai?"], ["\u{1F3A8}", "Kaunse colours milte hain?"],
    ["\u{1F343}", "Hybrid ka mileage kitna hai?"], ["\u{26FD}", "CNG variant ki price?"]
  ];
  var css = document.createElement("style");
  css.textContent =
    /* launcher: her face, a soft live ring, an online dot, and a label */
    "#lina-b{position:fixed;left:22px;bottom:22px;z-index:2147483000;display:flex;align-items:center;gap:12px;cursor:pointer;font:600 14px system-ui,sans-serif;-webkit-tap-highlight-color:transparent}" +
    "#lina-b .av{position:relative;width:72px;height:72px}" +
    "#lina-b .ph{position:absolute;inset:0;border-radius:50%;background:#000 url(/lina/neha/poster.jpg) center 20%/cover;border:3px solid #fff;box-shadow:0 10px 28px rgba(0,0,0,.35);transition:transform .2s}" +
    "#lina-b:hover .ph{transform:scale(1.06)}" +
    "#lina-b .rg{position:absolute;inset:-6px;border-radius:50%;border:3px solid #eb0a1e;animation:lina-r 2.2s ease-out infinite}" +
    "#lina-b .on{position:absolute;right:3px;bottom:3px;width:16px;height:16px;border-radius:50%;background:#22c55e;border:3px solid #fff}" +
    "#lina-b .tx{background:#111;color:#fff;padding:10px 14px;border-radius:999px;box-shadow:0 8px 22px rgba(0,0,0,.25);white-space:nowrap}" +
    "#lina-b .tx small{display:block;font-weight:500;font-size:11px;opacity:.75}" +
    "@keyframes lina-r{0%{transform:scale(.92);opacity:.9}100%{transform:scale(1.25);opacity:0}}" +
    /* the teaser, once */
    "#lina-t{position:fixed;left:22px;bottom:110px;z-index:2147483000;max-width:260px;background:#fff;color:#111;border-radius:18px 18px 18px 4px;padding:12px 34px 12px 14px;font:14px/1.35 system-ui,sans-serif;box-shadow:0 12px 30px rgba(0,0,0,.22);animation:lina-tin .35s ease-out;cursor:pointer}" +
    "#lina-t b{display:block;margin-bottom:2px}#lina-t .tc{position:absolute;right:8px;top:6px;border:0;background:none;font:18px system-ui;color:#888;cursor:pointer}" +
    "@keyframes lina-tin{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}" +
    /* the open card */
    "#lina-dim{position:fixed;inset:0;z-index:2147482999;background:rgba(15,17,20,.35);backdrop-filter:blur(1.5px)}" +
    "#lina-p{position:fixed;left:22px;bottom:22px;z-index:2147483001;width:400px;max-width:calc(100vw - 24px);height:min(720px,calc(100vh - 44px));border-radius:26px;overflow:hidden;background:#0e1013;box-shadow:0 24px 60px rgba(0,0,0,.45);animation:lina-tin .3s ease-out}" +
    "#lina-p iframe{width:100%;height:100%;border:0;display:block}" +
    /* the board of questions, desktop only */
    "#lina-q{position:fixed;left:calc(50% - 120px);top:50%;transform:translateY(-50%);z-index:2147483001;width:min(660px,calc(100vw - 480px));padding:30px;border-radius:26px;background:rgba(20,22,26,.72);backdrop-filter:blur(14px);color:#fff;font:15px system-ui,sans-serif;box-shadow:0 20px 50px rgba(0,0,0,.35);animation:lina-tin .35s ease-out}" +
    "#lina-q h3{margin:0 0 6px;font:800 30px system-ui,sans-serif;letter-spacing:-.3px}#lina-q h3 span{color:#ff3b47}#lina-q p{margin:0 0 20px;opacity:.85}" +
    "#lina-q .g{display:grid;grid-template-columns:1fr 1fr;gap:12px}" +
    "#lina-q .t{display:flex;align-items:center;gap:14px;padding:12px;border-radius:16px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);color:#fff;font:600 15px system-ui;text-align:left;cursor:pointer;transition:background .15s,transform .15s}" +
    "#lina-q .t:hover{background:rgba(235,10,30,.25);transform:translateY(-1px)}" +
    "#lina-q .t i{flex:none;width:42px;height:42px;border-radius:12px;background:#eb0a1e;display:flex;align-items:center;justify-content:center;font-style:normal;font-size:18px}" +
    "#lina-q .c{position:absolute;right:16px;top:16px;width:34px;height:34px;border-radius:50%;border:1px solid rgba(255,255,255,.4);background:rgba(0,0,0,.25);color:#fff;font:20px/30px system-ui;cursor:pointer}" +
    "@media (max-width:900px){#lina-q{display:none}}" +
    /* phones: the card is the whole screen */
    "@media (max-width:560px){#lina-p{left:0;bottom:0;width:100vw;max-width:100vw;height:100dvh;border-radius:0}#lina-b .tx{display:none}#lina-b{left:16px;bottom:16px}#lina-t{left:16px;bottom:100px}}";
  document.head.appendChild(css);
  var b = document.createElement("div");
  b.id = "lina-b";
  b.setAttribute("role", "button");
  b.setAttribute("aria-label", "Neha se video chat karein");
  b.innerHTML = '<div class="av"><span class="rg"></span><div class="ph"></div><span class="on"></span></div><div class="tx">Neha se baat karein<small>Video chat \u00b7 Online</small></div>';
  var p = null, dim = null, board = null, teaser = null;
  function closeBoard() { if (board) { board.remove(); board = null; } if (dim) { dim.remove(); dim = null; } }
  function close() { closeBoard(); if (p) { p.remove(); p = null; } b.style.display = ""; }
  function hideTeaser() { if (teaser) { teaser.remove(); teaser = null; } try { localStorage.setItem("lina_teased", "1"); } catch (x) {} }
  b.onclick = function () {
    if (p) return;
    hideTeaser();
    dim = document.createElement("div"); dim.id = "lina-dim"; dim.onclick = closeBoard; document.body.appendChild(dim);
    p = document.createElement("div");
    p.id = "lina-p";
    p.innerHTML = '<iframe src="/lina/embed" allow="microphone; autoplay" title="Neha"></iframe>';
    document.body.appendChild(p);
    board = document.createElement("div");
    board.id = "lina-q";
    board.innerHTML = '<button class="c" aria-label="Close">\u00d7</button><h3><span>Neha</span> se poochhiye...</h3><p>Sawaal par tap kijiye, ya seedha bolkar poochhiye.</p><div class="g"></div>';
    var g = board.querySelector(".g");
    Q.forEach(function (q) {
      var t = document.createElement("button"); t.className = "t";
      t.innerHTML = "<i></i><span></span>"; t.querySelector("i").textContent = q[0]; t.querySelector("span").textContent = q[1];
      t.onclick = function () { var f = p && p.querySelector("iframe"); if (f) f.contentWindow.postMessage({ type: "lina:ask", text: q[1] }, location.origin); closeBoard(); };
      g.appendChild(t);
    });
    board.querySelector(".c").onclick = closeBoard;
    document.body.appendChild(board);
    b.style.display = "none";
  };
  // a teaser once, after 6 s, never again after it is closed or the card was opened
  setTimeout(function () {
    try { if (localStorage.getItem("lina_teased")) return; } catch (x) {}
    if (p) return;
    teaser = document.createElement("div"); teaser.id = "lina-t";
    teaser.innerHTML = '<button class="tc" aria-label="Close">\u00d7</button><b>Hi! Main Neha hoon \ud83d\udc4b</b>Hyryder ka offer, price ya features \u2014 bolkar poochhiye.';
    teaser.querySelector(".tc").onclick = function (e) { e.stopPropagation(); hideTeaser(); };
    teaser.onclick = function () { b.onclick(); };
    document.body.appendChild(teaser);
  }, 6000);

  /* The dialer opens from a hidden frame: navigating this page to tel: fires beforeunload, and Simli's video connection
     (LiveKit) hangs up on it, so her face froze after "Okhla se connect karo" (2026-12-20). */
  function dial(href) {
    var f = document.getElementById("lina-dialer");
    if (!f) { f = document.createElement("iframe"); f.id = "lina-dialer"; f.style.display = "none"; document.body.appendChild(f); }
    try { f.src = href; } catch (x) {}
  }
  function mine(n) { return n.nodeType === 1 && /^lina-/.test(n.id || ""); }
  var swapping = null;
  function swap(url, push) {
    if (url.origin !== location.origin || /^\/lina(\/|$)/.test(url.pathname)) return;
    swapping = fetch(url.pathname + url.search, { credentials: "same-origin" }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status); return r.text();
    }).then(function (html) {
      var doc = new DOMParser().parseFromString(html, "text/html");
      var first = document.body.firstChild;
      Array.prototype.slice.call(document.body.childNodes).forEach(function (n) { if (!mine(n)) document.body.removeChild(n); });
      first = document.body.firstChild;
      Array.prototype.slice.call(doc.body.childNodes).forEach(function (n) {
        if (n.nodeType === 1 && n.tagName === "SCRIPT") return;
        document.body.insertBefore(document.importNode(n, true), first);
      });
      if (doc.title) document.title = doc.title;
      if (push) history.pushState({ lina: 1 }, "", url.pathname + url.search);
      window.scrollTo(0, 0);
    }).catch(function (err) { try { console.warn("[lina] page not swapped:", err && err.message); } catch (x) {} })
      .then(function () { swapping = null; });
  }
  document.addEventListener("click", function (ev) {
    var a = ev.target && ev.target.closest ? ev.target.closest("a[href]") : null;
    if (!a || !p || ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || a.target === "_blank") return;
    var u; try { u = new URL(a.getAttribute("href"), location.href); } catch (x) { return; }
    if (u.origin !== location.origin || /\.[a-z0-9]{2,5}$/i.test(u.pathname)) return;
    ev.preventDefault();
    if (u.pathname !== location.pathname) swap(u, true);
  }, true);
  window.addEventListener("popstate", function () { if (p) swap(new URL(location.href), false); else location.reload(); });

  window.addEventListener("message", function (e) {
    if (e.origin !== location.origin || !e.data) return;
    // the card asks the page to open the dialer (a tel: link inside an iframe may not open it)
    if (e.data.type === "lina:close") close();
    if (e.data.type === "lina:dial" && /^tel:\+?\d{10,13}$/.test(e.data.href)) dial(e.data.href);
    // "Book Test Drive": the site's own page, on this site only
    if (e.data.type === "lina:nav" && /^\/[a-z0-9\-\/]*$/i.test(e.data.href)) { closeBoard(); swap(new URL(e.data.href, location.origin), true); }
    // the page her answer is about (the test bot's page picker, like Neha's)
    if (e.data.type === "lina:page" && typeof e.data.path === "string" && /^\/[a-z0-9\-\/_]*$/i.test(e.data.path) && e.data.path !== location.pathname) {
      closeBoard(); swap(new URL(e.data.path, location.origin), true);
    }
  });
  (document.body ? document.body.appendChild(b) : document.addEventListener("DOMContentLoaded", function () { document.body.appendChild(b); }));
})();
