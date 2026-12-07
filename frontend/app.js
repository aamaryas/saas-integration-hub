(() => {
  "use strict";

  const hubConfig = window.HUB_CONFIG || {};
  const backendBase = (hubConfig.backendBaseUrl || "").replace(/\/$/, "");

  const API_ENDPOINTS = {
    trigger: `${backendBase}/api/trigger`,
    logs: `${backendBase}/api/logs`,
    healthz: `${backendBase}/healthz`,
  };

  const STORAGE_KEYS = {
    USERS: "saas_hub_users",
    SESSION: "saas_hub_session",
  };

  class LocalAuthProvider {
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
    : new LocalAuthProvider();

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

  const userDisplayEmail = document.getElementById("user-display-email");
  const logoutBtn = document.getElementById("logout-btn");

  const healthDot = document.getElementById("health-dot");
  const healthStatusText = document.getElementById("health-status-text");
  const healthLatency = document.getElementById("health-latency");
  const refreshHealthBtn = document.getElementById("refresh-health-btn");
  const footerHealthLink = document.getElementById("footer-health-link");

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
  const resultExecutionId = document.getElementById("result-execution-id");
  const resultCalendarLink = document.getElementById("result-calendar-link");
  const resultDriveLink = document.getElementById("result-drive-link");
  const resultGmailStatus = document.getElementById("result-gmail-status");

  const logsTbody = document.getElementById("logs-tbody");
  const refreshLogsBtn = document.getElementById("refresh-logs-btn");
  const kpiTotal = document.getElementById("kpi-total");
  const kpiConfirmed = document.getElementById("kpi-confirmed");
  const kpiConflicts = document.getElementById("kpi-conflicts");

  let authMode = "login";
  let isSubmitting = false;
  let activeUser = null;

  if (footerHealthLink) {
    footerHealthLink.href = API_ENDPOINTS.healthz;
  }

  function setDefaultDateTime() {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(10, 0, 0, 0);
    const localIso = new Date(tomorrow.getTime() - tomorrow.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 16);
    reqDatetime.value = localIso;
  }

  function deriveDisplayName(user) {
    if (user.name && user.name.trim()) return user.name.trim();
    const localPart = (user.email || "").split("@")[0] || "";
    return localPart
      .replace(/[._-]+/g, " ")
      .replace(/\b\w/g, (ch) => ch.toUpperCase())
      .trim();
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

  async function checkBackendHealth() {
    healthDot.className = "status-dot pending";
    healthStatusText.textContent = "Checking service status...";
    healthLatency.classList.add("hidden");
    refreshHealthBtn.disabled = true;

    const started = performance.now();
    try {
      const res = await fetch(API_ENDPOINTS.healthz, { method: "GET" });
      const elapsedMs = Math.round(performance.now() - started);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      await res.json();
      healthDot.className = "status-dot";
      healthStatusText.textContent = "All Systems Operational · Calendar, Drive & Email Sync Ready";
      healthLatency.textContent = `${elapsedMs} ms`;
      healthLatency.classList.remove("hidden");
    } catch (err) {
      healthDot.className = "status-dot offline";
      healthStatusText.textContent = `Service Unavailable (${err.message || "Error"})`;
    } finally {
      refreshHealthBtn.disabled = false;
    }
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

  function renderStatusBadge(status) {
    const span = document.createElement("span");
    if (status === "success") {
      span.className = "badge badge-success";
      span.textContent = "Confirmed";
    } else if (status === "conflict") {
      span.className = "badge badge-warning";
      span.textContent = "Slot Unavailable";
    } else if (status === "pending") {
      span.className = "badge badge-warning";
      span.textContent = "Pending";
    } else {
      span.className = "badge badge-error";
      span.textContent = "Failed";
    }
    return span;
  }

  function formatDetails(log) {
    if (log.status === "success") {
      return "Calendar invite & Drive summary sent";
    }
    if (log.status === "conflict") {
      return log.details || "This time slot is already booked.";
    }
    return log.details || "Unable to complete booking";
  }

  function updateKpis(logs) {
    const total = logs.length;
    const confirmed = logs.filter((l) => l.status === "success").length;
    const conflicts = logs.filter((l) => l.status === "conflict").length;
    if (kpiTotal) kpiTotal.textContent = String(total);
    if (kpiConfirmed) kpiConfirmed.textContent = String(confirmed);
    if (kpiConflicts) kpiConflicts.textContent = String(conflicts);
  }

  function renderLogsTable(logs) {
    updateKpis(logs);
    logsTbody.innerHTML = "";
    if (!logs || logs.length === 0) {
      const tr = document.createElement("tr");
      tr.className = "empty-row";
      const td = document.createElement("td");
      td.colSpan = 7;
      td.textContent = "No bookings scheduled for your account yet. Use the form above to book your first meeting.";
      tr.appendChild(td);
      logsTbody.appendChild(tr);
      return;
    }

    for (const log of logs) {
      const tr = document.createElement("tr");

      const tsTd = document.createElement("td");
      tsTd.textContent = log.createdAt ? new Date(log.createdAt).toLocaleString() : "—";
      tr.appendChild(tsTd);

      const titleTd = document.createElement("td");
      titleTd.textContent = log.eventTitle || "—";
      tr.appendChild(titleTd);

      const emailTd = document.createElement("td");
      emailTd.textContent = log.email || "—";
      tr.appendChild(emailTd);

      const statusTd = document.createElement("td");
      statusTd.appendChild(renderStatusBadge(log.status));
      tr.appendChild(statusTd);

      tr.appendChild(createLinkCell(log.calendarLink, "View Event"));
      tr.appendChild(createLinkCell(log.fileLink, "View Summary"));

      const detailTd = document.createElement("td");
      detailTd.textContent = formatDetails(log);
      tr.appendChild(detailTd);

      logsTbody.appendChild(tr);
    }
  }

  async function loadDynamoLogs() {
    refreshLogsBtn.disabled = true;
    try {
      const res = await fetch(`${API_ENDPOINTS.logs}?limit=50`, { method: "GET" });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      const allLogs = data.logs || [];
      const userEmail = (activeUser?.email || "").trim().toLowerCase();
      const scopedLogs = userEmail
        ? allLogs.filter((item) => String(item.email || "").trim().toLowerCase() === userEmail)
        : allLogs;
      renderLogsTable(scopedLogs);
    } catch (err) {
      logsTbody.innerHTML = "";
      const tr = document.createElement("tr");
      tr.className = "empty-row";
      const td = document.createElement("td");
      td.colSpan = 7;
      td.textContent = `Unable to load bookings: ${err.message}`;
      tr.appendChild(td);
      logsTbody.appendChild(tr);
    } finally {
      refreshLogsBtn.disabled = false;
    }
  }

  function renderSession(user) {
    activeUser = user;
    if (user) {
      authView.classList.add("hidden");
      portalView.classList.remove("hidden");
      userDisplayEmail.textContent = user.email;
      const cleanName = deriveDisplayName(user);
      if (!reqName.value && cleanName) reqName.value = cleanName;
      if (!reqEmail.value && user.email) reqEmail.value = user.email;
      checkBackendHealth();
      loadDynamoLogs();
    } else {
      portalView.classList.add("hidden");
      authView.classList.remove("hidden");
    }
  }

  function showFormFeedback(message, variant) {
    formFeedback.textContent = message;
    formFeedback.className = `alert alert-${variant}`;
    formFeedback.classList.remove("hidden");
  }

  // Event Listeners
  tabLogin.addEventListener("click", () => setAuthMode("login"));
  tabRegister.addEventListener("click", () => setAuthMode("register"));
  refreshHealthBtn.addEventListener("click", checkBackendHealth);
  refreshLogsBtn.addEventListener("click", loadDynamoLogs);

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

  resetFormBtn.addEventListener("click", () => {
    hubForm.reset();
    setDefaultDateTime();
    formFeedback.classList.add("hidden");
  });

  hubForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (isSubmitting) return;
    formFeedback.classList.add("hidden");

    if (!reqName.value.trim() || !reqEmail.value.trim() || !reqTitle.value.trim() || !reqDatetime.value) {
      showFormFeedback("Please fill out Full Name, Email, Meeting Title, and Date & Time.", "error");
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

    isSubmitting = true;
    submitRequestBtn.disabled = true;
    submitRequestBtn.innerHTML = '<span class="spinner" aria-hidden="true"></span>Scheduling...';

    try {
      const response = await fetch(API_ENDPOINTS.trigger, {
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
        showFormFeedback(conflictMsg, "warning");
        loadDynamoLogs();
        return;
      }

      if (!response.ok) {
        throw new Error(data.message || `Backend returned HTTP ${response.status}`);
      }

      resultsEmpty.classList.add("hidden");
      resultsContent.classList.remove("hidden");
      resultExecutionId.textContent = data.requestId || "Confirmed";
      resultCalendarLink.href = data.calendarLink || "#";
      resultDriveLink.href = data.fileLink || "#";
      resultGmailStatus.textContent = `Dispatched to ${payload.email}`;

      showFormFeedback(
        "Booking confirmed (200 OK)! Calendar invite, Drive summary, and Gmail confirmation sent.",
        "success"
      );
      loadDynamoLogs();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to reach AWS backend.";
      showFormFeedback(`Request failed: ${msg}`, "error");
      loadDynamoLogs();
    } finally {
      isSubmitting = false;
      submitRequestBtn.disabled = false;
      submitRequestBtn.textContent = "Schedule Meeting";
    }
  });

  // Init
  setDefaultDateTime();
  setAuthMode("login");
  authService.init().then((user) => renderSession(user));
})();
