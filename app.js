// ===================================================================
//  QuizLive — quiz en direct (participant, écran, télécommande, éditeur)
// ===================================================================
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInAnonymously, signInWithEmailAndPassword,
  createUserWithEmailAndPassword, GoogleAuthProvider, signInWithPopup, signOut,
  sendPasswordResetEmail, connectAuthEmulator,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getFirestore, doc, getDoc, getDocFromServer, getDocs, setDoc, updateDoc, deleteDoc,
  collection, query, where, onSnapshot, serverTimestamp, writeBatch, runTransaction,
  connectFirestoreEmulator,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { firebaseConfig, APP_NAME } from "./config.js";
import { HANU_QUIZ } from "./default-quiz.js";

// ---------- Firebase ----------
const fbApp = initializeApp(firebaseConfig);
const auth = getAuth(fbApp);
const db = getFirestore(fbApp);
if (location.hostname === "localhost" && new URLSearchParams(location.search).has("emu")) {
  connectAuthEmulator(auth, "http://localhost:9099", { disableWarnings: true });
  connectFirestoreEmulator(db, "localhost", 8080);
}

// ---------- utilitaires ----------
const $ = (s, r = document) => r.querySelector(s);
const view = $("#app");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clone = (o) => JSON.parse(JSON.stringify(o));
let user = null;
let subs = [];
let timers = [];
let actions = {};
let offset = 0; // décalage horloge locale / serveur
let routeSeq = 0;
const stale = (seq) => seq !== routeSeq;
const now = () => Date.now() + offset;
const isHost = () => !!user && !user.isAnonymous;
const baseUrl = () => location.origin + location.pathname;

function clearRoute() {
  subs.forEach((u) => { try { u(); } catch (e) { /* noop */ } });
  timers.forEach((t) => clearInterval(t));
  subs = []; timers = []; actions = {};
  document.body.className = "";
}
function toast(msg, ms = 2600) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("show"), ms);
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]");
  if (!b) return;
  const fn = b.dataset.act === "mode" ? toggleMode : actions[b.dataset.act];
  if (fn) { e.preventDefault(); fn(b, e); }
});

// ---------- clair / sombre ----------
function toggleMode() {
  const m = document.documentElement.dataset.mode === "dark" ? "light" : "dark";
  localStorage.setItem("ql_mode", m);
  document.documentElement.dataset.mode = m;
}
const modeBtn = () => `<button class="icon-btn" data-act="mode" aria-label="Changer de mode clair/sombre">
  <svg class="i-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>
  <svg class="i-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>
</button>`;
const brand = () => {
  const n = APP_NAME || "QuizLive";
  const cut = n.length > 4 ? n.length - 4 : n.length;
  return `<a class="brand" href="#/">${esc(n.slice(0, cut))}<b>${esc(n.slice(cut))}</b></a>`;
};

// ---------- thèmes ----------
const PRESETS = {
  neutre: { name: "Neutre (QuizLive)", accent: "#5B5BD6", bgLight: "", bgDark: "", logo: "" },
  wb: { name: "Wallonie-Bruxelles", accent: "#D52B1E", bgLight: "themes/wb-light.jpg", bgDark: "themes/wb-dark.jpg", logo: "themes/logo-30.png" },
};
let currentLogo = "";
function resolveTheme(t) {
  t = t || {};
  const p = PRESETS[t.preset] || PRESETS.neutre;
  const custom = t.preset === "custom";
  const bgLight = custom ? (t.bgLight || "") : p.bgLight;
  const bgDark = custom ? (t.bgDark || t.bgLight || "") : p.bgDark;
  return { accent: t.accent || p.accent, bgLight, bgDark, logo: custom ? "" : p.logo };
}
function applyTheme(t) {
  const r = resolveTheme(t);
  const s = document.documentElement.style;
  s.setProperty("--accent", r.accent);
  s.setProperty("--on-accent", contrastText(r.accent));
  s.setProperty("--bg-img-light", r.bgLight ? `url("${r.bgLight}")` : "none");
  s.setProperty("--bg-img-dark", r.bgDark ? `url("${r.bgDark}")` : "none");
  currentLogo = r.logo;
}
function contrastText(hex) {
  const h = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.substr(i, 2), 16) / 255);
  const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return L > 0.6 ? "#14151C" : "#FFFFFF";
}

// ---------- formes des réponses ----------
const SHAPES = [
  '<svg class="shape" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 22 20H2z" fill="currentColor"/></svg>',
  '<svg class="shape" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 22 12 12 22 2 12z" fill="currentColor"/></svg>',
  '<svg class="shape" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.5" fill="currentColor"/></svg>',
  '<svg class="shape" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" fill="currentColor"/></svg>',
];
const TYPES = { mcq: "QCM", tf: "Vrai / Faux", poll: "Sondage", wordcloud: "Nuage de mots" };
const TIMES = [5, 10, 20, 30, 45, 60, 90, 120, 0];
const timeLabel = (t) => (t ? `${t} s` : "Sans limite");

// ---------- horloge serveur ----------
async function calibrate(ref, field) {
  try {
    const t0 = Date.now();
    await setDoc(ref, { [field]: serverTimestamp() }, { merge: true });
    const s = await getDocFromServer(ref);
    const t1 = Date.now();
    const v = s.data()?.[field];
    if (v?.toMillis) offset = v.toMillis() - (t0 + t1) / 2;
  } catch (e) { console.warn("calibrate", e); }
}
function remainingMs(st) {
  if (!st || st.phase !== "question" || !st.durationMs) return null;
  if (st.paused) return st.durationMs;
  const start = st.startedAt?.toMillis?.();
  if (!start) return st.durationMs;
  return Math.max(0, start + st.durationMs - now());
}

// ---------- QR ----------
function qrSvg(text) {
  const qr = window.qrcode(0, "M");
  qr.addData(text); qr.make();
  return qr.createSvgTag({ cellSize: 8, margin: 2, scalable: true });
}

// ---------- authentification ----------
let firstAuth = true;
onAuthStateChanged(auth, (u) => {
  const was = user?.uid;
  user = u;
  if (firstAuth) { firstAuth = false; route(); return; }
  if (was !== u?.uid) {
    const r = location.hash.split("/")[1] || "";
    if (["admin", "edit", "screen", "remote", "results"].includes(r)) route();
  }
});
async function ensureSignedIn() { if (!user) { const c = await signInAnonymously(auth); user = c.user; } }

function loginPage(msg) {
  view.innerHTML = `<div class="center-page"><div class="topbar">${brand()}<span class="spacer"></span>${modeBtn()}</div>
  <main><div class="card join-card stack" style="text-align:left">
    <h1 style="font-size:28px">Espace animateur</h1>
    <p class="muted small" style="margin:0">${esc(msg || "Connecte-toi pour créer et animer tes quiz.")}</p>
    <button class="btn" data-act="google">
      <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34.1 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34.1 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
      Continuer avec Google</button>
    <div class="muted small" style="text-align:center">ou</div>
    <div><label class="lbl" for="em">E-mail</label><input id="em" class="input" type="email" autocomplete="email"></div>
    <div><label class="lbl" for="pw">Mot de passe</label><input id="pw" class="input" type="password" autocomplete="current-password"></div>
    <div class="err" id="lerr"></div>
    <div class="row"><button class="btn primary" data-act="login">Se connecter</button><button class="btn" data-act="signup">Créer un compte</button></div>
    <button class="btn sm" data-act="reset" style="align-self:flex-start">Mot de passe oublié</button>
  </div></main></div>`;
  const err = (e) => { $("#lerr").textContent = authError(e); };
  actions.google = async () => { try { await signInWithPopup(auth, new GoogleAuthProvider()); } catch (e) { err(e); } };
  actions.login = async () => { try { await signInWithEmailAndPassword(auth, $("#em").value.trim(), $("#pw").value); } catch (e) { err(e); } };
  actions.signup = async () => { try { await createUserWithEmailAndPassword(auth, $("#em").value.trim(), $("#pw").value); } catch (e) { err(e); } };
  actions.reset = async () => {
    try { await sendPasswordResetEmail(auth, $("#em").value.trim()); toast("E-mail de réinitialisation envoyé"); } catch (e) { err(e); }
  };
}
function authError(e) {
  const c = e?.code || "";
  if (c.includes("invalid-credential") || c.includes("wrong-password") || c.includes("user-not-found")) return "E-mail ou mot de passe incorrect.";
  if (c.includes("email-already-in-use")) return "Un compte existe déjà avec cet e-mail : connecte-toi.";
  if (c.includes("weak-password")) return "Mot de passe trop court (6 caractères minimum).";
  if (c.includes("invalid-email")) return "Adresse e-mail invalide.";
  if (c.includes("unauthorized-domain")) return "Domaine non autorisé : ajoute-le dans Firebase > Authentication > Paramètres.";
  if (c.includes("popup")) return "Fenêtre Google fermée ou bloquée.";
  return e?.message || "Erreur de connexion.";
}
function requireHost() {
  if (isHost()) return true;
  loginPage();
  return false;
}

// ---------- routeur ----------
function route() {
  routeSeq++;
  clearRoute();
  applyTheme({ preset: "neutre" });
  const parts = location.hash.replace(/^#\/?/, "").split("/");
  const [r, a] = parts;
  try {
    switch (r) {
      case "j": return pageJoin(a);
      case "admin": return pageAdmin();
      case "edit": return pageEdit(a);
      case "screen": return pageScreen(a);
      case "remote": return pageRemote(a);
      case "results": return pageResults(a);
      default: return pageHome();
    }
  } catch (e) { console.error(e); view.innerHTML = `<div class="wrap"><p class="err">${esc(e.message)}</p></div>`; }
}
window.addEventListener("hashchange", route);

// =================================================================
//  ACCUEIL
// =================================================================
function pageHome() {
  view.innerHTML = `<div class="center-page"><div class="topbar">${brand()}<span class="spacer"></span>${modeBtn()}</div>
  <main><form class="card join-card stack" id="jf">
    <h1 style="font-size:30px">Rejoindre un quiz</h1>
    <label class="lbl" for="code" style="margin:0">Code de la partie</label>
    <input id="code" class="input code-input" inputmode="numeric" maxlength="6" placeholder="000000" autocomplete="off">
    <div class="err" id="herr"></div>
    <button class="btn primary big" type="submit">Rejoindre</button>
    <a href="#/admin" class="small muted">Espace animateur →</a>
  </form></main></div>`;
  $("#jf").onsubmit = (e) => {
    e.preventDefault();
    const c = $("#code").value.replace(/\D/g, "");
    if (c.length !== 6) { $("#herr").textContent = "Le code contient 6 chiffres."; return; }
    location.hash = "#/j/" + c;
  };
}

// =================================================================
//  PARTICIPANT
// =================================================================
const ADJ = ["Pressé", "Malin", "Rusé", "Zen", "Rapide", "Curieux", "Intrépide", "Joyeux", "Mystérieux", "Brillant", "Sage", "Têtu", "Volant", "Cosmique", "Affamé", "Distrait"];
const ANI = ["Panda", "Tigre", "Koala", "Dauphin", "Hibou", "Renard", "Lynx", "Bison", "Cobra", "Phénix", "Yéti", "Caméléon", "Pingouin", "Buffle", "Gecko", "Toucan"];
const randomNick = () => `${ANI[Math.floor(Math.random() * ANI.length)]} ${ADJ[Math.floor(Math.random() * ADJ.length)]}`;

async function pageJoin(code) {
  const seq = routeSeq;
  view.innerHTML = `<div class="boot">Connexion…</div>`;
  try { await ensureSignedIn(); } catch (e) { view.innerHTML = `<div class="wrap"><p class="err">Connexion impossible : ${esc(e.message)}</p></div>`; return; }
  const cs = await getDoc(doc(db, "codes", String(code || ""))).catch(() => null);
  if (!cs || !cs.exists()) {
    view.innerHTML = `<div class="center-page"><div class="topbar">${brand()}<span class="spacer"></span>${modeBtn()}</div><main><div class="card join-card stack"><h2>Code introuvable</h2><p class="muted">Vérifie le code affiché à l'écran.</p><a class="btn primary" href="#/">Réessayer</a></div></main></div>`;
    return;
  }
  const gid = cs.data().gameId;
  const theme = await getDoc(doc(db, "games", gid, "meta", "theme")).catch(() => null);
  if (theme?.exists()) applyTheme(theme.data());
  document.body.className = "themed-bg";
  const pref = doc(db, "games", gid, "players", user.uid);
  const ps = await getDoc(pref).catch(() => null);
  if (stale(seq)) return;
  if (ps?.exists()) return playerLive(gid, pref);

  const nick = localStorage.getItem("ql_nick") || "";
  view.innerHTML = `<div class="phone"><div class="row">${brand()}<span class="spacer"></span>${modeBtn()}</div>
  <form class="card stack" id="nf" style="margin-top:8vh">
    <h2>Choisis ton pseudo</h2>
    <div class="row" style="flex-wrap:nowrap"><input id="nick" class="input" maxlength="20" value="${esc(nick)}" placeholder="Ton pseudo" autocomplete="off">
    <button type="button" class="icon-btn" data-act="dice" aria-label="Pseudo au hasard"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="8.5" cy="8.5" r="1.3" fill="currentColor"/><circle cx="15.5" cy="15.5" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/></svg></button></div>
    <div class="err" id="nerr"></div>
    <button class="btn primary big" type="submit">C'est parti !</button>
  </form></div>`;
  actions.dice = () => { $("#nick").value = randomNick(); };
  $("#nf").onsubmit = async (e) => {
    e.preventDefault();
    const n = $("#nick").value.trim().slice(0, 20);
    if (!n) { $("#nerr").textContent = "Choisis un pseudo."; return; }
    try {
      await setDoc(pref, { nickname: n, score: 0, streak: 0, correctCount: 0, joinedAt: serverTimestamp() });
      localStorage.setItem("ql_nick", n);
      playerLive(gid, pref);
    } catch (err) {
      $("#nerr").textContent = "Impossible de rejoindre : la partie est peut-être verrouillée.";
    }
  };
}

function playerLive(gid, pref) {
  let g = null, p = null, key = "", answeredQ = -1, myChoice = null, sending = false, checkedQ = -2;
  calibrate(pref, "ping");
  const render = () => {
    if (!g || !p) return;
    const st = g.state || {};
    if (st.phase === "question" && checkedQ !== st.q) {
      checkedQ = st.q;
      getDoc(doc(db, "games", gid, "answers", `${st.q}_${user.uid}`)).then((s) => {
        if (s.exists()) { answeredQ = st.q; myChoice = s.data().choice; render(); }
      }).catch(() => {});
    }
    const k = [st.phase, st.q, answeredQ === st.q, p.kicked, st.phase === "reveal" ? p.last?.q : ""].join("|");
    const head = `<div class="row">${brand()}<span class="spacer"></span>${modeBtn()}</div>
      <div class="who"><div><div class="small muted">Pseudo</div><b>${esc(p.nickname)}</b></div>
      <div style="text-align:right"><div class="small muted">Score${p.rank ? " · rang" : ""}</div><b id="pscore">${fmt(p.score)} pts${p.rank ? ` · ${ord(p.rank)}` : ""}</b></div></div>`;
    if (k === key) { const s = $("#pscore"); if (s) s.textContent = `${fmt(p.score)} pts${p.rank ? ` · ${ord(p.rank)}` : ""}`; return; }
    key = k;
    const cur = st.current || {};
    let body = "";
    if (p.kicked) body = `<div class="p-big"><div><h2>Tu as été retiré de la partie</h2><p class="muted">Contacte l'animateur si c'est une erreur.</p></div></div>`;
    else if (st.phase === "lobby") body = `<div class="p-big"><div class="stack"><h2>Tu es dans la partie !</h2><p class="muted pulse">Regarde l'écran, ça commence bientôt…</p></div></div>`;
    else if (st.phase === "question") {
      const top = `<div class="row small muted"><span>Question ${st.q + 1} / ${g.qCount}${cur.double ? " · points doublés" : ""}</span><span class="spacer"></span><b id="ptimer" style="color:var(--accent)"></b></div>
        <p class="q-text">${esc(cur.text)}</p>`;
      if (answeredQ === st.q) {
        const ch = cur.type === "wordcloud" ? `<b>« ${esc(myChoice ?? "")} »</b>` : (myChoice >= 0 ? `<span class="ans chosen" data-k="${myChoice}" style="justify-content:center">${SHAPES[myChoice]} ${esc(cur.options?.[myChoice])}</span>` : "");
        body = `${top}<div class="p-big"><div class="stack"><h2>Réponse envoyée !</h2>${ch}<p class="muted pulse">Regarde l'écran…</p></div></div>`;
      } else if (cur.type === "wordcloud") {
        body = `${top}<form id="wf" class="stack" style="margin-top:4vh"><input id="word" class="input" maxlength="30" placeholder="Ton mot (30 caractères max)" autocomplete="off"><button class="btn primary big" type="submit">Envoyer</button></form>`;
      } else {
        const opts = (cur.options || []).map((o, i) => `<button class="ans" data-k="${i}" data-act="answer" data-i="${i}">${SHAPES[i]}<span>${esc(o)}</span></button>`).join("");
        body = `${top}<div class="p-answers${cur.options?.length === 2 ? " two" : ""}">${opts}</div>`;
      }
    } else if (st.phase === "closed" || st.phase === "results") {
      body = `<div class="p-big"><div class="stack"><h2>Temps écoulé !</h2><p class="muted">${answeredQ === st.q ? "Ta réponse est enregistrée." : "Pas de réponse cette fois."} Regarde l'écran…</p></div></div>`;
    } else if (st.phase === "reveal" || st.phase === "leaderboard") {
      const L = p.last && p.last.q === st.q ? p.last : null;
      if (cur.type === "poll" || cur.type === "wordcloud") body = `<div class="p-big"><h2>Merci pour ta participation !</h2></div>`;
      else if (st.phase === "leaderboard") body = `<div class="p-big"><div class="stack"><h2>Tu es ${ord(p.rank)}</h2><p class="muted">${fmt(p.score)} points au total</p></div></div>`;
      else if (!L || !L.answered) body = `<div class="p-big"><div class="feedback none"><h2>Pas de réponse</h2><p>Sois plus rapide la prochaine fois !</p></div></div>`;
      else if (L.correct) body = `<div class="p-big"><div class="feedback ok"><h2>Correct !</h2><div class="pts">+${fmt(L.points)}</div>${p.streak >= 2 ? `<p>Série de ${p.streak} bonnes réponses</p>` : ""}<p>Tu es ${ord(p.rank)}</p></div></div>`;
      else body = `<div class="p-big"><div class="feedback bad"><h2>Raté !</h2><p>La bonne réponse est à l'écran.</p><p>Tu es ${ord(p.rank)}</p></div></div>`;
    } else if (st.phase === "podium" || st.phase === "ended") {
      if (!p.rank) body = `<div class="p-big"><h2>Merci pour ta participation !</h2></div>`;
      else body = `<div class="p-big"><div class="stack"><h2>${p.rank === 1 ? "Victoire !" : p.rank && p.rank <= 3 ? "Sur le podium !" : "Bravo !"}</h2><p style="font-size:22px;font-weight:800">${ord(p.rank)} · ${fmt(p.score)} points</p><p class="muted">${p.correctCount || 0} bonne(s) réponse(s)</p></div></div>`;
    }
    view.innerHTML = `<div class="phone">${head}${body}</div>`;
    const wf = $("#wf");
    if (wf) wf.onsubmit = (e) => { e.preventDefault(); const w = $("#word").value.trim(); if (w) send(-1, w.slice(0, 30)); };
  };
  const send = async (choice, text) => {
    const st = g.state;
    if (sending || answeredQ === st.q) return;
    sending = true;
    try {
      const data = { uid: user.uid, q: st.q, choice, at: serverTimestamp() };
      if (text != null) data.text = text;
      await setDoc(doc(db, "games", gid, "answers", `${st.q}_${user.uid}`), data);
      answeredQ = st.q; myChoice = text != null ? text : choice;
      if (navigator.vibrate) navigator.vibrate(30);
    } catch (e) { toast("Réponse refusée (temps écoulé ?)"); }
    sending = false; key = ""; render();
  };
  actions.answer = (b) => send(Number(b.dataset.i));
  subs.push(onSnapshot(doc(db, "games", gid), (s) => { g = s.data(); render(); }));
  subs.push(onSnapshot(pref, (s) => { p = s.data(); render(); }));
  timers.push(setInterval(() => {
    const el = $("#ptimer"); if (!el || !g) return;
    const r = remainingMs(g.state);
    el.textContent = r == null ? "" : Math.ceil(r / 1000) + " s";
  }, 250));
}
const fmt = (n) => Number(n || 0).toLocaleString("fr-FR");
const ord = (n) => (n ? (n === 1 ? "1er" : n + "e") : "–");

// =================================================================
//  CONTRÔLEUR ANIMATEUR (partagé par l'écran et la télécommande)
// =================================================================
function hostController(gid, onChange) {
  const seq = routeSeq;
  const ctl = { gid, game: null, quiz: null, players: [], answers: [], closing: false, ansQ: null, ready: false };
  const gref = doc(db, "games", gid);
  let ansUnsub = null;
  const st = () => ctl.game?.state || {};
  const watchAnswers = (q) => {
    if (ctl.ansQ === q) return;
    if (ansUnsub) ansUnsub();
    ctl.ansQ = q; ctl.answers = [];
    if (q == null || q < 0) return;
    ansUnsub = onSnapshot(query(collection(db, "games", gid, "answers"), where("q", "==", q)), (s) => {
      ctl.answers = s.docs.map((d) => d.data()); onChange("answers");
    });
  };
  subs.push(() => ansUnsub && ansUnsub());
  ctl.init = async () => {
    calibrate(doc(db, "games", gid, "private", "ping"), "t");
    const pq = await getDoc(doc(db, "games", gid, "private", "quiz"));
    ctl.quiz = pq.data();
    const th = await getDoc(doc(db, "games", gid, "meta", "theme"));
    ctl.theme = th.exists() ? th.data() : {};
    if (stale(seq)) throw new Error("stale");
    subs.push(onSnapshot(gref, (s) => {
      ctl.game = s.data(); if (!ctl.game) return;
      watchAnswers(ctl.game.state?.q);
      ctl.ready = true; onChange("game");
    }));
    subs.push(onSnapshot(collection(db, "games", gid, "players"), (s) => {
      ctl.players = s.docs.map((d) => ({ id: d.id, ...d.data() })); onChange("players");
    }));
  };
  ctl.active = () => ctl.players.filter((p) => !p.kicked);
  ctl.question = (i = st().q) => ctl.quiz?.questions?.[i];
  ctl.answeredCount = () => {
    const act = new Set(ctl.active().map((p) => p.id));
    return ctl.answers.filter((a) => a.q === st().q && act.has(a.uid)).length;
  };
  ctl.dist = () => {
    const q = ctl.question(); const n = q?.options?.length || 0;
    const d = Array(n).fill(0);
    ctl.answers.forEach((a) => { if (a.q === st().q && a.choice >= 0 && a.choice < n) d[a.choice]++; });
    return d;
  };
  ctl.words = () => {
    const m = new Map();
    ctl.answers.forEach((a) => {
      if (a.q !== st().q || !a.text) return;
      const w = a.text.trim().toLowerCase().replace(/\s+/g, " ");
      if (w) m.set(w, (m.get(w) || 0) + 1);
    });
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 60);
  };
  const publicQ = (q) => ({ type: q.type, text: q.text, options: q.type === "wordcloud" ? [] : q.options, double: !!q.double, hasImage: !!q.image });
  ctl.start = async (i) => {
    const q = ctl.question(i); if (!q) return;
    const ms = (q.time || 0) * 1000;
    const s = st();
    await updateDoc(gref, {
      state: {
        phase: "question", q: i, startedAt: serverTimestamp(), firstStart: serverTimestamp(), durationMs: ms, fullMs: ms, elapsedBefore: 0,
        paused: false, locked: !!s.locked, live: !!s.live, auto: s.auto !== false,
        current: publicQ(q), correct: null, top: s.top || null, scoredQ: s.scoredQ ?? -1,
      },
    });
  };
  ctl.close = async () => {
    if (ctl.closing) return;
    ctl.closing = true;
    try {
      let claimed = null;
      await runTransaction(db, async (tx) => {
        const s = await tx.get(gref); const d = s.data();
        if (d.state.phase !== "question") return;
        claimed = d.state;
        tx.update(gref, { "state.phase": "closed", "state.paused": false });
      });
      if (claimed) await scoreQuestion(claimed);
    } catch (e) { console.error(e); toast("Erreur à la clôture : " + e.message); }
    ctl.closing = false;
  };
  async function scoreQuestion(s) {
    const q = ctl.question(s.q);
    if (!q || q.type === "poll" || q.type === "wordcloud") { await updateDoc(gref, { "state.scoredQ": s.q }); return; }
    const [as, ps] = await Promise.all([
      getDocs(query(collection(db, "games", gid, "answers"), where("q", "==", s.q))),
      getDocs(collection(db, "games", gid, "players")),
    ]);
    const amap = new Map(); as.docs.forEach((d) => amap.set(d.data().uid, d.data()));
    const start = s.startedAt?.toMillis?.() || 0;
    const players = ps.docs.map((d) => ({ id: d.id, ...d.data() }));
    for (const p of players) {
      if (p.kicked) continue;
      const a = amap.get(p.id);
      const correct = !!a && (q.correct || []).includes(a.choice);
      let pts = 0;
      if (correct) {
        const at = a.at?.toMillis?.() || start;
        const first = s.firstStart?.toMillis?.() || start;
        const rt = Math.max(0, at >= start ? (s.elapsedBefore || 0) + (at - start) : Math.min(at - first, s.elapsedBefore || 0));
        const base = s.fullMs ? Math.round(1000 * (1 - Math.min(rt, s.fullMs) / s.fullMs / 2)) : Math.max(500, 1000 - Math.round(rt / 120));
        pts = base * (q.double ? 2 : 1);
      }
      const streak = correct ? (p.streak || 0) + 1 : 0;
      if (correct && streak >= 2) pts += Math.min((streak - 1) * 100, 500);
      p._upd = { score: (p.score || 0) + pts, streak, correctCount: (p.correctCount || 0) + (correct ? 1 : 0), last: { q: s.q, correct, points: pts, answered: !!a } };
      p.score = p._upd.score;
    }
    const ranked = players.filter((p) => !p.kicked).sort((a, b) => b.score - a.score);
    ranked.forEach((p, i) => { p._upd.rank = i + 1; });
    for (let i = 0; i < ranked.length; i += 400) {
      const b = writeBatch(db);
      ranked.slice(i, i + 400).forEach((p) => b.update(doc(db, "games", gid, "players", p.id), p._upd));
      await b.commit();
    }
    await updateDoc(gref, { "state.scoredQ": s.q, "state.top": ranked.slice(0, 10).map((p) => ({ n: p.nickname, s: p.score })) });
  }
  ctl.showResults = () => updateDoc(gref, { "state.phase": "results" });
  ctl.reveal = () => updateDoc(gref, { "state.phase": "reveal", "state.correct": ctl.question()?.correct || [] });
  ctl.leaderboard = () => updateDoc(gref, { "state.phase": "leaderboard" });
  ctl.next = () => {
    const i = st().q + 1;
    if (i < (ctl.quiz?.questions?.length || 0)) return ctl.start(i);
    return updateDoc(gref, { "state.phase": "podium" });
  };
  ctl.end = async () => {
    await updateDoc(gref, { "state.phase": "ended" });
    if (ctl.game?.code) await deleteDoc(doc(db, "codes", ctl.game.code)).catch(() => {});
  };
  ctl.pause = async () => {
    const s = st(); if (s.phase !== "question") return;
    if (!s.paused) {
      const start = s.startedAt?.toMillis?.() || now();
      const used = Math.max(0, now() - start);
      const upd = { "state.paused": true, "state.elapsedBefore": (s.elapsedBefore || 0) + used };
      if (s.durationMs) upd["state.durationMs"] = Math.max(1000, s.durationMs - used);
      await updateDoc(gref, upd);
    } else {
      await updateDoc(gref, { "state.paused": false, "state.startedAt": serverTimestamp() });
    }
  };
  ctl.addTime = () => {
    const s = st(); if (s.phase !== "question" || !s.durationMs) return;
    return updateDoc(gref, { "state.durationMs": s.durationMs + 10000, "state.fullMs": (s.fullMs || 0) + 10000 });
  };
  ctl.toggle = (k) => updateDoc(gref, { ["state." + k]: !(st()[k] ?? (k === "auto")) });
  ctl.kick = (uid) => updateDoc(doc(db, "games", gid, "players", uid), { kicked: true });
  ctl.unkick = (uid) => updateDoc(doc(db, "games", gid, "players", uid), { kicked: false });
  // fermeture automatique (minuteur écoulé ou tout le monde a répondu)
  timers.push(setInterval(() => {
    const s = st();
    if (!ctl.ready || s.phase !== "question" || s.paused || ctl.closing) return;
    const r = remainingMs(s);
    const act = ctl.active().length;
    if ((r !== null && r <= 0) || (s.auto !== false && act > 0 && ctl.answeredCount() >= act)) ctl.close();
  }, 300));
  // actions contextuelles
  ctl.primary = () => {
    const s = st(); const q = ctl.question();
    const n = ctl.quiz?.questions?.length || 0;
    const scoring = q && (q.type === "mcq" || q.type === "tf");
    switch (s.phase) {
      case "lobby": return { label: "Lancer la 1re question", fn: () => ctl.start(0) };
      case "question": return { label: "Clôturer maintenant", fn: ctl.close };
      case "closed": return { label: "Afficher les résultats", fn: ctl.showResults };
      case "results": return scoring ? { label: "Révéler la bonne réponse", fn: ctl.reveal } : { label: s.q + 1 < n ? "Question suivante" : "Podium final", fn: ctl.next };
      case "reveal": return { label: "Afficher le classement", fn: ctl.leaderboard };
      case "leaderboard": return { label: s.q + 1 < n ? "Question suivante" : "Podium final", fn: ctl.next };
      case "podium": return { label: "Terminer la partie", fn: ctl.end };
      default: return { label: "Voir les résultats", fn: () => { location.hash = "#/results/" + gid; } };
    }
  };
  return ctl;
}

// =================================================================
//  ÉCRAN PROJETÉ
// =================================================================
async function pageScreen(gid) {
  if (!requireHost()) return;
  view.innerHTML = `<div class="boot">Chargement de la partie…</div>`;
  let key = "";
  const ctl = hostController(gid, () => draw());
  try { await ctl.init(); } catch (e) { if (e.message !== "stale") view.innerHTML = `<div class="wrap"><p class="err">Partie introuvable ou accès refusé.</p><a href="#/admin">Retour</a></div>`; return; }
  applyTheme(ctl.theme);
  document.body.className = "themed-bg";
  wakeLock();
  let confettiDone = false;

  function draw() {
    if (!ctl.game) return;
    const s = ctl.game.state || {};
    const k = [s.phase, s.q].join("|");
    if (k !== key) { key = k; build(s); }
    update(s);
  }
  function build(s) {
    const q = ctl.question();
    const n = ctl.quiz?.questions?.length || 0;
    const top = `<div class="stage-top"><span class="title">${esc(ctl.game.title)}</span>
      ${s.phase !== "lobby" && s.q >= 0 ? `<span class="muted">Question ${s.q + 1} / ${n}</span>` : ""}
      <span class="spacer"></span>
      <span class="badge strong" id="cnt"></span>
      <span class="badge">Code <b style="margin-left:4px">${esc(ctl.game.code)}</b></span></div>`;
    let main = "";
    if (s.phase === "lobby") {
      const url = `${baseUrl()}#/j/${ctl.game.code}`;
      main = `<div class="lobby"><div class="join-info stack">
        <h1>Sortez vos téléphones !</h1>
        <p class="muted" style="font-size:clamp(16px,1.6vw,28px);margin:0">Scannez le QR code ou allez sur<br><b style="color:var(--text)">${esc(location.host + location.pathname)}</b> avec le code :</p>
        <div class="code">${esc(ctl.game.code)}</div>
        <div class="chips" id="names"></div></div>
        <div class="qr-box">${qrSvg(url)}</div></div>`;
    } else if (["question", "closed", "results", "reveal"].includes(s.phase) && q) {
      const showTimer = s.phase === "question";
      const opts = q.type === "wordcloud" ? "" : `<div class="st-answers">${q.options.map((o, i) => `<div class="ans" data-k="${i}" id="opt${i}">${SHAPES[i]}<span>${esc(o)}</span></div>`).join("")}</div>`;
      main = `<div class="st-q">${showTimer ? `<div class="timer" id="tmr"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" fill="none" stroke="var(--surface-2)" stroke-width="7"/><circle id="tring" cx="50" cy="50" r="46" fill="none" stroke="var(--accent)" stroke-width="7" stroke-linecap="round" stroke-dasharray="289" stroke-dashoffset="0"/></svg><span class="num" id="tnum"></span></div>` : ""}
        <h1>${esc(q.text)}</h1></div>
        ${s.phase === "closed" ? `<div class="banner">Temps écoulé !</div>` : ""}
        <div class="st-media" id="media"></div>${opts}`;
    } else if (s.phase === "leaderboard") {
      main = `<h1 style="text-align:center;font-size:clamp(28px,3.4vw,60px)">Classement</h1><div class="lb" id="lb"></div>`;
    } else if (s.phase === "podium" || s.phase === "ended") {
      main = `<h1 style="text-align:center;font-size:clamp(28px,3.4vw,60px)">${s.phase === "ended" ? "Merci à toutes et à tous !" : "Podium"}</h1><div class="podium" id="pod"></div>`;
    }
    const logo = currentLogo ? `<img class="logo-corner" src="${esc(currentLogo)}" alt="">` : "";
    view.innerHTML = `<div class="stage">${top}<div class="stage-main">${main}</div>
      <div class="row" style="align-items:flex-end">${logo}<span class="spacer"></span>
      <div class="hostbar" id="hostbar"></div><span class="spacer"></span><div class="progress" style="width:14vw"><div id="prog"></div></div></div></div>`;
    if (s.phase === "podium" && !confettiDone) { confettiDone = true; setTimeout(confetti, 1300); }
  }
  function update(s) {
    const q = ctl.question();
    const act = ctl.active();
    const answered = ctl.answeredCount();
    const cnt = $("#cnt");
    if (cnt) cnt.textContent = s.phase === "lobby" ? `${act.length} connecté${act.length > 1 ? "s" : ""}` : `${answered} / ${act.length} ont répondu`;
    const prog = $("#prog"); const n = ctl.quiz?.questions?.length || 1;
    if (prog) prog.style.width = `${Math.max(0, ((s.q ?? -1) + 1) / n) * 100}%`;
    const names = $("#names");
    if (names) {
      const have = new Set([...names.children].map((c) => c.dataset.id));
      const list = act.slice(-80);
      if (list.length !== have.size || list.some((p) => !have.has(p.id))) names.innerHTML = list.map((p) => `<span class="chip" data-id="${esc(p.id)}">${esc(p.nickname)}</span>`).join("");
    }
    const media = $("#media");
    if (media && q) {
      const showBars = s.phase === "results" || s.phase === "reveal" || (s.phase === "question" && s.live);
      if (q.type === "wordcloud" && (showBars || s.phase === "closed")) media.innerHTML = cloudHtml(ctl.words());
      else if (showBars) media.innerHTML = barsHtml(ctl.dist(), s.phase === "reveal" ? q.correct : null);
      else if (q.image) { if (!media.querySelector("img")) media.innerHTML = `<img src="${esc(q.image)}" alt="">`; }
      else media.innerHTML = q.type === "wordcloud" ? `<p class="muted" style="font-size:clamp(18px,2vw,34px)">Envoyez votre mot depuis votre téléphone</p>` : "";
      if (s.phase === "reveal") {
        (q.options || []).forEach((o, i) => {
          const el = $("#opt" + i); if (!el) return;
          const ok = (q.correct || []).includes(i);
          el.classList.toggle("ok", ok); el.classList.toggle("dim", !ok);
          if (ok && !el.querySelector(".tick")) el.insertAdjacentHTML("beforeend", `<span class="tick">Bonne réponse</span>`);
        });
      }
    }
    const lb = $("#lb");
    if (lb && !lb.dataset.done) {
      lb.dataset.done = 1;
      lb.innerHTML = (s.top || []).slice(0, 5).map((t, i) => `<div class="lb-row" style="animation-delay:${i * 0.12}s"><span class="r">${i + 1}</span><span>${esc(t.n)}</span><span class="s">${fmt(t.s)}</span></div>`).join("") || `<p class="muted" style="text-align:center">Pas encore de score.</p>`;
    }
    const pod = $("#pod");
    if (pod && !pod.dataset.done) {
      pod.dataset.done = 1;
      const t = s.top || [];
      if (!t.length) pod.outerHTML = `<p class="muted" style="text-align:center;font-size:clamp(18px,2vw,34px)">Merci pour votre participation !</p>`;
      const p = (i, cls) => t[i] ? `<div class="pod ${cls}"><div class="name">${esc(t[i].n)}</div><div class="score">${fmt(t[i].s)} pts</div><div class="block">${i + 1}</div></div>` : "";
      pod.innerHTML = p(1, "p2") + p(0, "p1") + p(2, "p3");
    }
    tick();
    // barre animateur
    const hb = $("#hostbar");
    if (hb) {
      const pr = ctl.primary();
      const html = `<button class="btn primary" data-act="primary">${esc(pr.label)}</button>
        ${s.phase === "question" ? `<button class="btn sm" data-act="pause">${s.paused ? "Reprendre" : "Pause"}</button>${s.durationMs ? `<button class="btn sm" data-act="plus">+10 s</button>` : ""}` : ""}
        <button class="btn sm" data-act="live">${s.live ? "Masquer réponses en direct" : "Réponses en direct"}</button>
        <button class="btn sm" data-act="lock">${s.locked ? "Déverrouiller" : "Verrouiller"}</button>
        <button class="btn sm" data-act="fs">Plein écran</button>${modeBtn()}
        <a class="btn sm" href="#/remote/${esc(gid)}" target="_blank" rel="noopener">Télécommande</a>`;
      if (hb.dataset.h !== html) { hb.dataset.h = html; hb.innerHTML = html; }
    }
  }
  function tick() {
    const s = ctl.game?.state; const num = $("#tnum"); if (!num || !s) return;
    const r = remainingMs(s);
    if (r == null) { num.textContent = s.paused ? "II" : "∞"; $("#tring").style.strokeDashoffset = 0; return; }
    num.textContent = s.paused ? "II" : Math.ceil(r / 1000);
    const total = s.durationMs && s.fullMs ? s.fullMs : s.durationMs;
    const frac = total ? Math.min(1, r / Math.max(total, 1)) : 1;
    $("#tring").style.strokeDashoffset = String(289 * (1 - frac));
  }
  timers.push(setInterval(tick, 200));
  actions.primary = () => ctl.primary().fn();
  actions.pause = () => ctl.pause();
  actions.plus = () => ctl.addTime();
  actions.live = () => ctl.toggle("live");
  actions.lock = () => ctl.toggle("locked");
  actions.fs = () => { if (!document.fullscreenElement) document.documentElement.requestFullscreen?.(); else document.exitFullscreen?.(); };
  const onKey = (e) => {
    if (e.target.matches("input,textarea")) return;
    if (e.key === " " || e.key === "ArrowRight" || e.key === "Enter") { e.preventDefault(); ctl.primary().fn(); }
    if (e.key === "f") actions.fs();
  };
  document.addEventListener("keydown", onKey);
  subs.push(() => document.removeEventListener("keydown", onKey));
  draw();
}
function barsHtml(d, correct) {
  const max = Math.max(1, ...d);
  return `<div class="bars">${d.map((v, i) => `<div class="bar${correct && !correct.includes(i) ? " dim" : ""}" data-k="${i}"><span class="v">${v}${correct && correct.includes(i) ? " ✓" : ""}</span><div class="fill" style="height:${Math.round((v / max) * 82)}%"></div></div>`).join("")}</div>`;
}
function cloudHtml(words) {
  if (!words.length) return `<p class="muted" style="font-size:clamp(18px,2vw,34px)">En attente des mots…</p>`;
  const max = words[0][1];
  const cols = ["var(--a0)", "var(--a1)", "var(--a2)", "var(--a3)", "var(--accent)", "var(--text)"];
  const shuffled = words.map((w, i) => ({ w, i })).sort((a, b) => ((a.i * 7) % 11) - ((b.i * 7) % 11));
  return `<div class="cloud">${shuffled.map(({ w: [t, c], i }) => `<span style="font-size:${(1.2 + 3.4 * (c / max)).toFixed(2)}vw;color:${cols[i % cols.length]}" title="${c}">${esc(t)}</span>`).join("")}</div>`;
}
async function wakeLock() { try { await navigator.wakeLock?.request("screen"); } catch (e) { /* noop */ } }
function confetti() {
  const c = $("#confetti"); const x = c.getContext("2d");
  c.width = innerWidth; c.height = innerHeight;
  const cols = ["#E0393E", "#2F6FD6", "#E8A90C", "#2E9152", getComputedStyle(document.documentElement).getPropertyValue("--accent")];
  const P = Array.from({ length: 220 }, () => ({ x: Math.random() * c.width, y: -20 - Math.random() * c.height, r: 4 + Math.random() * 6, vy: 2 + Math.random() * 4, vx: -1.5 + Math.random() * 3, a: Math.random() * 6, c: cols[Math.floor(Math.random() * cols.length)] }));
  let f = 0;
  (function loop() {
    x.clearRect(0, 0, c.width, c.height);
    P.forEach((p) => { p.y += p.vy; p.x += p.vx; p.a += 0.1; x.save(); x.translate(p.x, p.y); x.rotate(p.a); x.fillStyle = p.c; x.fillRect(-p.r, -p.r / 2, p.r * 2, p.r); x.restore(); });
    if (++f < 420) requestAnimationFrame(loop); else x.clearRect(0, 0, c.width, c.height);
  })();
}

// =================================================================
//  TÉLÉCOMMANDE (téléphone de l'animateur)
// =================================================================
async function pageRemote(gid) {
  if (!requireHost()) return;
  view.innerHTML = `<div class="boot">Chargement…</div>`;
  let showPlayers = false;
  const ctl = hostController(gid, () => draw());
  try { await ctl.init(); } catch (e) { if (e.message !== "stale") view.innerHTML = `<div class="wrap"><p class="err">Partie introuvable ou accès refusé.</p><a href="#/admin">Retour</a></div>`; return; }
  applyTheme(ctl.theme);
  wakeLock();
  function draw() {
    if (!ctl.game) return;
    const s = ctl.game.state || {};
    const q = ctl.question();
    const n = ctl.quiz?.questions?.length || 0;
    const act = ctl.active();
    const answered = ctl.answeredCount();
    const r = remainingMs(s);
    const step = { question: 0, closed: 1, results: 1, reveal: 2 }[s.phase];
    const correctTxt = q && (q.type === "mcq" || q.type === "tf") ? (q.correct || []).map((i) => q.options[i]).join(" / ") : (q ? TYPES[q.type] : "");
    const nextQ = s.phase === "lobby" ? ctl.question(0) : null;
    const pr = ctl.primary();
    const html = `<div class="phone">
      <div class="row">${brand()}<span class="small muted">· animateur</span><span class="spacer"></span>${modeBtn()}</div>
      <div class="stats">
        <div class="stat"><div class="n">${act.length}</div><div class="l">connectés</div></div>
        <div class="stat"><div class="n" style="color:var(--accent)">${s.phase === "lobby" ? "–" : answered}</div><div class="l">ont répondu</div></div>
        <div class="stat"><div class="n" id="rtime">${r == null ? "–" : Math.ceil(r / 1000) + " s"}</div><div class="l">${s.paused ? "en pause" : "restantes"}</div></div>
      </div>
      <div class="progress"><div style="width:${act.length ? Math.round((answered / act.length) * 100) : 0}%"></div></div>
      <div class="card stack" style="padding:14px">
        <span class="small muted">${s.phase === "lobby" ? `Salle d'attente · code ${esc(ctl.game.code)}` : `Question ${s.q + 1} / ${n}${q ? " · " + TYPES[q.type] + (q.time ? " · " + q.time + " s" : "") + (q.double ? " · x2" : "") : ""}`}</span>
        <b style="font-size:16px;line-height:1.3">${esc((q || nextQ)?.text || (s.phase === "podium" || s.phase === "ended" ? "Partie terminée" : ""))}</b>
        ${q && s.phase !== "lobby" ? `<span class="small" style="color:var(--accent);font-weight:700">Bonne réponse (visible ici seulement) : ${esc(correctTxt)}</span>` : ""}
      </div>
      ${step !== undefined ? `<div class="steps"><span class="${step === 0 ? "on" : ""}">1 · Ouvert</span><span class="${step === 1 ? "on" : ""}">2 · Résultats</span><span class="${step === 2 ? "on" : ""}">3 · Révéler</span></div>` : ""}
      <button class="btn primary big" style="min-height:76px" data-act="primary">${esc(pr.label)}</button>
      <div class="grid3">
        <button class="btn" data-act="pause" ${s.phase !== "question" ? "disabled" : ""}>${s.paused ? "Reprendre" : "Pause"}</button>
        <button class="btn" data-act="plus" ${s.phase !== "question" || !s.durationMs ? "disabled" : ""}>+10 s</button>
        <button class="btn" data-act="lock">${s.locked ? "Déverrouiller" : "Verrouiller"}</button>
      </div>
      <div class="card stack" style="padding:14px">
        <label class="check"><input type="checkbox" data-act="live" ${s.live ? "checked" : ""}> Afficher les réponses en direct à l'écran</label>
        <label class="check"><input type="checkbox" data-act="auto" ${s.auto !== false ? "checked" : ""}> Clôturer quand tout le monde a répondu</label>
      </div>
      <div class="card stack" style="padding:14px">
        <div class="row"><b>Joueurs (${act.length})</b><span class="spacer"></span><button class="btn sm" data-act="plist">${showPlayers ? "Masquer" : "Afficher"}</button></div>
        ${showPlayers ? `<div class="players-list">${[...ctl.players].sort((a, b) => (b.score || 0) - (a.score || 0)).map((p) => `<div class="pl"><span style="${p.kicked ? "text-decoration:line-through;opacity:.5" : ""}">${esc(p.nickname)}</span><span class="spacer"></span><span class="muted">${fmt(p.score)}</span>${p.kicked ? `<button class="btn sm" data-act="unkick" data-id="${esc(p.id)}">Réintégrer</button>` : `<button class="btn sm danger" data-act="kick" data-id="${esc(p.id)}">Exclure</button>`}</div>`).join("") || '<span class="muted small">Personne pour l\'instant.</span>'}</div>` : ""}
      </div>
      <div class="row">
        <a class="btn sm" href="#/screen/${esc(gid)}" target="_blank" rel="noopener">Ouvrir l'écran ici</a>
        <a class="btn sm" href="#/results/${esc(gid)}">Résultats</a>
        <span class="spacer"></span>
        <button class="btn sm danger" data-act="end">Terminer</button>
      </div></div>`;
    if (view.dataset.h !== html) { view.dataset.h = html; view.innerHTML = html; }
  }
  actions.primary = () => ctl.primary().fn();
  actions.pause = () => ctl.pause();
  actions.plus = () => ctl.addTime();
  actions.lock = () => ctl.toggle("locked");
  actions.live = () => ctl.toggle("live");
  actions.auto = () => ctl.toggle("auto");
  actions.plist = () => { showPlayers = !showPlayers; draw(); };
  actions.kick = (b) => { if (confirm("Exclure ce joueur ?")) ctl.kick(b.dataset.id); };
  actions.unkick = (b) => ctl.unkick(b.dataset.id);
  actions.end = async () => { if (confirm("Terminer la partie maintenant ?")) { await ctl.end(); location.hash = "#/results/" + gid; } };
  timers.push(setInterval(() => {
    const el = $("#rtime"); if (!el || !ctl.game) return;
    const r = remainingMs(ctl.game.state); el.textContent = r == null ? "–" : Math.ceil(r / 1000) + " s";
  }, 250));
  subs.push(() => { delete view.dataset.h; });
  draw();
}

// =================================================================
//  TABLEAU DE BORD
// =================================================================
async function pageAdmin() {
  if (!requireHost()) return;
  const seq = routeSeq;
  view.innerHTML = `<div class="topbar">${brand()}<span class="small muted">· animateur</span><span class="spacer"></span><span class="small muted">${esc(user.email || "")}</span>${modeBtn()}<button class="btn sm" data-act="logout">Déconnexion</button></div>
  <div class="wrap stack">
    <div class="row"><h1 style="font-size:30px">Mes quiz</h1><span class="spacer"></span>
      <button class="btn" data-act="import">Importer un Excel</button>
      <button class="btn primary" data-act="newquiz">+ Nouveau quiz</button></div>
    <input type="file" id="xfile" accept=".xlsx,.xls,.csv" class="hidden">
    <div class="grid-cards" id="quizzes"><div class="muted">Chargement…</div></div>
    <h2 style="font-size:22px;margin-top:20px">Sessions récentes</h2>
    <div class="stack" id="games"></div>
  </div>`;
  actions.logout = () => signOut(auth);
  actions.newquiz = async () => {
    const ref = doc(collection(db, "quizzes"));
    await setDoc(ref, { ownerUid: user.uid, title: "Nouveau quiz", theme: { preset: "neutre" }, shuffle: false, questions: [newQuestion("mcq")], createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    location.hash = "#/edit/" + ref.id;
  };
  actions.import = () => $("#xfile").click();
  $("#xfile").onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const qs = await importXlsx(f);
      const ref = doc(collection(db, "quizzes"));
      await setDoc(ref, { ownerUid: user.uid, title: f.name.replace(/\.[^.]+$/, ""), theme: { preset: "neutre" }, shuffle: false, questions: qs, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
      toast(`${qs.length} questions importées`);
      location.hash = "#/edit/" + ref.id;
    } catch (err) { toast("Import impossible : " + err.message, 4000); }
  };
  const qsnap = await getDocs(query(collection(db, "quizzes"), where("ownerUid", "==", user.uid)));
  if (stale(seq)) return;
  let quizzes = qsnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const seedKey = "ql_seeded_" + user.uid;
  if (!quizzes.length && !localStorage.getItem(seedKey)) {
    localStorage.setItem(seedKey, "1");
    const ref = doc(collection(db, "quizzes"));
    const data = { ownerUid: user.uid, ...clone(HANU_QUIZ), createdAt: serverTimestamp(), updatedAt: serverTimestamp() };
    await setDoc(ref, data);
    quizzes = [{ id: ref.id, ...data }];
  }
  if (stale(seq)) return;
  quizzes.sort((a, b) => (b.updatedAt?.toMillis?.() || 0) - (a.updatedAt?.toMillis?.() || 0));
  $("#quizzes").innerHTML = quizzes.map((q) => {
    const t = resolveTheme(q.theme);
    return `<div class="card stack" style="padding:16px">
      <div style="height:70px;border-radius:12px;background:${t.bgLight ? `url('${esc(t.bgLight)}') center/cover` : "var(--surface-2)"};border-bottom:4px solid ${esc(t.accent)}"></div>
      <b style="font-size:17px">${esc(q.title)}</b>
      <span class="small muted">${q.questions?.length || 0} questions · thème ${esc((PRESETS[q.theme?.preset] || { name: "personnalisé" }).name)}</span>
      <div class="row"><button class="btn primary sm" data-act="launch" data-id="${q.id}">Lancer</button>
      <a class="btn sm" href="#/edit/${q.id}">Modifier</a>
      <button class="btn sm" data-act="dup" data-id="${q.id}">Dupliquer</button>
      <button class="btn sm danger" data-act="del" data-id="${q.id}">Supprimer</button></div></div>`;
  }).join("") || `<p class="muted">Aucun quiz pour l'instant.</p>`;
  actions.launch = async (b) => {
    b.disabled = true; b.textContent = "Création…";
    try { const g = await createGame(b.dataset.id); showLaunch(g); } catch (e) { toast("Erreur : " + e.message, 4000); }
    b.disabled = false; b.textContent = "Lancer";
  };
  actions.dup = async (b) => {
    const q = quizzes.find((x) => x.id === b.dataset.id);
    const ref = doc(collection(db, "quizzes"));
    const { id, ...rest } = q;
    await setDoc(ref, { ...rest, title: q.title + " (copie)", createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    route();
  };
  actions.del = async (b) => {
    if (!confirm("Supprimer définitivement ce quiz ?")) return;
    await deleteDoc(doc(db, "quizzes", b.dataset.id)); route();
  };
  // sessions
  const gsnap = await getDocs(query(collection(db, "games"), where("ownerUid", "==", user.uid)));
  if (stale(seq)) return;
  const games = gsnap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)).slice(0, 15);
  const phaseFr = { lobby: "salle d'attente", question: "en cours", closed: "en cours", results: "en cours", reveal: "en cours", leaderboard: "en cours", podium: "podium", ended: "terminée" };
  $("#games").innerHTML = games.map((g) => `<div class="card row" style="padding:12px 16px">
    <div><b>${esc(g.title)}</b><div class="small muted">${g.createdAt?.toDate?.().toLocaleString("fr-FR") || ""} · code ${esc(g.code)} · ${phaseFr[g.state?.phase] || ""}</div></div>
    <span class="spacer"></span>
    ${g.state?.phase !== "ended" ? `<button class="btn sm" data-act="reopen" data-id="${g.id}">Reprendre</button>` : ""}
    <a class="btn sm" href="#/results/${g.id}">Résultats</a>
    <button class="btn sm danger" data-act="delgame" data-id="${g.id}">Supprimer</button></div>`).join("") || `<p class="muted small">Aucune session.</p>`;
  actions.reopen = (b) => { const g = games.find((x) => x.id === b.dataset.id); showLaunch({ id: g.id, code: g.code }); };
  actions.delgame = async (b) => {
    if (!confirm("Supprimer cette session et ses résultats ?")) return;
    await deleteGame(b.dataset.id); route();
  };
}
function showLaunch(g) {
  const remote = `${baseUrl()}#/remote/${g.id}`;
  const m = document.createElement("div");
  m.className = "modal-bg";
  m.innerHTML = `<div class="card modal stack">
    <h2>Partie prête · code ${esc(g.code)}</h2>
    <p class="muted small" style="margin:0">1. Ouvre l'écran sur l'ordinateur branché au projecteur.<br>2. Scanne ce QR code avec ton téléphone pour avoir la télécommande (connecte-toi avec le même compte).</p>
    <a class="btn primary big" href="#/screen/${esc(g.id)}" target="_blank" rel="noopener">Ouvrir l'écran projeté</a>
    <div class="row" style="flex-wrap:nowrap;align-items:center"><div class="qrw" style="width:150px;background:#fff;border-radius:12px;padding:6px;flex-shrink:0">${qrSvg(remote)}</div>
    <div class="stack"><a class="btn" href="#/remote/${esc(g.id)}">Télécommande sur cet appareil</a><button class="btn sm" data-act="copyremote">Copier le lien télécommande</button></div></div>
    <button class="btn" data-act="closemodal">Fermer</button></div>`;
  document.body.appendChild(m);
  actions.closemodal = () => m.remove();
  actions.copyremote = () => { navigator.clipboard?.writeText(remote); toast("Lien copié"); };
  subs.push(() => m.remove());
}
async function createGame(quizId) {
  const qs = await getDoc(doc(db, "quizzes", quizId));
  const quiz = qs.data();
  let questions = clone(quiz.questions || []).filter((q) => q.text?.trim());
  if (!questions.length) throw new Error("ce quiz n'a aucune question");
  if (quiz.shuffle) questions = questions.map(shuffleQ);
  const gref = doc(collection(db, "games"));
  const code = await reserveCode(gref.id);
  await setDoc(gref, {
    ownerUid: user.uid, code, title: quiz.title, quizId, qCount: questions.length, createdAt: serverTimestamp(),
    state: { phase: "lobby", q: -1, locked: false, live: false, auto: true, paused: false, durationMs: 0, fullMs: 0, elapsedBefore: 0, startedAt: null, current: null, correct: null, top: null, scoredQ: -1 },
  });
  await setDoc(doc(db, "games", gref.id, "meta", "theme"), quiz.theme || { preset: "neutre" });
  await setDoc(doc(db, "games", gref.id, "private", "quiz"), { title: quiz.title, questions });
  return { id: gref.id, code };
}
async function reserveCode(gameId) {
  for (let i = 0; i < 12; i++) {
    const code = String(Math.floor(100000 + Math.random() * 900000));
    const ref = doc(db, "codes", code);
    const s = await getDoc(ref).catch(() => null);
    if (s && s.exists()) continue;
    try { await setDoc(ref, { gameId, ownerUid: user.uid, createdAt: serverTimestamp() }); return code; } catch (e) { /* réessayer */ }
  }
  throw new Error("impossible de générer un code");
}
async function deleteGame(gid) {
  for (const sub of ["players", "answers"]) {
    const s = await getDocs(collection(db, "games", gid, sub));
    for (let i = 0; i < s.docs.length; i += 400) {
      const b = writeBatch(db); s.docs.slice(i, i + 400).forEach((d) => b.delete(d.ref)); await b.commit();
    }
  }
  const g = await getDoc(doc(db, "games", gid));
  await deleteDoc(doc(db, "games", gid, "meta", "theme")).catch(() => {});
  await deleteDoc(doc(db, "games", gid, "private", "quiz")).catch(() => {});
  await deleteDoc(doc(db, "games", gid, "private", "ping")).catch(() => {});
  if (g.exists() && g.data().code) await deleteDoc(doc(db, "codes", g.data().code)).catch(() => {});
  await deleteDoc(doc(db, "games", gid));
}
function shuffleQ(q) {
  if (q.type !== "mcq" || !q.options?.length) return q;
  const idx = q.options.map((_, i) => i).sort(() => Math.random() - 0.5);
  return { ...q, options: idx.map((i) => q.options[i]), correct: (q.correct || []).map((c) => idx.indexOf(c)) };
}

// =================================================================
//  ÉDITEUR DE QUIZ
// =================================================================
function newQuestion(type) {
  if (type === "tf") return { type, text: "", options: ["Vrai", "Faux"], correct: [0], time: 20, double: false, image: "" };
  if (type === "wordcloud") return { type, text: "", options: [], correct: [], time: 30, double: false, image: "" };
  if (type === "poll") return { type, text: "", options: ["", ""], correct: [], time: 30, double: false, image: "" };
  return { type: "mcq", text: "", options: ["", "", "", ""], correct: [0], time: 20, double: false, image: "" };
}
async function pageEdit(id) {
  if (!requireHost()) return;
  const seq = routeSeq;
  const ref = doc(db, "quizzes", id);
  const s = await getDoc(ref).catch(() => null);
  if (stale(seq)) return;
  if (!s || !s.exists()) { view.innerHTML = `<div class="wrap"><p class="err">Quiz introuvable.</p><a href="#/admin">Retour</a></div>`; return; }
  const Q = s.data();
  Q.theme = Q.theme || { preset: "neutre" };
  let dirty = false, saveT = null;
  const status = (t) => { const el = $("#savest"); if (el) el.textContent = t; };
  const save = async () => {
    clearTimeout(saveT);
    const size = JSON.stringify(Q).length;
    if (size > 950000) { status("Trop lourd : retire des images"); toast("Quiz trop lourd (images) : retire ou réduis des images.", 4000); return false; }
    status("Enregistrement…");
    try {
      const { createdAt, ...rest } = Q;
      await updateDoc(ref, { ...rest, updatedAt: serverTimestamp() });
      dirty = false; status("Enregistré ✓"); return true;
    } catch (e) { status("Erreur d'enregistrement"); toast(e.message); return false; }
  };
  const touch = () => { dirty = true; status("Modifications non enregistrées"); clearTimeout(saveT); saveT = setTimeout(save, 1500); };
  const beforeUnload = (e) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } };
  window.addEventListener("beforeunload", beforeUnload);
  subs.push(() => { window.removeEventListener("beforeunload", beforeUnload); if (dirty) save(); });

  function render() {
    applyTheme(Q.theme);
    const t = resolveTheme(Q.theme);
    const qs = Q.questions.map((q, i) => qCard(q, i, Q.questions.length)).join("");
    view.innerHTML = `<div class="sticky-save"><div class="topbar" style="max-width:1080px;margin:0 auto">
      <a class="btn sm" href="#/admin">← Mes quiz</a><span class="spacer"></span><span class="small muted" id="savest">${dirty ? "Modifications non enregistrées" : "Enregistré ✓"}</span>
      ${modeBtn()}<button class="btn sm" data-act="export">Exporter Excel</button><button class="btn primary sm" data-act="save">Enregistrer</button></div></div>
    <div class="wrap stack">
      <div class="card stack">
        <div><label class="lbl" for="qt">Titre du quiz</label><input id="qt" class="input" data-f="title" value="${esc(Q.title)}" maxlength="90"></div>
        <label class="check"><input type="checkbox" data-f="shuffle" ${Q.shuffle ? "checked" : ""}> Mélanger l'ordre des réponses à chaque partie</label>
      </div>
      <div class="card stack">
        <h3>Thème du quiz</h3>
        <div class="row">
          <div style="flex:1;min-width:200px"><label class="lbl" for="tp">Modèle</label><select id="tp" class="input" data-f="preset">
            ${Object.entries(PRESETS).map(([k, p]) => `<option value="${k}" ${Q.theme.preset === k ? "selected" : ""}>${esc(p.name)}</option>`).join("")}
            <option value="custom" ${Q.theme.preset === "custom" ? "selected" : ""}>Personnalisé</option></select></div>
          <div><label class="lbl" for="tc">Couleur principale</label><input id="tc" type="color" class="input" style="width:90px;padding:4px" data-f="accent" value="${esc(t.accent)}"></div>
        </div>
        ${Q.theme.preset === "custom" ? `<div class="row">
          <label class="btn sm">Fond mode clair<input type="file" accept="image/*" class="hidden" data-f="bgLight"></label>
          <label class="btn sm">Fond mode sombre<input type="file" accept="image/*" class="hidden" data-f="bgDark"></label>
          ${Q.theme.bgLight || Q.theme.bgDark ? `<button class="btn sm danger" data-act="clearbg">Retirer les fonds</button>` : ""}</div>` : ""}
        <div class="theme-prev">
          <div class="tp" style="background-color:#F5F6FA;background-image:${t.bgLight ? `url('${esc(t.bgLight)}')` : "none"};color:#14151C">Aperçu clair</div>
          <div class="tp" style="background-color:#0F1016;background-image:${t.bgDark ? `url('${esc(t.bgDark)}')` : "none"};color:#F2F3F7">Aperçu sombre</div>
        </div>
      </div>
      ${qs}
      <div class="card row" style="justify-content:center">
        <span class="muted small">Ajouter :</span>
        ${Object.entries(TYPES).map(([k, v]) => `<button class="btn sm" data-act="addq" data-t="${k}">+ ${v}</button>`).join("")}
      </div>
      <button class="btn primary big" data-act="launchme">Enregistrer et lancer ce quiz</button>
    </div>`;
  }
  function qCard(q, i, n) {
    const scoring = q.type === "mcq" || q.type === "tf";
    const opts = q.type === "wordcloud" ? `<p class="muted small" style="margin:0">Les participants tapent un mot ; l'écran affiche le nuage des réponses.</p>` :
      `<div class="opt-grid">${q.options.map((o, j) => `<div class="opt-row"><span class="sw" data-k="${j}">${SHAPES[j]}</span>
        <input class="input" data-f="opt" data-i="${i}" data-j="${j}" value="${esc(o)}" maxlength="75" placeholder="Réponse ${j + 1}" ${q.type === "tf" ? "readonly" : ""}>
        ${scoring ? `<label class="check" title="Bonne réponse"><input type="checkbox" data-f="correct" data-i="${i}" data-j="${j}" ${(q.correct || []).includes(j) ? "checked" : ""}> <span class="small">Juste</span></label>` : ""}
        ${q.type !== "tf" && q.options.length > 2 ? `<button class="icon-btn" style="width:36px;height:36px" data-act="delopt" data-i="${i}" data-j="${j}" aria-label="Supprimer la réponse">×</button>` : ""}</div>`).join("")}</div>
        ${q.type !== "tf" && q.options.length < 4 ? `<button class="btn sm" data-act="addopt" data-i="${i}" style="align-self:flex-start">+ Réponse</button>` : ""}`;
    return `<div class="card q-card">
      <div class="q-head"><span class="q-num">${i + 1}</span>
        <select class="input" style="width:auto" data-f="type" data-i="${i}" aria-label="Type de question">${Object.entries(TYPES).map(([k, v]) => `<option value="${k}" ${q.type === k ? "selected" : ""}>${v}</option>`).join("")}</select>
        <select class="input" style="width:auto" data-f="time" data-i="${i}" aria-label="Temps">${TIMES.map((t) => `<option value="${t}" ${Number(q.time) === t ? "selected" : ""}>${timeLabel(t)}</option>`).join("")}</select>
        ${scoring ? `<label class="check"><input type="checkbox" data-f="double" data-i="${i}" ${q.double ? "checked" : ""}> Points doublés</label>` : ""}
        <span class="spacer"></span>
        <button class="btn sm" data-act="up" data-i="${i}" ${i === 0 ? "disabled" : ""} aria-label="Monter">↑</button>
        <button class="btn sm" data-act="down" data-i="${i}" ${i === n - 1 ? "disabled" : ""} aria-label="Descendre">↓</button>
        <button class="btn sm" data-act="dupq" data-i="${i}">Dupliquer</button>
        <button class="btn sm danger" data-act="delq" data-i="${i}">Supprimer</button></div>
      <div><textarea class="input" data-f="text" data-i="${i}" maxlength="120" placeholder="Écris ta question (120 caractères max)">${esc(q.text)}</textarea>
        <div class="small muted" style="text-align:right" id="cc${i}">${(q.text || "").length} / 120</div></div>
      ${opts}
      <div class="row">${q.image ? `<img class="thumb" src="${esc(q.image)}" alt=""><button class="btn sm danger" data-act="delimg" data-i="${i}">Retirer l'image</button>` : `<label class="btn sm">Ajouter une image<input type="file" accept="image/*" class="hidden" data-f="image" data-i="${i}"></label>`}</div>
    </div>`;
  }
  const onInput = async (e) => {
    const el = e.target; const f = el.dataset?.f; if (!f) return;
    const i = Number(el.dataset.i); const j = Number(el.dataset.j);
    const q = Q.questions[i];
    if (f === "title") Q.title = el.value;
    else if (f === "text") { q.text = el.value; const c = $("#cc" + i); if (c) c.textContent = `${el.value.length} / 120`; }
    else if (f === "opt") q.options[j] = el.value;
    else if (e.type === "change") {
      if (f === "shuffle") Q.shuffle = el.checked;
      else if (f === "preset") { Q.theme = { ...Q.theme, preset: el.value, accent: "" }; render(); }
      else if (f === "accent") { Q.theme.accent = el.value; applyTheme(Q.theme); }
      else if (f === "bgLight" || f === "bgDark") {
        const file = el.files[0]; if (!file) return;
        Q.theme[f] = await compressImage(file, 1600, 0.6); render();
      } else if (f === "correct") {
        if (q.type === "tf") q.correct = [j];
        else { const set = new Set(q.correct || []); el.checked ? set.add(j) : set.delete(j); q.correct = [...set].sort(); if (!q.correct.length) { q.correct = [j]; el.checked = true; toast("Il faut au moins une bonne réponse"); } }
        if (q.type === "tf") render();
      } else if (f === "time") q.time = Number(el.value);
      else if (f === "double") q.double = el.checked;
      else if (f === "type") {
        const nq = newQuestion(el.value); nq.text = q.text; nq.time = q.time; nq.image = q.image;
        if (el.value === "mcq" || el.value === "poll") { nq.options = (q.options?.length ? q.options : nq.options).slice(0, 4); while (nq.options.length < 2) nq.options.push(""); if (el.value === "mcq") nq.correct = q.correct?.length ? q.correct.filter((c) => c < nq.options.length) : [0]; if (el.value === "mcq" && !nq.correct.length) nq.correct = [0]; }
        Q.questions[i] = nq; render();
      } else if (f === "image") {
        const file = el.files[0]; if (!file) return;
        q.image = await compressImage(file, 1000, 0.7); render();
      } else return;
    } else return;
    touch();
  };
  view.addEventListener("input", onInput);
  view.addEventListener("change", onInput);
  subs.push(() => { view.removeEventListener("input", onInput); view.removeEventListener("change", onInput); });
  const mod = (fn) => (b) => { fn(Number(b.dataset.i), Number(b.dataset.j), b); touch(); render(); };
  actions.save = save;
  actions.addq = (b) => { Q.questions.push(newQuestion(b.dataset.t)); touch(); render(); setTimeout(() => window.scrollTo(0, document.body.scrollHeight), 50); };
  actions.delq = mod((i) => { if (Q.questions.length > 1 && confirm("Supprimer cette question ?")) Q.questions.splice(i, 1); });
  actions.dupq = mod((i) => Q.questions.splice(i + 1, 0, clone(Q.questions[i])));
  actions.up = mod((i) => { if (i > 0) [Q.questions[i - 1], Q.questions[i]] = [Q.questions[i], Q.questions[i - 1]]; });
  actions.down = mod((i) => { if (i < Q.questions.length - 1) [Q.questions[i + 1], Q.questions[i]] = [Q.questions[i], Q.questions[i + 1]]; });
  actions.addopt = mod((i) => Q.questions[i].options.push(""));
  actions.delopt = mod((i, j) => {
    const q = Q.questions[i]; q.options.splice(j, 1);
    q.correct = (q.correct || []).filter((c) => c !== j).map((c) => (c > j ? c - 1 : c));
    if ((q.type === "mcq") && !q.correct.length) q.correct = [0];
  });
  actions.delimg = mod((i) => { Q.questions[i].image = ""; });
  actions.clearbg = () => { Q.theme.bgLight = ""; Q.theme.bgDark = ""; touch(); render(); };
  actions.export = () => exportQuizXlsx(Q);
  actions.launchme = async () => {
    const bad = Q.questions.findIndex((q) => !q.text.trim() || (q.type !== "wordcloud" && q.options.some((o) => !String(o).trim())));
    if (bad >= 0) { toast(`Question ${bad + 1} incomplète (texte ou réponse vide)`, 3500); return; }
    if (!(await save())) return;
    try { const g = await createGame(id); showLaunch(g); } catch (e) { toast("Erreur : " + e.message); }
  };
  render();
}
function compressImage(file, maxW, quality) {
  return new Promise((res, rej) => {
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => {
      const s = Math.min(1, maxW / img.width);
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); res(c.toDataURL("image/jpeg", quality));
    };
    img.onerror = () => rej(new Error("image illisible"));
    img.src = url;
  });
}

// ---------- Excel (format modèle Kahoot) ----------
async function importXlsx(file) {
  if (!window.XLSX) throw new Error("bibliothèque Excel non chargée");
  const wb = window.XLSX.read(await file.arrayBuffer());
  const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: "" });
  let hr = -1, qc = 0;
  rows.forEach((r, i) => {
    if (hr >= 0) return;
    const c = r.findIndex((v) => /question/i.test(String(v)));
    if (c >= 0 && r.slice(c + 1).some((v) => /answer|réponse|reponse/i.test(String(v)))) { hr = i; qc = c; }
  });
  if (hr < 0) throw new Error("en-tête « Question / Answer » introuvable");
  const out = [];
  for (const r of rows.slice(hr + 1)) {
    const text = String(r[qc] || "").trim(); if (!text) continue;
    const opts = [1, 2, 3, 4].map((k) => String(r[qc + k] ?? "").trim()).filter(Boolean);
    const time = Number(r[qc + 5]) || 20;
    const corr = String(r[qc + 6] || "").split(/[,;\s]+/).map((x) => Number(x) - 1).filter((x) => x >= 0 && x < opts.length);
    if (opts.length < 2) continue;
    out.push({ type: corr.length ? "mcq" : "poll", text: text.slice(0, 120), options: opts.map((o) => o.slice(0, 75)), correct: corr, time, double: false, image: "" });
  }
  if (!out.length) throw new Error("aucune question valide trouvée");
  return out;
}
function exportQuizXlsx(Q) {
  const X = window.XLSX;
  const head = ["", "Question - max 120 characters", "Answer 1 - max 75 characters", "Answer 2 - max 75 characters", "Answer 3 - max 75 characters", "Answer 4 - max 75 characters", "Time limit (sec) – 5, 10, 20, 30, 60, 90, 120, or 240 secs", "Correct answer(s) - choose at least one"];
  const rows = [[""], ["", Q.title], [""], [""], [""], [""], [""], head];
  Q.questions.forEach((q, i) => rows.push([i + 1, q.text, ...[0, 1, 2, 3].map((j) => q.options?.[j] || ""), q.time || "", (q.correct || []).map((c) => c + 1).join(",")]));
  const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(rows), "Sheet1");
  X.writeFile(wb, (Q.title || "quiz").replace(/[^\w\- ]+/g, "") + ".xlsx");
}

// =================================================================
//  RÉSULTATS
// =================================================================
async function pageResults(gid) {
  if (!requireHost()) return;
  const seq = routeSeq;
  view.innerHTML = `<div class="boot">Calcul des résultats…</div>`;
  try {
    const [g, pq, ps, as] = await Promise.all([
      getDoc(doc(db, "games", gid)), getDoc(doc(db, "games", gid, "private", "quiz")),
      getDocs(collection(db, "games", gid, "players")), getDocs(collection(db, "games", gid, "answers")),
    ]);
    if (stale(seq)) return;
    const game = g.data(); const quiz = pq.data();
    const players = ps.docs.map((d) => ({ id: d.id, ...d.data() })).filter((p) => !p.kicked).sort((a, b) => (b.score || 0) - (a.score || 0));
    const answers = as.docs.map((d) => d.data());
    const nick = new Map(players.map((p) => [p.id, p.nickname]));
    const perQ = quiz.questions.map((q, i) => {
      const a = answers.filter((x) => x.q === i);
      const scoring = q.type === "mcq" || q.type === "tf";
      const ok = scoring ? a.filter((x) => (q.correct || []).includes(x.choice)).length : null;
      return { i, q, n: a.length, ok, rate: scoring && a.length ? Math.round((ok / a.length) * 100) : null, played: i <= (game.state?.q ?? -1) };
    });
    view.innerHTML = `<div class="topbar">${brand()}<span class="spacer"></span>${modeBtn()}<a class="btn sm" href="#/admin">Mes quiz</a></div>
    <div class="wrap stack">
      <div class="row"><h1 style="font-size:28px">Résultats · ${esc(game.title)}</h1><span class="spacer"></span><button class="btn primary" data-act="xls">Exporter en Excel</button></div>
      <p class="muted" style="margin:0">${players.length} participants · ${game.createdAt?.toDate?.().toLocaleString("fr-FR") || ""}</p>
      <div class="card" style="overflow-x:auto"><h3 style="margin-bottom:10px">Classement</h3><table class="res"><thead><tr><th>Rang</th><th>Pseudo</th><th>Score</th><th>Bonnes réponses</th></tr></thead>
      <tbody>${players.map((p, i) => `<tr><td>${i + 1}</td><td>${esc(p.nickname)}</td><td>${fmt(p.score)}</td><td>${p.correctCount || 0}</td></tr>`).join("") || `<tr><td colspan="4" class="muted">Aucun participant</td></tr>`}</tbody></table></div>
      <div class="card" style="overflow-x:auto"><h3 style="margin-bottom:10px">Par question</h3><table class="res"><thead><tr><th>#</th><th>Question</th><th>Réponses</th><th>Réussite</th></tr></thead>
      <tbody>${perQ.map((r) => `<tr><td>${r.i + 1}</td><td>${esc(r.q.text)}</td><td>${r.played ? r.n : "–"}</td><td>${r.rate == null ? (r.played ? TYPES[r.q.type] : "–") : r.rate + " %"}</td></tr>`).join("")}</tbody></table></div>
    </div>`;
    actions.xls = () => {
      const X = window.XLSX; const wb = X.utils.book_new();
      X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet([["Rang", "Pseudo", "Score", "Bonnes réponses"], ...players.map((p, i) => [i + 1, p.nickname, p.score || 0, p.correctCount || 0])]), "Classement");
      X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet([["#", "Question", "Réponses", "Taux de réussite (%)"], ...perQ.map((r) => [r.i + 1, r.q.text, r.n, r.rate ?? ""])]), "Questions");
      const detail = [["Pseudo", ...quiz.questions.map((q, i) => `Q${i + 1}`)]];
      players.forEach((p) => detail.push([p.nickname, ...quiz.questions.map((q, i) => {
        const a = answers.find((x) => x.q === i && x.uid === p.id); if (!a) return "";
        return q.type === "wordcloud" ? a.text : (q.options[a.choice] ?? "") + ((q.correct || []).includes(a.choice) ? " ✓" : "");
      })]));
      X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(detail), "Réponses détaillées");
      X.writeFile(wb, `resultats-${(game.title || "quiz").replace(/[^\w\- ]+/g, "")}.xlsx`);
    };
    void nick;
  } catch (e) {
    view.innerHTML = `<div class="wrap"><p class="err">Impossible de charger les résultats : ${esc(e.message)}</p><a href="#/admin">Retour</a></div>`;
  }
}
