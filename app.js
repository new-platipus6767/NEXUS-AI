import { NexusCloud } from "./firebase-cloud.js?v=9";

const STORAGE_KEY = "nexus_ai_web_state_v2";
const GEMINI_KEY_STORAGE = "nexus_gemini_api_key";
const GEMINI_KEY2_STORAGE = "nexus_gemini_api_key_secondary";
const DEFAULT_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

const DEFAULT_STUDIO_HTML = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <style>
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      font-family: system-ui, sans-serif;
      background: linear-gradient(135deg, #eff6ff, #dbeafe);
      color: #0f172a;
    }
    .card {
      padding: 28px;
      border-radius: 24px;
      background: rgba(255,255,255,0.78);
      backdrop-filter: blur(18px);
      border: 1px solid rgba(255,255,255,0.9);
      box-shadow: 0 18px 40px rgba(37,99,235,0.18);
      text-align: center;
    }
    button {
      margin-top: 12px;
      padding: 10px 18px;
      border-radius: 999px;
      border: none;
      background: #2563eb;
      color: white;
      font-weight: 600;
      cursor: pointer;
    }
  </style>
</head>
<body>
  <div class="card">
    <h2>NE&gt;&lt;US Web Studio</h2>
    <p>Edita el código HTML/CSS/JS y observa el resultado en vivo.</p>
    <button onclick="document.querySelector('p').textContent='¡Liquid Glass funcionando en vivo!'">
      Probar interactividad
    </button>
  </div>
</body>
</html>`;

const state = loadState();
let pendingAttachments = [];
let recognition = null;
let isListening = false;
let cloudUser = null;
let unsubscribeCloudThreads = null;
let nodeServerInfo = { available: false, serverAiReady: false, baseUrl: "" };

let activeChatAbortController = null;

function stripThinkingMessages(threads) {
  if (!Array.isArray(threads)) return [];
  return threads.map((t) => ({
    ...t,
    messages: Array.isArray(t.messages)
      ? t.messages.filter((m) => m && !String(m.id || "").startsWith("msg_thinking_"))
      : []
  }));
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.threads)) {
        parsed.threads = stripThinkingMessages(parsed.threads);
      }
      return parsed;
    }
  } catch (_) {}
  return {
    authenticated: false,
    devMode: false,
    userLabel: "Usuario",
    theme: "light",
    accent: "blue",
    fontScale: 100,
    mode: "RESEARCH",
    webSearch: false,
    deepResearch: false,
    serverUrl: "",
    studioCode: DEFAULT_STUDIO_HTML,
    threads: [],
    activeThreadId: null
  };
}

function saveStateLocal() {
  try {
    const serializable = {
      ...state,
      threads: stripThinkingMessages(state.threads)
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(serializable));
  } catch (_) {}
}

function getStoredGeminiApiKey() {
  try {
    return (localStorage.getItem(GEMINI_KEY_STORAGE) || "").trim();
  } catch (_) {
    return "";
  }
}

function setStoredGeminiApiKey(key) {
  try {
    const clean = (key || "").trim();
    if (clean) {
      localStorage.setItem(GEMINI_KEY_STORAGE, clean);
    } else {
      localStorage.removeItem(GEMINI_KEY_STORAGE);
    }
  } catch (_) {}
}

function getStoredSecondaryApiKey() {
  try {
    return (localStorage.getItem(GEMINI_KEY2_STORAGE) || "").trim();
  } catch (_) {
    return "";
  }
}

function setStoredSecondaryApiKey(key) {
  try {
    const clean = (key || "").trim();
    if (clean) {
      localStorage.setItem(GEMINI_KEY2_STORAGE, clean);
    } else {
      localStorage.removeItem(GEMINI_KEY2_STORAGE);
    }
  } catch (_) {}
}

function getGeminiApiBaseUrl() {
  const custom = (state.geminiEndpoint || "").trim().replace(/\/+$/, "");
  if (custom && /^https?:\/\//i.test(custom)) return custom;
  return DEFAULT_GEMINI_BASE_URL;
}

function getConfiguredApiKeys({ forImage = false } = {}) {
  const k1 = getStoredGeminiApiKey();
  const k2 = getStoredSecondaryApiKey();
  const priority = state.keyPriority || "primary_first";
  let ordered;
  if (priority === "secondary_first") {
    ordered = [k2, k1];
  } else if (priority === "secondary_for_images" && forImage) {
    ordered = [k2, k1];
  } else {
    ordered = [k1, k2];
  }
  return ordered.filter((k, idx, arr) => Boolean(k) && arr.indexOf(k) === idx);
}

function hasAnyGeminiApiKey() {
  return getConfiguredApiKeys().length > 0;
}

// DOM refs
const authGate = document.getElementById("auth-gate");
const authErrorBanner = document.getElementById("auth-error-banner");
const appShell = document.getElementById("app-shell");
const devBadge = document.getElementById("dev-badge");
const syncBadge = document.getElementById("sync-badge");
const sessionUserLabel = document.getElementById("session-user-label");
const googleAccountLabel = document.getElementById("google-account-label");
const cloudStatusDetail = document.getElementById("cloud-status-detail");
const librarySyncSubtitle = document.getElementById("library-sync-subtitle");
const messagesList = document.getElementById("messages-list");
const emptyChatState = document.getElementById("empty-chat-state");
const starterCards = document.getElementById("starter-cards");
const emptyGreeting = document.getElementById("empty-greeting");
const promptInput = document.getElementById("prompt-input");
const attachmentsStrip = document.getElementById("attachments-strip");
const dragOverlay = document.getElementById("drag-overlay");
const codeEditorTextarea = document.getElementById("code-editor-textarea");
const livePreviewFrame = document.getElementById("live-preview-frame");
const libraryList = document.getElementById("library-threads-list");
const toolsModal = document.getElementById("tools-modal");
const serverUrlInput = document.getElementById("server-url-input");
const apiKeyNotice = document.getElementById("api-key-notice");
const geminiApiKeyInput = document.getElementById("gemini-api-key-input");
const geminiKeyStatus = document.getElementById("gemini-key-status");
const btnClearGeminiKey = document.getElementById("btn-clear-gemini-key");
const geminiApiKey2Input = document.getElementById("gemini-api-key2-input");
const geminiKey2Status = document.getElementById("gemini-key2-status");
const btnClearGeminiKey2 = document.getElementById("btn-clear-gemini-key2");
const geminiKeyPrioritySelect = document.getElementById("gemini-key-priority");
const geminiEndpointInput = document.getElementById("gemini-endpoint-input");

const STARTERS_BY_MODE = {
  RESEARCH: [
    "Investiga y compara las últimas novedades de Android 16 y WebAssembly",
    "Redacta una especificación técnica clara para una app multiplataforma",
    "Resume las mejores prácticas para interfaces Liquid Glass"
  ],
  DATA: [
    "Analiza estos ingresos: Q1 120k, Q2 145k, Q3 138k, Q4 192k y proyecta el siguiente año",
    "Detecta anomalías en estas latencias API: 12, 14, 15, 89, 13 ms"
  ],
  IMAGE: [
    "Describe un concepto visual estilo Liquid Glass azul claro minimalista",
    "Analiza los colores y composición de la imagen que acabo de soltar"
  ],
  CODE: [
    "Crea una landing page interactiva con barra Liquid Glass en HTML y CSS",
    "Genera un panel de métricas responsive con JavaScript puro"
  ]
};

function getServerBaseUrl() {
  const custom = (state.serverUrl || "").trim().replace(/\/+$/, "");
  if (custom) return custom;
  if (window.location.protocol.startsWith("http")) {
    return window.location.origin;
  }
  return "";
}

async function detectNodeServer() {
  const base = getServerBaseUrl();
  if (!base) {
    nodeServerInfo = { available: false, serverAiReady: false, baseUrl: "" };
    updateSyncStatusUi();
    return;
  }
  try {
    const res = await fetch(`${base}/api/health`, { method: "GET" });
    const ct = res.headers.get("content-type") || "";
    if (res.ok && ct.includes("application/json")) {
      const data = await res.json();
      if (data && data.ok) {
        nodeServerInfo = {
          available: true,
          serverAiReady: Boolean(data.serverAiReady),
          baseUrl: base
        };
        await pullStateFromNodeServer();
        updateSyncStatusUi();
        return;
      }
    }
  } catch (_) {}
  nodeServerInfo = { available: false, serverAiReady: false, baseUrl: "" };
  updateSyncStatusUi();
}

async function pullStateFromNodeServer() {
  if (!nodeServerInfo.available) return;
  try {
    const res = await fetch(`${nodeServerInfo.baseUrl}/api/state`);
    if (!res.ok) return;
    const db = await res.json();
    if (Array.isArray(db.threads) && db.threads.length > 0 && !cloudUser) {
      state.threads = db.threads;
      if (!state.activeThreadId) state.activeThreadId = db.threads[0].id;
      saveStateLocal();
      renderMessages();
      renderLibrary();
    }
    if (typeof db.studioCode === "string" && db.studioCode.trim()) {
      state.studioCode = db.studioCode;
      codeEditorTextarea.value = db.studioCode;
      saveStateLocal();
    }
  } catch (_) {}
}

async function pushThreadToNodeServer(thread) {
  if (!nodeServerInfo.available) return;
  try {
    await fetch(`${nodeServerInfo.baseUrl}/api/threads`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ thread, studioCode: state.studioCode })
    });
  } catch (_) {}
}

function updateApiKeyUi() {
  const savedKey = getStoredGeminiApiKey();
  const savedKey2 = getStoredSecondaryApiKey();
  const hasKey = Boolean(savedKey);
  const hasKey2 = Boolean(savedKey2);
  const hasAny = hasKey || hasKey2;

  if (geminiApiKeyInput && geminiApiKeyInput.value !== savedKey) {
    geminiApiKeyInput.value = savedKey;
  }
  if (geminiApiKey2Input && geminiApiKey2Input.value !== savedKey2) {
    geminiApiKey2Input.value = savedKey2;
  }
  if (geminiKeyPrioritySelect) {
    geminiKeyPrioritySelect.value = state.keyPriority || "primary_first";
  }
  if (geminiEndpointInput && geminiEndpointInput.value !== (state.geminiEndpoint || "")) {
    geminiEndpointInput.value = state.geminiEndpoint || "";
  }

  if (apiKeyNotice) {
    apiKeyNotice.classList.toggle("hidden", hasAny || nodeServerInfo.serverAiReady);
  }
  if (geminiKeyStatus) {
    geminiKeyStatus.textContent = hasKey
      ? `API Key guardada (${savedKey.slice(0, 6)}••••)`
      : "Sin API Key principal configurada";
    geminiKeyStatus.className = `key-status-pill ${hasKey ? "ready" : "missing"}`;
  }
  if (btnClearGeminiKey) {
    btnClearGeminiKey.classList.toggle("hidden", !hasKey);
  }
  if (geminiKey2Status) {
    geminiKey2Status.textContent = hasKey2
      ? `2ª API Key guardada (${savedKey2.slice(0, 6)}••••)`
      : "Sin 2ª API Key configurada";
    geminiKey2Status.className = `key-status-pill ${hasKey2 ? "ready" : "missing"}`;
  }
  if (btnClearGeminiKey2) {
    btnClearGeminiKey2.classList.toggle("hidden", !hasKey2);
  }
}

function updateSyncStatusUi() {
  updateApiKeyUi();
  const hasKey = hasAnyGeminiApiKey();
  if (cloudUser) {
    syncBadge.textContent = hasKey ? "☁️ Cloud + Gemini" : "☁️ Cloud (Falta Key)";
    syncBadge.className = "status-badge online";
    googleAccountLabel.textContent = `Google: ${cloudUser.email || cloudUser.displayName}`;
    cloudStatusDetail.textContent =
      "Conectado a Cloud Firestore para sincronizar tus chats y proyectos. El chat usa tus API Keys de Gemini directas.";
    librarySyncSubtitle.textContent = "Sincronizado en tiempo real con Firebase Cloud Firestore.";
    document.getElementById("btn-connect-google").textContent = "Conectado ✓";
  } else if (nodeServerInfo.available) {
    syncBadge.textContent = "🖥️ Servidor Node";
    syncBadge.className = "status-badge online";
    googleAccountLabel.textContent = "Sin cuenta Google (usando servidor Node)";
    cloudStatusDetail.textContent = `Conectado al servidor backend (${nodeServerInfo.baseUrl}).`;
    librarySyncSubtitle.textContent = "Guardado en el servidor backend.";
    document.getElementById("btn-connect-google").textContent = "Conectar con Google";
  } else {
    syncBadge.textContent = hasKey ? "✦ Gemini Directo" : "⚠️ Falta API Key";
    syncBadge.className = "status-badge online";
    googleAccountLabel.textContent = "Modo local (opcional: conecta Google para sincronizar)";
    cloudStatusDetail.textContent =
      "Tus chats se guardan en localStorage. Opcionalmente conecta Google para sincronizar en Cloud Firestore.";
    librarySyncSubtitle.textContent = "Guardado localmente en tu navegador.";
    document.getElementById("btn-connect-google").textContent = "Conectar con Google";
  }
}

function applyTheme() {
  document.documentElement.setAttribute("data-theme", state.theme || "light");
  document.documentElement.setAttribute("data-accent", state.accent || "blue");
  document.documentElement.style.setProperty("--font-scale", ((state.fontScale || 100) / 100).toString());

  document.querySelectorAll("[data-theme-set]").forEach((b) => {
    b.classList.toggle("active", b.dataset.themeSet === state.theme);
  });
  document.querySelectorAll("[data-accent-set]").forEach((b) => {
    b.classList.toggle("active", b.dataset.accentSet === state.accent);
  });
  const range = document.getElementById("font-scale-range");
  const val = document.getElementById("font-scale-val");
  if (range) range.value = state.fontScale || 100;
  if (val) val.textContent = `${state.fontScale || 100}%`;
}

function syncAuthView() {
  if (state.authenticated || cloudUser) {
    authGate.classList.add("hidden");
    appShell.classList.remove("hidden");
    devBadge.classList.toggle("hidden", !state.devMode || Boolean(cloudUser));
    sessionUserLabel.textContent = cloudUser
      ? `Sesión: ${cloudUser.email || cloudUser.displayName}`
      : "Sesión: Modo Developer";
  } else {
    authGate.classList.remove("hidden");
    appShell.classList.add("hidden");
  }
  updateSyncStatusUi();
}

function getActiveThread() {
  if (!state.activeThreadId) return null;
  return state.threads.find((t) => t.id === state.activeThreadId) || null;
}

function ensureThread(firstPrompt) {
  let thread = getActiveThread();
  if (!thread) {
    thread = {
      id: `thr_${Date.now()}`,
      title: (firstPrompt || "Nueva conversación").slice(0, 60),
      mode: state.mode || "RESEARCH",
      modelName: document.getElementById("model-select")?.value || "gemini-3.5-flash-lite",
      updatedAt: new Date().toLocaleString(),
      messages: []
    };
    state.threads.unshift(thread);
    state.activeThreadId = thread.id;
  }
  return thread;
}

function renderStarters() {
  const greetings = {
    RESEARCH: "¡Hola! Qué bueno verte por aquí",
    DATA: "Vamos a explorar tus datos",
    IMAGE: "¿Qué creamos juntos hoy?",
    CODE: "¿Qué programamos juntos hoy?"
  };
  emptyGreeting.textContent = greetings[state.mode] || greetings.RESEARCH;
  const list = STARTERS_BY_MODE[state.mode] || STARTERS_BY_MODE.RESEARCH;
  starterCards.innerHTML = "";
  list.forEach((text) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "starter-btn";
    btn.textContent = text;
    btn.addEventListener("click", () => {
      promptInput.value = text;
      sendCurrentPrompt();
    });
    starterCards.appendChild(btn);
  });
}

function renderAttachments() {
  if (pendingAttachments.length === 0) {
    attachmentsStrip.classList.add("hidden");
    attachmentsStrip.innerHTML = "";
    return;
  }
  attachmentsStrip.classList.remove("hidden");
  attachmentsStrip.innerHTML = "";
  pendingAttachments.forEach((att, idx) => {
    const chip = document.createElement("div");
    chip.className = "attach-chip";
    if (att.dataUrl && att.type.startsWith("image/")) {
      const img = document.createElement("img");
      img.src = att.dataUrl;
      img.alt = att.name;
      chip.appendChild(img);
    }
    const nameSpan = document.createElement("span");
    nameSpan.textContent = att.name;
    chip.appendChild(nameSpan);

    const rm = document.createElement("button");
    rm.type = "button";
    rm.className = "icon-btn-sm";
    rm.style.width = "22px";
    rm.style.height = "22px";
    rm.textContent = "✕";
    rm.addEventListener("click", () => {
      pendingAttachments.splice(idx, 1);
      renderAttachments();
    });
    chip.appendChild(rm);
    attachmentsStrip.appendChild(chip);
  });
}

function renderMessages() {
  const thread = getActiveThread();
  if (!thread || !Array.isArray(thread.messages) || thread.messages.length === 0) {
    emptyChatState.classList.remove("hidden");
    messagesList.classList.add("hidden");
    messagesList.innerHTML = "";
    renderStarters();
    return;
  }
  emptyChatState.classList.add("hidden");
  messagesList.classList.remove("hidden");
  messagesList.innerHTML = "";

  thread.messages.forEach((msg) => {
    const row = document.createElement("div");
    row.className = `msg-row ${msg.role === "user" ? "user" : "assistant"}`;

    if (msg.role !== "user") {
      const av = document.createElement("div");
      av.className = "msg-avatar";
      av.textContent = "><";
      row.appendChild(av);
    }

    const bubble = document.createElement("div");
    bubble.className = "msg-bubble";

    if (msg.attachments && msg.attachments.length > 0) {
      const attWrap = document.createElement("div");
      attWrap.className = "msg-attachments";
      msg.attachments.forEach((att) => {
        if (att.dataUrl && att.type && att.type.startsWith("image/")) {
          const img = document.createElement("img");
          img.src = att.dataUrl;
          img.alt = att.name;
          img.className = "msg-thumb";
          attWrap.appendChild(img);
        } else {
          const pill = document.createElement("span");
          pill.className = "msg-file-pill";
          pill.textContent = `📎 ${att.name}`;
          attWrap.appendChild(pill);
        }
      });
      bubble.appendChild(attWrap);
    }

    if (Array.isArray(msg.generatedImages) && msg.generatedImages.length > 0) {
      msg.generatedImages.forEach((imgItem, idx) => {
        if (!imgItem?.dataUrl) return;
        const mediaCard = document.createElement("div");
        mediaCard.className = "generated-media-card";
        const img = document.createElement("img");
        img.src = imgItem.dataUrl;
        img.alt = `Imagen generada ${idx + 1}`;
        mediaCard.appendChild(img);

        const footer = document.createElement("div");
        footer.className = "generated-media-footer";
        footer.innerHTML = `<span>${escapeHtml(msg.modelUsed || "Gemini Image")}</span>`;
        const dlBtn = document.createElement("button");
        dlBtn.type = "button";
        dlBtn.className = "btn-primary-sm";
        dlBtn.textContent = "⬇ Descargar";
        dlBtn.addEventListener("click", () => {
          const a = document.createElement("a");
          a.href = imgItem.dataUrl;
          a.download = `nexus_imagen_${Date.now()}.png`;
          document.body.appendChild(a);
          a.click();
          a.remove();
        });
        footer.appendChild(dlBtn);
        mediaCard.appendChild(footer);
        bubble.appendChild(mediaCard);
      });
    }

    const codeRegex = /```(\w+)?\n([\s\S]*?)```/g;
    let lastIdx = 0;
    let match;
    const content = msg.content || "";
    while ((match = codeRegex.exec(content)) !== null) {
      if (match.index > lastIdx) {
        bubble.appendChild(document.createTextNode(content.slice(lastIdx, match.index)));
      }
      const lang = (match[1] || "html").toLowerCase();
      const code = match[2];

      if (lang === "svg" && code.includes("<svg")) {
        const mediaCard = document.createElement("div");
        mediaCard.className = "generated-media-card";
        const stage = document.createElement("div");
        stage.className = "generated-svg-stage";
        try {
          const doc = new DOMParser().parseFromString(code, "image/svg+xml");
          const svgEl = doc.querySelector("svg");
          if (svgEl && !doc.querySelector("parsererror")) {
            svgEl.querySelectorAll("script, foreignObject").forEach((n) => n.remove());
            svgEl.querySelectorAll("*").forEach((el) => {
              [...el.attributes].forEach((attr) => {
                if (attr.name.toLowerCase().startsWith("on")) {
                  el.removeAttribute(attr.name);
                }
              });
            });
            stage.appendChild(document.importNode(svgEl, true));
          }
        } catch (_) {}

        if (stage.children.length > 0) {
          mediaCard.appendChild(stage);
          const footer = document.createElement("div");
          footer.className = "generated-media-footer";
          footer.innerHTML = "<span>Imagen lista (PNG / JPG / SVG)</span>";
          const btnGroup = document.createElement("div");
          btnGroup.style.display = "flex";
          btnGroup.style.gap = "6px";
          btnGroup.style.flexWrap = "wrap";

          const dlPngBtn = document.createElement("button");
          dlPngBtn.type = "button";
          dlPngBtn.className = "btn-primary-sm";
          dlPngBtn.textContent = "⬇ PNG";
          dlPngBtn.addEventListener("click", () => downloadSvgAsRaster(code, "image/png", "png"));

          const dlJpgBtn = document.createElement("button");
          dlJpgBtn.type = "button";
          dlJpgBtn.className = "btn-primary-sm";
          dlJpgBtn.textContent = "⬇ JPG";
          dlJpgBtn.addEventListener("click", () => downloadSvgAsRaster(code, "image/jpeg", "jpg"));

          const dlSvgBtn = document.createElement("button");
          dlSvgBtn.type = "button";
          dlSvgBtn.className = "btn-secondary";
          dlSvgBtn.style.padding = "4px 10px";
          dlSvgBtn.style.fontSize = "0.78rem";
          dlSvgBtn.textContent = "⬇ SVG";
          dlSvgBtn.addEventListener("click", () => {
            downloadFile(`nexus_imagen_${Date.now()}.svg`, code, "image/svg+xml");
          });

          btnGroup.appendChild(dlPngBtn);
          btnGroup.appendChild(dlJpgBtn);
          btnGroup.appendChild(dlSvgBtn);
          footer.appendChild(btnGroup);
          mediaCard.appendChild(footer);
          bubble.appendChild(mediaCard);
        }
      }

      const card = document.createElement("div");
      card.className = "code-block-card";

      const header = document.createElement("div");
      header.className = "code-block-header";
      header.innerHTML = `<span>${escapeHtml(lang.toUpperCase())}</span>`;

      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "btn-primary-sm";
      openBtn.textContent = "Abrir en Studio";
      openBtn.addEventListener("click", () => {
        state.studioCode = lang === "svg"
          ? `<!DOCTYPE html><html lang="es"><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#f8fafc;">${code}</body></html>`
          : code;
        codeEditorTextarea.value = state.studioCode;
        saveStateLocal();
        switchTab("view-studio");
        updateStudioPreview();
      });
      header.appendChild(openBtn);

      const pre = document.createElement("pre");
      pre.textContent = code;
      card.appendChild(header);
      card.appendChild(pre);
      bubble.appendChild(card);
      lastIdx = match.index + match[0].length;
    }
    if (lastIdx < content.length) {
      bubble.appendChild(document.createTextNode(content.slice(lastIdx)));
    }

    if (msg.needsApiKey) {
      const btnWrap = document.createElement("div");
      btnWrap.style.marginTop = "10px";
      const goBtn = document.createElement("button");
      goBtn.type = "button";
      goBtn.className = "btn-primary-sm";
      goBtn.textContent = "🔑 Pegar API Key en Ajustes";
      goBtn.addEventListener("click", openSettingsForApiKey);
      btnWrap.appendChild(goBtn);
      bubble.appendChild(btnWrap);
    }

    if (String(msg.id || "").startsWith("msg_thinking_")) {
      const cancelWrap = document.createElement("div");
      cancelWrap.style.marginTop = "8px";
      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "btn-secondary";
      cancelBtn.style.padding = "4px 10px";
      cancelBtn.style.fontSize = "0.78rem";
      cancelBtn.textContent = "✕ Cancelar";
      cancelBtn.addEventListener("click", () => {
        if (activeChatAbortController) {
          activeChatAbortController.abort("USER_CANCELLED");
        } else {
          replaceThinkingMessage(thread.id, msg.id, null);
        }
      });
      cancelWrap.appendChild(cancelBtn);
      bubble.appendChild(cancelWrap);
    }

    row.appendChild(bubble);
    messagesList.appendChild(row);
  });

  const scrollBox = document.getElementById("chat-drop-zone");
  scrollBox.scrollTop = scrollBox.scrollHeight;
}

function renderLibrary() {
  libraryList.innerHTML = "";
  if (state.threads.length === 0) {
    const empty = document.createElement("div");
    empty.className = "thread-card";
    empty.innerHTML =
      "<strong>Sin conversaciones guardadas</strong><p class='muted-text'>Empieza un chat y se guardará automáticamente.</p>";
    libraryList.appendChild(empty);
    return;
  }
  state.threads.forEach((thr) => {
    const card = document.createElement("div");
    card.className = "thread-card";
    const count = thr.messages?.length ?? thr.messageCount ?? 0;
    const cloudTag = thr.fromCloud ? " · ☁️ Cloud" : nodeServerInfo.available ? " · 🖥️ Servidor" : "";
    card.innerHTML = `<strong>${escapeHtml(thr.title)}</strong><p class="muted-text">${count} mensajes · ${escapeHtml(
      thr.updatedAt || ""
    )}${cloudTag}</p>`;
    card.addEventListener("click", async () => {
      state.activeThreadId = thr.id;
      if (cloudUser && (!thr.messages || thr.messages.length === 0)) {
        try {
          thr.messages = await NexusCloud.loadThreadMessages(thr.id);
        } catch (err) {
          console.warn("Error loading cloud messages:", err);
        }
      }
      saveStateLocal();
      renderMessages();
      switchTab("view-chat");
    });
    libraryList.appendChild(card);
  });
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );
}

const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const FALLBACK_GEMINI_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3-flash",
  "gemini-3.8-flash",
  "gemini-3-flash-preview",
  "gemini-2.5-flash-lite",
  "gemini-2.5-flash",
  "gemini-2.0-flash"
];
const FALLBACK_IMAGE_MODELS = [
  "gemini-2.5-flash-image",
  "gemini-2.0-flash-exp-image-generation",
  "gemini-3.1-flash-image-preview",
  "gemini-nano-banana-2.1"
];

let cachedAvailableModels = [];
let cachedImageModels = [];
const rasterQuotaZeroKeys = new Set();

function isImageOnlyModelId(id) {
  return /nano-banana|image|imagen/i.test(id || "");
}

function downloadSvgAsRaster(svgCode, mimeType = "image/png", ext = "png") {
  try {
    const doc = new DOMParser().parseFromString(svgCode, "image/svg+xml");
    const svgEl = doc.querySelector("svg");
    if (!svgEl) return;
    svgEl.querySelectorAll("script, foreignObject").forEach((n) => n.remove());
    if (!svgEl.getAttribute("xmlns")) svgEl.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    const vb = (svgEl.getAttribute("viewBox") || "").trim().split(/\s+/).map(Number);
    const width = vb.length === 4 && vb[2] > 0 ? Math.max(1200, vb[2] * 2) : 1200;
    const height = vb.length === 4 && vb[3] > 0 ? Math.round((width * vb[3]) / vb[2]) : 800;
    svgEl.setAttribute("width", String(width));
    svgEl.setAttribute("height", String(height));

    const serialized = new XMLSerializer().serializeToString(svgEl);
    const svgBlob = new Blob([serialized], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      URL.revokeObjectURL(url);
      const dataUrl = canvas.toDataURL(mimeType, 0.94);
      const a = document.createElement("a");
      a.href = dataUrl;
      a.download = `nexus_imagen_${Date.now()}.${ext}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      downloadFile(`nexus_imagen_${Date.now()}.svg`, svgCode, "image/svg+xml");
    };
    img.src = url;
  } catch (_) {
    downloadFile(`nexus_imagen_${Date.now()}.svg`, svgCode, "image/svg+xml");
  }
}

function formatModelDisplayName(modelId, rawDisplayName) {
  if (rawDisplayName && /^Gemini\s+/i.test(rawDisplayName)) {
    return rawDisplayName;
  }
  return modelId
    .replace(/^models\//, "")
    .split("-")
    .map((part) => (part.toLowerCase() === "lite" ? "Lite" : part.charAt(0).toUpperCase() + part.slice(1)))
    .join(" ");
}

function populateModelSelect(modelsList) {
  const select = document.getElementById("model-select");
  if (!select || !Array.isArray(modelsList) || modelsList.length === 0) return;

  const previous = state.selectedModel || select.value || DEFAULT_GEMINI_MODEL;
  select.innerHTML = "";
  modelsList.forEach((m) => {
    const opt = document.createElement("option");
    opt.value = m.id;
    opt.textContent = m.label || formatModelDisplayName(m.id);
    select.appendChild(opt);
  });

  if (modelsList.some((m) => m.id === previous)) {
    select.value = previous;
  } else {
    select.value = modelsList[0].id;
    state.selectedModel = modelsList[0].id;
    saveStateLocal();
  }
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 18000, externalSignal = null) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort("TIMEOUT");
  }, timeoutMs);

  const onExternalAbort = () => controller.abort(externalSignal?.reason || "USER_CANCELLED");
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      controller.abort(externalSignal.reason || "USER_CANCELLED");
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (timedOut) {
      const timeoutErr = new Error(`Tiempo de espera agotado (${Math.round(timeoutMs / 1000)}s) al conectar con Gemini.`);
      timeoutErr.code = "TIMEOUT";
      throw timeoutErr;
    }
    if (externalSignal?.aborted) {
      const cancelErr = new Error("Solicitud cancelada.");
      cancelErr.code = "USER_CANCELLED";
      throw cancelErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }
}

async function fetchAvailableGeminiModels(apiKey) {
  if (!apiKey) return [];
  try {
    const base = getGeminiApiBaseUrl();
    const res = await fetchWithTimeout(
      `${base}/models?pageSize=100&key=${encodeURIComponent(apiKey)}`,
      {},
      8000
    );
    if (!res.ok) return [];
    const data = await res.json();
    const rawModels = Array.isArray(data?.models) ? data.models : [];

    const imgList = [];
    const chatList = [];

    rawModels.forEach((m) => {
      const methods = m?.supportedGenerationMethods || [];
      const id = (m?.name || "").replace(/^models\//, "");
      if (!methods.includes("generateContent") || !id.startsWith("gemini-")) return;
      if (/embedding|aqa|veo|tts|native-audio|live|robotics|computer-use|deep-research/i.test(id)) return;

      if (isImageOnlyModelId(id)) {
        imgList.push(id);
      } else {
        chatList.push({
          id,
          label: formatModelDisplayName(id, m.displayName)
        });
      }
    });

    if (imgList.length > 0) {
      cachedImageModels = imgList;
    }

    if (chatList.length > 0) {
      const preferredOrder = (id) => {
        const idx = FALLBACK_GEMINI_MODELS.indexOf(id);
        if (idx >= 0) return idx;
        if (id.startsWith("gemini-3.5")) return 10;
        if (id.startsWith("gemini-3.8")) return 11;
        if (id.startsWith("gemini-3")) return 12;
        if (id.startsWith("gemini-2.5")) return 20;
        return 30;
      };
      chatList.sort((a, b) => preferredOrder(a.id) - preferredOrder(b.id));
      cachedAvailableModels = chatList;
      populateModelSelect(chatList);
    }
    return chatList;
  } catch (_) {
    return [];
  }
}

function resolveOfficialGeminiModel(selectedId) {
  const clean = (selectedId || "").replace(/^models\//, "").trim();
  if (clean && /^gemini-[a-z0-9._-]+$/i.test(clean) && !isImageOnlyModelId(clean)) {
    return clean;
  }
  return DEFAULT_GEMINI_MODEL;
}

function extractSuggestedReplacementModel(errMsg, currentModel) {
  const matches = [...String(errMsg || "").matchAll(/models\/([a-z0-9._-]+)/gi)].map((m) => m[1]);
  return matches.find((id) => id && id !== currentModel && !isImageOnlyModelId(id)) || null;
}

function isRetryableModelError(status, errMsg) {
  const msg = String(errMsg || "").toLowerCase();
  return (
    status === 404 ||
    status === 429 ||
    status === 500 ||
    status === 503 ||
    status === 504 ||
    msg.includes("no longer available") ||
    msg.includes("not found") ||
    msg.includes("is not supported for generatecontent") ||
    msg.includes("deprecated") ||
    msg.includes("high demand") ||
    msg.includes("overloaded") ||
    msg.includes("unavailable") ||
    msg.includes("try again later") ||
    msg.includes("quota") ||
    msg.includes("limit: 0") ||
    msg.includes("resource_exhausted")
  );
}

function isImageGenerationIntent(mode, promptText, attachments) {
  if (Array.isArray(attachments) && attachments.some((a) => a.type?.startsWith("image/"))) {
    return /(genera|crea|dibuja|hazme|edita).{0,25}(imagen|foto|ilustraci[oó]n|dibujo|avatar|logo)/i.test(
      promptText || ""
    );
  }
  if (mode === "IMAGE") return true;
  return /^\s*(hazme|crea|genera|dibuja|pinta|dise[ñn]a)\s+(una?\s+)?(imagen|foto|dibujo|ilustraci[oó]n|icono|logo|p[oó]ster|wallpaper)/i.test(
    promptText || ""
  );
}

async function sendGeminiGenerateRequest({ apiKey, model, baseBody, signal }) {
  const base = getGeminiApiBaseUrl();
  const endpoint = `${base}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const bodyCopy = JSON.parse(JSON.stringify(baseBody));
  try {
    let res = await fetchWithTimeout(
      endpoint,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bodyCopy)
      },
      18000,
      signal
    );

    if (!res.ok && bodyCopy.tools) {
      delete bodyCopy.tools;
      res = await fetchWithTimeout(
        endpoint,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(bodyCopy)
        },
        18000,
        signal
      );
    }

    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    if (err?.code === "USER_CANCELLED") throw err;
    return {
      ok: false,
      status: 504,
      data: { error: { message: err?.message || "Tiempo de espera agotado" } }
    };
  }
}

async function tryGenerateRasterImage({ apiKeys, promptText, attachments, signal, onProgress }) {
  const imgParts = [{ text: promptText || "Crea una ilustración detallada y moderna." }];
  for (const att of attachments || []) {
    if (att.dataUrl && att.type && att.type.startsWith("image/")) {
      const base64 = att.dataUrl.split(",")[1];
      if (base64) {
        imgParts.push({ inline_data: { mime_type: att.type, data: base64 } });
      }
    }
  }

  const imageBody = {
    contents: [{ role: "user", parts: imgParts }],
    generationConfig: {
      responseModalities: ["TEXT", "IMAGE"]
    }
  };

  for (let kIdx = 0; kIdx < apiKeys.length; kIdx++) {
    const apiKey = apiKeys[kIdx];
    if (rasterQuotaZeroKeys.has(apiKey)) continue;

    if (cachedImageModels.length === 0) {
      await fetchAvailableGeminiModels(apiKey);
    }
    const imageCandidates =
      cachedImageModels.length > 0
        ? cachedImageModels
        : FALLBACK_IMAGE_MODELS.slice(0, 2);

    let keyHitZeroQuota = true;
    for (const model of imageCandidates.slice(0, 2)) {
      if (signal?.aborted) break;
      onProgress?.(
        `🎨 Generando imagen con ${model}${apiKeys.length > 1 ? ` (Key #${kIdx + 1})` : ""}...`
      );
      const attempt = await sendGeminiGenerateRequest({ apiKey, model, baseBody: imageBody, signal });
      if (attempt.ok) {
        keyHitZeroQuota = false;
        const parts = attempt.data?.candidates?.[0]?.content?.parts || [];
        const generatedImages = [];
        const textNotes = [];
        parts.forEach((p) => {
          const inline = p.inlineData || p.inline_data;
          if (inline?.data) {
            const mime = inline.mimeType || inline.mime_type || "image/png";
            generatedImages.push({
              mimeType: mime,
              dataUrl: `data:${mime};base64,${inline.data}`
            });
          } else if (p.text) {
            textNotes.push(p.text);
          }
        });
        if (generatedImages.length > 0) {
          return {
            text: textNotes.join("\n").trim() || `Imagen generada con ${model}:`,
            generatedImages,
            modelUsed: model
          };
        }
      } else {
        const msg = String(attempt.data?.error?.message || "").toLowerCase();
        if (!msg.includes("limit: 0") && !msg.includes("quota")) {
          keyHitZeroQuota = false;
        }
      }
    }
    if (keyHitZeroQuota) {
      rasterQuotaZeroKeys.add(apiKey);
    }
  }
  return null;
}

async function callOfficialGeminiRest({
  apiKeys,
  modelId,
  mode,
  promptText,
  attachments,
  history,
  signal,
  onProgress
}) {
  const wantsImage = isImageGenerationIntent(mode, promptText, attachments);

  if (wantsImage) {
    const imgKeys = getConfiguredApiKeys({ forImage: true });
    const rasterResult = await tryGenerateRasterImage({
      apiKeys: imgKeys.length ? imgKeys : apiKeys,
      promptText,
      attachments,
      signal,
      onProgress
    });
    if (rasterResult) {
      return rasterResult;
    }
  }

  const initialModel = resolveOfficialGeminiModel(modelId);

  const systemInstructionText = wantsImage
    ? "Eres NE><US AI Illustrator. La API gratuita no permite modelos raster directos (cuota 0), así que crea una ilustración vectorial detallada, colorida y bien dibujada en SVG válido dentro de un bloque ```svg (con viewBox='0 0 800 500' y fondo completo). Sé breve fuera del bloque: explica en 1 frase que ya puede descargarla directamente en PNG, JPG o SVG."
    : mode === "CODE"
    ? "Eres NE><US AI Architect. Responde en español y entrega código web completo y funcional dentro de bloques ```html."
    : mode === "DATA"
    ? "Eres NE><US AI Data Analyst. Analiza datos con claridad, tablas y métricas clave en español."
    : "Eres NE><US AI, un asistente experto. Responde con claridad y rigor técnico en el idioma del usuario.";

  const contents = [];
  if (Array.isArray(history) && history.length > 0) {
    history
      .filter(
        (m) =>
          m &&
          !m.needsApiKey &&
          !String(m.id || "").startsWith("msg_err_") &&
          !String(m.id || "").startsWith("msg_thinking_")
      )
      .slice(-10)
      .forEach((m) => {
        contents.push({
          role: m.role === "user" ? "user" : "model",
          parts: [{ text: String(m.content || "") }]
        });
      });
  }

  const currentParts = [];
  const prefix = state.deepResearch
    ? `[Modo ${mode} · Deep Research] `
    : `[Modo ${mode}] `;
  currentParts.push({ text: `${prefix}${promptText || "Analiza los archivos adjuntos."}` });

  for (const att of attachments || []) {
    if (att.dataUrl && att.type && att.type.startsWith("image/")) {
      const base64 = att.dataUrl.split(",")[1];
      if (base64) {
        currentParts.push({
          inline_data: {
            mime_type: att.type,
            data: base64
          }
        });
      }
    } else if (att.textContent) {
      currentParts.push({
        text: `\n[Archivo adjunto: ${att.name}]\n${att.textContent.slice(0, 15000)}`
      });
    }
  }

  contents.push({ role: "user", parts: currentParts });

  const baseBody = {
    system_instruction: {
      parts: [{ text: systemInstructionText }]
    },
    contents
  };

  if (!wantsImage && (state.webSearch || state.deepResearch)) {
    baseBody.tools = [{ google_search: {} }];
  }

  let usedModel = initialModel;
  let lastAttempt = null;

  for (let kIdx = 0; kIdx < apiKeys.length; kIdx++) {
    const activeKey = apiKeys[kIdx];
    const keyTag = apiKeys.length > 1 ? ` · Key #${kIdx + 1}` : "";
    onProgress?.(
      wantsImage
        ? `🎨 Creando ilustración (PNG/JPG/SVG) con ${usedModel}${keyTag}...`
        : `⏳ Consultando a ${usedModel}${keyTag}...`
    );

    let attempt = await sendGeminiGenerateRequest({ apiKey: activeKey, model: usedModel, baseBody, signal });

    if (!attempt.ok) {
      const firstErrMsg = attempt.data?.error?.message || `HTTP ${attempt.status}`;
      if (isRetryableModelError(attempt.status, firstErrMsg)) {
        const suggested = extractSuggestedReplacementModel(firstErrMsg, usedModel);
        const discovered =
          cachedAvailableModels.length > 0
            ? cachedAvailableModels.map((m) => m.id)
            : (await fetchAvailableGeminiModels(activeKey)).map((m) => m.id);

        const candidates = [
          suggested,
          ...discovered,
          ...FALLBACK_GEMINI_MODELS
        ].filter(
          (id, idx, arr) => id && id !== usedModel && !isImageOnlyModelId(id) && arr.indexOf(id) === idx
        );

        for (const candidate of candidates.slice(0, 3)) {
          if (signal?.aborted) break;
          onProgress?.(`⏳ ${usedModel} ocupado, cambiando a ${candidate}${keyTag}...`);
          const retry = await sendGeminiGenerateRequest({ apiKey: activeKey, model: candidate, baseBody, signal });
          if (retry.ok) {
            attempt = retry;
            usedModel = candidate;
            const select = document.getElementById("model-select");
            if (select) {
              if (![...select.options].some((o) => o.value === candidate)) {
                const opt = document.createElement("option");
                opt.value = candidate;
                opt.textContent = formatModelDisplayName(candidate);
                select.prepend(opt);
              }
              select.value = candidate;
            }
            state.selectedModel = candidate;
            saveStateLocal();
            break;
          }
          attempt = retry;
        }
      }
    }

    lastAttempt = attempt;
    if (attempt.ok) break;
  }

  if (!lastAttempt || !lastAttempt.ok) {
    const errMsg = lastAttempt?.data?.error?.message || `HTTP ${lastAttempt?.status || 500}`;
    throw new Error(errMsg);
  }

  const candidate0 = lastAttempt.data?.candidates?.[0];
  const parts = candidate0?.content?.parts || [];
  let text = parts.map((p) => p.text || "").join("").trim();
  const groundingChunks = candidate0?.groundingMetadata?.groundingChunks || [];
  if (groundingChunks.length > 0) {
    const links = groundingChunks
      .map((c) => c?.web)
      .filter((w) => w && w.uri)
      .slice(0, 5)
      .map((w, i) => `[${i + 1}] ${w.title || w.uri} (${w.uri})`);
    if (links.length > 0) {
      text += `\n\nFuentes:\n${links.join("\n")}`;
    }
  }

  if (!text) {
    const finishReason = candidate0?.finishReason || lastAttempt.data?.promptFeedback?.blockReason;
    throw new Error(
      finishReason
        ? `Gemini no devolvió texto (motivo: ${finishReason}).`
        : "El modelo no devolvió texto."
    );
  }

  return { text, modelUsed: usedModel };
}

async function queryGeminiDirectOrNode(promptText, attachments, history, options = {}) {
  const modelId = document.getElementById("model-select")?.value || state.selectedModel || DEFAULT_GEMINI_MODEL;
  const apiKeys = getConfiguredApiKeys({ forImage: false });

  // 1. Direct official Gemini API call using user's API keys stored in localStorage
  if (apiKeys.length > 0) {
    return await callOfficialGeminiRest({
      apiKeys,
      modelId,
      mode: state.mode,
      promptText,
      attachments,
      history,
      signal: options.signal,
      onProgress: options.onProgress
    });
  }

  // 2. Optional Node backend proxy if explicitly running & configured
  if (nodeServerInfo.available && nodeServerInfo.serverAiReady) {
    const res = await fetchWithTimeout(
      `${nodeServerInfo.baseUrl}/api/ai/chat`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          promptText,
          mode: state.mode,
          model: modelId,
          attachments,
          history
        })
      },
      20000,
      options.signal
    );
    if (res.ok) {
      return await res.json();
    }
  }

  // 3. No API key configured yet
  const err = new Error("MISSING_GEMINI_API_KEY");
  err.code = "MISSING_GEMINI_API_KEY";
  throw err;
}

function openSettingsForApiKey() {
  switchTab("view-settings");
  setTimeout(() => {
    geminiApiKeyInput?.focus();
    geminiApiKeyInput?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, 80);
}

function resolveThreadById(threadId) {
  return state.threads.find((t) => t.id === threadId) || null;
}

function replaceThinkingMessage(threadId, thinkingId, replacementMsg) {
  const targets = state.threads.filter((t) => t.id === threadId);
  targets.forEach((t) => {
    if (!Array.isArray(t.messages)) t.messages = [];
    t.messages = t.messages.filter((m) => m && m.id !== thinkingId);
    if (replacementMsg) {
      t.messages.push(replacementMsg);
      t.updatedAt = new Date().toLocaleString();
    }
  });
  saveStateLocal();
  renderMessages();
  renderLibrary();
}

function updateThinkingProgress(threadId, thinkingId, statusText) {
  const t = resolveThreadById(threadId);
  if (!t || !Array.isArray(t.messages)) return;
  const m = t.messages.find((msg) => msg && msg.id === thinkingId);
  if (m) {
    m.content = statusText;
    renderMessages();
  }
}

async function sendCurrentPrompt() {
  const text = promptInput.value.trim();
  if (!text && pendingAttachments.length === 0) return;

  if (activeChatAbortController) {
    activeChatAbortController.abort("SUPERSEDED");
    activeChatAbortController = null;
  }

  const attachmentsCopy = [...pendingAttachments];
  pendingAttachments = [];
  renderAttachments();
  promptInput.value = "";

  const thread = ensureThread(text || attachmentsCopy[0]?.name);
  const targetThreadId = thread.id;
  if (!Array.isArray(thread.messages)) thread.messages = [];

  // Clean out any leftover stale thinking messages before adding the new message
  thread.messages = thread.messages.filter((m) => m && !String(m.id || "").startsWith("msg_thinking_"));

  const userMsg = {
    id: `msg_u_${Date.now()}`,
    role: "user",
    content: text || "[Archivo adjunto]",
    attachments: attachmentsCopy
  };
  const historyBefore = [...thread.messages];
  thread.messages.push(userMsg);
  thread.updatedAt = new Date().toLocaleString();
  saveStateLocal();
  renderMessages();

  // If there is no API key yet (and no Node proxy), guide the user cleanly without any App Check error
  if (!hasAnyGeminiApiKey() && !(nodeServerInfo.available && nodeServerInfo.serverAiReady)) {
    thread.messages.push({
      id: `msg_key_notice_${Date.now()}`,
      role: "assistant",
      needsApiKey: true,
      content:
        "🔑 Aún no has configurado tu API Key de Gemini.\n\n" +
        "Ve a Ajustes (\"Ajustes & Servidor\") y pega tu API Key de Google AI Studio. " +
        "Se guardará en localStorage y el chat funcionará directamente en GitHub Pages."
    });
    saveStateLocal();
    renderMessages();
    return;
  }

  // Persist user message if Cloud Firestore or Node server is connected
  if (cloudUser) {
    NexusCloud.saveThreadAndMessage({
      thread,
      message: userMsg,
      totalMessages: thread.messages.length
    }).catch((err) => console.warn("Cloud save user msg error:", err));
  }
  pushThreadToNodeServer(thread);

  const thinkingId = `msg_thinking_${Date.now()}`;
  const thinkingMsg = {
    id: thinkingId,
    role: "assistant",
    content: "⏳ Consultando a Gemini..."
  };
  thread.messages.push(thinkingMsg);
  renderMessages();

  const controller = new AbortController();
  activeChatAbortController = controller;

  try {
    const result = await queryGeminiDirectOrNode(text, attachmentsCopy, historyBefore, {
      signal: controller.signal,
      onProgress: (statusText) => updateThinkingProgress(targetThreadId, thinkingId, statusText)
    });
    const aiMsg = {
      id: `msg_a_${Date.now()}`,
      role: "assistant",
      content: result.text,
      generatedImages: result.generatedImages || undefined,
      modelUsed: result.modelUsed
    };
    replaceThinkingMessage(targetThreadId, thinkingId, aiMsg);

    const liveThread = resolveThreadById(targetThreadId) || thread;
    if (cloudUser) {
      NexusCloud.saveThreadAndMessage({
        thread: liveThread,
        message: aiMsg,
        totalMessages: liveThread.messages.length
      }).catch((err) => console.warn("Cloud save assistant msg error:", err));
    }
    pushThreadToNodeServer(liveThread);
  } catch (err) {
    const rawMsg = String(err?.message || err || "");
    const isMissingKey = err?.code === "MISSING_GEMINI_API_KEY" || rawMsg === "MISSING_GEMINI_API_KEY";
    const isCancelled = err?.code === "USER_CANCELLED";
    replaceThinkingMessage(
      targetThreadId,
      thinkingId,
      isCancelled
        ? {
            id: `msg_err_${Date.now()}`,
            role: "assistant",
            content: "Consulta cancelada."
          }
        : {
            id: `msg_err_${Date.now()}`,
            role: "assistant",
            needsApiKey: isMissingKey,
            content: isMissingKey
              ? "🔑 Falta tu API Key de Gemini. Pégala en Ajustes → Ajustes & Servidor para continuar."
              : `No se pudo obtener respuesta de Gemini (${rawMsg}). Verifica tu conexión o API Key en Ajustes.`
          }
    );
  } finally {
    if (activeChatAbortController === controller) {
      activeChatAbortController = null;
    }
  }
}

function handleFiles(fileList) {
  Array.from(fileList || []).forEach((file) => {
    const reader = new FileReader();
    reader.onload = () => {
      const isImage = (file.type || "").startsWith("image/");
      pendingAttachments.push({
        name: file.name,
        type: file.type || "application/octet-stream",
        dataUrl: isImage && typeof reader.result === "string" ? reader.result : null,
        textContent: !isImage && typeof reader.result === "string" ? reader.result : null
      });
      renderAttachments();
    };
    if ((file.type || "").startsWith("image/")) {
      reader.readAsDataURL(file);
    } else {
      reader.readAsText(file);
    }
  });
}

function switchTab(tabId) {
  document.querySelectorAll(".tab-view").forEach((view) => {
    view.classList.toggle("active", view.id === tabId);
  });
  document.querySelectorAll(".dock-item").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tabId);
  });
  if (tabId === "view-library") renderLibrary();
  if (tabId === "view-studio") {
    codeEditorTextarea.value = state.studioCode || DEFAULT_STUDIO_HTML;
    updateStudioPreview();
  }
  if (tabId === "view-settings") {
    updateApiKeyUi();
  }
}

function updateStudioPreview() {
  livePreviewFrame.srcdoc = codeEditorTextarea.value || DEFAULT_STUDIO_HTML;
}

function downloadFile(filename, content, mime = "text/html") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

async function handleGoogleLogin() {
  authErrorBanner.classList.add("hidden");
  try {
    const user = await NexusCloud.signInWithGoogle();
    cloudUser = user;
    state.authenticated = true;
    state.devMode = false;
    saveStateLocal();
    syncAuthView();
  } catch (err) {
    const code = err?.code || "";
    const msg =
      code === "auth/unauthorized-domain"
        ? `Añade el dominio "${window.location.hostname}" en Firebase Console → Authentication → Settings → Authorized domains, o entra en Modo Dev.`
        : `No se pudo iniciar sesión con Google (${err.message || code}). Puedes usar Modo Dev mientras tanto.`;
    authErrorBanner.textContent = msg;
    authErrorBanner.classList.remove("hidden");
  }
}

function attachCloudSubscriptions(user) {
  if (unsubscribeCloudThreads) {
    unsubscribeCloudThreads();
    unsubscribeCloudThreads = null;
  }
  if (!user) return;
  NexusCloud.ensureUserProfile(user, state).catch(() => {});
  unsubscribeCloudThreads = NexusCloud.subscribeThreads(
    (cloudThreads) => {
      const msgCache = new Map(state.threads.map((t) => [t.id, t.messages]));
      const merged = cloudThreads.map((ct) => ({
        ...ct,
        messages: msgCache.get(ct.id) || []
      }));
      // Keep any in-progress local thread that hasn't finished its first Firestore snapshot yet
      state.threads.forEach((localThread) => {
        if (!merged.some((t) => t.id === localThread.id) && Array.isArray(localThread.messages) && localThread.messages.length > 0) {
          merged.unshift(localThread);
        }
      });
      state.threads = merged;
      saveStateLocal();
      renderLibrary();
    },
    (err) => console.warn("Firestore threads subscribe error:", err)
  );
  NexusCloud.loadLatestStudioProject()
    .then((proj) => {
      if (proj && proj.encryptedCode) {
        state.studioCode = proj.encryptedCode;
        codeEditorTextarea.value = proj.encryptedCode;
        saveStateLocal();
      }
    })
    .catch(() => {});
}

// Event bindings
document.getElementById("btn-enter-google").addEventListener("click", handleGoogleLogin);
document.getElementById("btn-connect-google").addEventListener("click", handleGoogleLogin);

document.getElementById("btn-enter-dev").addEventListener("click", () => {
  state.authenticated = true;
  state.devMode = true;
  saveStateLocal();
  syncAuthView();
  renderMessages();
});

document.getElementById("btn-sign-out").addEventListener("click", async () => {
  if (cloudUser) {
    await NexusCloud.signOutUser().catch(() => {});
  }
  cloudUser = null;
  state.authenticated = false;
  saveStateLocal();
  syncAuthView();
});

document.querySelectorAll(".dock-item").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

document.getElementById("btn-notice-go-settings")?.addEventListener("click", openSettingsForApiKey);

document.querySelectorAll(".mode-pill[data-mode]").forEach((pill) => {
  pill.addEventListener("click", () => {
    state.mode = pill.dataset.mode;
    document.querySelectorAll(".mode-pill[data-mode]").forEach((p) => p.classList.toggle("active", p === pill));
    saveStateLocal();
    renderStarters();
  });
});

document.getElementById("btn-new-thread").addEventListener("click", () => {
  state.activeThreadId = null;
  saveStateLocal();
  renderMessages();
});

document.getElementById("btn-web-search").addEventListener("click", (e) => {
  state.webSearch = !state.webSearch;
  e.currentTarget.classList.toggle("active", state.webSearch);
  saveStateLocal();
});

document.getElementById("btn-deep-research").addEventListener("click", (e) => {
  state.deepResearch = !state.deepResearch;
  e.currentTarget.classList.toggle("active", state.deepResearch);
  saveStateLocal();
});

document.getElementById("btn-send").addEventListener("click", sendCurrentPrompt);
promptInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    sendCurrentPrompt();
  }
});

document.getElementById("btn-attach-file").addEventListener("click", () => document.getElementById("file-input").click());
document.getElementById("btn-attach-image").addEventListener("click", () => document.getElementById("image-input").click());
document.getElementById("file-input").addEventListener("change", (e) => {
  handleFiles(e.target.files);
  e.target.value = "";
});
document.getElementById("image-input").addEventListener("change", (e) => {
  handleFiles(e.target.files);
  e.target.value = "";
});

document.getElementById("btn-export-bundle").addEventListener("click", () => {
  downloadFile("nexus_web_project.html", state.studioCode || DEFAULT_STUDIO_HTML, "text/html");
});

// Ctrl+V / Clipboard image & file paste support
function extractFilesFromClipboard(clipboardData) {
  const collected = [];
  if (!clipboardData) return collected;
  if (clipboardData.items && clipboardData.items.length > 0) {
    Array.from(clipboardData.items).forEach((item, idx) => {
      if (item.kind === "file") {
        const file = item.getAsFile();
        if (file) {
          const ext = (file.type || "").split("/")[1] || "png";
          const safeName =
            !file.name || file.name === "image.png"
              ? `captura_${Date.now()}_${idx}.${ext}`
              : file.name;
          try {
            collected.push(new File([file], safeName, { type: file.type || "image/png" }));
          } catch (_) {
            collected.push(file);
          }
        }
      }
    });
  }
  if (collected.length === 0 && clipboardData.files && clipboardData.files.length > 0) {
    return Array.from(clipboardData.files);
  }
  return collected;
}

window.addEventListener("paste", (e) => {
  if (!state.authenticated && !cloudUser) return;
  const target = e.target;
  const isSettingsOrStudioInput =
    target &&
    (target.id === "code-editor-textarea" ||
      target.id === "gemini-api-key-input" ||
      target.id === "gemini-api-key2-input" ||
      target.id === "gemini-endpoint-input" ||
      target.id === "server-url-input");
  if (isSettingsOrStudioInput) return;

  const files = extractFilesFromClipboard(e.clipboardData);
  if (files.length > 0) {
    e.preventDefault();
    handleFiles(files);
    if (!document.getElementById("view-chat").classList.contains("active")) {
      switchTab("view-chat");
    }
    promptInput?.focus();
  }
});

// Drag & Drop support
window.addEventListener("dragover", (e) => {
  e.preventDefault();
  if (state.authenticated || cloudUser) dragOverlay.classList.remove("hidden");
});
window.addEventListener("dragleave", (e) => {
  if (e.clientX <= 0 || e.clientY <= 0 || e.clientX >= window.innerWidth || e.clientY >= window.innerHeight) {
    dragOverlay.classList.add("hidden");
  }
});
window.addEventListener("drop", (e) => {
  e.preventDefault();
  dragOverlay.classList.add("hidden");
  if (!state.authenticated && !cloudUser) return;
  if (e.dataTransfer?.files?.length) {
    handleFiles(e.dataTransfer.files);
  } else {
    const droppedText = e.dataTransfer?.getData("text/plain");
    if (droppedText) {
      promptInput.value = (promptInput.value ? promptInput.value + "\n" : "") + droppedText;
    }
  }
});

// Voice Dictation
const voiceBtn = document.getElementById("btn-voice-input");
voiceBtn.addEventListener("click", () => {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    alert("Tu navegador no soporta reconocimiento de voz Web Speech API.");
    return;
  }
  if (isListening && recognition) {
    recognition.stop();
    return;
  }
  recognition = new SpeechRec();
  recognition.lang = "es-ES";
  recognition.onstart = () => {
    isListening = true;
    voiceBtn.classList.add("listening");
  };
  recognition.onresult = (event) => {
    const transcript = event.results?.[0]?.[0]?.transcript || "";
    if (transcript) promptInput.value = (promptInput.value ? promptInput.value + " " : "") + transcript;
  };
  recognition.onend = () => {
    isListening = false;
    voiceBtn.classList.remove("listening");
  };
  recognition.start();
});

// Studio controls
document.getElementById("studio-tab-editor").addEventListener("click", () => {
  document.getElementById("studio-tab-editor").classList.add("active");
  document.getElementById("studio-tab-preview").classList.remove("active");
  document.getElementById("studio-editor-pane").classList.add("active");
  document.getElementById("studio-preview-pane").classList.remove("active");
});
document.getElementById("studio-tab-preview").addEventListener("click", () => {
  document.getElementById("studio-tab-preview").classList.add("active");
  document.getElementById("studio-tab-editor").classList.remove("active");
  document.getElementById("studio-preview-pane").classList.add("active");
  document.getElementById("studio-editor-pane").classList.remove("active");
  updateStudioPreview();
});
codeEditorTextarea.addEventListener("input", () => {
  state.studioCode = codeEditorTextarea.value;
  saveStateLocal();
});
document.getElementById("btn-studio-save-cloud").addEventListener("click", async () => {
  state.studioCode = codeEditorTextarea.value;
  saveStateLocal();
  let savedRemote = false;
  if (cloudUser) {
    savedRemote = await NexusCloud.saveStudioProject({
      projectId: "web_studio_default",
      name: "NE><US Web Studio",
      language: "html",
      code: state.studioCode
    }).catch(() => false);
  }
  if (nodeServerInfo.available) {
    await pushThreadToNodeServer(getActiveThread() || { id: "studio_sync", title: "Studio", messages: [] });
    savedRemote = true;
  }
  alert(savedRemote ? "Proyecto guardado en el servidor." : "Guardado localmente en el navegador.");
});
document.getElementById("btn-studio-reset").addEventListener("click", () => {
  state.studioCode = DEFAULT_STUDIO_HTML;
  codeEditorTextarea.value = DEFAULT_STUDIO_HTML;
  saveStateLocal();
  updateStudioPreview();
});
document.getElementById("btn-studio-download").addEventListener("click", () => {
  downloadFile("nexus_studio_app.html", codeEditorTextarea.value || DEFAULT_STUDIO_HTML);
});

// Settings controls — Gemini API Key (saved directly in localStorage)
document.getElementById("btn-toggle-key-vis")?.addEventListener("click", () => {
  if (!geminiApiKeyInput) return;
  geminiApiKeyInput.type = geminiApiKeyInput.type === "password" ? "text" : "password";
});

document.getElementById("btn-save-gemini-key")?.addEventListener("click", async () => {
  const raw = (geminiApiKeyInput?.value || "").trim();
  if (!raw) {
    alert("Pega una API Key de Gemini válida antes de guardar.");
    return;
  }
  setStoredGeminiApiKey(raw);
  rasterQuotaZeroKeys.delete(raw);
  updateSyncStatusUi();
  fetchAvailableGeminiModels(raw);
  alert("API Key principal guardada en localStorage.");
});

document.getElementById("btn-toggle-key2-vis")?.addEventListener("click", () => {
  if (!geminiApiKey2Input) return;
  geminiApiKey2Input.type = geminiApiKey2Input.type === "password" ? "text" : "password";
});

document.getElementById("btn-save-gemini-key2")?.addEventListener("click", async () => {
  const raw = (geminiApiKey2Input?.value || "").trim();
  if (!raw) {
    alert("Pega una segunda API Key de Gemini válida antes de guardar.");
    return;
  }
  setStoredSecondaryApiKey(raw);
  rasterQuotaZeroKeys.delete(raw);
  updateSyncStatusUi();
  if (!getStoredGeminiApiKey() || cachedAvailableModels.length === 0) {
    fetchAvailableGeminiModels(raw);
  }
  alert("2ª API Key guardada en localStorage.");
});

geminiKeyPrioritySelect?.addEventListener("change", (e) => {
  state.keyPriority = e.target.value;
  saveStateLocal();
});

document.getElementById("btn-save-gemini-endpoint")?.addEventListener("click", () => {
  const raw = (geminiEndpointInput?.value || "").trim();
  if (raw && !/^https?:\/\//i.test(raw)) {
    alert("La URL del endpoint debe empezar por http:// o https://");
    return;
  }
  state.geminiEndpoint = raw;
  saveStateLocal();
  const keys = getConfiguredApiKeys();
  if (keys[0]) fetchAvailableGeminiModels(keys[0]);
  alert(raw ? `Endpoint actualizado: ${raw}` : "Endpoint restaurado al oficial de Gemini.");
});

document.getElementById("model-select")?.addEventListener("change", (e) => {
  state.selectedModel = e.target.value;
  saveStateLocal();
});

btnClearGeminiKey?.addEventListener("click", () => {
  const old = getStoredGeminiApiKey();
  if (old) rasterQuotaZeroKeys.delete(old);
  setStoredGeminiApiKey("");
  if (geminiApiKeyInput) geminiApiKeyInput.value = "";
  updateSyncStatusUi();
});

btnClearGeminiKey2?.addEventListener("click", () => {
  const old = getStoredSecondaryApiKey();
  if (old) rasterQuotaZeroKeys.delete(old);
  setStoredSecondaryApiKey("");
  if (geminiApiKey2Input) geminiApiKey2Input.value = "";
  updateSyncStatusUi();
});

document.querySelectorAll("[data-theme-set]").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.theme = btn.dataset.themeSet;
    saveStateLocal();
    applyTheme();
    if (cloudUser) NexusCloud.updateUserPreferences(state).catch(() => {});
  });
});
document.querySelectorAll("[data-accent-set]").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.accent = btn.dataset.accentSet;
    saveStateLocal();
    applyTheme();
  });
});
document.getElementById("font-scale-range").addEventListener("input", (e) => {
  state.fontScale = Number(e.target.value);
  saveStateLocal();
  applyTheme();
});
document.getElementById("btn-quick-theme").addEventListener("click", () => switchTab("view-settings"));

if (serverUrlInput) serverUrlInput.value = state.serverUrl || "";
document.getElementById("btn-save-server-url").addEventListener("click", async () => {
  state.serverUrl = (serverUrlInput.value || "").trim();
  saveStateLocal();
  await detectNodeServer();
  alert(
    nodeServerInfo.available
      ? `Conectado al servidor: ${nodeServerInfo.baseUrl}`
      : "No se detectó un servidor server.js activo en esa URL."
  );
});

// Tools modal
const openTools = () => toolsModal.classList.remove("hidden");
const closeTools = () => toolsModal.classList.add("hidden");
document.getElementById("btn-tools-open").addEventListener("click", openTools);
document.getElementById("btn-open-tools-sub").addEventListener("click", openTools);
document.getElementById("btn-tools-close").addEventListener("click", closeTools);
toolsModal.addEventListener("click", (e) => {
  if (e.target === toolsModal) closeTools();
});
document.querySelectorAll(".tool-card").forEach((card) => {
  card.addEventListener("click", () => {
    promptInput.value = card.dataset.toolPrompt + " ";
    closeTools();
    switchTab("view-chat");
    promptInput.focus();
  });
});

// Firebase Auth listener (solo Auth + Firestore opcional, sin App Check ni Firebase AI)
NexusCloud.init((user) => {
  cloudUser = user;
  if (user) {
    state.authenticated = true;
    state.devMode = false;
    attachCloudSubscriptions(user);
  }
  syncAuthView();
  renderMessages();
});

// Init
applyTheme();
syncAuthView();
renderMessages();
renderLibrary();
codeEditorTextarea.value = state.studioCode || DEFAULT_STUDIO_HTML;
detectNodeServer();
const initialKeys = getConfiguredApiKeys();
if (initialKeys[0]) {
  fetchAvailableGeminiModels(initialKeys[0]);
}
