// Firebase App & Services (Modular SDK v10.12.0 via CDN)
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";

// ඔබගේ Firebase Console -> Project Settings වෙතින් ලබාගත් firebaseConfig මෙතැනට Paste කරන්න:
const firebaseConfig = {
  apiKey: "AIzaSyDODrP0JXzPK6tG6bCJQuEGDDuFYJxvERA",
  authDomain: "jft-online-exam.firebaseapp.com",
  projectId: "jft-online-exam",
  storageBucket: "jft-online-exam.firebasestorage.app",
  messagingSenderId: "723645602992",
  appId: "1:723645602992:web:e35f506bdd228c95dbaf75"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);
export const auth = getAuth(app);