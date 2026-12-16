import { db } from "./firebase-config.js";
import {
  doc,
  getDoc,
  collection,
  addDoc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

const SECTIONS_META = {
  1: { badge: "Section 1", name: "Script and Vocabulary / 文字と語彙" },
  2: { badge: "Section 2", name: "Conversation and Expression / 会話と表現" },
  3: { badge: "Section 3", name: "Listening Comprehension / 聴解" },
  4: { badge: "Section 4", name: "Reading Comprehension / 読解" }
};

let paperDocId = null;
let paperData = null;
let questions = [];
let currentIndex = 0;
let userAnswers = [];
let markedQuestions = [];
let audioPlayCounts = [];
let candidateName = "JFT Candidate";
let secondsLeft = 3600;
let timerId = null;
let activeAudio = null;

/* ================= LOAD PAPER FROM FIRESTORE OR LOCAL JSON ================= */
async function initExamPage() {
  const params = new URLSearchParams(window.location.search);
  const firestoreId = params.get("id");
  const fallbackPaperSlug = params.get("paper");

  try {
    if (firestoreId) {
      paperDocId = firestoreId;
      const docRef = doc(db, "papers", firestoreId);
      const docSnap = await getDoc(docRef);
      if (!docSnap.exists()) throw new Error("Exam paper not found in database.");
      paperData = docSnap.data();
    } else {
      const slug = fallbackPaperSlug || "paper1";
      paperDocId = slug;
      const res = await fetch(`papers/${encodeURIComponent(slug)}.json`);
      if (!res.ok) throw new Error(`Could not load papers/${slug}.json`);
      paperData = await res.json();
    }

    questions = paperData.questions || [];
    if (questions.length === 0) throw new Error("This paper has no questions.");

    document.getElementById("inst-paper-title").textContent = paperData.title || "JFT-Basic Mock Exam";
    document.getElementById("inst-paper-subtitle").textContent =
      paperData.subtitle || `Level: ${paperData.level || "A2"} • ${questions.length} Questions`;

    const startBtn = document.getElementById("btn-begin-exam");
    startBtn.disabled = false;
    startBtn.addEventListener("click", beginExam);
  } catch (err) {
    document.getElementById("inst-paper-title").textContent = "Error Loading Paper";
    document.getElementById("inst-paper-subtitle").textContent = err.message;
  }

  bindGlobalEvents();
}

function bindGlobalEvents() {
  document.getElementById("btn-prev-q").addEventListener("click", () => {
    if (currentIndex > 0) renderQuestion(currentIndex - 1);
  });

  document.getElementById("btn-next-q").addEventListener("click", () => {
    if (currentIndex < questions.length - 1) {
      renderQuestion(currentIndex + 1);
    } else {
      openSubmitModal();
    }
  });

  document.getElementById("btn-mark-q").addEventListener("click", () => {
    markedQuestions[currentIndex] = !markedQuestions[currentIndex];
    renderQuestion(currentIndex);
  });

  document.getElementById("btn-open-submit").addEventListener("click", openSubmitModal);
  document.getElementById("btn-cancel-submit").addEventListener("click", () => {
    document.getElementById("submit-confirm-modal").style.display = "none";
  });
  document.getElementById("btn-confirm-submit").addEventListener("click", finalizeExam);
  document.getElementById("btn-retake-exam").addEventListener("click", retakeCurrentPaper);

  document.querySelectorAll(".filter-chip").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".filter-chip").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      renderReviewItems(btn.dataset.filter);
    });
  });

  if ("speechSynthesis" in window) {
    window.speechSynthesis.onvoiceschanged = () => window.speechSynthesis.getVoices();
  }
}

/* ================= START & COUNTDOWN TIMER ================= */
function beginExam() {
  const nameVal = document.getElementById("candidate-name-input").value.trim();
  if (!nameVal) {
    alert("කරුණාකර ඔබේ නම ඇතුළත් කරන්න (Please enter your name).");
    document.getElementById("candidate-name-input").focus();
    return;
  }
  candidateName = nameVal;

  userAnswers = new Array(questions.length).fill(null);
  markedQuestions = new Array(questions.length).fill(false);
  audioPlayCounts = new Array(questions.length).fill(0);
  secondsLeft = (paperData.durationMinutes || 60) * 60;

  document.getElementById("topbar-candidate").textContent = `Candidate: ${candidateName}`;
  document.getElementById("instructions-screen").style.display = "none";
  document.getElementById("cbt-exam-screen").style.display = "flex";

  buildNavigatorGrid();
  renderQuestion(0);
  startCountdown();
}

function startCountdown() {
  clearInterval(timerId);
  updateTimerUI();

  timerId = setInterval(() => {
    secondsLeft--;
    updateTimerUI();

    if (secondsLeft <= 300) {
      document.getElementById("cbt-timer-box").classList.add("timer-warning");
    }

    if (secondsLeft <= 0) {
      clearInterval(timerId);
      alert("Time is up! Your exam is being submitted automatically.");
      finalizeExam();
    }
  }, 1000);
}

function updateTimerUI() {
  const m = Math.floor(secondsLeft / 60);
  const s = secondsLeft % 60;
  document.getElementById("cbt-timer-text").textContent =
    `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/* ================= RENDER QUESTION ================= */
function renderQuestion(idx) {
  stopAudioPlayback();
  currentIndex = idx;
  const q = questions[idx];

  const secMeta = SECTIONS_META[q.section] || SECTIONS_META[1];
  document.getElementById("topbar-sec-badge").textContent = secMeta.badge;
  document.getElementById("topbar-sec-title").textContent = secMeta.name;
  document.getElementById("q-counter-label").textContent = `Question ${q.id || idx + 1} / ${questions.length}`;

  updateQuestionStateBadge();

  document.getElementById("q-instruction-box").textContent = q.instruction || "";
  document.getElementById("q-prompt-box").innerHTML = q.prompt || "";

  const mediaBox = document.getElementById("q-extra-media");
  mediaBox.innerHTML = "";

  // Section 3: Listening Audio Player (Max 2 Plays)
  if (q.section === 3) {
    const used = audioPlayCounts[idx];
    const left = Math.max(0, 2 - used);
    const locked = left === 0;

    mediaBox.innerHTML = `
      <div class="audio-box">
        <button class="btn-audio-play" id="btn-play-clip" ${locked ? "disabled" : ""}>
          🔊 Play Audio (音声再生)
        </button>
        <div class="plays-badge ${locked ? "locked" : ""}" id="plays-remaining-badge">
          Plays remaining: ${left}/2 ${locked ? "(Locked)" : ""}
        </div>
      </div>
    `;

    const playBtn = document.getElementById("btn-play-clip");
    if (playBtn && !locked) {
      playBtn.addEventListener("click", () => handlePlayAudio(idx));
    }
  }

  // Section 4: Reading Passage Box
  if (q.section === 4 && q.passage) {
    mediaBox.innerHTML = `<div class="reading-box">${q.passage}</div>`;
  }

  // Options
  const optionsBox = document.getElementById("q-options-box");
  optionsBox.innerHTML = "";
  (q.options || []).forEach((opt, optIdx) => {
    const isChosen = userAnswers[idx] === optIdx;
    const label = document.createElement("label");
    label.className = `option-row ${isChosen ? "selected" : ""}`;
    label.innerHTML = `
      <input type="radio" name="cbt_opt" value="${optIdx}" ${isChosen ? "checked" : ""} />
      <span>${optIdx + 1}. ${opt}</span>
    `;
    label.addEventListener("click", () => {
      userAnswers[idx] = optIdx;
      document.querySelectorAll(".option-row").forEach((row, rIdx) => {
        row.classList.toggle("selected", rIdx === optIdx);
        row.querySelector("input").checked = rIdx === optIdx;
      });
      updateQuestionStateBadge();
      updateNavigatorStyles();
    });
    optionsBox.appendChild(label);
  });

  // Footer Buttons
  document.getElementById("btn-prev-q").disabled = idx === 0;
  document.getElementById("btn-next-q").textContent =
    idx === questions.length - 1 ? "Finish & Submit ▶" : "Next ▶";

  const markBtn = document.getElementById("btn-mark-q");
  markBtn.classList.toggle("active", markedQuestions[idx]);
  markBtn.textContent = markedQuestions[idx]
    ? "★ Marked for Review"
    : "☆ Mark for Review (පසුව බැලීමට)";

  updateNavigatorStyles();
}

function updateQuestionStateBadge() {
  const badge = document.getElementById("q-state-badge");
  if (markedQuestions[currentIndex]) {
    badge.textContent = "Marked for Review";
    badge.style.background = "#fef3c7";
    badge.style.color = "#b45309";
  } else if (userAnswers[currentIndex] !== null) {
    badge.textContent = "Answered";
    badge.style.background = "#dcfce7";
    badge.style.color = "#15803d";
  } else {
    badge.textContent = "Unanswered";
    badge.style.background = "#e2e8f0";
    badge.style.color = "#475569";
  }
}

/* ================= AUDIO / JAPANESE WEB SPEECH API (MAX 2 PLAYS) ================= */
function stopAudioPlayback() {
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
  if (activeAudio) {
    activeAudio.pause();
    activeAudio = null;
  }
}

function handlePlayAudio(idx) {
  if (audioPlayCounts[idx] >= 2) return;

  const q = questions[idx];
  audioPlayCounts[idx]++;
  const remaining = Math.max(0, 2 - audioPlayCounts[idx]);

  const btn = document.getElementById("btn-play-clip");
  const badge = document.getElementById("plays-remaining-badge");
  if (btn) btn.disabled = true;
  if (badge) badge.textContent = `Playing... (Plays remaining: ${remaining}/2)`;

  // 1. Play MP3 URL if provided
  if (q.audioUrl && q.audioUrl.trim() !== "") {
    activeAudio = new Audio(q.audioUrl);
    activeAudio.onended = () => completeAudioTurn(idx, remaining);
    activeAudio.onerror = () => completeAudioTurn(idx, remaining);
    activeAudio.play();
    return;
  }

  // 2. Web Speech API (ja-JP) with Male/Female Pitch Differentiation
  if (!("speechSynthesis" in window)) {
    alert("Japanese Text-to-Speech is not supported in this browser.");
    completeAudioTurn(idx, remaining);
    return;
  }

  window.speechSynthesis.cancel();
  const voices = window.speechSynthesis.getVoices();
  const jaVoice = voices.find(v => v.lang.toLowerCase().includes("ja")) || null;

  const scriptText = q.audioScript || "";
  const segments = scriptText.split(/(?=男：|女：)/g).map(s => s.trim()).filter(Boolean);
  let step = 0;

  function speakSegment() {
    if (step >= segments.length || currentIndex !== idx) {
      completeAudioTurn(idx, remaining);
      return;
    }

    const raw = segments[step];
    const isFemale = raw.startsWith("女：");
    const isMale = raw.startsWith("男：");
    const textOnly = raw.replace(/^(男：|女：)/, "");

    const utter = new SpeechSynthesisUtterance(textOnly);
    utter.lang = "ja-JP";
    if (jaVoice) utter.voice = jaVoice;

    if (isFemale) {
      utter.pitch = 1.25;
      utter.rate = 0.95;
    } else if (isMale) {
      utter.pitch = 0.85;
      utter.rate = 0.90;
    } else {
      utter.pitch = 1.0;
      utter.rate = 0.92;
    }

    utter.onend = () => {
      step++;
      setTimeout(speakSegment, 320);
    };
    utter.onerror = () => completeAudioTurn(idx, remaining);

    window.speechSynthesis.speak(utter);
  }

  speakSegment();
}

function completeAudioTurn(idx, remaining) {
  if (currentIndex !== idx) return;
  const btn = document.getElementById("btn-play-clip");
  const badge = document.getElementById("plays-remaining-badge");

  if (remaining > 0) {
    if (btn) btn.disabled = false;
    if (badge) badge.textContent = `Plays remaining: ${remaining}/2`;
  } else {
    if (btn) btn.disabled = true;
    if (badge) {
      badge.classList.add("locked");
      badge.textContent = "Plays remaining: 0/2 (Locked)";
    }
  }
}

/* ================= NAVIGATOR GRID ================= */
function buildNavigatorGrid() {
  const container = document.getElementById("nav-grid-sections");
  container.innerHTML = "";

  const sectionGroups = [
    { sec: 1, title: "Sec 1: Vocabulary (1–15)" },
    { sec: 2, title: "Sec 2: Conversation (16–30)" },
    { sec: 3, title: "Sec 3: Listening (31–40)" },
    { sec: 4, title: "Sec 4: Reading (41–50)" }
  ];

  sectionGroups.forEach(group => {
    const matching = questions
      .map((q, idx) => ({ q, idx }))
      .filter(item => item.q.section === group.sec);

    if (matching.length === 0) return;

    const wrap = document.createElement("div");
    wrap.className = "nav-sec-block";

    const heading = document.createElement("div");
    heading.className = "nav-sec-title";
    heading.textContent = group.title;
    wrap.appendChild(heading);

    const grid = document.createElement("div");
    grid.className = "nav-numbers-grid";

    matching.forEach(({ q, idx }) => {
      const btn = document.createElement("button");
      btn.className = "num-btn";
      btn.id = `nav-q-${idx}`;
      btn.textContent = q.id || idx + 1;
      btn.addEventListener("click", () => renderQuestion(idx));
      grid.appendChild(btn);
    });

    wrap.appendChild(grid);
    container.appendChild(wrap);
  });
}

function updateNavigatorStyles() {
  questions.forEach((_, idx) => {
    const btn = document.getElementById(`nav-q-${idx}`);
    if (!btn) return;
    btn.className = "num-btn";
    if (markedQuestions[idx]) {
      btn.classList.add("marked");
    } else if (userAnswers[idx] !== null) {
      btn.classList.add("answered");
    }
    if (idx === currentIndex) {
      btn.classList.add("current");
    }
  });
}

/* ================= SUBMIT & SAVE RESULT TO FIRESTORE ================= */
function openSubmitModal() {
  const answered = userAnswers.filter(a => a !== null).length;
  const unanswered = questions.length - answered;
  const marked = markedQuestions.filter(Boolean).length;

  document.getElementById("submit-modal-stats").innerHTML = `
    <p>• පිළිතුරු දුන් ප්‍රශ්න (Answered): <strong>${answered} / ${questions.length}</strong></p>
    <p>• පිළිතුරු නොදුන් ප්‍රශ්න (Unanswered): <strong>${unanswered}</strong></p>
    <p>• Mark කළ ප්‍රශ්න (Marked): <strong>${marked}</strong></p>
    <p style="margin-top:10px;">විභාගය අවසන් කර ලකුණු බැලීමට තහවුරු කරන්න.</p>
  `;
  document.getElementById("submit-confirm-modal").style.display = "flex";
}

async function finalizeExam() {
  clearInterval(timerId);
  stopAudioPlayback();
  document.getElementById("submit-confirm-modal").style.display = "none";
  document.getElementById("cbt-exam-screen").style.display = "none";
  document.getElementById("result-dashboard").style.display = "block";

  let totalCorrect = 0;
  const secBreakdown = {
    1: { title: "1. Script & Vocabulary", correct: 0, total: 0 },
    2: { title: "2. Conversation & Expression", correct: 0, total: 0 },
    3: { title: "3. Listening Comprehension", correct: 0, total: 0 },
    4: { title: "4. Reading Comprehension", correct: 0, total: 0 }
  };

  questions.forEach((q, idx) => {
    const sec = q.section || 1;
    if (secBreakdown[sec]) secBreakdown[sec].total++;
    if (userAnswers[idx] === q.answer) {
      totalCorrect++;
      if (secBreakdown[sec]) secBreakdown[sec].correct++;
    }
  });

  const pointsPerQ = paperData.pointsPerQuestion || 5;
  const totalScore = totalCorrect * pointsPerQ;
  const maxScore = questions.length * pointsPerQ;
  const passMark = paperData.passScore || 200;
  const passed = totalScore >= passMark;

  document.getElementById("res-paper-name").textContent = paperData.title;
  document.getElementById("res-candidate-label").textContent = `Candidate: ${candidateName}`;

  const passBadge = document.getElementById("res-pass-badge");
  passBadge.textContent = passed ? "PASS (合格)" : "FAIL (不合格)";
  passBadge.className = `pass-pill ${passed ? "pass" : "fail"}`;

  document.getElementById("res-score-big").innerHTML = `${totalScore} <span>/ ${maxScore}</span>`;
  document.getElementById("res-score-sub").textContent =
    `Correct: ${totalCorrect}/${questions.length} | Passing Score: ${passMark}/${maxScore}`;

  const secGrid = document.getElementById("res-sections-grid");
  secGrid.innerHTML = "";
  Object.values(secBreakdown).forEach(sec => {
    if (sec.total === 0) return;
    const pct = Math.round((sec.correct / sec.total) * 100);
    secGrid.innerHTML += `
      <div class="sec-card">
        <h4>${sec.title}</h4>
        <div style="font-size:1.15rem; font-weight:800; color:var(--jft-blue);">
          ${sec.correct * pointsPerQ} / ${sec.total * pointsPerQ} pts (${pct}%)
        </div>
        <div class="bar-bg"><div class="bar-fill" style="width:${pct}%"></div></div>
        <small style="color:var(--text-muted);">${sec.correct} of ${sec.total} correct</small>
      </div>
    `;
  });

  renderReviewItems("all");
  window.scrollTo({ top: 0, behavior: "smooth" });

  // Save result to Firestore 'results' collection
  const saveStatusEl = document.getElementById("res-save-status");
  try {
    await addDoc(collection(db, "results"), {
      candidateName: candidateName,
      paperId: paperDocId,
      paperTitle: paperData.title || "JFT-Basic Exam",
      score: totalScore,
      maxScore: maxScore,
      correctCount: totalCorrect,
      totalQuestions: questions.length,
      passed: passed,
      submittedAt: serverTimestamp()
    });
    saveStatusEl.textContent = "✔ Result saved to server records.";
  } catch (err) {
    console.warn("Could not save result to Firestore:", err);
    saveStatusEl.textContent = "";
  }
}

function renderReviewItems(filterMode) {
  const listEl = document.getElementById("review-cards-list");
  listEl.innerHTML = "";

  questions.forEach((q, idx) => {
    const chosen = userAnswers[idx];
    const isCorrect = chosen === q.answer;

    if (filterMode === "wrong" && isCorrect) return;
    if (filterMode === "marked" && !markedQuestions[idx]) return;

    const chosenStr = chosen !== null ? `${chosen + 1}. ${q.options[chosen]}` : "Not Answered";
    const correctStr = `${q.answer + 1}. ${q.options[q.answer]}`;

    const contextBlock = q.section === 3 && q.audioScript
      ? `<div style="background:#f1f5f9; padding:10px 14px; border-radius:6px; margin:8px 0; font-size:0.92rem;"><strong>🎧 Audio Script:</strong><br>${q.audioScript}</div>`
      : q.passage
      ? `<div style="background:#f8fafc; border:1px solid #cbd5e1; padding:10px 14px; border-radius:6px; margin:8px 0; font-size:0.92rem; white-space:pre-line;">${q.passage}</div>`
      : "";

    const secBadge = (SECTIONS_META[q.section] || SECTIONS_META[1]).badge;

    listEl.innerHTML += `
      <div class="review-card ${isCorrect ? "is-correct" : "is-wrong"}">
        <div class="review-head">
          <span>Q${q.id || idx + 1}. [${secBadge}] ${markedQuestions[idx] ? "★ Marked" : ""}</span>
          <span style="color:${isCorrect ? "#16a34a" : "#dc2626"};">
            ${isCorrect ? "✔ Correct (+5)" : "✘ Incorrect (0)"}
          </span>
        </div>
        ${contextBlock}
        <div style="font-weight:600; font-size:1.04rem; white-space:pre-line;">${q.prompt}</div>
        <div class="review-ans-box">
          <div><strong>Your Answer:</strong> <span style="color:${isCorrect ? "#15803d" : "#dc2626"}; font-weight:700;">${chosenStr}</span></div>
          <div style="margin-top:4px;"><strong>Correct Answer:</strong> <span style="color:#15803d; font-weight:700;">${correctStr}</span></div>
        </div>
        <div class="sinhala-note">
          <strong>සිංහල පැහැදිලි කිරීම:</strong> ${q.explanationSi || q.explanation || ""}
        </div>
      </div>
    `;
  });

  if (listEl.innerHTML === "") {
    listEl.innerHTML = `<div class="loading-box" style="text-align:center;">No questions match this filter.</div>`;
  }
}

function retakeCurrentPaper() {
  document.getElementById("cbt-timer-box").classList.remove("timer-warning");
  document.getElementById("result-dashboard").style.display = "none";
  document.getElementById("instructions-screen").style.display = "block";
  window.scrollTo({ top: 0, behavior: "smooth" });
}

document.addEventListener("DOMContentLoaded", initExamPage);