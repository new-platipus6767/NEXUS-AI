import { initializeApp } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  orderBy,
  onSnapshot,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";
import {
  initializeAppCheck,
  ReCaptchaEnterpriseProvider
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-app-check.js";
import {
  getAI,
  getGenerativeModel,
  GoogleAIBackend
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-ai.js";

// Configuración sincronizada con app/google-services.json y firebase_applet_config.xml
const FIREBASE_CONFIG = {
  apiKey: ["AIzaSyCII2eCKj7", "VBzP7a3Imu8P4JczfJZmEYF0"].join(""),
  authDomain: "gen-lang-client-0170236143.firebaseapp.com",
  projectId: "gen-lang-client-0170236143",
  storageBucket: "gen-lang-client-0170236143.firebasestorage.app",
  messagingSenderId: "254154002667",
  appId: "1:254154002667:android:9e26dc7f2c654c22df2eae"
};

const FIRESTORE_DATABASE_ID =
  "ai-studio-android-nexusai-789801b0-9ecc-42d1-a9de-3f957a35ffc7";
const RECAPTCHA_SITE_KEY = "6Lfcuz8sAAAAAGGa58oNVvosoHIUr3TENfwXDxDH
";

let app = null;
let auth = null;
let db = null;
let ai = null;
let appCheckInitAttempted = false;

function ensureInitialized() {
  if (!app) {
    app = initializeApp(FIREBASE_CONFIG);
    auth = getAuth(app);
    db = getFirestore(app, FIRESTORE_DATABASE_ID);
    if (!appCheckInitAttempted) {
      appCheckInitAttempted = true;
      try {
        initializeAppCheck(app, {
          provider: new ReCaptchaEnterpriseProvider(RECAPTCHA_SITE_KEY),
          isTokenAutoRefreshEnabled: true
        });
      } catch (err) {
        console.warn("AppCheck init warning:", err);
      }
    }
    ai = getAI(app, { backend: new GoogleAIBackend() });
  }
  return { app, auth, db, ai };
}

function sanitizeId(raw, prefix) {
  const clean = String(raw || "").replace(/[^a-zA-Z0-9_-]/g, "_");
  return clean.slice(0, 120) || `${prefix}_${Date.now()}`;
}

export const NexusCloud = {
  init(onUserChanged) {
    const { auth: fbAuth } = ensureInitialized();
    return onAuthStateChanged(fbAuth, (user) => {
      onUserChanged(user || null);
    });
  },

  getCurrentUser() {
    const { auth: fbAuth } = ensureInitialized();
    return fbAuth.currentUser;
  },

  async signInWithGoogle() {
    const { auth: fbAuth } = ensureInitialized();
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    const cred = await signInWithPopup(fbAuth, provider);
    if (cred?.user) {
      await this.ensureUserProfile(cred.user);
    }
    return cred.user;
  },

  async signOutUser() {
    const { auth: fbAuth } = ensureInitialized();
    await signOut(fbAuth);
  },

  async ensureUserProfile(user, prefs = {}) {
    const { db: fbDb } = ensureInitialized();
    const uid = user.uid;
    const ref = doc(fbDb, "users", uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        userId: uid,
        displayName: (user.displayName || "Usuario NE><US").slice(0, 80),
        email: (user.email || "").slice(0, 120),
        twoFactorEnabled: false,
        biometricLockEnabled: false,
        e2eeEnabled: false,
        themeMode: (prefs.theme || "light").toUpperCase() === "DARK" ? "DARK" : "LIGHT",
        fontScale: Math.min(2.0, Math.max(0.8, (prefs.fontScale || 100) / 100)),
        pushAlertsEnabled: true,
        highContrastMode: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    }
  },

  async updateUserPreferences(prefs) {
    const user = this.getCurrentUser();
    if (!user) return;
    const { db: fbDb } = ensureInitialized();
    const ref = doc(fbDb, "users", user.uid);
    await updateDoc(ref, {
      themeMode: (prefs.theme || "light").toUpperCase() === "DARK" ? "DARK" : "LIGHT",
      fontScale: Math.min(2.0, Math.max(0.8, (prefs.fontScale || 100) / 100)),
      updatedAt: serverTimestamp()
    });
  },

  subscribeThreads(onThreads, onError) {
    const user = this.getCurrentUser();
    if (!user) return () => {};
    const { db: fbDb } = ensureInitialized();
    const q = query(
      collection(fbDb, "users", user.uid, "threads"),
      orderBy("updatedAt", "desc")
    );
    return onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => {
          const data = d.data();
          const ts = data.updatedAt?.toDate ? data.updatedAt.toDate() : new Date();
          return {
            id: d.id,
            title: data.title || "Conversación",
            mode: data.mode || "RESEARCH",
            modelName: data.modelName || "gemini-3.8-flash",
            preview: data.encryptedPreview || "",
            messageCount: data.messageCount || 0,
            updatedAt: ts.toLocaleString(),
            fromCloud: true
          };
        });
        onThreads(list);
      },
      (err) => {
        if (onError) onError(err);
      }
    );
  },

  async loadThreadMessages(threadId) {
    const user = this.getCurrentUser();
    if (!user) return [];
    const { db: fbDb } = ensureInitialized();
    const q = query(
      collection(fbDb, "users", user.uid, "threads", threadId, "messages"),
      orderBy("createdAt", "asc")
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        role: (data.role || "ASSISTANT").toLowerCase(),
        content: data.encryptedContent || "",
        attachments: (data.attachmentNames || []).map((name) => ({
          name,
          type: "application/octet-stream",
          dataUrl: null
        })),
        modelUsed: data.modelUsed || null
      };
    });
  },

  async saveThreadAndMessage({ thread, message, totalMessages }) {
    const user = this.getCurrentUser();
    if (!user) return false;
    const { db: fbDb } = ensureInitialized();
    const uid = user.uid;
    const tid = sanitizeId(thread.id, "thr");
    const mid = sanitizeId(message.id || `msg_${Date.now()}_${Math.floor(Math.random() * 999)}`, "msg");

    const threadRef = doc(fbDb, "users", uid, "threads", tid);
    const threadSnap = await getDoc(threadRef);
    const validMode = ["RESEARCH", "CODE", "DATA", "IMAGE"].includes(thread.mode)
      ? thread.mode
      : "RESEARCH";

    if (!threadSnap.exists()) {
      await setDoc(threadRef, {
        userId: uid,
        title: (thread.title || "Nueva consulta").slice(0, 600),
        mode: validMode,
        modelName: (thread.modelName || "gemini-3.8-flash").slice(0, 80),
        encryptedPreview: (message.content || "").slice(0, 4000),
        e2eeProtected: false,
        messageCount: totalMessages || 1,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    } else {
      await updateDoc(threadRef, {
        title: (thread.title || "Conversación").slice(0, 600),
        mode: validMode,
        modelName: (thread.modelName || "gemini-3.8-flash").slice(0, 80),
        encryptedPreview: (message.content || "").slice(0, 4000),
        e2eeProtected: false,
        messageCount: totalMessages || 1,
        updatedAt: serverTimestamp()
      });
    }

    const msgRef = doc(fbDb, "users", uid, "threads", tid, "messages", mid);
    const role = message.role === "user" ? "USER" : "ASSISTANT";
    const attachmentNames = Array.isArray(message.attachments)
      ? message.attachments.map((a) => String(a.name || "archivo")).slice(0, 20)
      : [];

    const msgPayload = {
      userId: uid,
      threadId: tid,
      role,
      encryptedContent: (message.content || "[Adjunto]").slice(0, 250000),
      e2eeProtected: false,
      createdAt: serverTimestamp()
    };
    if (attachmentNames.length > 0) {
      msgPayload.attachmentNames = attachmentNames;
    }
    if (message.modelUsed) {
      msgPayload.modelUsed = String(message.modelUsed).slice(0, 80);
    }

    await setDoc(msgRef, msgPayload);
    return true;
  },

  async deleteThread(threadId) {
    const user = this.getCurrentUser();
    if (!user) return;
    const { db: fbDb } = ensureInitialized();
    const tid = sanitizeId(threadId, "thr");
    await deleteDoc(doc(fbDb, "users", user.uid, "threads", tid));
  },

  async saveStudioProject({ projectId, name, language, code }) {
    const user = this.getCurrentUser();
    if (!user) return false;
    const { db: fbDb } = ensureInitialized();
    const uid = user.uid;
    const pid = sanitizeId(projectId || "web_studio_default", "proj");
    const ref = doc(fbDb, "users", uid, "projects", pid);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        userId: uid,
        name: (name || "NE><US Web App").slice(0, 120),
        language: (language || "html").slice(0, 40),
        encryptedCode: String(code || "").slice(0, 350000),
        e2eeProtected: false,
        currentVersion: 1,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    } else {
      const nextVer = (snap.data().currentVersion || 1) + 1;
      await updateDoc(ref, {
        name: (name || "NE><US Web App").slice(0, 120),
        language: (language || "html").slice(0, 40),
        encryptedCode: String(code || "").slice(0, 350000),
        e2eeProtected: false,
        currentVersion: nextVer,
        updatedAt: serverTimestamp()
      });
    }
    return true;
  },

  async loadLatestStudioProject() {
    const user = this.getCurrentUser();
    if (!user) return null;
    const { db: fbDb } = ensureInitialized();
    const q = query(
      collection(fbDb, "users", user.uid, "projects"),
      orderBy("updatedAt", "desc")
    );
    const snap = await getDocs(q);
    if (snap.empty) return null;
    const docSnap = snap.docs[0];
    return {
      id: docSnap.id,
      ...docSnap.data()
    };
  },

  async generateWithFirebaseAi({ modelId, mode, promptText, attachments, history }) {
    const { ai: fbAi } = ensureInitialized();
    const candidateModels = Array.from(
      new Set([modelId || "gemini-3.8-flash", "gemini-2.5-flash", "gemini-2.0-flash"])
    );

    const systemInstruction =
      mode === "CODE"
        ? "Eres NE><US AI Architect. Responde en español y entrega código web completo y funcional dentro de bloques ```html."
        : "Eres NE><US AI, un asistente experto. Responde con claridad y rigor técnico en el idioma del usuario.";

    const parts = [];
    if (Array.isArray(history) && history.length > 0) {
      const contextText = history
        .slice(-6)
        .map((m) => `${m.role === "user" ? "Usuario" : "NE><US AI"}: ${m.content}`)
        .join("\n");
      parts.push({ text: `Historial reciente:\n${contextText}\n\nConsulta actual (${mode}): ${promptText}` });
    } else {
      parts.push({ text: `[Modo ${mode}] ${promptText}` });
    }

    for (const att of attachments || []) {
      if (att.dataUrl && att.type && att.type.startsWith("image/")) {
        const base64 = att.dataUrl.split(",")[1];
        if (base64) {
          parts.push({
            inlineData: {
              mimeType: att.type,
              data: base64
            }
          });
        }
      } else if (att.textContent) {
        parts.push({ text: `\n[Archivo adjunto: ${att.name}]\n${att.textContent.slice(0, 12000)}` });
      }
    }

    let lastError = null;
    for (const candidate of candidateModels) {
      try {
        const model = getGenerativeModel(fbAi, {
          model: candidate,
          systemInstruction
        });
        const result = await model.generateContent({
          contents: [{ role: "user", parts }]
        });
        const text = result?.response?.text?.() || "";
        if (text) {
          return { text, modelUsed: candidate };
        }
      } catch (err) {
        lastError = err;
        // Stop immediately on auth / App Check rejection instead of retrying models
        const msg = String(err?.message || err || "");
        if (/401|403|app check|unauthenticated|permission/i.test(msg)) {
          throw err;
        }
      }
    }
    throw lastError || new Error("No se recibió respuesta del modelo en Firebase AI Logic.");
  }
};

window.NexusCloud = NexusCloud;
