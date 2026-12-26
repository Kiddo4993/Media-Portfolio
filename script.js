/* The timeline.
   One number, `pos`, is the pixel of the track that sits under the playhead.
   Dragging, throwing, playing and flying all just change `pos`; the monitor,
   the title and the strip are drawn from it every frame, so
   they can't drift apart and any motion can be caught halfway through.
   The ring, spiral and wall work the same way from `reel.u`, counted in shots. */
(() => {
  "use strict";

  /* ---- Feel: change these to taste ---- */
  const FEEL = {
    pxPerSec: 14,       // how wide one second of film is
    gap: 150,           // px between clips; the page wipe happens across it
    glide: 0.34,        // seconds of carry after a throw. Higher is icier
    maxThrow: 2600,     // px/s
    edge: 0.28,         // resistance past either end
    fly: 950,           // ms to travel to another film
    // The ring. Speeds are in shots per 60th of a second.
    steer: 0.12,        // top speed when the cursor is at the very edge
    dead: 0.16,         // middle part of the screen where the cursor does nothing
    coast: 0.93,        // speed kept each 60th of a second. Higher coasts longer
    scroll: 0.0007,     // turn per pixel of page scroll: one wheel notch is about one shot
    maxSpin: 0.3,       // top speed of a throw
    curl: 1500,         // ms for the opening strip to bend into a ring
  };

  const $ = (id) => document.getElementById(id);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  // Accelerate away, settle in.
  const travel = (x) => (x < 0.5 ? 8 * x ** 4 : 1 - (-2 * x + 2) ** 4 / 2);

  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const saveData = !!(navigator.connection && navigator.connection.saveData);
  // The same two queries as style.css: anything that isn't wide, and phones on their side.
  const wideScreen = matchMedia("(min-width: 861px) and (min-height: 561px) and (min-aspect-ratio: 1/1)");
  const small = { get matches() { return !wideScreen.matches; } };
  const flat = matchMedia("(max-height: 560px) and (min-aspect-ratio: 1/1)");
  const root = document.documentElement;
  const ink = getComputedStyle(root).getPropertyValue("--ink").trim(), paper = getComputedStyle(root).getPropertyValue("--paper").trim();
  const hero = $("top"), strip = $("strip"), ctx = strip.getContext("2d");

  const films = window.FILMS.filter((f) => window.MEDIA[f.id])
    .map((f) => ({ ...f, ...window.MEDIA[f.id], dir: `media/${f.id}/` }));
  let end = 0;
  films.forEach((f, i) => {
    f.x0 = i ? end + FEEL.gap : 0;
    f.x1 = end = f.x0 + f.dur * FEEL.pxPerSec;
    f.levels = Array.from(f.peaks, (c) => parseInt(c, 36) / 35);
    f.stripImg = new Image();
    f.stripImg.src = f.dir + "strip.jpg";
    f.stripImg.onload = () => (dirty = true);
    f.sheets = new Map();
  });

  /* ---- State ---- */
  let pos = 0, vel = 0, dirty = true;
  let mode = "idle";              // idle | drag | glide | spring | fly | play
  let target = 0, flight = null, active = 0, time = 0;
  let wantPlay = !calm.matches && !saveData;
  let view = "ring", theatre = false, settleId = 0, W = 0, H = 0, headX = 0, headTo = 0, dpr = 1;

  /* ---- Two scenes: one each side of a cut ---- */
  const scenes = [0, 1].map(() => {
    const el = document.createElement("div");
    el.className = "scene";
    el.innerHTML = `<div class="black"></div><div class="monitor"><canvas width="480" height="270"></canvas><video muted playsinline preload="auto" tabindex="-1"></video></div>`;
    $("scenes").append(el);
    const q = (s) => el.querySelector(s);
    const s = { el, film: -1, cell: "", monitor: q(".monitor"), video: q("video"), canvas: q("canvas").getContext("2d") };
    s.video.addEventListener("ended", () => { if (mode === "play" && s.film === active) next(1, false); });
    // Media keys, headphones and the browser can pause or resume it too: follow along.
    s.video.addEventListener("pause", () => {
      if (mode !== "play" || s.film !== active || s.video.ended || !heroVisible || document.hidden) return;
      mode = "idle"; stopped();
    });
    s.video.addEventListener("play", () => {
      if (mode === "idle" && s.film === active && !wantPlay) { wantPlay = true; mode = "play"; labels(); }
    });
    return s;
  });

  function sceneFor(i, keep) {
    let s = scenes.find((s) => s.film === i);
    if (s) return s;
    s = scenes.find((s) => s.film !== keep) || scenes[0];
    const f = films[i];
    unlive(s);
    s.film = i; s.cell = "";
    return s;
  }

  /* ---- Titles: also a pair, so a cut can wipe from one to the other ---- */
  const cards = [0, 1].map(() => {
    const el = document.createElement("div");
    el.className = "info";
    el.innerHTML = `<div class="head"><p class="count"></p><h2></h2></div><div class="side"><p class="kind"></p><p class="text"></p></div>`;
    $("titles").append(el);
    return { el, key: null, said: "", parts: [".count", "h2", ".kind", ".text"].map((q) => el.querySelector(q)) };
  });
  function card(w, keep) {                  // w = { key, say: [count, title, kind, text] }
    const c = cards.find((c) => c.key === w.key) || cards.find((c) => c.key !== keep) || cards[0];
    c.key = w.key;
    if (c.said !== w.say.join("|")) { c.said = w.say.join("|"); c.parts.forEach((p, i) => (p.textContent = w.say[i])); }
    return c;
  }
  const about = (i) => [`${films[i].title}, ${fmt(films[i].dur)}`, films[i].text];
  const filmCard = (i) => ({ key: `film${i}`, say: [`Film ${i + 1} of ${films.length}`, films[i].title, `${films[i].kind}, ${fmt(films[i].dur)}`, films[i].text] });
  // `p` is how much of the page the second title covers. A bar rides the edge.
  function title(a, b, p) {
    const A = card(a, b && b.key), B = b && card(b, a.key), x = b ? 1 - p : 0;
    cards.forEach((c) => (c.el.style.visibility = c === A || c === B ? "visible" : "hidden"));
    A.el.style.clipPath = B ? `inset(0 ${(p * 100).toFixed(3)}% 0 0)` : "none";
    if (B) B.el.style.clipPath = `inset(0 0 0 ${(x * 100).toFixed(3)}%)`;
    $("cut").style.visibility = B && p > .001 && p < .999 && !theatre ? "visible" : "hidden";
    if (B) $("cut").style.transform = `translateX(${(x * hero.clientWidth).toFixed(1)}px)`;
  }
  function unlive(s) { s.monitor.classList.remove("live"); s.video.pause(); }
  function loadVideo(s) {
    const src = films[s.film].dir + "film.mp4";
    if (s.video.getAttribute("src") !== src) { s.video.src = src; s.video.load(); }
  }

  /* ---- Scrub frames: one per second, 16 to a sheet ---- */
  function sheet(f, n) {
    let img = f.sheets.get(n);
    if (!img) { img = new Image(); img.src = `${f.dir}scrub-${n + 1}.jpg`; img.onload = () => (dirty = true); f.sheets.set(n, img); }
    return img.complete && img.naturalWidth ? img : null;
  }
  function warm(i) {                        // keep this film and its neighbours, drop the rest
    films.forEach((f, k) => {
      if (Math.abs(k - i) > 1) f.sheets.clear();
      else if (k === i) for (let n = 0; n * 16 < f.dur; n++) sheet(f, n);
      else { sheet(f, 0); sheet(f, Math.floor((f.dur - 1) / 16)); }
    });
  }
  function drawFrame(s, t) {
    const f = films[s.film], sec = clamp(Math.floor(t), 0, Math.ceil(f.dur) - 1);
    const img = sheet(f, Math.floor(sec / 16));
    const key = `${sec}${img ? "" : "~"}`;
    if (s.cell === key) return;
    if (img) {
      const c = sec % 16;
      s.canvas.drawImage(img, (c % 4) * 480, Math.floor(c / 4) * 270, 480, 270, 0, 0, 480, 270);
    } else if (f.stripImg.naturalWidth) {
      const c = Math.floor(sec / 4);
      s.canvas.drawImage(f.stripImg, (c % 8) * 224, Math.floor(c / 8) * 126, 224, 126, 0, 0, 480, 270);
    } else return;
    s.cell = key;
  }

  /* ---- Where is the playhead? ---- */
  function locate(x) {
    for (let i = 0; i < films.length; i++) {
      const f = films[i];
      if (x <= f.x1 || i === films.length - 1) return { i, t: clamp((x - f.x0) / FEEL.pxPerSec, 0, f.dur) };
      if (x < films[i + 1].x0) return { i, t: f.dur, j: i + 1, p: (x - f.x1) / FEEL.gap };
    }
  }

  let shownFilm = -1;
  function setActive(i) {
    active = i;
    if (shownFilm === i) return;
    shownFilm = i;
    document.querySelector("meta[name=theme-color]").content = theatre ? "#000000" : paper;
    if (!reeling()) warm(i);
  }
  const reeling = () => view !== "timeline" && !theatre;

  // left film, right film, how much of the page the right one covers
  function stage(l, lt, r, rt, p) {
    const L = sceneFor(l, r), R = r == null ? null : sceneFor(r, l);
    scenes.forEach((s) => { if (s !== L && s !== R) { s.el.style.visibility = "hidden"; if (mode !== "play") unlive(s); } });
    const pics = !reeling();
    if (pics) title(filmCard(l), r == null ? null : filmCard(r), p);
    L.el.style.visibility = "visible"; L.el.style.zIndex = 1; L.el.style.clipPath = "none";
    if (pics && !L.monitor.classList.contains("live")) drawFrame(L, lt);
    if (R) {
      R.el.style.visibility = "visible"; R.el.style.zIndex = 2; R.el.style.clipPath = `inset(0 0 0 ${((1 - p) * 100).toFixed(3)}%)`;
      if (pics && !R.monitor.classList.contains("live")) drawFrame(R, rt);
    }
  }

  /* ---- The strip ---- */
  const THUMB = 74, TOP = 24;
  function drawStrip() {
    const pen = theatre ? paper : ink, tw = THUMB * 16 / 9;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.font = '700 15px "Familjen Grotesk", sans-serif';
    ctx.textBaseline = "alphabetic";
    const pad = small.matches ? 12 : 16;
    for (const f of films) {
      const x = headX - pos + f.x0, w = f.x1 - f.x0;
      if (x > W || x + w < 0) continue;
      ctx.save();
      ctx.beginPath(); ctx.rect(x, 0, w, H); ctx.clip();
      ctx.fillStyle = "#000"; ctx.fillRect(x, TOP, w, THUMB);
      if (f.stripImg.naturalWidth) {
        const count = Math.ceil(f.dur / 4);
        for (let k = Math.max(0, Math.floor(-x / tw)); k * tw < w && x + k * tw < W; k++) {
          const c = clamp(Math.floor(((k + .5) * tw) / FEEL.pxPerSec / 4), 0, count - 1);
          ctx.drawImage(f.stripImg, (c % 8) * 224, Math.floor(c / 8) * 126, 224, 126, x + k * tw, TOP, tw + .5, THUMB);
        }
      }
      // waveform: solid where the playhead has been
      const step = 4, base = H - 2, hMax = 34;
      ctx.fillStyle = pen;
      for (let b = Math.max(0, Math.floor(-x / step)); b * step < w && x + b * step < W; b++) {
        const lv = f.levels[Math.min(f.levels.length - 1, Math.floor((b * step / FEEL.pxPerSec) * 5))] || 0;
        const h = Math.max(1.5, lv * hMax);
        ctx.globalAlpha = x + b * step <= headX ? 1 : .42;
        ctx.fillRect(x + b * step, base - h, 2.5, h);
      }
      ctx.globalAlpha = 1;
      // the name stays readable while any of its clip is on screen
      const tx = ctx.measureText(f.title).width;
      ctx.fillText(f.title, clamp(pad, x, x + w - tx - 4), 15);
      ctx.restore();
    }
  }

  /* ---- Settling: swap the scrub frame for the real film ---- */
  function settle() {
    const at = locate(pos);
    if (at.j != null) return springTo(at.p > .5 ? films[at.j].x0 : films[at.i].x1 - 1.5 * FEEL.pxPerSec);
    mode = "idle"; vel = 0; dirty = true;
    const id = ++settleId, s = sceneFor(at.i), v = s.video;
    loadVideo(s);
    v.muted = !theatre || muted;
    const show = () => {
      if (id !== settleId) return;
      s.monitor.classList.add("live");
      if (wantPlay) start(s, id);
    };
    const seek = () => {
      if (id !== settleId) return;
      const t = Math.min(at.t, f0(s).dur - .3);
      if (Math.abs(v.currentTime - t) < .04 && v.readyState >= 2) show();
      else { v.addEventListener("seeked", show, { once: true }); v.currentTime = t; }
    };
    v.readyState >= 1 ? seek() : v.addEventListener("loadedmetadata", seek, { once: true });
  }
  const f0 = (s) => films[s.film];
  function start(s, id) {
    const go = () => { if (id === settleId) { mode = "play"; labels(); } };
    s.video.play().then(go, (err) => {
      if (id !== settleId) return;
      // Only drop to silent if the browser refused sound, not if something paused us.
      if (err.name === "NotAllowedError" && !s.video.muted) { muted = s.video.muted = true; labels(); s.video.play().then(go, stopped); } else stopped();
    });
  }
  function stopped() { wantPlay = false; labels(); }

  function grab() {                         // take hold of the track, whatever it was doing
    settleId++; flight = null;
    const at = locate(pos);
    time = at.t;
    scenes.forEach((s) => { if (s.monitor.classList.contains("live")) { if (s.film === at.i) { s.cell = ""; drawFrame(s, at.t); } unlive(s); } });
  }
  function springTo(x) { target = x; mode = "spring"; }

  function flyTo(i, t = 0, ms = FEEL.fly) {
    const from = locate(pos), x1 = films[i].x0 + t * FEEL.pxPerSec;
    grab(); vel = 0;
    if (calm.matches) { pos = x1; setActive(i); stage(i, t); return settle(); }
    const cur = from.j != null && from.p > .5 ? { i: from.j, t: 0 } : from;
    warm(i);
    flight = { from: cur.i, ft: cur.t, to: i, tt: t, x0: pos, x1, t0: performance.now(), ms: cur.i === i ? Math.min(ms, 520) : ms };
    mode = "fly";
  }
  function next(d, say = true) {
    const at = mode === "fly" ? flight.to : active;      // quick presses add up
    const i = (at + d + films.length) % films.length;
    flyTo(i);
    if (say) $("live").textContent = `${films[i].title}, ${films[i].kind.toLowerCase()}, ${fmt(films[i].dur)}`;
  }

  /* ---- Frame loop ---- */
  let last = performance.now(), heroVisible = true;
  function tick(now) {
    requestAnimationFrame(tick);
    const dt = Math.min(.05, (now - last) / 1000); last = now;
    if (!heroVisible) return;
    if (reeling()) return turn(now, dt);
    const before = pos;

    if (mode === "glide") {
      pos += vel * dt; vel *= Math.exp(-dt / FEEL.glide);
      if (Math.abs(vel) < 14) settle();
    } else if (mode === "spring") {
      // critically damped, and it starts at the speed your finger left it
      const w = 11, d = pos - target;
      const n = (vel + w * d) * dt, e = Math.exp(-w * dt);
      pos = target + (d + n) * e; vel = (vel - w * n) * e;
      if (Math.abs(pos - target) < .4 && Math.abs(vel) < 8) { pos = target; settle(); }
    } else if (mode === "fly") {
      const k = clamp((now - flight.t0) / flight.ms, 0, 1), e = travel(k);
      pos = flight.x0 + (flight.x1 - flight.x0) * e;
      const { from, ft, to, tt } = flight;
      if (from === to) stage(to, (pos - films[to].x0) / FEEL.pxPerSec);
      else if (to > from) stage(from, ft, to, tt, e);
      else stage(to, tt, from, ft, 1 - e);
      setActive(e > .5 ? to : from);
      if (k === 1) { flight = null; settle(); }
    } else if (mode === "play") {
      const v = sceneFor(active).video;
      const x = films[active].x0 + v.currentTime * FEEL.pxPerSec;
      pos += (x - pos) * (1 - Math.exp(-dt * 12));
      if (films.length > 1 && films[active].dur - v.currentTime < 8) {   // have the next one ready
        const n = (active + 1) % films.length; loadVideo(sceneFor(n, active));
      }
    }

    if (headX !== headTo) {                 // the playhead slides to centre as a film opens
      headX += (headTo - headX) * (1 - Math.exp(-dt * 10));
      if (Math.abs(headTo - headX) < .3) headX = headTo;
      dirty = true;
    }
    if (pos === before && !dirty) return;
    dirty = false;
    if (mode !== "fly") {
      const at = locate(pos);
      setActive(at.j != null && at.p > .5 ? at.j : at.i);
      stage(at.i, at.t, at.j, 0, at.p);
      time = active === at.i ? at.t : 0;
    } else time = clamp((pos - films[active].x0) / FEEL.pxPerSec, 0, films[active].dur);
    drawStrip();
    $("playhead").style.transform = `translateX(${headX}px)`;
    const f = films[active], label = `${fmt(time)} / ${fmt(f.dur)}`;
    if ($("time").textContent !== label) {
      $("time").textContent = label;
      strip.setAttribute("aria-valuenow", Math.round(pos / FEEL.pxPerSec));
      strip.setAttribute("aria-valuetext", `${f.title}, ${fmt(time)} of ${fmt(f.dur)}`);
    }
  }

  /* ---- Hands on the strip ---- */
  let hold = null;
  strip.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    strip.setPointerCapture(e.pointerId);
    grab(); mode = "drag"; vel = 0;
    hold = { id: e.pointerId, x: e.clientX, raw: pos, moved: 0, trail: [[e.timeStamp, e.clientX]] };
    strip.classList.add("held");
  });
  strip.addEventListener("pointermove", (e) => {
    if (!hold || e.pointerId !== hold.id) return;
    const raw = hold.raw - (e.clientX - hold.x);
    hold.moved = Math.max(hold.moved, Math.abs(e.clientX - hold.x));
    pos = raw < 0 ? raw * FEEL.edge : raw > end ? end + (raw - end) * FEEL.edge : raw;
    hold.trail.push([e.timeStamp, e.clientX]);
    while (hold.trail.length > 2 && e.timeStamp - hold.trail[0][0] > 90) hold.trail.shift();
    if (hold.moved > 30) $("hint").classList.add("done");
  });
  function release(e) {
    if (!hold || e.pointerId !== hold.id) return;
    const h = hold; hold = null;
    strip.classList.remove("held");
    if (h.moved < 5 && e.type === "pointerup") {          // a click: go to that moment
      const at = locate(clamp(pos + e.clientX - strip.getBoundingClientRect().left - headX, 0, end));
      return at.j != null ? flyTo(at.p > .5 ? at.j : at.i) : flyTo(at.i, Math.min(at.t, films[at.i].dur - 1));
    }
    const [t0, x0] = h.trail[0], span = e.timeStamp - t0;
    vel = span > 0 && e.timeStamp - h.trail[h.trail.length - 1][0] < 60 ? clamp(-(e.clientX - x0) / span * 1000, -FEEL.maxThrow, FEEL.maxThrow) : 0;
    if (calm.matches) vel = 0;
    land();
  }
  function land() {
    const to = pos + vel * FEEL.glide;
    if (to < 0) return springTo(0);
    if (to > end) return springTo(end - 1.5 * FEEL.pxPerSec);
    const at = locate(to);
    if (at.j != null) return springTo(at.p > .5 || vel > 200 ? films[at.j].x0 : films[at.i].x1 - 1.5 * FEEL.pxPerSec);
    mode = "glide";
  }
  strip.addEventListener("pointerup", release);
  strip.addEventListener("pointercancel", release);

  // Sideways scrolling scrubs. Up and down is left alone so the page still scrolls.
  let wheelEnd;
  $("deck").addEventListener("wheel", (e) => {
    const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
    if (!theatre && Math.abs(dx) <= Math.abs(e.deltaY) && !e.shiftKey) return;
    e.preventDefault();
    if (mode !== "drag") { grab(); mode = "drag"; vel = 0; }
    pos = clamp(pos + dx, 0, end);
    $("hint").classList.add("done");
    clearTimeout(wheelEnd);
    wheelEnd = setTimeout(() => { if (mode === "drag" && !hold) settle(); }, 140);
  }, { passive: false });

  const nudge = (s) => {
    const f = films[active], t = clamp(time + s, 0, f.dur - .5);
    grab(); pos = f.x0 + t * FEEL.pxPerSec; dirty = true; settle();
  };
  strip.addEventListener("keydown", (e) => {
    if (theatre) return;                    // the film keys below take over
    const k = { ArrowRight: () => nudge(5), ArrowLeft: () => nudge(-5), ArrowUp: () => next(1), ArrowDown: () => next(-1),
      PageDown: () => next(1), PageUp: () => next(-1), Home: () => flyTo(0), End: () => flyTo(films.length - 1), Enter: () => open() }[e.key];
    if (k) { e.preventDefault(); k(); }
  });

  /* ---- Watching with sound ---- */
  let muted = false, idleTimer, closing, backTo = null, backY = 0;
  function fit() {
    scenes.forEach(({ monitor: m }) => {
      if (!theatre) { m.style.transform = view === "timeline" ? "" : overFront(m); return; }
      const w = m.offsetWidth, h = m.offsetHeight, s = Math.min(hero.clientWidth / w, hero.clientHeight / h);
      m.style.transform = `translate(${(hero.clientWidth - w * s) / 2 - m.offsetLeft}px, ${(hero.clientHeight - h * s) / 2 - m.offsetTop}px) scale(${s})`;
    });
  }
  const behind = () => [$("bar"), $("reel"), $("tools"), $("films"), $("feature"), $("about"), $("contact"), $("intro"), $("actions")];
  function open(i = active, t = 0) {
    if (theatre) return;
    const grow = reeling() && scrollY < innerHeight * .5;   // the picture grows out of the shot you chose
    if (grow) scenes.forEach(({ monitor: m }) => { m.style.transition = "none"; m.style.transform = overFront(m); });
    backTo = document.activeElement; backY = scrollY;
    theatre = true; muted = false; wantPlay = true;
    window.scrollTo({ top: 0, behavior: "instant" });
    heroVisible = true;
    clearTimeout(closing); root.classList.remove("closing");
    stopLoop(); $("featureVideo").pause();
    if (grow) { void hero.offsetWidth; scenes.forEach(({ monitor: m }) => (m.style.transition = "")); }
    root.classList.add("theatre");
    behind().forEach((el) => (el.inert = true));
    $("controls").hidden = false;
    $("monitorHit").setAttribute("aria-label", "Pause or play");
    measure(); fit();
    // Start playing inside the click itself, or browsers refuse sound.
    grab(); setActive(i); warm(i); vel = 0; pos = films[i].x0 + t * FEEL.pxPerSec; dirty = true;
    const s = sceneFor(i), v = s.video, id = ++settleId;
    loadVideo(s); v.muted = false;
    const show = () => { if (id === settleId) s.monitor.classList.add("live"); };
    if (v.readyState >= 1 && Math.abs(v.currentTime - t) > .05) { v.addEventListener("seeked", show, { once: true }); v.currentTime = t; }
    else {
      if (t) v.addEventListener("loadedmetadata", () => { if (id === settleId) v.currentTime = t; }, { once: true });
      v.addEventListener(t ? "seeked" : "playing", show, { once: true });
    }
    mode = "idle"; start(s, id);
    $("monitorHit").focus({ preventScroll: true });   // so Space pauses
    history.replaceState(null, "", `#watch-${films[i].id}`);
    labels(); awake();
  }
  function close() {
    if (!theatre) return;
    const at = locate(pos);
    theatre = false; wantPlay = !calm.matches && !saveData;
    if (view !== "timeline") {              // leave the ring at the shot you stopped on
      grab(); mode = "idle"; vel = 0;
      reelTo(at.i, at.t);
      root.classList.add("closing");
      closing = setTimeout(() => root.classList.remove("closing"), calm.matches ? 0 : 620);
    }
    if (document.fullscreenElement) document.exitFullscreen();
    root.classList.remove("theatre", "idle");
    behind().forEach((el) => (el.inert = false));
    $("controls").hidden = true;
    $("monitorHit").setAttribute("aria-label", "Play this film with sound");
    scenes.forEach((s) => (s.video.muted = true));
    if (!wantPlay) pause();
    measure(); fit();
    history.replaceState(null, "", location.pathname + location.search);
    window.scrollTo({ top: backY, behavior: "instant" });
    if (backTo && backTo.isConnected) backTo.focus({ preventScroll: true });
    labels();
  }
  function pause() { wantPlay = false; stopLoop(); $("featureVideo").pause(); if (mode === "play") { sceneFor(active).video.pause(); mode = "idle"; } labels(); }
  function toggle() { if (wantPlay) pause(); else { wantPlay = true; labels(); band(); if (!reeling() && mode === "idle") settle(); } }
  function mute() { muted = !muted; scenes.forEach((s) => (s.video.muted = muted)); labels(); }
  function full() { document.fullscreenElement ? document.exitFullscreen() : hero.requestFullscreen ? hero.requestFullscreen() : sceneFor(active).video.webkitEnterFullscreen?.(); }
  function labels() {
    $("pausePreview").textContent = wantPlay ? "Pause preview" : "Play preview";
    $("featurePause").textContent = $("pausePreview").textContent;
    $("pausePreview").dataset.icon = wantPlay ? "pause" : "play";
    $("cPlay").textContent = wantPlay ? "Pause" : "Play";
    $("cMute").textContent = muted ? "Unmute" : "Mute";
  }
  function awake() {
    root.classList.remove("idle"); clearTimeout(idleTimer);
    if (theatre) idleTimer = setTimeout(() => { if (theatre && mode === "play" && !hold) root.classList.add("idle"); }, 2600);
  }
  ["pointermove", "pointerdown", "keydown"].forEach((t) => addEventListener(t, () => theatre && awake()));

  $("playFilm").onclick = () => open();
  $("featurePause").onclick = toggle;
  $("monitorHit").onclick = () => (theatre ? toggle() : open());
  $("pausePreview").onclick = toggle; $("cPlay").onclick = toggle;
  $("cPrev").onclick = () => next(-1); $("cNext").onclick = () => next(1);
  $("cMute").onclick = mute; $("cFull").onclick = full; $("cClose").onclick = close;
  addEventListener("keydown", (e) => {
    if (!theatre || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === " " && e.target.closest("button") && e.target.id !== "monitorHit") return;
    const k = { Escape: close, " ": toggle, k: toggle, ArrowRight: () => nudge(5), ArrowLeft: () => nudge(-5),
      n: () => next(1), p: () => next(-1), m: mute, f: full }[e.key];
    if (k) { e.preventDefault(); k(); }
  });

  /* ---- List, links, layout ---- */
  const longest = Math.max(...films.map((f) => f.dur));
  films.forEach((f, i) => {
    const li = document.createElement("li"), b = document.createElement("button");
    b.className = "row"; b.type = "button";
    b.innerHTML = `<span class="name"></span><span class="kind"></span><span class="len" aria-hidden="true" style="width:${(f.dur / longest * 100).toFixed(1)}%"></span><span class="dur">${fmt(f.dur)}</span>`;
    b.children[0].textContent = f.title; b.children[1].textContent = f.kind;
    b.setAttribute("aria-label", `Play ${f.title}, ${f.kind.toLowerCase()}, ${fmt(f.dur)}`);
    b.onclick = () => open(i);
    li.append(b); $("list").append(li);
  });
  $("email").textContent = LINKS.email; $("email").href = `mailto:${LINKS.email}`;
  $("insta").href = LINKS.instagram;
  strip.setAttribute("aria-valuemax", Math.round(end / FEEL.pxPerSec));

  function measure(snap = false) {
    dpr = Math.min(2, devicePixelRatio || 1);
    W = strip.clientWidth; H = strip.clientHeight;
    strip.width = W * dpr; strip.height = H * dpr;
    const hit = $("monitorHit");
    headTo = theatre || small.matches && !flat.matches ? W / 2 : hit.offsetLeft + hit.offsetWidth / 2;
    if (snap || calm.matches) headX = headTo;
    dirty = true;
  }
  let sized = "";
  addEventListener("resize", () => {
    const now = `${innerWidth}x${hero.clientHeight}`;    // phones fire this whenever the address bar slides
    if (now === sized) return;
    sized = now; measure(true); sizeReel(); fit();
  });
  new IntersectionObserver(([e]) => {       // rest while the timeline is off screen
    heroVisible = e.isIntersecting;
    if (theatre) return;
    if (reeling()) { if (!heroVisible) stopLoop(); return; }
    const v = sceneFor(active).video;
    if (!heroVisible) v.pause(); else if (mode === "play") v.play().catch(() => {});
  }).observe(hero);
  document.addEventListener("visibilitychange", () => {
    if (theatre || reeling() || mode !== "play") return;
    const v = sceneFor(active).video;
    document.hidden ? v.pause() : heroVisible && v.play().catch(() => {});
  });

  /* ---- The ring ----
     The same timeline bent into a circle: each group is an arc of shots with a
     gap where the cut is. `u` is the slot at the front. Crossing a gap wipes
     to the next title. Shots wear the site's two colours until their film is
     in front. */
  const reelEl = $("reel");
  let slots = [];
  // The 3D layer is separate from the one that listens, or its flat plane would
  // sit in front of every shot further back and swallow their clicks.
  const spin = document.createElement("div");
  spin.className = "spin"; reelEl.append(spin);
  const shots = films.flatMap((f, i) => { const see = f.see.split(" "); return f.shots.map((t, n) => ({ i, n, t, see: see[n], k: -1 })); });
  let groups = [], N = 1;
  const mod = (a, n = N) => ((a % n) + n) % n;
  const reel = { u: 0, v: 0, seek: null, steer: 0, drag: null, tilt: 1, floor: 0, away: 0, deep: 6.5, step: 0, reach: 5.5, middle: 0, bend: 1, blend: null, W: 200, R: 600, y: 0, front: -1, drawn: "" };

  const loopVid = document.createElement("video");
  loopVid.muted = loopVid.loop = loopVid.playsInline = true;
  let loopFor = null, loopTimer;
  loopVid.addEventListener("playing", () => loopFor && loopFor.el.classList.add("live"));
  function stopLoop() {
    clearTimeout(loopTimer);
    if (loopFor) loopFor.el.classList.remove("live");
    loopFor = null; loopVid.pause();
  }
  function startLoop(s) {
    if (loopFor === s || !wantPlay || !heroVisible) return;
    stopLoop(); loopFor = s;
    loopTimer = setTimeout(() => {
      s.el.append(loopVid);
      loopVid.src = `${films[s.i].dir}shot-${s.n + 1}.mp4`;
      loopVid.play().catch(() => {});
    }, 180);
  }

  shots.forEach((s) => {
    const b = document.createElement("button"), f = films[s.i];
    b.type = "button"; b.className = "shot"; b.tabIndex = -1;
    b.setAttribute("aria-label", `${f.title}, shot ${s.n + 1} of ${f.shots.length}. Play from ${fmt(s.t)}`);
    b.innerHTML = `<img src="${f.dir}print-${s.n + 1}.jpg" alt="" decoding="async" draggable="false"><img class="true" src="${f.dir}shot-${s.n + 1}.jpg" alt="" decoding="async" draggable="false">`;
    b.addEventListener("click", (e) => {
      if (reel.click || s.k < 0) return;                 // that was a drag
      const k = s.k;
      if (k === reel.front || view === "wall") { if (k !== reel.front) { reel.u = k; reel.drawn = ""; place(); } open(s.i, s.t); }
      else seek(k);
    });
    spin.append(b); s.el = b;
  });

  /* ---- Grouping and filtering: one list of shots, dealt out differently ---- */
  const BY = { film: "Film", kind: "Kind", see: "Shot" };
  const sort = { by: "film", kind: "all", see: "all" };
  const fits = (s, q = sort) => (q.kind === "all" || films[s.i].kind === q.kind) && (q.see === "all" || s.see === q.see);
  function arrange() {
    const keyOf = { film: (s) => s.i, kind: (s) => films[s.i].kind, see: (s) => s.see }[sort.by];
    const order = { film: films.map((_, i) => i), kind: Object.keys(KINDS), see: Object.keys(SEES) }[sort.by];
    const pool = shots.filter((s) => fits(s));
    groups = order.map((key) => ({ key, items: pool.filter((s) => keyOf(s) === key) })).filter((g) => g.items.length);
    shots.forEach((s) => (s.k = -1));
    slots = [];
    groups.forEach((g, n) => {
      g.slot = slots.length;
      g.items.forEach((s) => { s.k = slots.length; s.g = n; slots.push(s); });
      slots.push(null);
    });
    N = slots.length;
  }
  function groupCard(n, s) {
    const g = groups[n];
    if (sort.by === "film") {
      const f = filmCard(g.key);
      f.say[0] = `Film ${n + 1} of ${groups.length}`;
      return f;
    }
    if (s.g !== n) s = g.items[0];
    return { key: sort.by + g.key, say: [`${g.items.length} ${g.items.length === 1 ? "shot" : "shots"}, group ${n + 1} of ${groups.length}`,
      sort.by === "kind" ? KINDS[g.key] : SEES[g.key], ...about(s.i)] };
  }
  arrange();

  // Each layout gives [x, y, z, turn, tip, opacity] for a slot.
  const near = (k) => { const d = mod(k - reel.u + N / 2) - N / 2; return d; };
  const layouts = {
    ring(k) {
      const { W, R, bend } = reel, d = near(k);
      const r = R / Math.max(.0001, bend), th = d * 2 * Math.PI * R / N / r;   // same length of strip, tighter curve
      const lift = Math.exp(-d * d / .9), back = r * (Math.cos(th) - 1);
      const depth = 1 - (1 - (Math.cos(th) + 1) / 2) * bend;
      return [r * Math.sin(th) * (1 + lift * .18), back * .189 * reel.tilt + W * .1 - lift * W * .1, back * .982 + W * 1.05 + lift * W * .95, th, 0, .26 + .74 * depth];
    },
    spiral(k) {
      const { W } = reel, d = near(k), r = clamp(innerWidth * .16, 110, 300), th = d * .42;
      const zc = r * Math.cos(th) - r, far = clamp(1 - Math.abs(d) / reel.reach, 0, 1);
      return [r * Math.sin(th), d * reel.step + reel.middle + zc * .18, zc + W * .75, -.12, 0, far * (.4 + .6 * (Math.cos(th) + 1) / 2)];
    },
    wall(k) {                                            // one group to a row, wrapping when it is long
      const { W } = reel, s = slots[k], row = s.row - rowAt();
      return [(s.col - (s.cols - 1) / 2) * W * 1.12, -row * W * .34 + reel.floor, -row * W * .98 - reel.away, 0, .55,
        row < 0 ? clamp(1 + row * 2, 0, 1) : clamp((reel.deep - row) / Math.min(3.5, reel.deep * .6), 0, 1)];
    },
  };
  function rows() {
    const wide = small.matches && !flat.matches ? 3 : 6;
    let row = 0;
    groups.forEach((g) => {
      g.items.forEach((s, n) => { s.row = row + Math.floor(n / wide); s.col = n % wide; s.cols = Math.min(wide, g.items.length - Math.floor(n / wide) * wide); });
      row += Math.ceil(g.items.length / wide);
    });
  }
  function rowAt() {
    const u = clamp(reel.u, 0, N - 2), lo = Math.floor(u), a = slots[lo] || slots[lo - 1], b = slots[lo + 1] || slots[lo + 2] || a;
    if (!slots[lo]) return a.row + (b.row - a.row) * (.5 + (u - lo) / 2);
    return a.row + (b.row - a.row) * (slots[lo + 1] ? u - lo : (u - lo) / 2);
  }
  // Which group is in front, and how far across a gap are we?
  function cross(u) {
    const w = mod(u), lo = Math.floor(w), a = slots[lo] ? lo : lo - 1, b = slots[lo] && slots[mod(lo + 1)] ? a : null;
    if (b != null || w === lo && slots[lo]) return { a: slots[a].g };
    const next = slots[mod(a + 2)].g;
    return next === slots[a].g ? { a: next } : { a: slots[a].g, b: next, p: (w - a) / 2 };
  }
  function nearest(u) {
    const r = Math.round(u);
    return slots[mod(r)] ? r : u >= r ? r + 1 : r - 1;
  }

  function place() {
    const shape = `${view}|${reel.u}|${reel.bend}|${reel.blend ? reel.blend.k : ""}|${reel.W}`;
    if (shape === reel.drawn) return;
    reel.drawn = shape;
    const mix = reel.blend;
    for (const s of shots) {
      let q;
      if (s.k < 0) {                                     // filtered out: fade where it stands
        if (!mix || !s.from) { s.el.style.visibility = "hidden"; s.q = null; continue; }
        q = [...s.from]; q[5] *= 1 - Math.min(1, mix.k * 1.6);
      } else {
        q = layouts[view](s.k);
        if (mix && s.from) q = q.map((v, i) => s.from[i] + (v - s.from[i]) * mix.k);
        else if (mix) q[5] *= mix.k;                     // new arrivals fade in at their own place
      }
      s.q = q;
      s.el.style.transform = `translate3d(${q[0].toFixed(1)}px,${q[1].toFixed(1)}px,${q[2].toFixed(1)}px) rotateY(${q[3].toFixed(4)}rad) rotateX(${q[4].toFixed(3)}rad)`;
      s.el.style.opacity = q[5].toFixed(3);
      s.el.style.visibility = q[5] < .01 ? "hidden" : "";
    }
    const k = mod(nearest(reel.u)), s = slots[k], c = cross(reel.u);
    stage(s.i, 0);
    title(groupCard(c.a, s), c.b == null ? null : groupCard(c.b, s), c.p);
    setActive(s.i);
    if (s !== reel.shot) {
      const old = reel.shot;
      if (old) { old.el.classList.remove("front"); old.el.tabIndex = -1; }
      reel.shot = s; stopLoop();
      const hadFocus = old && document.activeElement === old.el;
      s.el.classList.add("front"); s.el.tabIndex = 0;
      if (hadFocus) s.el.focus({ preventScroll: true });
    }
    reel.front = k;
    const lit = `${s.i}|${s.g}|${sort.by}|${N}`;
    if (lit !== reel.lit) { reel.lit = lit; shots.forEach((o) => o.el.classList.toggle("lit", o.k >= 0 && o.i === s.i && o.g === s.g)); }
  }

  // Deal the shots out again under a new grouping or filter, from wherever they are.
  function regroup() {
    const was = reel.shot;
    if (view === "timeline") setView("ring");
    reel.curl = null; reel.bend = 1;
    letGo(); stopLoop(); reel.v = 0; reel.seek = null;
    if (!calm.matches) { shots.forEach((s) => (s.from = s.q)); reel.blend = { t0: performance.now(), k: 0 }; }
    arrange(); sizeReel();
    reel.u = was && was.k >= 0 ? was.k : 0;              // keep the shot you were on, if it is still here
    place();
  }

  function turn(now, dt) {
    const f = dt * 60, m = reel;                         // constants are per 60th of a second at any refresh rate
    if (m.blend) {
      m.blend.k = 1 - (1 - clamp((now - m.blend.t0) / 800, 0, 1)) ** 4;
      if (m.blend.k > .9995) m.blend = null;
    }
    if (m.curl) {
      const k = clamp((now - m.curl.t0) / m.curl.ms, 0, 1);
      m.bend = m.curl.from + (m.curl.to - m.curl.from) * travel(k);
      if (k === 1) { const done = m.curl.done; m.curl = null; if (done) return done(); }
    }
    let resting = false;
    if (m.drag && m.drag.moved) { /* the hand has it */ }
    else if (m.seek != null) {
      m.u += (m.seek - m.u) * (1 - .86 ** f);
      if (Math.abs(m.seek - m.u) < .002) { m.u = m.seek; m.seek = null; }
    } else if (m.steer) {
      m.v += (m.steer - m.v) * (1 - .92 ** f);
      m.u += m.v * f;
    } else if (Math.abs(m.v) > .004) {
      m.u += m.v * f; m.v *= FEEL.coast ** f;
    } else {
      m.v = 0;
      const t = nearest(m.u);                            // ease onto the closest shot, never into a gap
      m.u += (t - m.u) * (1 - .88 ** f);
      if (Math.abs(t - m.u) < .002) { m.u = t; resting = true; }
    }
    if (view === "wall") {                               // the wall has a first and last row
      if (m.u < 0) { m.u *= .7 ** f; m.v = 0; }
      if (m.u > N - 2) { m.u = N - 2 + (m.u - N + 2) * .7 ** f; m.v = 0; }
    } else if (resting) m.u = mod(m.u);
    place();
    if (resting && !m.blend && !m.curl) startLoop(slots[m.front]);
  }

  function seek(k) {
    reel.v = 0; reel.steer = 0; reel.touched = true;
    if (view === "wall") reel.seek = clamp(k, 0, N - 2);
    else reel.seek = reel.u + mod(k - reel.u + N / 2) - N / 2;
    if (calm.matches) { reel.u = reel.seek; reel.seek = null; }
    $("reelHint").classList.add("done");
  }
  function step(d) {
    const from = nearest(reel.seek ?? reel.u);
    reel.touched = true;
    let k = from + d;
    if (!slots[mod(k)]) k += d;
    if (view === "wall" && (k < 0 || k > N - 2)) return;
    reel.v = 0; reel.seek = k;                           // unwrapped, so quick presses add up
    if (calm.matches) { reel.u = k; reel.seek = null; }
    $("reelHint").classList.add("done");
  }
  function film(d) { seek(groups[mod(slots[reel.front].g + d, groups.length)].slot); }
  function reelTo(i, t = 0) {
    let mine = shots.filter((s) => s.i === i && s.k >= 0);
    if (!mine.length) { resetSort(); arrange(); sizeReel(); syncSort(); mine = shots.filter((s) => s.i === i); }
    reel.u = (mine.filter((s) => s.t <= t + .5).pop() || mine[0]).k;
    reel.v = 0; reel.seek = null; reel.drawn = ""; place();
  }

  // Where the big picture sits when it is lying exactly over the front shot.
  function overFront(m) {
    const s = slots[reel.front]; if (!s) return "";
    const a = s.el.getBoundingClientRect(), h = hero.getBoundingClientRect();
    return `translate(${a.left - h.left - m.offsetLeft}px, ${a.top - h.top - m.offsetTop}px) scale(${a.width / m.offsetWidth}, ${a.height / m.offsetHeight})`;
  }

  // The highest the title block can reach, over every title it might show.
  const probe = cards[0].el.cloneNode(true);
  probe.style.visibility = "hidden"; probe.setAttribute("aria-hidden", "true");
  $("titles").append(probe);
  function titleTop() {
    const h2 = probe.querySelector("h2"), kind = probe.querySelector(".kind"), text = probe.querySelector(".text"), base = hero.getBoundingClientRect().top;
    kind.textContent = "Conference film"; probe.querySelector(".count").textContent = "Film";
    text.textContent = films.map((f) => f.text).sort((a, b) => b.length - a.length)[0];
    return Math.min(...[...films.map((f) => f.title), ...Object.values(KINDS), ...Object.values(SEES)].map((t) => {
      h2.textContent = t;
      return probe.querySelector(".count").getBoundingClientRect().top - base;
    }));
  }

  // Make the ring as big as the space between the buttons and the title allows.
  // If it is a tight squeeze, look at the ring from lower down, then shrink it.
  function sizeReel() {
    const w = innerWidth, h = hero.clientHeight, base = hero.getBoundingClientRect().top;
    const under = (id) => { const b = $(id).getBoundingClientRect(); return b.height ? b.bottom - base : 0; };
    const top = Math.max(under("views"), under("intro")) + 10, low = titleTop() - (small.matches ? 14 : 34);
    const eye = 1200, mid = h * .38;                     // matches the perspective in style.css
    let size = wideScreen.matches ? clamp(Math.min(w * .165, h * .27), 120, 300) : flat.matches ? clamp(h * .42, 70, 200) : clamp(w * .36, 90, 230);
    for (let go = true; go; size *= .95) {
      for (const tilt of [1, .8, .6, .45]) {
        const R = Math.max(N * size * .72 / (2 * Math.PI), Math.min(w * .28, 300));
        const front = eye / (eye - size * 2), back = eye / (eye + R * 1.964 - size * 1.05), half = size * .2813;
        let y = (low - mid) / front + mid - half;        // front shot resting on the title
        const spare = Math.min(mid + (y - half - mid) * front, mid + (y - R * .378 * tilt + size * .1 - half - mid) * back) - top;
        if (spare < 0 && size > 60) continue;
        y -= Math.max(0, spare) * .45;
        Object.assign(reel, { W: size, R, tilt, y });
        go = false; break;
      }
    }
    // The spiral turns inside the same space, with tighter steps when it is short.
    const W = reel.W, room = Math.max(W * .3, (low - top) / 2 - W * .36);
    reel.step = Math.min(W * .3, room / 2.6);
    reel.reach = clamp(room / reel.step, 2.6, 5) + .5;
    reel.middle = (low + top) / 2 - reel.y;
    // The wall's front row stands on the title, as wide as the screen allows,
    // and its far rows fade out before they reach the buttons.
    const upright = small.matches && !flat.matches, across = (upright ? 3 : 6) * W * 1.12;
    reel.away = Math.max(W * (upright ? 2 : .75), eye * (across / (w - 24) - 1));
    reel.floor = (low - mid) * (eye + reel.away) / eye + mid - W * .26 - reel.y;
    reel.deep = 6.5;
    for (let n = 1; n < 6.5; n += .25)
      if (mid + (reel.y + reel.floor - n * W * .34 - W * .24 - mid) * eye / (eye + reel.away + n * W * .98) < top - 10) { reel.deep = n; break; }
    reelEl.style.setProperty("--w", `${reel.W.toFixed(1)}px`);
    reelEl.style.setProperty("--y", `${Math.round(reel.y)}px`);
    rows();
    reel.drawn = "";
  }

  /* Cursor steering, mouse only: further out turns faster, the middle rests */
  const steerable = matchMedia("(hover: hover) and (pointer: fine)");
  function letGo() { reel.steer = 0; $("edgeL").classList.remove("on"); $("edgeR").classList.remove("on"); }
  reelEl.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse" || reel.drag || reel.curl || view === "wall" || calm.matches || !steerable.matches) return;
    const x = e.clientX / innerWidth - .5, a = Math.max(0, Math.abs(x) - FEEL.dead) / (.5 - FEEL.dead);
    reel.steer = Math.sign(x) * a * a * FEEL.steer;
    if (reel.steer) { reel.seek = null; $("reelHint").classList.add("done"); }
    $("edgeL").classList.toggle("on", x < -FEEL.dead); $("edgeR").classList.toggle("on", x > FEEL.dead);
  });
  reelEl.addEventListener("pointerleave", letGo);

  /* Page scroll turns the ring as it passes, but the page itself is never held */
  let lastY = scrollY;
  addEventListener("scroll", () => {
    const d = scrollY - lastY; lastY = scrollY;
    if (!heroVisible || !reeling() || reel.steer || calm.matches || root.classList.contains("closing")) return;
    reel.seek = null;
    reel.v = clamp(reel.v + d * FEEL.scroll, -.2, .2);
  }, { passive: true });
  reelEl.addEventListener("wheel", (e) => {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    e.preventDefault();
    reel.seek = null;
    reel.v = clamp(reel.v + e.deltaX * .0022, -FEEL.maxSpin, FEEL.maxSpin);
    $("reelHint").classList.add("done");
  }, { passive: false });

  /* Drag: glued to the hand, then it keeps the speed you let go at */
  reelEl.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    reel.drag = { id: e.pointerId, x: e.clientX, u: reel.u, moved: false, trail: [] };
    reel.v = 0; reel.seek = null;
  });
  addEventListener("pointermove", (e) => {
    const d = reel.drag;
    if (!d || e.pointerId !== d.id) return;
    const dx = e.clientX - d.x;
    if (!d.moved) {
      if (Math.abs(dx) < 6) return;
      d.moved = true; d.x = e.clientX; d.u = reel.u; letGo();
      reelEl.setPointerCapture(e.pointerId);
      reelEl.classList.add("held"); $("reelHint").classList.add("done");
      return;
    }
    const per = reel.W * (view === "wall" ? .3 : .6);
    reel.u = d.u - dx / per;
    d.trail.push([e.timeStamp, reel.u]);
    while (d.trail.length > 2 && e.timeStamp - d.trail[0][0] > 90) d.trail.shift();
  });
  const drop = (e) => {
    const d = reel.drag;
    if (!d || e.pointerId !== d.id) return;
    reel.drag = null; reelEl.classList.remove("held");
    if (!d.moved) return;
    reel.click = true; setTimeout(() => (reel.click = false), 50);
    const [a, b] = [d.trail[0], d.trail.at(-1)];
    if (a && b[0] > a[0] && e.timeStamp - b[0] < 60 && !calm.matches)
      reel.v = clamp((b[1] - a[1]) / (b[0] - a[0]) * 1000 / 60, -FEEL.maxSpin, FEEL.maxSpin);
  };
  addEventListener("pointerup", drop); addEventListener("pointercancel", drop);
  $("edgeL").onclick = () => step(-1); $("edgeR").onclick = () => step(1);

  addEventListener("keydown", (e) => {
    if (!reeling() || !heroVisible || scrollY > innerHeight * .5 || e.metaKey || e.ctrlKey || e.altKey || e.target.closest(".tools")) return;
    const k = { ArrowRight: () => step(1), ArrowLeft: () => step(-1), n: () => film(1), p: () => film(-1) }[e.key];
    if (k) { e.preventDefault(); k(); }
  });

  /* ---- Switching layout ---- */
  function curl(from, to, ms, done) { reel.curl = { from, to, ms, t0: performance.now(), done }; reel.bend = from; }
  function setView(v) {
    if (theatre || v === view && !(reel.curl && reel.curl.done)) return;
    const bend = reel.bend;                              // a click mid-move carries on from wherever it is
    reel.curl = null;
    document.querySelectorAll("#views button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === v)));
    letGo(); stopLoop(); reel.v = 0; reel.seek = null;
    const mark = () => { root.dataset.view = v; view = v; reel.drawn = ""; if (v !== "timeline") sizeReel(); fit(); };
    if (v === "timeline") {
      const go = () => {                                 // straighten the ring, then hand over to the strip
        const s = slots[reel.front], f = films[s.i];
        mark(); measure(true);
        grab(); setActive(s.i); warm(s.i); pos = f.x0 + s.t * FEEL.pxPerSec; dirty = true; settle();
      };
      if (calm.matches || view !== "ring") return go();
      return curl(bend, 0, 620, go);
    }
    if (v === view) { if (calm.matches) reel.bend = 1; else curl(bend, 1, 620); return; }
    if (view === "timeline") {
      const at = locate(pos);
      grab(); mode = "idle"; mark();
      reelTo(at.i, at.t);
      if (v === "ring" && !calm.matches) curl(0, 1, 900); else reel.bend = 1;
      return;
    }
    if (v === "wall") reel.u = Math.round(mod(reel.u));
    if (!calm.matches) { shots.forEach((s) => (s.from = s.q)); reel.blend = { t0: performance.now(), k: 0 }; }
    reel.bend = 1; mark();
  }
  $("views").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) setView(b.dataset.view); });

  /* ---- The "All films" button ---- */
  const resetSort = () => Object.assign(sort, { by: "film", kind: "all", see: "all" });
  const choices = {
    by: Object.entries(BY),
    kind: [["all", "Any"], ...Object.entries(KINDS).filter(([k]) => films.some((f) => f.kind === k))],
    see: [["all", "Any"], ...Object.entries(SEES).filter(([k]) => shots.some((s) => s.see === k))],
  };
  const chips = [];
  document.querySelectorAll("#sheet .chips").forEach((box) => {
    const set = box.dataset.set;
    choices[set].forEach(([value, name]) => {
      const b = document.createElement("button"), n = document.createElement("small");
      b.type = "button"; b.append(name + " ", n);
      b.onclick = () => {
        if (b.getAttribute("aria-disabled") === "true" || sort[set] === value) return;
        sort[set] = value; regroup(); syncSort(true);
      };
      box.append(b); chips.push({ b, n, set, value });
    });
  });
  function syncSort(say) {
    for (const { b, n, set, value } of chips) {
      b.setAttribute("aria-pressed", String(sort[set] === value));
      if (set === "by") continue;
      const count = shots.filter((s) => fits(s, { ...sort, [set]: value })).length;
      n.textContent = count;
      b.setAttribute("aria-disabled", String(!count));   // a choice that would leave nothing can't be made
    }
    const some = [sort.kind !== "all" && KINDS[sort.kind], sort.see !== "all" && SEES[sort.see]].filter(Boolean);
    const count = slots.length - groups.length, label = (some.join(", ") || "All films") + (sort.by === "film" ? "" : ` by ${BY[sort.by].toLowerCase()}`);
    const changed = some.length > 0 || sort.by !== "film";
    $("sortLabel").textContent = label;
    $("sortBtn").setAttribute("aria-label", `${label}. Change grouping`);
    $("sortBtn").classList.toggle("on", changed);
    $("sortX").hidden = !changed; $("sortClear").disabled = !changed;
    $("sortDone").textContent = `Show ${count} ${count === 1 ? "shot" : "shots"}`;
    if (say) $("live").textContent = `${label}: ${count} shots in ${groups.length} ${groups.length === 1 ? "group" : "groups"}`;
  }
  const sheetEl = $("sheet");
  function openSheet(on, back) {
    sheetEl.inert = !on; sheetEl.classList.toggle("open", on);
    $("sortBtn").setAttribute("aria-expanded", String(on));
    if (on) sheetEl.querySelector("[aria-pressed=true]").focus({ preventScroll: true });
    else if (back) $("sortBtn").focus({ preventScroll: true });
  }
  const isOpen = () => sheetEl.classList.contains("open");
  const startOver = () => { resetSort(); regroup(); syncSort(true); };
  $("sortBtn").onclick = () => openSheet(!isOpen());
  $("sortDone").onclick = () => openSheet(false, true);
  $("sortClear").onclick = () => { startOver(); sheetEl.querySelector("button").focus({ preventScroll: true }); };
  $("sortX").onclick = () => { startOver(); $("sortBtn").focus({ preventScroll: true }); };
  document.addEventListener("pointerdown", (e) => { if (isOpen() && !e.target.closest("#sorter")) openSheet(false); });
  $("sorter").addEventListener("keydown", (e) => { if (e.key === "Escape" && isOpen()) openSheet(false, true); });
  openSheet(false); syncSort();

  /* ---- Featured film, clock, signature ---- */
  const pick = films.findIndex((f) => f.feature), newest = films[pick], big = $("featureVideo");
  $("featureTitle").textContent = newest.title; $("featureText").textContent = newest.text;
  big.poster = newest.dir + "poster.jpg"; big.setAttribute("aria-label", `Silent preview of ${newest.title}`);
  $("featurePlay").onclick = () => open(pick);
  let bandSeen = false;
  function band() {
    if (!bandSeen || !wantPlay || theatre) return big.pause();
    if (!big.src) big.src = newest.dir + (small.matches ? "shot-3.mp4" : "film.mp4")   /* phones get the short loop */;
    big.play().catch(() => {});
  }
  new IntersectionObserver(([e]) => { bandSeen = e.isIntersecting; band(); }, { threshold: .25 }).observe(big);

  const clock = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Vancouver", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  const tock = () => ($("clock").textContent = clock.format(new Date()));
  tock(); setInterval(tock, 1000);

  const sign = $("sign");
  function fitSign() {
    sign.style.fontSize = "100px";
    const r = document.createRange(); r.selectNodeContents(sign);
    sign.style.fontSize = `${99 * sign.clientWidth / r.getBoundingClientRect().width}px`;
  }
  document.fonts.ready.then(fitSign); addEventListener("resize", fitSign);

  /* ---- Opening move: the edit arrives as a flat strip and curls into the ring ---- */
  root.dataset.view = view;
  $("reelHint").textContent = steerable.matches ? "Move toward either side to turn the ring" : "Swipe to turn the ring";
  measure(true); labels(); sizeReel();
  const linked = films.findIndex((f) => location.hash === `#watch-${f.id}`);
  if (linked >= 0) reel.u = groups[linked].slot;
  if (!calm.matches && scrollY < 50 && linked < 0) { reel.bend = 0; reel.u += 5; }
  place(); requestAnimationFrame(tick);
  if (reel.bend === 0) {
    const hold = reel.curl = { from: 0, to: 0, ms: 1e9, t0: 0 };   // hold flat until the first pictures are in
    const first = slots.filter((s) => s && Math.abs(near(s.k)) < 6).map((s) => s.el.firstChild.decode().catch(() => {}));
    Promise.race([Promise.all(first), new Promise((r) => setTimeout(r, 1200))]).then(() => {
      root.classList.add("ready");
      setTimeout(() => { if (reel.curl !== hold) return; curl(0, 1, FEEL.curl); if (!reel.drag && !reel.touched) reel.seek = nearest(reel.u) - 5; }, 220);
    });
  } else root.classList.add("ready");
  if (linked >= 0) open(linked);                         // shared link: straight into the film
  document.fonts.ready.then(() => { dirty = true; if (view !== "timeline") sizeReel(); });
})();
