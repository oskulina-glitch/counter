import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  collection,
  query,
  where,
  onSnapshot,
  increment
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

// ==========================================
// 1. SEM VLOŽ KONFIGURACI Z FIREBASE KONZOLE
// ==========================================
const firebaseConfig = {
  apiKey: "AIzaSyBC3d_i4PuxfWmQqfVj6Bn_ztSmcBPokP0",
  authDomain: "counter-907e6.firebaseapp.com",
  projectId: "counter-907e6",
  storageBucket: "counter-907e6.firebasestorage.app",
  messagingSenderId: "808192524037",
  appId: "1:808192524037:web:70ca6b587c07fcc94f416c"
};

// Volitelné mapování e-mailů na zobrazovaná jména
const DISPLAY_NAMES = {
  "asistent1@nss.cz": "Asistent 1",
  "asistent2@nss.cz": "Asistent 2"
};

const WORKDAY_SECONDS = 8 * 3600; // 8 hodin

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

// Stav aplikace
let currentUser = null;
let unsubscribeDay = null;
let tickInterval = null;
let myData = null;
let colleagueData = null;

// Pomocná funkce: lokální datum YYYY-MM-DD (bez posunu do UTC)
function getTodayKey() {
  return new Date().toLocaleDateString("sv-SE");
}

function formatTime(totalSeconds) {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const h = String(Math.floor(sec / 3600)).padStart(2, "0");
  const m = String(Math.floor((sec % 3600) / 60)).padStart(2, "0");
  const s = String(sec % 60).padStart(2, "0");
  return `${h}:${m}:${s}`;
}

function getLiveSeconds(data) {
  if (!data) return 0;
  let total = data.accumulatedSeconds || 0;
  if (data.status === "running" && data.startedAt) {
    total += Math.max(0, Math.floor((Date.now() - data.startedAt) / 1000));
  }
  return total;
}

function getFriendlyName(email) {
  return DISPLAY_NAMES[email] || email.split("@")[0];
}

// DOM prvky
const todayDateEl = document.getElementById("today-date");
const loginSection = document.getElementById("login-section");
const dashboardSection = document.getElementById("dashboard-section");
const userControls = document.getElementById("user-controls");
const currentUserLabel = document.getElementById("current-user-label");
const loginForm = document.getElementById("login-form");
const loginError = document.getElementById("login-error");
const logoutBtn = document.getElementById("logout-btn");
const toggleTimerBtn = document.getElementById("toggle-timer-btn");
const resetTimerBtn = document.getElementById("reset-timer-btn");

todayDateEl.textContent = new Date().toLocaleDateString("cs-CZ", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric"
});

// Přihlášení a odhlášení
loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  loginError.textContent = "";
  const email = document.getElementById("email-input").value.trim();
  const password = document.getElementById("password-input").value;

try {
    await signInWithEmailAndPassword(auth, email, password);
  } catch (err) {
    loginError.textContent = `Chyba: ${err.code}`;
    console.error(err);
  }
});

logoutBtn.addEventListener("click", () => signOut(auth));

// Sledování stavu přihlášení
onAuthStateChanged(auth, async (user) => {
  if (unsubscribeDay) unsubscribeDay();
  if (tickInterval) clearInterval(tickInterval);

  currentUser = user;

  if (!user) {
    loginSection.classList.remove("hidden");
    dashboardSection.classList.add("hidden");
    userControls.classList.add("hidden");
    document.title = "Konceptometr";
    return;
  }

  loginSection.classList.add("hidden");
  dashboardSection.classList.remove("hidden");
  userControls.classList.remove("hidden");

  const myName = getFriendlyName(user.email);
  currentUserLabel.textContent = myName;
  document.getElementById("my-name").textContent = myName;

  await ensureTodayDocument(user);
  subscribeToToday();

  tickInterval = setInterval(renderTimers, 1000);
});

// Vytvoření dnešního záznamu při prvním přihlášení daný den
async function ensureTodayDocument(user) {
  const today = getTodayKey();
  const ref = doc(db, "dailyLogs", `${today}_${user.uid}`);
  const snap = await getDoc(ref);

  if (!snap.exists()) {
    await setDoc(ref, {
      date: today,
      uid: user.uid,
      email: user.email,
      displayName: getFriendlyName(user.email),
      status: "paused",
      startedAt: null,
      accumulatedSeconds: 0,
      proceska: {
        referat: 0,
        sopDuvody: 0,
        odkladnyUcinek: 0
      }
    });
  }
}

// Synchronizace obou asistentů v reálném čase
function subscribeToToday() {
  const today = getTodayKey();
  const q = query(collection(db, "dailyLogs"), where("date", "==", today));

  unsubscribeDay = onSnapshot(q, (snapshot) => {
    myData = null;
    colleagueData = null;

    snapshot.forEach((docSnap) => {
      const data = docSnap.data();
      if (data.uid === currentUser.uid) {
        myData = data;
      } else {
        colleagueData = data;
      }
    });

    renderStaticUI();
    renderTimers();
  });
}

// Start / Pauza časovače
toggleTimerBtn.addEventListener("click", async () => {
  if (!currentUser || !myData) return;
  const ref = doc(db, "dailyLogs", `${getTodayKey()}_${currentUser.uid}`);

  if (myData.status === "running") {
    const elapsed = myData.startedAt
      ? Math.max(0, Math.floor((Date.now() - myData.startedAt) / 1000))
      : 0;

    await updateDoc(ref, {
      status: "paused",
      startedAt: null,
      accumulatedSeconds: (myData.accumulatedSeconds || 0) + elapsed
    });
  } else {
    await updateDoc(ref, {
      status: "running",
      startedAt: Date.now()
    });
  }
});

// Reset dnešního času (s potvrzením)
resetTimerBtn.addEventListener("click", async () => {
  if (!currentUser || !myData) return;
  if (!confirm("Opravdu chceš vynulovat svůj dnešní čas psaní konceptu?")) return;

  const ref = doc(db, "dailyLogs", `${getTodayKey()}_${currentUser.uid}`);
  await updateDoc(ref, {
    status: "paused",
    startedAt: null,
    accumulatedSeconds: 0
  });
});

// Klikání na + a - u procesek
document.querySelectorAll(".btn-icon").forEach((btn) => {
  btn.addEventListener("click", async () => {
    if (!currentUser || !myData) return;
    const type = btn.dataset.type;
    const delta = Number(btn.dataset.delta);
    const currentVal = myData.proceska?.[type] || 0;

    if (delta < 0 && currentVal <= 0) return;

    const ref = doc(db, "dailyLogs", `${getTodayKey()}_${currentUser.uid}`);
    await updateDoc(ref, {
      [`proceska.${type}`]: increment(delta)
    });
  });
});

// Vykreslení stavů a počítadel
function renderStaticUI() {
  // Moje karta
  const myBadge = document.getElementById("my-status-badge");
  if (myData?.status === "running") {
    myBadge.textContent = "Píše koncept";
    myBadge.className = "badge badge-running";
    toggleTimerBtn.textContent = "⏸ Pozastavit";
    toggleTimerBtn.className = "btn btn-stop";
  } else {
    myBadge.textContent = "Pauza";
    myBadge.className = "badge badge-paused";
    toggleTimerBtn.textContent = "▶ Začít psát koncept";
    toggleTimerBtn.className = "btn btn-primary";
  }

  const myP = myData?.proceska || {};
  document.getElementById("my-referat").textContent = myP.referat || 0;
  document.getElementById("my-sopDuvody").textContent = myP.sopDuvody || 0;
  document.getElementById("my-odkladnyUcinek").textContent = myP.odkladnyUcinek || 0;

  // Karta kolegy
  const colBadge = document.getElementById("colleague-status-badge");
  const colHint = document.getElementById("colleague-hint");

  if (colleagueData) {
    document.getElementById("colleague-name").textContent =
      colleagueData.displayName || "Kolega";

    if (colleagueData.status === "running") {
      colBadge.textContent = "Píše koncept";
      colBadge.className = "badge badge-running";
      colHint.textContent = "Kolega právě píše koncept.";
    } else {
      colBadge.textContent = "Pauza";
      colBadge.className = "badge badge-paused";
      colHint.textContent = "Kolega má momentálně pauzu.";
    }

    const colP = colleagueData.proceska || {};
    document.getElementById("colleague-referat").textContent = colP.referat || 0;
    document.getElementById("colleague-sopDuvody").textContent = colP.sopDuvody || 0;
    document.getElementById("colleague-odkladnyUcinek").textContent = colP.odkladnyUcinek || 0;
  } else {
    colBadge.textContent = "Nepřipojen";
    colBadge.className = "badge badge-offline";
  }

  // Součet procesek dohromady
  const sumProceska = (p) =>
    (p?.referat || 0) + (p?.sopDuvody || 0) + (p?.odkladnyUcinek || 0);
  document.getElementById("team-total-proceska").textContent =
    sumProceska(myData?.proceska) + sumProceska(colleagueData?.proceska);
}

// Vykreslení běžících stopek a procent každou vteřinu
function renderTimers() {
  const mySec = getLiveSeconds(myData);
  const colSec = getLiveSeconds(colleagueData);

  const myTimeStr = formatTime(mySec);
  const myPct = Math.min(100, (mySec / WORKDAY_SECONDS) * 100);
  document.getElementById("my-timer").textContent = myTimeStr;
  document.getElementById("my-percent").textContent = `${myPct.toFixed(1)} %`;
  document.getElementById("my-progress-bar").style.width = `${myPct}%`;

  const colPct = Math.min(100, (colSec / WORKDAY_SECONDS) * 100);
  document.getElementById("colleague-timer").textContent = formatTime(colSec);
  document.getElementById("colleague-percent").textContent = `${colPct.toFixed(1)} %`;
  document.getElementById("colleague-progress-bar").style.width = `${colPct}%`;

  document.getElementById("team-total-time").textContent = formatTime(mySec + colSec);

  if (myData?.status === "running") {
    document.title = `▶ ${myTimeStr} | Konceptometr`;
  } else {
    document.title = "Konceptometr";
  }
}

// ==========================================
// POMODORO 30 MIN BLOK
// ==========================================
const POMODORO_MINUTES = 30;
let pomodoroEndTime = null;
let pomodoroInterval = null;

const pomodoroBtn = document.getElementById("pomodoro-btn");
const pomodoroDisplay = document.getElementById("pomodoro-display");

// Jemný zvukový signál přes Web Audio API
function playChime() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(587.33, ctx.currentTime); // tón D5
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 1.2);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 1.2);
  } catch (e) {
    // Prohlížeč nepovolil zvuk
  }
}

function stopPomodoro() {
  clearInterval(pomodoroInterval);
  pomodoroInterval = null;
  pomodoroEndTime = null;
  pomodoroBtn.textContent = "🍅 30 min soustředění";
  pomodoroBtn.classList.remove("active");
  pomodoroDisplay.classList.add("hidden");
}

function updatePomodoro() {
  const remainingSec = Math.ceil((pomodoroEndTime - Date.now()) / 1000);

  if (remainingSec <= 0) {
    stopPomodoro();
    playChime();
    alert("🍅 30 minut soustředění je za tebou! Dej si krátkou pauzu.");
    return;
  }

  const m = String(Math.floor(remainingSec / 60)).padStart(2, "0");
  const s = String(remainingSec % 60).padStart(2, "0");
  pomodoroDisplay.textContent = `${m}:${s}`;
}

pomodoroBtn.addEventListener("click", async () => {
  // Pokud blok už běží, kliknutím ho zrušíš
  if (pomodoroEndTime) {
    stopPomodoro();
    return;
  }

  // Pokud neběží hlavní časovač konceptu, rovnou ho spustí
  if (currentUser && myData && myData.status !== "running") {
    const ref = doc(db, "dailyLogs", `${getTodayKey()}_${currentUser.uid}`);
    await updateDoc(ref, {
      status: "running",
      startedAt: Date.now()
    });
  }

  pomodoroEndTime = Date.now() + POMODORO_MINUTES * 60 * 1000;
  pomodoroBtn.textContent = "⏹ Zrušit 30 min blok";
  pomodoroBtn.classList.add("active");
  pomodoroDisplay.classList.remove("hidden");

  updatePomodoro();
  pomodoroInterval = setInterval(updatePomodoro, 1000);
});
