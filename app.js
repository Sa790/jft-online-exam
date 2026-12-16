import { db } from "./firebase-config.js";
import {
  doc,
  getDoc,
  collection,
  addDoc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

const SECTION_META = {
  1: { short: "Script...", full: "Script and Vocabulary", sinhala: "අකුරු සහ වචන මාලාව (Section 1)" },
  2: { short: "Convers...", full: "Conversation and Expression", sinhala: "සංවාද සහ ප්‍රකාශන (Section 2)" },
  3: { short: "Listenin...", full: "Listening Comprehension", sinhala: "සවන්දීමේ අවබෝධය (Section 3)" },
  4: { short: "Reading...", full: "Reading Comprehension", sinhala: "කියවීමේ අවබෝධය (Section 4)" }
};

let currentPaper = null;
let candidateName = "";
let currentIndex = 0;
let userAnswers = {};
let flaggedQuestions = new Set();
let audioPlayCounts = {};
let showSinhalaHint = false;
let timerInterval = null;
let remainingSeconds = 3600;
let isSubmitted = false;
let audioProgressTimer = null;

const params = new URLSearchParams(window.location.search);
const paperId = params.get("id") || params.get("paperId");

async function initExamPortal() {
  if (!paperId) {
    alert("No exam paper selected. Returning to home page.");
    window.location.href = "index.html";
    return;
  }

  try {
    const paperRef = doc(db, "papers", paperId);
    const snap = await getDoc(paperRef);

    if (!snap.exists()) {
      alert("Exam paper not found.");
      window.location.href = "index.html";
      return;
    }

    currentPaper = { id: snap.id, ...snap.data() };
    document.getElementById("modal-paper-title").textContent = currentPaper.title || "JFT-Basic Model Test";
    document.getElementById("modal-paper-subtitle").textContent =
      currentPaper.subtitle || "Japan Foundation Test for Basic Japanese";

    const startBtn = document.getElementById("btn-start-exam");
    startBtn.disabled = false;

    const savedName = localStorage.getItem("jft_candidate_name");
    if (savedName) {
      document.getElementById("candidate-name-input").value = savedName;
    }
  } catch (err) {
    console.error("Failed to load paper:", err);
    alert("Error loading exam paper: " + err.message);
  }
}

document.getElementById("btn-start-exam").addEventListener("click", () => {
  const input = document.getElementById("candidate-name-input");
  const errEl = document.getElementById("name-error");
  const name = input.value.trim();

  if (!name) {
    errEl.style.display = "block";
    input.focus();
    return;
  }

  errEl.style.display = "none";
  candidateName = name;
  localStorage.setItem("jft_candidate_name", candidateName);

  document.getElementById("candidate-modal").style.display = "none";
  document.getElementById("exam-screen").style.display = "flex";

  document.getElementById("exam-paper-title").textContent = currentPaper.title;
  document.getElementById("display-candidate-name").textContent = candidateName;
  document.getElementById("cbt-total-count").textContent = currentPaper.questions.length;

  remainingSeconds = (currentPaper.durationMinutes || 60) * 60;
  startCountdownTimer();
  buildLeftSidebar();
  renderQuestion(0);
});

/* ================= COUNTDOWN TIMER (HH:MM:SS) ================= */
function startCountdownTimer() {
  updateTimerDisplay();
  timerInterval = setInterval(() => {
    remainingSeconds--;
    updateTimerDisplay();

    if (remainingSeconds <= 300) {
      document.getElementById("exam-timer").classList.add("timer-warning");
    }

    if (remainingSeconds <= 0) {
      clearInterval(timerInterval);
      alert("Time is up! Submitting your exam automatically.");
      submitExam();
    }
  }, 1000);
}

function updateTimerDisplay() {
  const hrs = Math.floor(remainingSeconds / 3600);
  const mins = Math.floor((remainingSeconds % 3600) / 60);
  const secs = remainingSeconds % 60;
  document.getElementById("exam-timer").textContent =
    `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

/* ================= LEFT VERTICAL SIDEBAR (OFFICIAL JFT LAYOUT) ================= */
function buildLeftSidebar() {
  const sidebar = document.getElementById("cbt-left-sidebar");
  sidebar.innerHTML = "";

  const activeQ = currentPaper.questions[currentIndex];
  const activeSec = activeQ ? (activeQ.section || 1) : 1;

  // Group questions by section
  const grouped = { 1: [], 2: [], 3: [], 4: [] };
  currentPaper.questions.forEach((q, idx) => {
    const s = q.section || 1;
    if (!grouped[s]) grouped[s] = [];
    grouped[s].push({ q, idx });
  });

  [1, 2, 3, 4].forEach(secNum => {
    const list = grouped[secNum];
    if (!list || list.length === 0) return;

    const groupDiv = document.createElement("div");
    groupDiv.className = "cbt-sec-group";

    const tabBtn = document.createElement("button");
    tabBtn.type = "button";
    tabBtn.className = `cbt-sec-tab ${secNum === activeSec ? "active" : ""}`;
    tabBtn.textContent = SECTION_META[secNum].short;
    tabBtn.title = SECTION_META[secNum].full;
    tabBtn.addEventListener("click", () => {
      renderQuestion(list[0].idx);
    });
    groupDiv.appendChild(tabBtn);

    // Show numbered question list inside the active section (just like official JFT CBT)
    if (secNum === activeSec) {
      const qListDiv = document.createElement("div");
      qListDiv.className = "cbt-sec-q-list";

      list.forEach((item, localIdx) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "cbt-side-q-btn";
        btn.textContent = localIdx + 1;

        if (item.idx === currentIndex) btn.classList.add("current");
        else if (flaggedQuestions.has(item.idx)) btn.classList.add("flagged");
        else if (userAnswers[item.idx] !== undefined) btn.classList.add("answered");

        btn.addEventListener("click", () => renderQuestion(item.idx));
        qListDiv.appendChild(btn);
      });

      groupDiv.appendChild(qListDiv);
    }

    sidebar.appendChild(groupDiv);
  });

  document.getElementById("cbt-answered-count").textContent = Object.keys(userAnswers).length;
}

/* ================= RENDER QUESTION ================= */
function renderQuestion(index) {
  stopAllAudio();
  currentIndex = index;
  const q = currentPaper.questions[index];
  const total = currentPaper.questions.length;
  const sec = q.section || 1;

  // Section-relative numbering (e.g. Question: 1 / 15) + Total progress
  const secQuestions = currentPaper.questions.filter(item => (item.section || 1) === sec);
  const secPos = secQuestions.indexOf(q) + 1;

  document.getElementById("cbt-q-pos").textContent = `${secPos} / ${secQuestions.length}  (Overall ${index + 1}/${total})`;
  document.getElementById("cbt-sec-title").textContent = SECTION_META[sec]?.full || "General";

  // Instruction banner
  document.getElementById("q-instruction").textContent = q.instruction || "つぎの しつもんに こたえて ください。";
  const siHint = document.getElementById("q-instruction-si");
  siHint.textContent = `Section: ${SECTION_META[sec]?.sinhala || ""}`;
  siHint.style.display = showSinhalaHint ? "block" : "none";

  // Flag button state
  const flagBtn = document.getElementById("btn-flag-question");
  if (flaggedQuestions.has(index)) {
    flagBtn.classList.add("flagged");
    flagBtn.textContent = "🚩 Flagged";
  } else {
    flagBtn.classList.remove("flagged");
    flagBtn.textContent = "🚩 Flag for Review";
  }

  // Split-screen mode for Reading Passage (Section 4)
  const qContainer = document.getElementById("cbt-question-container");
  const passageCol = document.getElementById("q-passage-col");
  const passageBox = document.getElementById("q-passage-box");

  if (q.passage) {
    qContainer.classList.add("split-mode");
    passageCol.style.display = "block";
    passageBox.textContent = q.passage;
  } else {
    qContainer.classList.remove("split-mode");
    passageCol.style.display = "none";
  }

  // Audio player bar for Section 3
  const audioBox = document.getElementById("q-audio-box");
  if (sec === 3 || q.audioUrl || q.audioScript) {
    audioBox.style.display = "flex";
    const playsUsed = audioPlayCounts[index] || 0;
    const playsLeft = Math.max(0, 2 - playsUsed);
    document.getElementById("audio-plays-left").textContent = `Plays left: ${playsLeft} / 2`;
    document.getElementById("audio-status-text").textContent =
      playsUsed > 0 ? "再生済み Played — Click to replay" : "音声を再生する Click play to listen";
    document.getElementById("cbt-audio-bar-fill").style.width = "0%";
    document.getElementById("cbt-speaker-label").textContent = "Ready";
    document.getElementById("btn-play-audio").disabled = playsLeft <= 0;
  } else {
    audioBox.style.display = "none";
  }

  // Prompt text (allows <u> kanji underline)
  document.getElementById("q-prompt").innerHTML = q.prompt || "";

  // Optional illustration
  const imgBox = document.getElementById("q-image-box");
  if (q.imageUrl) {
    imgBox.style.display = "block";
    document.getElementById("q-image").src = q.imageUrl;
  } else {
    imgBox.style.display = "none";
  }

  // 4 Rectangular Numbered Option Boxes (1 | ..., 2 | ..., 3 | ..., 4 | ...)
  const optionsList = document.getElementById("q-options-list");
  optionsList.innerHTML = "";
  q.options.forEach((optText, optIdx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cbt-option-box";
    if (userAnswers[index] === optIdx) {
      btn.classList.add("selected");
    }

    btn.innerHTML = `
      <span class="cbt-opt-num">${optIdx + 1}</span>
      <span class="cbt-opt-text">${escapeHtml(optText)}</span>
    `;

    btn.addEventListener("click", () => {
      userAnswers[index] = optIdx;
      renderQuestion(index);
    });

    optionsList.appendChild(btn);
  });

  // Back / Next buttons
  document.getElementById("btn-prev-q").disabled = index === 0;
  const nextBtn = document.getElementById("btn-next-q");
  if (index === total - 1) {
    nextBtn.textContent = "Finish Exam ✔";
  } else {
    nextBtn.textContent = "Next ▶";
  }

  buildLeftSidebar();
}

/* ================= YOUR LANGUAGE (SINHALA) & FLAG TOGGLES ================= */
document.getElementById("btn-toggle-lang").addEventListener("click", () => {
  showSinhalaHint = !showSinhalaHint;
  const siHint = document.getElementById("q-instruction-si");
  siHint.style.display = showSinhalaHint ? "block" : "none";
});

document.getElementById("btn-flag-question").addEventListener("click", () => {
  if (flaggedQuestions.has(currentIndex)) {
    flaggedQuestions.delete(currentIndex);
  } else {
    flaggedQuestions.add(currentIndex);
  }
  renderQuestion(currentIndex);
});

/* ================= AUDIO PLAYBACK (2-PLAY CBT LIMIT + RELIABLE JAPANESE VOICE) ================= */
let cachedJaVoices = [];
let activeAudioEl = null;
let isAudioCancelled = false;

function loadJapaneseVoices() {
  if (!("speechSynthesis" in window)) return;
  const allVoices = window.speechSynthesis.getVoices();
  cachedJaVoices = allVoices.filter(v => v.lang && v.lang.toLowerCase().includes("ja"));
}

if ("speechSynthesis" in window) {
  loadJapaneseVoices();
  window.speechSynthesis.onvoiceschanged = loadJapaneseVoices;
}

function stopAllAudio() {
  isAudioCancelled = true;
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
  if (activeAudioEl) {
    activeAudioEl.pause();
    activeAudioEl.currentTime = 0;
    activeAudioEl = null;
  }
  if (audioProgressTimer) {
    clearInterval(audioProgressTimer);
    audioProgressTimer = null;
  }
}

function speakLineWithTTS(text, isMale, voiceList) {
  return new Promise((resolve) => {
    if (isAudioCancelled) return resolve();

    // 1. Use Browser Japanese TTS if available
    if ("speechSynthesis" in window && voiceList.length > 0) {
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = "ja-JP";
      utter.rate = 0.92;

      if (voiceList.length > 1) {
        utter.voice = isMale ? voiceList[0] : voiceList[1];
      } else {
        utter.voice = voiceList[0];
        utter.pitch = isMale ? 0.85 : 1.18;
      }

      // Safety timeout in case browser hangs on onend
      const maxWait = Math.max(4000, text.length * 260);
      const fallbackTimer = setTimeout(() => {
        window.speechSynthesis.cancel();
        resolve();
      }, maxWait);

      utter.onend = () => {
        clearTimeout(fallbackTimer);
        setTimeout(resolve, 250);
      };
      utter.onerror = () => {
        clearTimeout(fallbackTimer);
        resolve();
      };

      window.speechSynthesis.speak(utter);
      return;
    }

    // 2. Fallback: Online Japanese TTS audio stream if PC lacks Japanese Voice Pack
    const encoded = encodeURIComponent(text);
    const ttsUrl = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=ja&q=${encoded}`;
    const audio = new Audio(ttsUrl);
    activeAudioEl = audio;
    audio.onended = () => setTimeout(resolve, 250);
    audio.onerror = () => resolve();
    audio.play().catch(() => resolve());
  });
}

document.getElementById("btn-play-audio").addEventListener("click", async () => {
  const q = currentPaper.questions[currentIndex];
  const used = audioPlayCounts[currentIndex] || 0;
  if (used >= 2) return;

  stopAllAudio();
  isAudioCancelled = false;

  audioPlayCounts[currentIndex] = used + 1;
  const left = 2 - audioPlayCounts[currentIndex];
  document.getElementById("audio-plays-left").textContent = `Plays left: ${left} / 2`;
  document.getElementById("btn-play-audio").disabled = true;
  document.getElementById("audio-status-text").textContent = "音声を再生中... Now playing";
  document.getElementById("cbt-speaker-label").textContent = "Listening...";

  const barFill = document.getElementById("cbt-audio-bar-fill");
  barFill.style.width = "5%";

  const finishPlaybackUI = () => {
    clearInterval(audioProgressTimer);
    barFill.style.width = "100%";
    document.getElementById("audio-status-text").textContent = "再生済み Played";
    document.getElementById("cbt-speaker-label").textContent = "Finished";
    if (left > 0) {
      document.getElementById("btn-play-audio").disabled = false;
    }
  };

  // Option A: If question has a direct MP3/Audio URL
  if (q.audioUrl) {
    const audio = new Audio(q.audioUrl);
    activeAudioEl = audio;
    audio.ontimeupdate = () => {
      if (audio.duration) {
        barFill.style.width = `${Math.min(100, (audio.currentTime / audio.duration) * 100)}%`;
      }
    };
    audio.onended = finishPlaybackUI;
    audio.onerror = () => {
      alert("Audio file could not be loaded.");
      finishPlaybackUI();
    };
    audio.play().catch(finishPlaybackUI);
    return;
  }

  // Option B: Play Japanese audioScript sequentially line-by-line
  if (q.audioScript) {
    loadJapaneseVoices();
    const lines = q.audioScript.split("\n").map(l => l.trim()).filter(Boolean);

    for (let i = 0; i < lines.length; i++) {
      if (isAudioCancelled) return;
      const line = lines[i];
      const isMale = /^(男|A)[：:]/.test(line);
      const cleanText = line.replace(/^(男|女|A|B)[：:]\s*/, "");

      barFill.style.width = `${Math.round(((i + 0.5) / lines.length) * 100)}%`;
      await speakLineWithTTS(cleanText, isMale, cachedJaVoices);
    }

    if (!isAudioCancelled) {
      finishPlaybackUI();
    }
  } else {
    finishPlaybackUI();
  }
});

/* ================= PREV / NEXT / SUBMIT ================= */
document.getElementById("btn-prev-q").addEventListener("click", () => {
  if (currentIndex > 0) renderQuestion(currentIndex - 1);
});

document.getElementById("btn-next-q").addEventListener("click", () => {
  if (currentIndex < currentPaper.questions.length - 1) {
    renderQuestion(currentIndex + 1);
  } else {
    confirmAndSubmit();
  }
});

document.getElementById("btn-submit-exam").addEventListener("click", confirmAndSubmit);

function confirmAndSubmit() {
  const total = currentPaper.questions.length;
  const answered = Object.keys(userAnswers).length;
  const unanswered = total - answered;
  const msg = unanswered > 0
    ? `You have ${unanswered} unanswered question(s). Are you sure you want to finish the exam?`
    : "Are you sure you want to submit your exam and view your score report?";

  if (confirm(msg)) {
    submitExam();
  }
}

async function submitExam() {
  if (isSubmitted) return;
  isSubmitted = true;
  clearInterval(timerInterval);
  stopAllAudio();

  const questions = currentPaper.questions;
  const totalQuestions = questions.length;
  const ptsPerQ = currentPaper.pointsPerQuestion || 5;
  const maxScore = totalQuestions * ptsPerQ;
  const passScore = currentPaper.passScore || Math.round(maxScore * 0.8);

  let correctCount = 0;
  const sectionStats = {
    1: { name: "Script & Vocabulary", correct: 0, total: 0 },
    2: { name: "Conversation & Grammar", correct: 0, total: 0 },
    3: { name: "Listening Comprehension", correct: 0, total: 0 },
    4: { name: "Reading Comprehension", correct: 0, total: 0 }
  };

  questions.forEach((q, idx) => {
    const sec = q.section || 1;
    if (sectionStats[sec]) sectionStats[sec].total++;
    if (userAnswers[idx] === q.answer) {
      correctCount++;
      if (sectionStats[sec]) sectionStats[sec].correct++;
    }
  });

  const totalScore = correctCount * ptsPerQ;
  const passed = totalScore >= passScore;

  try {
    await addDoc(collection(db, "results"), {
      candidateName,
      paperId: currentPaper.id,
      paperTitle: currentPaper.title,
      score: totalScore,
      maxScore,
      correctCount,
      totalQuestions,
      passed,
      submittedAt: serverTimestamp()
    });
  } catch (err) {
    console.warn("Could not save result to Firestore:", err);
  }

  showScoreReport(totalScore, maxScore, passed, sectionStats);
}

/* ================= SCORE REPORT & REVIEW ================= */
function showScoreReport(totalScore, maxScore, passed, sectionStats) {
  document.getElementById("exam-screen").style.display = "none";
  document.getElementById("result-screen").style.display = "block";

  document.getElementById("report-candidate-name").textContent = candidateName;
  document.getElementById("report-paper-title").textContent = currentPaper.title;

  const ringEl = document.getElementById("score-ring-progress");
  const circumference = 2 * Math.PI * 68;
  const ratio = Math.min(1, totalScore / maxScore);
  ringEl.style.stroke = passed ? "#16a34a" : "#dc2626";
  setTimeout(() => {
    ringEl.style.strokeDashoffset = circumference * (1 - ratio);
  }, 150);

  const scoreEl = document.getElementById("report-total-score");
  let currentAnim = 0;
  const step = Math.max(1, Math.ceil(totalScore / 35));
  const animTimer = setInterval(() => {
    currentAnim += step;
    if (currentAnim >= totalScore) {
      scoreEl.textContent = totalScore;
      clearInterval(animTimer);
    } else {
      scoreEl.textContent = currentAnim;
    }
  }, 25);

  const badge = document.getElementById("report-pass-badge");
  if (passed) {
    badge.className = "pass-badge pass";
    badge.textContent = "PASS (合格)";
  } else {
    badge.className = "pass-badge fail";
    badge.textContent = "FAIL (不合格)";
  }

  const barsContainer = document.getElementById("section-bars-container");
  barsContainer.innerHTML = "";
  Object.values(sectionStats).forEach(st => {
    if (st.total === 0) return;
    const pct = Math.round((st.correct / st.total) * 100);
    barsContainer.innerHTML += `
      <div class="sec-bar-item">
        <div class="sec-bar-label">
          <span>${st.name}</span>
          <span>${st.correct} / ${st.total} (${pct}%)</span>
        </div>
        <div class="sec-bar-track">
          <div class="sec-bar-fill" style="width:${pct}%"></div>
        </div>
      </div>
    `;
  });

  renderReviewList("all");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function renderReviewList(filter) {
  const listEl = document.getElementById("review-list");
  listEl.innerHTML = "";

  currentPaper.questions.forEach((q, idx) => {
    const chosen = userAnswers[idx];
    const isCorrect = chosen === q.answer;

    if (filter === "wrong" && isCorrect) return;
    if (filter === "correct" && !isCorrect) return;

    const card = document.createElement("div");
    card.className = `review-card ${isCorrect ? "is-correct" : "is-wrong"}`;

    let optsHtml = "";
    q.options.forEach((opt, oIdx) => {
      let cls = "rev-opt";
      let tag = "";
      if (oIdx === q.answer) {
        cls += " correct-ans";
        tag = "✔ Correct Answer";
      } else if (oIdx === chosen && !isCorrect) {
        cls += " user-wrong";
        tag = "✘ Your Choice";
      }
      optsHtml += `<div class="${cls}"><span>${oIdx + 1}. ${escapeHtml(opt)}</span><span>${tag}</span></div>`;
    });

    card.innerHTML = `
      <div class="rev-q-header">
        <span>Question #${idx + 1} • ${SECTION_META[q.section || 1]?.full}</span>
        <span class="rev-status-badge ${isCorrect ? "ok" : "no"}">${isCorrect ? "✔ +5 pts" : "✘ 0 pts"}</span>
      </div>
      <div class="q-prompt" style="font-size:1.05rem;">${q.prompt}</div>
      ${q.audioScript ? `<pre style="background:var(--bg-subtle);padding:10px;border-radius:8px;font-size:0.86rem;white-space:pre-wrap;margin-bottom:10px;">🎧 Audio Script:\n${escapeHtml(q.audioScript)}</pre>` : ""}
      <div class="rev-options">${optsHtml}</div>
      ${q.explanationSi ? `<div class="sinhala-exp-box"><strong>සිංහල පැහැදිලි කිරීම:</strong><br>${escapeHtml(q.explanationSi)}</div>` : ""}
    `;
    listEl.appendChild(card);
  });
}

document.querySelectorAll(".filter-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".filter-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    renderReviewList(btn.dataset.filter);
  });
});

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

initExamPortal();
