(() => {
  "use strict";

  const hubConfig = window.HUB_CONFIG || {};
  const backendBase = (hubConfig.backendBaseUrl || "http://localhost:8080").replace(/\/$/, "");

  const ENDPOINT_URLS = {
    "n8n-cloud": hubConfig.n8nCloudWebhookUrl || "https://your-instance.app.n8n.cloud/webhook/saas-hub-trigger",
    backend: `${backendBase}/api/trigger`,
    "n8n-local": hubConfig.n8nLocalTestUrl || "http://localhost:5678/webhook-test/saas-hub-trigger",
  };

  const STORAGE_KEYS = {
    USERS: "saas_hub_users",
    SESSION: "saas_hub_session",
    LOGS: "saas_hub_execution_logs",
  };

  class LocalDemoAuthProvider {
    getUsers() {
      try {
        return JSON.parse(localStorage.getItem(STORAGE_KEYS.USERS) || "[]");
      } catch {
        return [];
      }
    }

    saveUsers(users) {
      localStorage.setItem(STORAGE_KEYS.USERS, JSON.stringify(users));
    }

    async init() {
      return this.getCurrentUser();
    }

    getCurrentUser() {
      try {
        return JSON.parse(localStorage.getItem(STORAGE_KEYS.SESSION) || "null");
      } catch {
        return null;
      }
    }

    async signIn(email, password) {
      const normalized = email.trim().toLowerCase();
      const users = this.getUsers();
      const match = users.find((u) => u.email === normalized && u.password === password);
      if (!match) {
        throw new Error("Invalid email or password. Register first if you are a new user.");
      }
      const session = { name: match.name, email: match.email };
      localStorage.setItem(STORAGE_KEYS.SESSION, JSON.stringify(session));
      return session;
    }

    async register(name, email, password) {
      const normalized = email.trim().toLowerCase();
      const users = this.getUsers();
      if (users.some((u) => u.email === normalized)) {
        throw new Error("An account with this email already exists.");
      }
      const user = { name: name.trim(), email: normalized, password };
      users.push(user);
      this.saveUsers(users);
      const session = { name: user.name, email: user.email };
      localStorage.setItem(STORAGE_KEYS.SESSION, JSON.stringify(session));
      return session;
    }

    async signOut() {
      localStorage.removeItem(STORAGE_KEYS.SESSION);
    }
  }

  /**
   * Firebase Authentication provider using the official Firebase v10 modular CDN SDK.
   * Activated automatically when window.HUB_CONFIG.firebase is configured.
   */
  class FirebaseAuthProvider {
    constructor(firebaseConfig) {
      this.firebaseConfig = firebaseConfig;
      this.auth = null;
      this.sdk = null;
    }

    async init() {
      const [appMod, authMod] = await Promise.all([
        import("https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js"),
        import("https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js"),
      ]);
      const app = appMod.initializeApp(this.firebaseConfig);
      this.auth = authMod.getAuth(app);
      this.sdk = authMod;
      return new Promise((resolve) => {
        const unsub = authMod.onAuthStateChanged(this.auth, (user) => {
          unsub();
          resolve(user ? { name: user.displayName || "", email: user.email } : null);
        });
      });
    }

    async signIn(email, password) {
      const cred = await this.sdk.signInWithEmailAndPassword(this.auth, email.trim(), password);
      return { name: cred.user.displayName || "", email: cred.user.email };
    }

    async register(name, email, password) {
      const cred = await this.sdk.createUserWithEmailAndPassword(this.auth, email.trim(), password);
      if (name.trim()) {
        await this.sdk.updateProfile(cred.user, { displayName: name.trim() });
      }
      return { name: name.trim(), email: cred.user.email };
    }

    async signOut() {
      await this.sdk.signOut(this.auth);
    }
  }

  const useFirebase = Boolean(hubConfig.firebase && hubConfig.firebase.apiKey);
  const authService = useFirebase
    ? new FirebaseAuthProvider(hubConfig.firebase)
    : new LocalDemoAuthProvider();

  // DOM Elements
  const authView = document.getElementById("auth-view");
  const portalView = document.getElementById("portal-view");
  const tabLogin = document.getElementById("tab-login");
  const tabRegister = document.getElementById("tab-register");
  const authForm = document.getElementById("auth-form");
  const authNameGroup = document.getElementById("auth-name-group");
  const authNameInput = document.getElementById("auth-name");
  const authEmailInput = document.getElementById("auth-email");
  const authPasswordInput = document.getElementById("auth-password");
  const authError = document.getElementById("auth-error");
  const authSubmitBtn = document.getElementById("auth-submit-btn");
  const authModeHint = document.getElementById("auth-mode-hint");

  const userDisplayEmail = document.getElementById("user-display-email");
  const logoutBtn = document.getElementById("logout-btn");
  const webhookModeSelect = document.getElementById("webhook-mode");
  const webhookUrlDisplay = document.getElementById("webhook-url-display");

  const hubForm = document.getElementById("hub-request-form");
  const reqName = document.getElementById("req-name");
  const reqEmail = document.getElementById("req-email");
  const reqTitle = document.getElementById("req-title");
  const reqDatetime = document.getElementById("req-datetime");
  const reqDuration = document.getElementById("req-duration");
  const reqNotes = document.getElementById("req-notes");
  const formFeedback = document.getElementById("form-feedback");
  const submitRequestBtn = document.getElementById("submit-request-btn");
  const resetFormBtn = document.getElementById("reset-form-btn");

  const resultsEmpty = document.getElementById("results-empty");
  const resultsContent = document.getElementById("results-content");
  const resultCalendarLink = document.getElementById("result-calendar-link");
  const resultDriveLink = document.getElementById("result-drive-link");

  const logsTbody = document.getElementById("logs-tbody");
  const clearLogsBtn = document.getElementById("clear-logs-btn");

  let authMode = "login";
  let isSubmitting = false;

  function setDefaultDateTime() {
    const nextHour = new Date(Date.now() + 60 * 60 * 1000);
    nextHour.setMinutes(0, 0, 0);
    const localIso = new Date(nextHour.getTime() - nextHour.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 16);
    reqDatetime.value = localIso;
  }

  function setAuthMode(mode) {
    authMode = mode;
    const isRegister = mode === "register";
    tabLogin.classList.toggle("active", !isRegister);
    tabRegister.classList.toggle("active", isRegister);
    tabLogin.setAttribute("aria-selected", String(!isRegister));
    tabRegister.setAttribute("aria-selected", String(isRegister));
    authNameGroup.classList.toggle("hidden", !isRegister);
    authNameInput.required = isRegister;
    authPasswordInput.autocomplete = isRegister ? "new-password" : "current-password";
    authSubmitBtn.textContent = isRegister ? "Create Account" : "Sign In";
    authError.classList.add("hidden");
  }

  function renderSession(user) {
    if (user) {
      authView.classList.add("hidden");
      portalView.classList.remove("hidden");
      userDisplayEmail.textContent = user.email;
      if (!reqName.value && user.name) reqName.value = user.name;
      if (!reqEmail.value && user.email) reqEmail.value = user.email;
      renderLogs();
    } else {
      portalView.classList.add("hidden");
      authView.classList.remove("hidden");
    }
  }

  function getLogs() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEYS.LOGS) || "[]");
    } catch {
      return [];
    }
  }

  function addLog(entry) {
    const logs = getLogs();
    logs.unshift(entry);
    localStorage.setItem(STORAGE_KEYS.LOGS, JSON.stringify(logs.slice(0, 50)));
    renderLogs();
  }

  function createLinkCell(url, label) {
    const td = document.createElement("td");
    if (url) {
      const a = document.createElement("a");
      a.href = url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.className = "resource-link";
      a.textContent = label;
      td.appendChild(a);
    } else {
      td.textContent = "—";
    }
    return td;
  }

  function renderLogs() {
    const logs = getLogs();
    logsTbody.innerHTML = "";
    if (logs.length === 0) {
      const tr = document.createElement("tr");
      tr.className = "empty-row";
      const td = document.createElement("td");
      td.colSpan = 8;
      td.textContent = "No executions recorded yet.";
      tr.appendChild(td);
      logsTbody.appendChild(tr);
      return;
    }

    for (const log of logs) {
      const tr = document.createElement("tr");

      const cells = [
        new Date(log.timestamp).toLocaleString(),
        log.eventTitle,
        log.email,
        log.mode.toUpperCase(),
      ];

      for (const text of cells) {
        const td = document.createElement("td");
        td.textContent = text;
        tr.appendChild(td);
      }

      const statusTd = document.createElement("td");
      const badge = document.createElement("span");
      badge.className = `badge ${log.status === "success" ? "badge-success" : "badge-error"}`;
      badge.textContent = log.status === "success" ? "Success" : "Error";
      statusTd.appendChild(badge);
      tr.appendChild(statusTd);

      tr.appendChild(createLinkCell(log.calendarLink, "View Event"));
      tr.appendChild(createLinkCell(log.fileLink, "View File"));

      const detailTd = document.createElement("td");
      detailTd.textContent = log.details || "OK";
      tr.appendChild(detailTd);

      logsTbody.appendChild(tr);
    }
  }

  function showFormFeedback(message, isError) {
    formFeedback.textContent = message;
    formFeedback.className = `alert ${isError ? "alert-error" : "alert-success"}`;
    formFeedback.classList.remove("hidden");
  }

  // Event Listeners
  tabLogin.addEventListener("click", () => setAuthMode("login"));
  tabRegister.addEventListener("click", () => setAuthMode("register"));

  authForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    authError.classList.add("hidden");

    const name = authNameInput.value;
    const email = authEmailInput.value;
    const password = authPasswordInput.value;

    if (!email.trim() || password.length < 6 || (authMode === "register" && !name.trim())) {
      authError.textContent = "Please complete all required fields (password must be at least 6 characters).";
      authError.classList.remove("hidden");
      return;
    }

    try {
      const user =
        authMode === "register"
          ? await authService.register(name, email, password)
          : await authService.signIn(email, password);
      renderSession(user);
    } catch (err) {
      authError.textContent = err.message || "Authentication failed.";
      authError.classList.remove("hidden");
    }
  });

  logoutBtn.addEventListener("click", async () => {
    await authService.signOut();
    renderSession(null);
  });

  webhookModeSelect.addEventListener("change", () => {
    webhookUrlDisplay.textContent = ENDPOINT_URLS[webhookModeSelect.value];
  });

  resetFormBtn.addEventListener("click", () => {
    hubForm.reset();
    setDefaultDateTime();
    formFeedback.classList.add("hidden");
  });

  clearLogsBtn.addEventListener("click", () => {
    localStorage.removeItem(STORAGE_KEYS.LOGS);
    renderLogs();
  });

  hubForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (isSubmitting) return;
    formFeedback.classList.add("hidden");

    if (!reqName.value.trim() || !reqEmail.value.trim() || !reqTitle.value.trim() || !reqDatetime.value) {
      showFormFeedback("Please fill out Full Name, Email, Meeting Title, and Date & Time.", true);
      return;
    }

    const startDate = new Date(reqDatetime.value);
    const durationMs = Number(reqDuration.value) * 60 * 1000;
    const endDate = new Date(startDate.getTime() + durationMs);

    const payload = {
      name: reqName.value.trim(),
      email: reqEmail.value.trim(),
      eventTitle: reqTitle.value.trim(),
      startTime: startDate.toISOString(),
      endTime: endDate.toISOString(),
      description: reqNotes.value.trim(),
    };

    const mode = webhookModeSelect.value;
    const targetUrl = ENDPOINT_URLS[mode];

    isSubmitting = true;
    submitRequestBtn.disabled = true;
    submitRequestBtn.innerHTML = '<span class="spinner" aria-hidden="true"></span>Booking &amp; Syncing...';

    try {
      const response = await fetch(targetUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const rawText = await response.text();
      let data = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        data = { message: rawText };
      }

      if (response.status === 409 || data.status === "conflict") {
        const conflictMsg =
          data.message || "This time slot is already booked. Please choose another time.";
        addLog({
          timestamp: new Date().toISOString(),
          eventTitle: payload.eventTitle,
          email: payload.email,
          mode,
          status: "error",
          calendarLink: "",
          fileLink: "",
          details: conflictMsg,
        });
        showFormFeedback(conflictMsg, true);
        return;
      }

      if (!response.ok) {
        throw new Error(data.message || `Endpoint returned HTTP ${response.status}`);
      }

      const calendarLink = data.calendarLink || "";
      const fileLink = data.fileLink || "";

      if (calendarLink || fileLink) {
        resultsEmpty.classList.add("hidden");
        resultsContent.classList.remove("hidden");
        resultCalendarLink.href = calendarLink || "#";
        resultCalendarLink.textContent = calendarLink || "No calendar link returned";
        resultDriveLink.href = fileLink || "#";
        resultDriveLink.textContent = fileLink || "No file link returned";
      }

      addLog({
        timestamp: new Date().toISOString(),
        eventTitle: payload.eventTitle,
        email: payload.email,
        mode,
        status: "success",
        calendarLink,
        fileLink,
        details: data.status || "Workflow completed",
      });

      showFormFeedback("Workflow executed successfully! Created resources are shown on the right.", false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to reach endpoint.";
      addLog({
        timestamp: new Date().toISOString(),
        eventTitle: payload.eventTitle,
        email: payload.email,
        mode,
        status: "error",
        calendarLink: "",
        fileLink: "",
        details: msg,
      });
      showFormFeedback(`Request failed: ${msg}`, true);
    } finally {
      isSubmitting = false;
      submitRequestBtn.disabled = false;
      submitRequestBtn.textContent = "Trigger Workflow";
    }
  });

  // Init
  setDefaultDateTime();
  setAuthMode("login");
  webhookUrlDisplay.textContent = ENDPOINT_URLS[webhookModeSelect.value];
  if (useFirebase && authModeHint) {
    authModeHint.textContent = "Firebase Authentication active.";
  }

  authService.init().then((user) => renderSession(user));
})();
