export const COLLECTIONS = [
  "seed",
  "contas",
  "pagos",
  "meses",
  "donos",
  "custom_lancamentos",
  "custom_meses",
  "custom_assinaturas",
  "hidden_base"
];

const LOCAL_PREFIX = "vasfinancas_v1_col_";
const FB_CONFIG_KEY = "vasfinancas_v1_firebase_cfg";

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: k => store.delete(k)
  };
}

/**
 * Hybrid Storage Adapter:
 * - Default: immediate LocalStorage driver (works offline, zero cost, zero setup).
 * - Optional: Firebase Firestore (Spark free plan) via dynamic CDN import when configured.
 */
export class HybridStorage {
  constructor(kv = null) {
    this.kv = kv || (typeof localStorage !== "undefined" ? localStorage : createMemoryStorage());
    this.mode = "local"; // "local" | "firebase"
    this.maps = Object.fromEntries(COLLECTIONS.map(c => [c, new Map()]));
    this.listeners = new Set();
    this.statusListeners = new Set();
    this.fbUnsubs = [];
    this.fbDb = null;
    this.fbAuth = null;
    this.fbUser = null;
    this.fbModules = null;
    this.fbConfig = null;
    this.status = {
      mode: "local",
      connected: true,
      authResolved: true,
      permissionDenied: false,
      userEmail: null,
      message: "Modo local (navegador). Seus dados ficam salvos neste dispositivo."
    };
    this._loadLocal();
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onStatus(fn) {
    this.statusListeners.add(fn);
    fn(this.status);
    return () => this.statusListeners.delete(fn);
  }

  _emitChange() {
    for (const fn of this.listeners) fn(this.maps);
  }

  _setStatus(patch) {
    this.status = { ...this.status, ...patch };
    for (const fn of this.statusListeners) fn(this.status);
  }

  _loadLocal() {
    for (const name of COLLECTIONS) {
      this.maps[name].clear();
      try {
        const raw = this.kv.getItem(LOCAL_PREFIX + name);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          for (const [id, data] of Object.entries(parsed)) {
            this.maps[name].set(id, data);
          }
        }
      } catch {
        // Ignore corrupted entry and start clean
      }
    }
  }

  _saveLocalCollection(name) {
    const obj = Object.fromEntries(this.maps[name].entries());
    this.kv.setItem(LOCAL_PREFIX + name, JSON.stringify(obj));
  }

  async set(collectionName, id, data) {
    if (!COLLECTIONS.includes(collectionName)) {
      throw new Error(`Coleção desconhecida: ${collectionName}`);
    }
    if (this.mode === "firebase" && this.fbDb && this.fbModules) {
      const { doc, setDoc } = this.fbModules.firestore;
      await setDoc(doc(this.fbDb, collectionName, id), data);
      return;
    }
    this.maps[collectionName].set(id, data);
    this._saveLocalCollection(collectionName);
    this._emitChange();
  }

  async batchSet(operations) {
    if (this.mode === "firebase" && this.fbDb && this.fbModules) {
      const { writeBatch, doc } = this.fbModules.firestore;
      const chunkSize = 400;
      for (let i = 0; i < operations.length; i += chunkSize) {
        const batch = writeBatch(this.fbDb);
        for (const op of operations.slice(i, i + chunkSize)) {
          const ref = doc(this.fbDb, op.collection, op.id);
          if (op.type === "delete") batch.delete(ref);
          else batch.set(ref, op.data);
        }
        await batch.commit();
      }
      return;
    }
    const touched = new Set();
    for (const op of operations) {
      if (op.type === "delete") {
        this.maps[op.collection].delete(op.id);
      } else {
        this.maps[op.collection].set(op.id, op.data);
      }
      touched.add(op.collection);
    }
    for (const col of touched) this._saveLocalCollection(col);
    this._emitChange();
  }

  async delete(collectionName, id) {
    if (!COLLECTIONS.includes(collectionName)) {
      throw new Error(`Coleção desconhecida: ${collectionName}`);
    }
    if (this.mode === "firebase" && this.fbDb && this.fbModules) {
      const { doc, deleteDoc } = this.fbModules.firestore;
      await deleteDoc(doc(this.fbDb, collectionName, id));
      return;
    }
    this.maps[collectionName].delete(id);
    this._saveLocalCollection(collectionName);
    this._emitChange();
  }

  exportSnapshot() {
    const collections = {};
    for (const name of COLLECTIONS) {
      collections[name] = Object.fromEntries(this.maps[name].entries());
    }
    return {
      app: "vasfinancas",
      version: 1,
      exportedAt: new Date().toISOString(),
      collections
    };
  }

  async importSnapshot(snapshot, { merge = false } = {}) {
    if (!snapshot || typeof snapshot !== "object" || !snapshot.collections) {
      throw new Error("Arquivo de backup inválido.");
    }
    const ops = [];
    for (const name of COLLECTIONS) {
      const incoming = snapshot.collections[name];
      if (!merge) {
        for (const existingId of this.maps[name].keys()) {
          if (!incoming || !(existingId in incoming)) {
            ops.push({ type: "delete", collection: name, id: existingId });
          }
        }
      }
      if (incoming && typeof incoming === "object") {
        for (const [id, data] of Object.entries(incoming)) {
          ops.push({ type: "set", collection: name, id, data });
        }
      }
    }
    await this.batchSet(ops);
  }

  async clearLocalAll() {
    for (const name of COLLECTIONS) {
      this.maps[name].clear();
      this.kv.removeItem(LOCAL_PREFIX + name);
    }
    this._emitChange();
  }

  getSavedFirebaseConfig() {
    try {
      const raw = this.kv.getItem(FB_CONFIG_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  saveFirebaseConfig(config) {
    if (!config) {
      this.kv.removeItem(FB_CONFIG_KEY);
    } else {
      this.kv.setItem(FB_CONFIG_KEY, JSON.stringify(config));
    }
  }

  async tryAutoConnectFirebase(defaultConfig = null) {
    const saved = this.getSavedFirebaseConfig() || defaultConfig;
    if (saved && saved.apiKey && saved.projectId) {
      try {
        await this.connectFirebase(saved, { persistConfig: false });
      } catch (err) {
        this._setStatus({
          mode: "local",
          connected: true,
          message: `Firebase indisponível (${err.message}). Usando modo local.`
        });
      }
    }
  }

  /**
   * Dynamically loads Firebase v10 modular SDK from Google CDN (zero npm build needed)
   * and attaches real-time listeners to all Vasfinanças collections.
   */
  async connectFirebase(config, { persistConfig = true, requireAuth = false } = {}) {
    if (!config || !config.apiKey || !config.projectId) {
      throw new Error("Configuração Firebase incompleta (precisa de apiKey e projectId).");
    }

    this._setStatus({
      mode: "firebase",
      connected: false,
      authResolved: false,
      permissionDenied: false,
      message: "Conectando ao Firebase…"
    });

    const [appMod, fsMod, authMod] = await Promise.all([
      import("https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js"),
      import("https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js"),
      import("https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js")
    ]);

    this.fbModules = { app: appMod, firestore: fsMod, auth: authMod };
    const existing = appMod.getApps().find(a => a.name === "vasfinancas");
    const app = existing || appMod.initializeApp(config, "vasfinancas");
    const db = fsMod.getFirestore(app);
    const auth = authMod.getAuth(app);

    this.fbDb = db;
    this.fbAuth = auth;
    this.fbConfig = config;
    if (persistConfig) this.saveFirebaseConfig(config);

    if (requireAuth && !auth.currentUser) {
      const provider = new authMod.GoogleAuthProvider();
      await authMod.signInWithPopup(auth, provider);
    }

    this.mode = "firebase";
    this._detachAuthListener?.();
    this._detachAuthListener = authMod.onAuthStateChanged(auth, user => {
      this.fbUser = user || null;
      if (!user) {
        this._detachFirebaseListeners();
        this._setStatus({
          mode: "firebase",
          connected: false,
          authResolved: true,
          permissionDenied: false,
          userEmail: null,
          message: "Faça login com Google para acessar e sincronizar seus dados."
        });
        return;
      }
      this._setStatus({
        mode: "firebase",
        connected: false,
        authResolved: true,
        permissionDenied: false,
        userEmail: user.email || null,
        message: `Carregando dados de ${user.email || "usuário"}…`
      });
      this._attachFirebaseListeners();
    });
  }

  _attachFirebaseListeners() {
    if (!this.fbDb || !this.fbModules) return;
    const { collection, onSnapshot } = this.fbModules.firestore;
    this._detachFirebaseListeners();

    const readyCols = new Set();
    for (const name of COLLECTIONS) {
      const unsub = onSnapshot(
        collection(this.fbDb, name),
        snap => {
          this.maps[name].clear();
          snap.forEach(d => this.maps[name].set(d.id, d.data()));
          this._saveLocalCollection(name);
          readyCols.add(name);
          if (readyCols.size >= COLLECTIONS.length) {
            const email = this.fbAuth?.currentUser?.email;
            this._setStatus({
              mode: "firebase",
              connected: true,
              authResolved: true,
              permissionDenied: false,
              userEmail: email || null,
              message: email
                ? `Sincronizado na nuvem como ${email} (${this.fbConfig?.projectId}).`
                : `Sincronizado na nuvem (Firebase: ${this.fbConfig?.projectId}).`
            });
          }
          this._emitChange();
        },
        err => {
          const denied = err?.code === "permission-denied";
          const email = this.fbAuth?.currentUser?.email;
          this._setStatus({
            mode: "firebase",
            connected: false,
            authResolved: true,
            permissionDenied: denied,
            userEmail: email || null,
            message: denied
              ? email
                ? `A conta ${email} não tem permissão nas regras do Firestore.`
                : "Faça login com Google para liberar a sincronização."
              : `Erro de conexão no Firebase: ${err.message}`
          });
        }
      );
      this.fbUnsubs.push(unsub);
    }
  }

  async signInWithGoogle() {
    if (!this.fbAuth || !this.fbModules) {
      throw new Error("Conecte a configuração do Firebase primeiro.");
    }
    const { GoogleAuthProvider, signInWithPopup } = this.fbModules.auth;
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    const result = await signInWithPopup(this.fbAuth, provider);
    this.fbUser = result.user;
    return result.user;
  }

  async signOut() {
    if (this.fbAuth && this.fbModules) {
      await this.fbModules.auth.signOut(this.fbAuth);
    }
  }

  async seedToCloud(seedData) {
    if (!seedData || !Array.isArray(seedData.meses)) {
      throw new Error("Arquivo dados.json inválido.");
    }
    await this.set("seed", "base", seedData);
  }

  async pushLocalBackupToFirebase() {
    if (this.mode !== "firebase" || !this.fbDb) {
      throw new Error("Conecte ao Firebase antes de enviar os dados locais.");
    }
    // Read raw local cache before overwriting
    const ops = [];
    for (const name of COLLECTIONS) {
      const raw = this.kv.getItem(LOCAL_PREFIX + name);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      for (const [id, data] of Object.entries(parsed)) {
        ops.push({ type: "set", collection: name, id, data });
      }
    }
    if (ops.length) await this.batchSet(ops);
    return ops.length;
  }

  _detachFirebaseListeners() {
    for (const unsub of this.fbUnsubs) {
      try {
        unsub();
      } catch {
        // ignore
      }
    }
    this.fbUnsubs = [];
  }

  disconnectFirebase({ forgetConfig = true } = {}) {
    this._detachFirebaseListeners();
    this.mode = "local";
    this.fbDb = null;
    this.fbAuth = null;
    this.fbUser = null;
    if (forgetConfig) this.saveFirebaseConfig(null);
    this._loadLocal();
    this._setStatus({
      mode: "local",
      connected: true,
      userEmail: null,
      message: "Modo local (navegador). Seus dados ficam salvos neste dispositivo."
    });
    this._emitChange();
  }
}
