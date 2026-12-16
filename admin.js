import { db, auth } from "./firebase-config.js";
import {
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import {
  collection,
  addDoc,
  getDocs,
  doc,
  updateDoc,
  deleteDoc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

let cachedResults = [];

/* ================= AUTHENTICATION STATE ================= */
onAuthStateChanged(auth, (user) => {
  const loginScreen = document.getElementById("admin-login-screen");
  const dashScreen = document.getElementById("admin-dashboard-screen");

  if (user) {
    loginScreen.style.display = "none";
    dashScreen.style.display = "block";
    document.getElementById("admin-user-email").textContent = `Logged in as: ${user.email}`;
    loadManagePapers();
    loadStudentResults();
  } else {
    loginScreen.style.display = "flex";
    dashScreen.style.display = "none";
  }
});

// Login Form Submit
document.getElementById("admin-login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = document.getElementById("admin-email").value.trim();
  const password = document.getElementById("admin-password").value;
  const errBox = document.getElementById("login-error-msg");
  const submitBtn = document.getElementById("btn-login-submit");

  errBox.style.display = "none";
  submitBtn.disabled = true;
  submitBtn.textContent = "Signing in...";

  try {
    await signInWithEmailAndPassword(auth, email, password);
  } catch (err) {
    errBox.textContent = `Login Failed: ${err.message}`;
    errBox.style.display = "block";
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = "Sign In to Dashboard";
  }
});

// Logout
document.getElementById("btn-admin-logout").addEventListener("click", async () => {
  await signOut(auth);
});

/* ================= TAB SWITCHING ================= */
document.querySelectorAll(".admin-tab").forEach(tabBtn => {
  tabBtn.addEventListener("click", () => {
    document.querySelectorAll(".admin-tab").forEach(b => b.classList.remove("active"));
    document.querySelectorAll(".admin-tab-content").forEach(c => c.classList.remove("active"));

    tabBtn.classList.add("active");
    document.getElementById(tabBtn.dataset.tab).classList.add("active");
  });
});

/* ================= SAMPLE JSON FORMAT COPY ================= */
const SAMPLE_JSON = [
  {
    "id": 1,
    "section": 1,
    "instruction": "＿＿の ことばは ひらがなで どう かきますか。いちばん いい ものを ひとつ えらんで ください。",
    "prompt": "きのう、スーパーで <u>野菜</u>を たくさん 買いました。",
    "options": ["やさい", "くだもの", "さかな", "にく"],
    "answer": 0,
    "explanationSi": "「野菜」(やさい) යනු 'එළවළු' යන්නයි."
  },
  {
    "id": 16,
    "section": 2,
    "instruction": "かいわを 読んで、（  ）に 入る いちばん いい ものを ひとつ えらんで ください。",
    "prompt": "A：すみません、この りんごは ひとつ いくらですか。\nB：（  ）。",
    "options": ["150円です", "3つ あります", "おいしいです", "あそこに あります"],
    "answer": 0,
    "explanationSi": "මිල ඇසූ විට 「150円です」 ලෙස පිළිතුරු දෙයි."
  },
  {
    "id": 31,
    "section": 3,
    "instruction": "かいわを 聞いて、しつもんに こたえて ください。（※音声は2回まで聞けます）",
    "audioUrl": "",
    "audioScript": "女：すみません、びょういんは なんじからですか。男：ごぜん 9じからです。",
    "prompt": "びょういんは なんじから はじまりますか。",
    "options": ["ごぜん 8じ", "ごぜん 9じ", "ごご 2じ", "ごご 5じ"],
    "answer": 1,
    "explanationSi": "දෙබසේ 「ごぜん 9じからです」 යැයි පවසන බැවින් උදේ 9:00 නිවැරදිය."
  },
  {
    "id": 41,
    "section": 4,
    "instruction": "つぎの おしらせを 読んで、しつもんに こたえて ください。",
    "passage": "【スーパー「さくら」のおしらせ】\n10月15日（水）は、てんないの そうじの ため、おやすみします。",
    "prompt": "10月15日（水）に スーパー「さくら」へ 行くと、どうなりますか。",
    "options": ["かいものが できます", "やすみですから、かいものが できません", "ごごから えいぎょうします", "そうじを します"],
    "answer": 1,
    "explanationSi": "ඔක්තෝබර් 15 සාප්පුව වසා ඇති බැවින් බඩු මිලදී ගත නොහැක."
  }
];

document.getElementById("btn-copy-sample-json").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(JSON.stringify(SAMPLE_JSON, null, 2));
    showJsonFeedback("✔ Sample JSON format copied to clipboard!", "success");
  } catch (err) {
    document.getElementById("questions-json-input").value = JSON.stringify(SAMPLE_JSON, null, 2);
    showJsonFeedback("✔ Sample JSON inserted into the editor below.", "success");
  }
});

/* ================= VALIDATE & PUBLISH PAPER ================= */
function parseAndValidateQuestions(rawText) {
  if (!rawText.trim()) {
    throw new Error("Questions JSON field is empty.");
  }

  let parsed = JSON.parse(rawText);
  // Support either direct array [ ... ] or object { "questions": [ ... ] }
  const qArray = Array.isArray(parsed) ? parsed : parsed.questions;

  if (!Array.isArray(qArray) || qArray.length === 0) {
    throw new Error("JSON must be a non-empty array of questions `[ ... ]`.");
  }

  qArray.forEach((q, i) => {
    const num = q.id || i + 1;
    if (![1, 2, 3, 4].includes(Number(q.section))) {
      throw new Error(`Question ${num}: 'section' must be 1, 2, 3, or 4.`);
    }
    if (!q.prompt || typeof q.prompt !== "string") {
      throw new Error(`Question ${num}: missing 'prompt' text.`);
    }
    if (!Array.isArray(q.options) || q.options.length !== 4) {
      throw new Error(`Question ${num}: 'options' must contain exactly 4 choices.`);
    }
    if (typeof q.answer !== "number" || q.answer < 0 || q.answer > 3) {
      throw new Error(`Question ${num}: 'answer' must be an index 0, 1, 2, or 3.`);
    }
    if (Number(q.section) === 3 && !q.audioScript && !q.audioUrl) {
      throw new Error(`Question ${num} (Listening): must include 'audioScript' or 'audioUrl'.`);
    }
  });

  return qArray;
}

function showJsonFeedback(message, type) {
  const box = document.getElementById("json-feedback-box");
  box.textContent = message;
  box.className = `alert-box ${type === "error" ? "alert-error" : "alert-success"}`;
  box.style.display = "block";
}

document.getElementById("btn-validate-json").addEventListener("click", () => {
  const raw = document.getElementById("questions-json-input").value;
  try {
    const validQuestions = parseAndValidateQuestions(raw);
    const s1 = validQuestions.filter(q => q.section === 1).length;
    const s2 = validQuestions.filter(q => q.section === 2).length;
    const s3 = validQuestions.filter(q => q.section === 3).length;
    const s4 = validQuestions.filter(q => q.section === 4).length;

    showJsonFeedback(
      `✔ Valid JSON! Total Questions: ${validQuestions.length} (Sec 1: ${s1}, Sec 2: ${s2}, Sec 3: ${s3}, Sec 4: ${s4})`,
      "success"
    );
  } catch (err) {
    showJsonFeedback(`✘ Validation Error: ${err.message}`, "error");
  }
});

document.getElementById("btn-publish-paper").addEventListener("click", async () => {
  const title = document.getElementById("paper-title").value.trim();
  const level = document.getElementById("paper-level").value.trim() || "A2";
  const durationMinutes = Number(document.getElementById("paper-duration").value) || 60;
  const status = document.getElementById("paper-status").value;
  const subtitle = document.getElementById("paper-subtitle").value.trim();
  const rawJson = document.getElementById("questions-json-input").value;

  if (!title) {
    showJsonFeedback("✘ Please enter a Paper Title.", "error");
    return;
  }

  let validQuestions;
  try {
    validQuestions = parseAndValidateQuestions(rawJson);
  } catch (err) {
    showJsonFeedback(`✘ JSON Error: ${err.message}`, "error");
    return;
  }

  const pubBtn = document.getElementById("btn-publish-paper");
  pubBtn.disabled = true;
  pubBtn.textContent = "Saving to Firestore...";

  try {
    await addDoc(collection(db, "papers"), {
      title,
      subtitle: subtitle || `JFT-Basic (${level}) — ${validQuestions.length} Questions CBT Simulation`,
      level,
      durationMinutes,
      status,
      pointsPerQuestion: 5,
      passScore: 200,
      questions: validQuestions,
      createdAt: serverTimestamp()
    });

    showJsonFeedback(`✔ "${title}" successfully saved (${status})!`, "success");
    document.getElementById("paper-title").value = "";
    document.getElementById("paper-subtitle").value = "";
    document.getElementById("questions-json-input").value = "";
    loadManagePapers();
  } catch (err) {
    showJsonFeedback(`✘ Firestore Error: ${err.message}`, "error");
  } finally {
    pubBtn.disabled = false;
    pubBtn.textContent = "🚀 Publish Paper to Live Site";
  }
});

/* ================= TAB 2: MANAGE PAPERS ================= */
async function loadManagePapers() {
  const tbody = document.getElementById("manage-papers-tbody");
  tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;">Loading papers...</td></tr>`;

  try {
    const snap = await getDocs(collection(db, "papers"));
    if (snap.empty) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;">No papers found in Firestore yet.</td></tr>`;
      return;
    }

    const items = [];
    snap.forEach(d => items.push({ id: d.id, ...d.data() }));
    items.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));

    tbody.innerHTML = "";
    items.forEach(p => {
      const isPub = p.status === "published";
      const qLen = Array.isArray(p.questions) ? p.questions.length : 0;

      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td><strong>${escapeHtml(p.title)}</strong><br><small style="color:#64748b;">ID: ${p.id}</small></td>
        <td>${escapeHtml(p.level || "A2")}</td>
        <td>${qLen} Qs</td>
        <td>${p.durationMinutes || 60} min</td>
        <td>
          <span class="status-pill-sm ${isPub ? "pub" : "draft"}">
            ${isPub ? "Published" : "Draft"}
          </span>
        </td>
        <td class="action-cell">
          <button class="btn-sm btn-toggle-status" data-id="${p.id}" data-status="${p.status}">
            ${isPub ? "Move to Draft" : "Publish Live"}
          </button>
          <button class="btn-sm btn-del-paper" data-id="${p.id}" data-title="${escapeHtml(p.title)}">
            Delete
          </button>
        </td>
      `;
      tbody.appendChild(tr);
    });

    // Bind Toggle Status
    document.querySelectorAll(".btn-toggle-status").forEach(btn => {
      btn.addEventListener("click", async () => {
        const nextStatus = btn.dataset.status === "published" ? "draft" : "published";
        await updateDoc(doc(db, "papers", btn.dataset.id), { status: nextStatus });
        loadManagePapers();
      });
    });

    // Bind Delete Paper
    document.querySelectorAll(".btn-del-paper").forEach(btn => {
      btn.addEventListener("click", async () => {
        if (!confirm(`Are you sure you want to delete "${btn.dataset.title}"?`)) return;
        await deleteDoc(doc(db, "papers", btn.dataset.id));
        loadManagePapers();
      });
    });
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="6" style="color:#dc2626;">Error: ${err.message}</td></tr>`;
  }
}

document.getElementById("btn-refresh-papers").addEventListener("click", loadManagePapers);

/* ================= TAB 3: STUDENT RESULTS & CSV EXPORT ================= */
async function loadStudentResults() {
  const tbody = document.getElementById("results-tbody");
  tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;">Loading student results...</td></tr>`;

  try {
    const snap = await getDocs(collection(db, "results"));
    cachedResults = [];
    snap.forEach(d => cachedResults.push({ id: d.id, ...d.data() }));

    if (cachedResults.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;">No student submissions recorded yet.</td></tr>`;
      return;
    }

    cachedResults.sort((a, b) => (b.submittedAt?.seconds || 0) - (a.submittedAt?.seconds || 0));

    tbody.innerHTML = "";
    cachedResults.forEach(r => {
      const dateStr = r.submittedAt?.toDate
        ? r.submittedAt.toDate().toLocaleString()
        : "N/A";
      const passed = r.passed ?? (r.score >= 200);

      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td><strong>${escapeHtml(r.candidateName)}</strong></td>
        <td>${escapeHtml(r.paperTitle)}</td>
        <td><strong>${r.score}</strong> / ${r.maxScore || 250}</td>
        <td>
          <span class="status-pill-sm ${passed ? "pub" : "fail"}">
            ${passed ? "PASS" : "FAIL"}
          </span>
        </td>
        <td>${dateStr}</td>
      `;
      tbody.appendChild(tr);
    });
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="5" style="color:#dc2626;">Error: ${err.message}</td></tr>`;
  }
}

document.getElementById("btn-refresh-results").addEventListener("click", loadStudentResults);

// Export Results to CSV (Excel Compatible)
document.getElementById("btn-export-csv").addEventListener("click", () => {
  if (cachedResults.length === 0) {
    alert("No results available to export.");
    return;
  }

  const headers = ["Student Name", "Paper Title", "Score", "Max Score", "Status", "Submitted At"];
  const rows = cachedResults.map(r => {
    const dateStr = r.submittedAt?.toDate ? r.submittedAt.toDate().toISOString() : "";
    const statusStr = (r.passed ?? (r.score >= 200)) ? "PASS" : "FAIL";
    return [
      `"${String(r.candidateName || "").replace(/"/g, '""')}"`,
      `"${String(r.paperTitle || "").replace(/"/g, '""')}"`,
      r.score ?? 0,
      r.maxScore ?? 250,
      statusStr,
      `"${dateStr}"`
    ].join(",");
  });

  const csvContent = "\uFEFF" + [headers.join(","), ...rows].join("\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);

  const link = document.createElement("a");
  link.href = url;
  link.download = `JFT_Exam_Results_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
});

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}