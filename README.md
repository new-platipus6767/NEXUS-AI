# NE><US AI — Versión Web (Cloud Firestore + Firebase AI + Servidor Node)

Esta carpeta contiene la versión web completa de **NE><US AI** con diseño **Liquid Glass** (tema claro azul por defecto), barra inferior flotante y conexión a servidor real sin pedir clave API local.

## Cómo funciona la conexión a servidor y la IA
1. **Sincronización en la nube con Firebase (`firebase-cloud.js`)**:
   - Al pulsar **Continuar con Google**, se conecta al mismo servidor **Firebase Auth + Cloud Firestore** (`gen-lang-client-0170236143`) que la app Android para guardar conversaciones, mensajes y proyectos de código en tiempo real.
   - Utiliza **Firebase AI Logic Web SDK** (`firebase/ai` con `GoogleAIBackend`), por lo que no solicita ninguna clave API en el chat.
   - Si publicas en **GitHub Pages** (por ejemplo `new-platipus6767.github.io`), recuerda añadir ese dominio en *Firebase Console → Authentication → Settings → Authorized domains* y en *App Check / reCAPTCHA Enterprise*.
2. **Servidor Node.js propio incluido (`server.js`)**:
   - Si deseas guardar todo en tu propio servidor y servir la IA desde el backend sin depender de configuraciones de dominio en Firebase:
     ```bash
     cd "NEXUS AI-web"
     GEMINI_API_KEY="tu_clave_de_servidor" node server.js
     ```
   - Guarda los hilos y proyectos en `server-data/nexus-db.json` y expone `/api/ai/chat`, `/api/threads` y `/api/state`.
