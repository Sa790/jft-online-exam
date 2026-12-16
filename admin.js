import { auth, db } from "./firebase-config.js";
import {
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import {
  collection,
  addDoc,
  getDocs,
  doc,
  getDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

let cachedResults = [];
let editingPaperId = null; // null = Creating new paper, string = Editing existing paper ID

/* ================= THEME TOGGLE ================= */
const themeBtn = document.getElementById("theme-toggle-btn");
if (themeBtn) {
  const updateLabel = () => {
    const cur = document.documentElement.getAttribute("data-theme");
    themeBtn.textContent = cur === "dark" ? "☀️ Light" : "🌙 Dark";
  };
  updateLabel();
  themeBtn.addEventListener("click", () => {
    const cur = document.documentElement.getAttribute("data-theme");
    const next = cur === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("jft_theme", next);
    updateLabel();
  });
}

/* ================= AUTH STATE ================= */
onAuthStateChanged(auth, (user) => {
  const loginScreen = document.getElementById("admin-login-screen");
  const dashScreen = document.getElementById("admin-dashboard-screen");

  if (user) {
    loginScreen.style.display = "none";
    dashScreen.style.display = "block";
    document.getElementById("admin-user-email").textContent = `Logged in as: ${user.email}`;
    loadAdminPapers();
    loadStudentResults();
  } else {
    loginScreen.style.display = "flex";
    dashScreen.style.display = "none";
  }
});

/* ================= LOGIN / LOGOUT ================= */
document.getElementById("admin-login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = document.getElementById("admin-email").value.trim();
  const password = document.getElementById("admin-password").value;
  const errBox = document.getElementById("login-error-msg");
  const btn = document.getElementById("btn-admin-login");

  errBox.style.display = "none";
  btn.disabled = true;
  btn.textContent = "Signing in...";

  try {
    await signInWithEmailAndPassword(auth, email, password);
  } catch (err) {
    errBox.textContent = "Login failed: " + err.message;
    errBox.style.display = "block";
  } finally {
    btn.disabled = false;
    btn.textContent = "Sign In to Dashboard";
  }
});

document.getElementById("btn-admin-logout").addEventListener("click", () => signOut(auth));

/* ================= TABS NAVIGATION ================= */
function switchTab(targetId) {
  document.querySelectorAll(".admin-tab").forEach(t => t.classList.remove("active"));
  document.querySelectorAll(".admin-tab-content").forEach(c => c.classList.remove("active"));

  const btn = document.querySelector(`.admin-tab[data-tab="${targetId}"]`);
  if (btn) btn.classList.add("active");
  const content = document.getElementById(targetId);
  if (content) content.classList.add("active");
}

document.querySelectorAll(".admin-tab").forEach(tab => {
  tab.addEventListener("click", () => switchTab(tab.dataset.tab));
});

/* ================= JSON VALIDATOR ================= */
function parseAndValidateQuestions(rawText) {
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (e) {
    throw new Error("Invalid JSON syntax: " + e.message);
  }

  const qArray = Array.isArray(parsed) ? parsed : parsed.questions;
  if (!Array.isArray(qArray) || qArray.length === 0) {
    throw new Error("JSON must be a non-empty array of questions `[ ... ]` or an object `{ \"questions\": [ ... ] }`.");
  }

  qArray.forEach((q, i) => {
    const num = i + 1;
    if (!q.prompt || typeof q.prompt !== "string") {
      throw new Error(`Question #${num} is missing a valid "prompt" string.`);
    }
    if (!Array.isArray(q.options) || q.options.length < 2) {
      throw new Error(`Question #${num} must have an "options" array with at least 2 choices.`);
    }
    if (typeof q.answer !== "number" || q.answer < 0 || q.answer >= q.options.length) {
      throw new Error(`Question #${num} has an invalid "answer" index (must be 0 to ${q.options.length - 1}).`);
    }
  });

  return qArray;
}

function showFeedback(msg, isSuccess = true) {
  const fb = document.getElementById("paper-form-feedback");
  fb.textContent = msg;
  fb.className = `alert-box ${isSuccess ? "alert-success" : "alert-error"}`;
  fb.style.display = "block";
}

document.getElementById("btn-validate-json").addEventListener("click", () => {
  try {
    const qArr = parseAndValidateQuestions(document.getElementById("paper-json-input").value);
    showFeedback(`✔ Valid JSON! Ready with ${qArr.length} questions.`, true);
  } catch (err) {
    showFeedback("✘ " + err.message, false);
  }
});

/* ================= RESET / CANCEL EDIT MODE ================= */
function resetEditorForm() {
  editingPaperId = null;
  document.getElementById("paper-editor-form").reset();
  document.getElementById("paper-level").value = "A2";
  document.getElementById("paper-duration").value = "60";
  document.getElementById("paper-status").value = "published";

  document.getElementById("paper-form-heading").textContent = "Create & Publish New JFT Paper";
  document.getElementById("tab-btn-add").textContent = "+ Add New Paper";
  document.getElementById("btn-publish-paper").textContent = "🚀 Publish Paper to Firestore";
  document.getElementById("btn-cancel-edit").style.display = "none";
  document.getElementById("edit-mode-banner").style.display = "none";
  document.getElementById("paper-form-feedback").style.display = "none";
}

document.getElementById("btn-cancel-edit").addEventListener("click", resetEditorForm);

/* ================= SAVE NEW OR UPDATE EXISTING PAPER ================= */
document.getElementById("paper-editor-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = document.getElementById("btn-publish-paper");

  let qArray;
  try {
    qArray = parseAndValidateQuestions(document.getElementById("paper-json-input").value);
  } catch (err) {
    showFeedback("✘ " + err.message, false);
    return;
  }

  const title = document.getElementById("paper-title").value.trim();
  const level = document.getElementById("paper-level").value.trim() || "A2";
  const durationMinutes = parseInt(document.getElementById("paper-duration").value, 10) || 60;
  const status = document.getElementById("paper-status").value;
  const subtitle = document.getElementById("paper-subtitle").value.trim() ||
    `JFT-Basic Official CBT Format — ${qArray.length} Questions`;

  btn.disabled = true;
  btn.textContent = editingPaperId ? "Updating..." : "Publishing...";

  try {
    const payload = {
      title,
      subtitle,
      level,
      durationMinutes,
      status,
      questionsCount: qArray.length,
      pointsPerQuestion: 5,
      passScore: qArray.length === 50 ? 200 : Math.round(qArray.length * 5 * 0.8),
      questions: qArray,
      updatedAt: serverTimestamp()
    };

    if (editingPaperId) {
      await updateDoc(doc(db, "papers", editingPaperId), payload);
      showFeedback(`✔ "${title}" updated successfully!`, true);
      resetEditorForm();
    } else {
      payload.createdAt = serverTimestamp();
      await addDoc(collection(db, "papers"), payload);
      document.getElementById("paper-editor-form").reset();
      document.getElementById("paper-level").value = "A2";
      document.getElementById("paper-duration").value = "60";
      showFeedback(`✔ "${title}" (${qArray.length} questions) published to Firestore!`, true);
    }

    loadAdminPapers();
  } catch (err) {
    showFeedback("✘ Error saving paper: " + err.message, false);
  } finally {
    btn.disabled = false;
    btn.textContent = editingPaperId ? "💾 Update Paper" : "🚀 Publish Paper to Firestore";
  }
});

/* ================= LOAD EXISTING PAPER INTO EDITOR ================= */
async function startEditingPaper(paperId) {
  try {
    const snap = await getDoc(doc(db, "papers", paperId));
    if (!snap.exists()) {
      alert("Paper not found in database.");
      return;
    }

    const d = snap.data();
    editingPaperId = paperId;

    document.getElementById("paper-title").value = d.title || "";
    document.getElementById("paper-level").value = d.level || "A2";
    document.getElementById("paper-duration").value = d.durationMinutes || 60;
    document.getElementById("paper-status").value = d.status || "published";
    document.getElementById("paper-subtitle").value = d.subtitle || "";
    document.getElementById("paper-json-input").value = JSON.stringify(d.questions || [], null, 2);

    document.getElementById("paper-form-heading").textContent = "Edit Existing JFT Paper";
    document.getElementById("tab-btn-add").textContent = "✏️ Editing Paper";
    document.getElementById("btn-publish-paper").textContent = "💾 Update Paper";
    document.getElementById("btn-cancel-edit").style.display = "inline-block";
    document.getElementById("editing-paper-label").textContent = `${d.title} (ID: ${paperId})`;
    document.getElementById("edit-mode-banner").style.display = "block";
    document.getElementById("paper-form-feedback").style.display = "none";

    switchTab("tab-add-paper");
    window.scrollTo({ top: 0, behavior: "smooth" });
  } catch (err) {
    alert("Error loading paper for editing: " + err.message);
  }
}

/* ================= SAMPLE JSON BUTTON ================= */
document.getElementById("btn-fill-sample").addEventListener("click", () => {
  const sample = [
    {
      id: 1,
      section: 1,
      instruction: "＿＿ の ことばは ひらがなで どう かきますか。",
      prompt: "きのう、スーパーで <u>野菜</u>を 買いました。",
      options: ["やさい", "くだもの", "さかな", "にく"],
      answer: 0,
      explanationSi: "「野菜」(やさい) යනු එළවළු යන්නයි."
    },
    {
      id: 31,
      section: 3,
      instruction: "かいわを きいて、しつもんに こたえて ください。",
      audioScript: "男：すみません、駅は どこですか。\n女：まっすぐ 行って、二つ目の かどを 右に 曲がってください。\n男：わかりました。ありがとうございます。",
      prompt: "男の人は 二つ目の かどを どう しますか。",
      options: ["右に 曲がります", "左に 曲がります", "まっすぐ 行きます", "もどります"],
      answer: 0,
      explanationSi: "දෙවන හන්දියෙන් දකුණට හැරෙන්න (右に 曲がってください) යැයි පවසයි."
    }
  ];
  document.getElementById("paper-json-input").value = JSON.stringify(sample, null, 2);
  showFeedback("Sample JSON inserted into editor.", true);
});

/* ================= MANAGE PAPERS TABLE ================= */
async function loadAdminPapers() {
  const tbody = document.getElementById("admin-papers-tbody");
  tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;">Loading papers...</td></tr>`;

  try {
    const snap = await getDocs(collection(db, "papers"));
    if (snap.empty) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;">No papers uploaded yet.</td></tr>`;
      return;
    }

    const rows = [];
    snap.forEach(d => rows.push({ id: d.id, ...d.data() }));
    rows.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));

    tbody.innerHTML = "";
    rows.forEach(paper => {
      const isPub = paper.status === "published";
      const qCount = Array.isArray(paper.questions) ? paper.questions.length : (paper.questionsCount || 0);
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td><strong>${escapeHtml(paper.title)}</strong><br><small style="color:var(--text-muted);">ID: ${paper.id}</small></td>
        <td>${escapeHtml(paper.level || "A2")}</td>
        <td>${qCount} Qs</td>
        <td>${paper.durationMinutes || 60} min</td>
        <td><span class="status-pill-sm ${isPub ? "pub" : "draft"}">${isPub ? "Published" : "Draft"}</span></td>
        <td class="action-cell">
          <button class="btn-sm btn-edit-paper" style="border-color:var(--primary-accent); color:var(--primary-accent);">✏️ Edit</button>
          <button class="btn-sm btn-toggle-status">${isPub ? "Move to Draft" : "Publish"}</button>
          <button class="btn-sm btn-del-paper">Delete</button>
        </td>
      `;

      tr.querySelector(".btn-edit-paper").addEventListener("click", () => startEditingPaper(paper.id));

      tr.querySelector(".btn-toggle-status").addEventListener("click", async () => {
        const nextStatus = isPub ? "draft" : "published";
        await updateDoc(doc(db, "papers", paper.id), { status: nextStatus });
        loadAdminPapers();
      });

      tr.querySelector(".btn-del-paper").addEventListener("click", async () => {
        if (confirm(`Are you sure you want to permanently delete "${paper.title}"?`)) {
          await deleteDoc(doc(db, "papers", paper.id));
          if (editingPaperId === paper.id) resetEditorForm();
          loadAdminPapers();
        }
      });

      tbody.appendChild(tr);
    });
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="6" style="color:red;">Error: ${err.message}</td></tr>`;
  }
}

document.getElementById("btn-refresh-papers").addEventListener("click", loadAdminPapers);

/* ================= STUDENT RESULTS TABLE ================= */
async function loadStudentResults() {
  const tbody = document.getElementById("admin-results-tbody");
  tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;">Loading results...</td></tr>`;

  try {
    const snap = await getDocs(collection(db, "results"));
    cachedResults = [];
    snap.forEach(d => cachedResults.push({ id: d.id, ...d.data() }));
    cachedResults.sort((a, b) => (b.submittedAt?.seconds || 0) - (a.submittedAt?.seconds || 0));

    if (cachedResults.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;">No student attempts recorded yet.</td></tr>`;
      return;
    }

    tbody.innerHTML = "";
    cachedResults.forEach(r => {
      const dateStr = r.submittedAt?.toDate ? r.submittedAt.toDate().toLocaleString() : "Just now";
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td><strong>${escapeHtml(r.candidateName || "Unknown")}</strong></td>
        <td>${escapeHtml(r.paperTitle || r.paperId || "-")}</td>
        <td><strong>${r.score} / ${r.maxScore || 250}</strong></td>
        <td>${r.correctCount} / ${r.totalQuestions}</td>
        <td><span class="status-pill-sm ${r.passed ? "pub" : "fail"}">${r.passed ? "PASS" : "FAIL"}</span></td>
        <td>${dateStr}</td>
      `;
      tbody.appendChild(tr);
    });
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="6" style="color:red;">Error loading results: ${err.message}</td></tr>`;
  }
}

document.getElementById("btn-refresh-results").addEventListener("click", loadStudentResults);

document.getElementById("btn-export-csv").addEventListener("click", () => {
  if (cachedResults.length === 0) {
    alert("No results available to export.");
    return;
  }
  const headers = ["Candidate Name", "Paper Title", "Score", "Max Score", "Correct", "Total Questions", "Status", "Submitted At"];
  const lines = [headers.join(",")];

  cachedResults.forEach(r => {
    const dt = r.submittedAt?.toDate ? r.submittedAt.toDate().toISOString() : "";
    lines.push([
      `"${(r.candidateName || "").replace(/"/g, '""')}"`,
      `"${(r.paperTitle || "").replace(/"/g, '""')}"`,
      r.score,
      r.maxScore || 250,
      r.correctCount,
      r.totalQuestions,
      r.passed ? "PASS" : "FAIL",
      `"${dt}"`
    ].join(","));
  });

  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `JFT_Exam_Results_${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
});

function escapeHtml(str) {
  return String(str || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
