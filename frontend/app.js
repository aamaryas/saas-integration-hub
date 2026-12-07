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
    THEME: "saas_hub_theme",
  };

  const PRESETS = {
    "quick-sync": {
      duration: "15",
      title: "Quick Alignment Sync",
      notes: "Agenda:\n- Status check-in\n- Immediate blockers\n- Next action owners",
    },
    "product-demo": {
      duration: "30",
      title: "Platform Walkthrough & Q&A",
      notes: "Agenda:\n- Live workflow walkthrough\n- Integration requirements\n- Open Q&A",
    },
    "strategy-session": {
      duration: "60",
      title: "Architecture & Roadmap Strategy",
      notes: "Agenda:\n- Objectives & milestones\n- Technical architecture review\n- Delivery timeline",
    },
  };

  const TIME_SLOT_HOURS = [9, 10, 11, 12, 13, 14, 15, 16, 17];
  const PRESET_TITLES = new Set(Object.values(PRESETS).map((p) => p.title));
  const PRESET_NOTES = new Set(Object.values(PRESETS).map((p) => p.notes));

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
  const toastContainer = document.getElementById("toast-container");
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

  const themeToggleBtn = document.getElementById("theme-toggle-btn");
  const authThemeToggleBtn = document.getElementById("auth-theme-toggle-btn");
  const shareLinkBtn = document.getElementById("share-link-btn");
  const userPill = document.getElementById("user-pill");
  const userDisplayEmail = document.getElementById("user-display-email");
  const logoutBtn = document.getElementById("logout-btn");
  const guestSigninBtn = document.getElementById("guest-signin-btn");

  const guestHero = document.getElementById("guest-hero");
  const guestHeroTitle = document.getElementById("guest-hero-title");
  const telemetryStrip = document.getElementById("telemetry-strip");
  const bookingsSection = document.getElementById("bookings-section");

  const healthDot = document.getElementById("health-dot");
  const healthStatusText = document.getElementById("health-status-text");
  const healthLatency = document.getElementById("health-latency");
  const refreshHealthBtn = document.getElementById("refresh-health-btn");

  const bookingCard = document.getElementById("booking-card");
  const presetCards = document.querySelectorAll(".preset-card");
  const timezoneText = document.getElementById("timezone-text");
  const calPrevBtn = document.getElementById("cal-prev-btn");
  const calNextBtn = document.getElementById("cal-next-btn");
  const calMonthLabel = document.getElementById("cal-month-label");
  const calDays = document.getElementById("cal-days");
  const selectedDateLabel = document.getElementById("selected-date-label");
  const timeSlotsGrid = document.getElementById("time-slots-grid");

  const hubForm = document.getElementById("hub-request-form");
  const reqName = document.getElementById("req-name");
  const reqEmail = document.getElementById("req-email");
  const reqTitle = document.getElementById("req-title");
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
  const resultIcsBtn = document.getElementById("result-ics-btn");
  const resultCopyDriveBtn = document.getElementById("result-copy-drive-btn");

  const logsTbody = document.getElementById("logs-tbody");
  const refreshLogsBtn = document.getElementById("refresh-logs-btn");
  const logsSearchInput = document.getElementById("logs-search-input");
  const filterPills = document.querySelectorAll(".filter-pill");
  const exportCsvBtn = document.getElementById("export-csv-btn");
  const kpiTotal = document.getElementById("kpi-total");
  const kpiConfirmed = document.getElementById("kpi-confirmed");
  const kpiConflicts = document.getElementById("kpi-conflicts");

  // State
  const urlParams = new URLSearchParams(window.location.search);
  const guestHandle = (urlParams.get("book") || "").trim();
  const isGuestMode = Boolean(guestHandle);

  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(0, 0, 0, 0);

  let authMode = "login";
  let isSubmitting = false;
  let activeUser = null;
  let selectedDate = new Date(tomorrow);
  let viewYear = selectedDate.getFullYear();
  let viewMonth = selectedDate.getMonth();
  let selectedHour = 10;
  let allServerLogs = [];
  let userScopedLogs = [];
  let currentFilteredLogs = [];
  let searchQuery = "";
  let statusFilter = "all";
  let latestBooking = null;

  function showToast(message) {
    if (!toastContainer) return;
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.textContent = message;
    toastContainer.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 2600);
  }

  async function copyText(text, successMsg) {
    if (!text || text === "#") return;
    try {
      await navigator.clipboard.writeText(text);
      showToast(successMsg);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      showToast(successMsg);
    }
  }

  function applyTheme(theme) {
    const resolved = theme === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", resolved);
    localStorage.setItem(STORAGE_KEYS.THEME, resolved);
    for (const btn of [themeToggleBtn, authThemeToggleBtn]) {
      if (!btn) continue;
      const sun = btn.querySelector(".icon-sun");
      const moon = btn.querySelector(".icon-moon");
      if (sun) sun.classList.toggle("hidden", resolved !== "dark");
      if (moon) moon.classList.toggle("hidden", resolved === "dark");
    }
  }

  function initTheme() {
    const saved = localStorage.getItem(STORAGE_KEYS.THEME);
    applyTheme(saved === "dark" ? "dark" : "light");
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute("data-theme");
    applyTheme(current === "dark" ? "light" : "dark");
  }

  function formatTimezone() {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      const offsetMin = -new Date().getTimezoneOffset();
      const sign = offsetMin >= 0 ? "+" : "-";
      const absHours = Math.floor(Math.abs(offsetMin) / 60);
      const absMins = Math.abs(offsetMin) % 60;
      const gmt = absMins
        ? `GMT${sign}${absHours}:${String(absMins).padStart(2, "0")}`
        : `GMT${sign}${absHours}`;
      return `${tz} (${gmt})`;
    } catch {
      return "UTC (GMT+0)";
    }
  }

  function deriveDisplayName(user) {
    if (user.name && user.name.trim()) return user.name.trim();
    const localPart = (user.email || "").split("@")[0] || "";
    return localPart
      .replace(/[._-]+/g, " ")
      .replace(/\b\w/g, (ch) => ch.toUpperCase())
      .trim();
  }

  function formatHandleName(handle) {
    return handle
      .replace(/[._-]+/g, " ")
      .replace(/\b\w/g, (ch) => ch.toUpperCase())
      .trim();
  }

  function toDateKey(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function formatHourLabel(hour24) {
    const suffix = hour24 >= 12 ? "PM" : "AM";
    const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
    return `${String(hour12).padStart(2, "0")}:00 ${suffix}`;
  }

  function getBookedHoursForDate(dateKey) {
    const booked = new Set();
    for (const log of allServerLogs) {
      if (log.status !== "success") continue;
      const rawTime = log.startTime || log.createdAt;
      if (!rawTime) continue;
      const dt = new Date(rawTime);
      if (Number.isNaN(dt.getTime())) continue;
      if (toDateKey(dt) === dateKey) {
        booked.add(dt.getHours());
      }
    }
    return booked;
  }

  function renderCalendar() {
    if (!calDays || !calMonthLabel) return;
    const monthDate = new Date(viewYear, viewMonth, 1);
    calMonthLabel.textContent = monthDate.toLocaleDateString(undefined, {
      month: "long",
      year: "numeric",
    });

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayKey = toDateKey(today);
    const selectedKey = toDateKey(selectedDate);

    const firstWeekday = monthDate.getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();

    calDays.innerHTML = "";
    for (let i = 0; i < firstWeekday; i += 1) {
      const spacer = document.createElement("span");
      spacer.className = "cal-day-empty";
      calDays.appendChild(spacer);
    }

    for (let day = 1; day <= daysInMonth; day += 1) {
      const cellDate = new Date(viewYear, viewMonth, day);
      const cellKey = toDateKey(cellDate);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cal-day-btn";
      btn.textContent = String(day);
      btn.setAttribute("aria-label", cellDate.toDateString());

      if (cellKey === todayKey) btn.classList.add("is-today");
      if (cellKey === selectedKey) btn.classList.add("is-selected");
      if (cellDate < today) {
        btn.disabled = true;
      } else {
        btn.addEventListener("click", () => {
          selectedDate = cellDate;
          renderCalendar();
          renderTimeSlots();
        });
      }
      calDays.appendChild(btn);
    }
  }

  function renderTimeSlots() {
    if (!timeSlotsGrid || !selectedDateLabel) return;
    selectedDateLabel.textContent = selectedDate.toLocaleDateString(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
    });

    const dateKey = toDateKey(selectedDate);
    const bookedHours = getBookedHoursForDate(dateKey);

    const now = new Date();
    const isTodaySelected = toDateKey(now) === dateKey;

    if (bookedHours.has(selectedHour) || (isTodaySelected && selectedHour <= now.getHours())) {
      const firstOpen = TIME_SLOT_HOURS.find(
        (h) => !bookedHours.has(h) && !(isTodaySelected && h <= now.getHours())
      );
      if (firstOpen !== undefined) selectedHour = firstOpen;
    }

    timeSlotsGrid.innerHTML = "";
    for (const hour of TIME_SLOT_HOURS) {
      const isBooked = bookedHours.has(hour);
      const isPastHour = isTodaySelected && hour <= now.getHours();
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "slot-btn";
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", String(selectedHour === hour && !isBooked && !isPastHour));

      const labelSpan = document.createElement("span");
      labelSpan.textContent = formatHourLabel(hour);
      btn.appendChild(labelSpan);

      if (isBooked) {
        btn.classList.add("is-booked");
        btn.disabled = true;
        const tag = document.createElement("span");
        tag.className = "slot-booked-tag";
        tag.textContent = "Booked";
        btn.appendChild(tag);
      } else if (isPastHour) {
        btn.disabled = true;
      } else {
        if (selectedHour === hour) btn.classList.add("is-selected");
        btn.addEventListener("click", () => {
          selectedHour = hour;
          renderTimeSlots();
        });
      }

      timeSlotsGrid.appendChild(btn);
    }
  }

  function selectPreset(presetKey, forceFill = false) {
    const preset = PRESETS[presetKey];
    if (!preset) return;
    presetCards.forEach((card) => {
      card.classList.toggle("active", card.dataset.preset === presetKey);
    });
    reqDuration.value = preset.duration;

    const currentTitle = reqTitle.value.trim();
    if (forceFill || !currentTitle || PRESET_TITLES.has(currentTitle)) {
      reqTitle.value = preset.title;
    }

    const currentNotes = reqNotes.value.trim();
    if (forceFill || !currentNotes || PRESET_NOTES.has(currentNotes)) {
      reqNotes.value = preset.notes;
    }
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
    if (!healthDot || !healthStatusText) return;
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

  function toIcsTimestamp(date) {
    return date.toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  }

  function downloadIcs(booking) {
    const start = booking.startTime ? new Date(booking.startTime) : new Date(booking.createdAt || Date.now());
    const durationMin = Number(booking.durationMinutes || reqDuration.value || 60);
    const end = booking.endTime ? new Date(booking.endTime) : new Date(start.getTime() + durationMin * 60000);
    const uid = `${booking.id || Date.now()}@saas-integration-hub`;
    const summary = (booking.eventTitle || "Scheduled Meeting").replace(/[\r\n]+/g, " ");
    const descParts = [
      booking.description || "",
      booking.calendarLink ? `Calendar: ${booking.calendarLink}` : "",
      booking.fileLink ? `Summary Doc: ${booking.fileLink}` : "",
    ].filter(Boolean);
    const description = descParts.join("\\n").replace(/\r?\n/g, "\\n");

    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//SaaS Integration Hub//EN",
      "CALSCALE:GREGORIAN",
      "BEGIN:VEVENT",
      `UID:${uid}`,
      `DTSTAMP:${toIcsTimestamp(new Date())}`,
      `DTSTART:${toIcsTimestamp(start)}`,
      `DTEND:${toIcsTimestamp(end)}`,
      `SUMMARY:${summary}`,
      `DESCRIPTION:${description}`,
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");

    const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const slug = summary.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "meeting";
    a.href = url;
    a.download = `${slug}.ics`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast("Calendar file downloaded");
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

  function makeSvgIcon(pathMarkup) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", "14");
    svg.setAttribute("height", "14");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.75");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    svg.innerHTML = pathMarkup;
    return svg;
  }

  function rescheduleBooking(log) {
    if (log.name) reqName.value = log.name;
    if (log.email) reqEmail.value = log.email;
    if (log.eventTitle) reqTitle.value = log.eventTitle;
    if (log.description) reqNotes.value = log.description;
    bookingCard.scrollIntoView({ behavior: "smooth", block: "start" });
    reqTitle.focus();
    showToast("Form pre-filled for rescheduling");
  }

  function renderFilteredLogs() {
    const q = searchQuery.trim().toLowerCase();
    currentFilteredLogs = userScopedLogs.filter((log) => {
      const matchesStatus = statusFilter === "all" || log.status === statusFilter;
      if (!matchesStatus) return false;
      if (!q) return true;
      const title = String(log.eventTitle || "").toLowerCase();
      const email = String(log.email || "").toLowerCase();
      return title.includes(q) || email.includes(q);
    });

    logsTbody.innerHTML = "";
    if (currentFilteredLogs.length === 0) {
      const tr = document.createElement("tr");
      tr.className = "empty-row";
      const td = document.createElement("td");
      td.colSpan = 8;
      td.textContent =
        userScopedLogs.length === 0
          ? "No bookings scheduled for your account yet. Use the form above to book your first meeting."
          : "No bookings match the current search or filter.";
      tr.appendChild(td);
      logsTbody.appendChild(tr);
      return;
    }

    for (const log of currentFilteredLogs) {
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

      const actionsTd = document.createElement("td");
      const wrap = document.createElement("div");
      wrap.className = "row-actions";

      if (log.status === "success") {
        const icsBtn = document.createElement("button");
        icsBtn.type = "button";
        icsBtn.className = "icon-btn";
        icsBtn.title = "Download .ics calendar file";
        icsBtn.setAttribute("aria-label", "Download .ics calendar file");
        icsBtn.appendChild(
          makeSvgIcon('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" x2="12" y1="15" y2="3"></line>')
        );
        icsBtn.addEventListener("click", () => downloadIcs(log));
        wrap.appendChild(icsBtn);

        if (log.fileLink) {
          const copyBtn = document.createElement("button");
          copyBtn.type = "button";
          copyBtn.className = "icon-btn";
          copyBtn.title = "Copy Drive summary link";
          copyBtn.setAttribute("aria-label", "Copy Drive summary link");
          copyBtn.appendChild(
            makeSvgIcon('<rect width="14" height="14" x="8" y="8" rx="2" ry="2"></rect><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"></path>')
          );
          copyBtn.addEventListener("click", () => copyText(log.fileLink, "Copied"));
          wrap.appendChild(copyBtn);
        }
      }

      const reschedBtn = document.createElement("button");
      reschedBtn.type = "button";
      reschedBtn.className = "icon-btn";
      reschedBtn.title = "Reschedule meeting";
      reschedBtn.setAttribute("aria-label", "Reschedule meeting");
      reschedBtn.appendChild(
        makeSvgIcon('<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"></path><path d="M21 3v5h-5"></path><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"></path><path d="M8 16H3v5"></path>')
      );
      reschedBtn.addEventListener("click", () => rescheduleBooking(log));
      wrap.appendChild(reschedBtn);

      actionsTd.appendChild(wrap);
      tr.appendChild(actionsTd);

      logsTbody.appendChild(tr);
    }
  }

  function exportFilteredCsv() {
    if (currentFilteredLogs.length === 0) {
      showToast("No bookings to export");
      return;
    }
    const headers = [
      "Date & Time",
      "Meeting Title",
      "Attendee",
      "Status",
      "Calendar Link",
      "Summary Doc Link",
      "Details",
    ];
    const escapeCell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = currentFilteredLogs.map((log) =>
      [
        log.createdAt ? new Date(log.createdAt).toISOString() : "",
        log.eventTitle || "",
        log.email || "",
        log.status === "success" ? "Confirmed" : log.status === "conflict" ? "Slot Unavailable" : "Failed",
        log.calendarLink || "",
        log.fileLink || "",
        formatDetails(log),
      ]
        .map(escapeCell)
        .join(",")
    );

    const csv = [headers.map(escapeCell).join(","), ...rows].join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "scheduled-bookings.csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast("CSV exported");
  }

  async function loadServerLogs() {
    if (refreshLogsBtn) refreshLogsBtn.disabled = true;
    try {
      const res = await fetch(`${API_ENDPOINTS.logs}?limit=50`, { method: "GET" });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      allServerLogs = data.logs || [];
      renderTimeSlots();

      if (!isGuestMode) {
        const userEmail = (activeUser?.email || "").trim().toLowerCase();
        userScopedLogs = userEmail
          ? allServerLogs.filter((item) => String(item.email || "").trim().toLowerCase() === userEmail)
          : allServerLogs;
        updateKpis(userScopedLogs);
        renderFilteredLogs();
      }
    } catch (err) {
      if (!isGuestMode && logsTbody) {
        logsTbody.innerHTML = "";
        const tr = document.createElement("tr");
        tr.className = "empty-row";
        const td = document.createElement("td");
        td.colSpan = 8;
        td.textContent = `Unable to load bookings: ${err.message}`;
        tr.appendChild(td);
        logsTbody.appendChild(tr);
      }
    } finally {
      if (refreshLogsBtn) refreshLogsBtn.disabled = false;
    }
  }

  function enterGuestMode() {
    authView.classList.add("hidden");
    portalView.classList.remove("hidden");
    portalView.classList.add("guest-mode");

    guestHero.classList.remove("hidden");
    guestHeroTitle.textContent = `Book a meeting with ${formatHandleName(guestHandle)}`;

    telemetryStrip.classList.add("hidden");
    bookingsSection.classList.add("hidden");
    shareLinkBtn.classList.add("hidden");
    userPill.classList.add("hidden");
    logoutBtn.classList.add("hidden");
    guestSigninBtn.classList.remove("hidden");

    renderCalendar();
    renderTimeSlots();
    loadServerLogs();
  }

  function renderSession(user) {
    activeUser = user;
    if (isGuestMode) {
      enterGuestMode();
      return;
    }

    portalView.classList.remove("guest-mode");
    guestHero.classList.add("hidden");
    telemetryStrip.classList.remove("hidden");
    bookingsSection.classList.remove("hidden");
    shareLinkBtn.classList.remove("hidden");
    userPill.classList.remove("hidden");
    logoutBtn.classList.remove("hidden");
    guestSigninBtn.classList.add("hidden");

    if (user) {
      authView.classList.add("hidden");
      portalView.classList.remove("hidden");
      userDisplayEmail.textContent = user.email;
      const cleanName = deriveDisplayName(user);
      if (!reqName.value && cleanName) reqName.value = cleanName;
      if (!reqEmail.value && user.email) reqEmail.value = user.email;
      renderCalendar();
      renderTimeSlots();
      checkBackendHealth();
      loadServerLogs();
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
  if (themeToggleBtn) themeToggleBtn.addEventListener("click", toggleTheme);
  if (authThemeToggleBtn) authThemeToggleBtn.addEventListener("click", toggleTheme);

  if (shareLinkBtn) {
    shareLinkBtn.addEventListener("click", () => {
      const emailPrefix = (activeUser?.email || "team").split("@")[0].toLowerCase().replace(/[^a-z0-9._-]+/g, "-");
      const baseOrigin = window.location.origin.startsWith("http")
        ? window.location.origin
        : "https://saas-hub-cloud.vercel.app";
      const shareUrl = `${baseOrigin}/?book=${encodeURIComponent(emailPrefix)}`;
      copyText(shareUrl, "Link copied");
    });
  }

  if (guestSigninBtn) {
    guestSigninBtn.addEventListener("click", () => {
      window.location.href = window.location.pathname;
    });
  }

  tabLogin.addEventListener("click", () => setAuthMode("login"));
  tabRegister.addEventListener("click", () => setAuthMode("register"));
  refreshHealthBtn.addEventListener("click", checkBackendHealth);
  refreshLogsBtn.addEventListener("click", loadServerLogs);

  calPrevBtn.addEventListener("click", () => {
    viewMonth -= 1;
    if (viewMonth < 0) {
      viewMonth = 11;
      viewYear -= 1;
    }
    renderCalendar();
  });

  calNextBtn.addEventListener("click", () => {
    viewMonth += 1;
    if (viewMonth > 11) {
      viewMonth = 0;
      viewYear += 1;
    }
    renderCalendar();
  });

  presetCards.forEach((card) => {
    card.addEventListener("click", () => {
      selectPreset(card.dataset.preset, false);
    });
  });

  if (logsSearchInput) {
    logsSearchInput.addEventListener("input", () => {
      searchQuery = logsSearchInput.value;
      renderFilteredLogs();
    });
  }

  filterPills.forEach((pill) => {
    pill.addEventListener("click", () => {
      statusFilter = pill.dataset.statusFilter || "all";
      filterPills.forEach((p) => p.classList.toggle("active", p === pill));
      renderFilteredLogs();
    });
  });

  if (exportCsvBtn) {
    exportCsvBtn.addEventListener("click", exportFilteredCsv);
  }

  if (resultIcsBtn) {
    resultIcsBtn.addEventListener("click", () => {
      if (latestBooking) downloadIcs(latestBooking);
    });
  }

  if (resultCopyDriveBtn) {
    resultCopyDriveBtn.addEventListener("click", () => {
      copyText(resultDriveLink.href, "Copied");
    });
  }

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
    selectedDate = new Date(tomorrow);
    viewYear = selectedDate.getFullYear();
    viewMonth = selectedDate.getMonth();
    selectedHour = 10;
    selectPreset("strategy-session", true);
    renderCalendar();
    renderTimeSlots();
    formFeedback.classList.add("hidden");
  });

  hubForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (isSubmitting) return;
    formFeedback.classList.add("hidden");

    if (!reqName.value.trim() || !reqEmail.value.trim() || !reqTitle.value.trim()) {
      showFormFeedback("Please fill out Full Name, Email, and Meeting Title.", "error");
      return;
    }

    const startDate = new Date(
      selectedDate.getFullYear(),
      selectedDate.getMonth(),
      selectedDate.getDate(),
      selectedHour,
      0,
      0,
      0
    );
    const durationMinutes = Number(reqDuration.value || 60);
    const endDate = new Date(startDate.getTime() + durationMinutes * 60 * 1000);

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
    submitRequestBtn.innerHTML = '<span class="spinner" aria-hidden="true"></span><span>Scheduling...</span>';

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
        loadServerLogs();
        return;
      }

      if (!response.ok) {
        throw new Error(data.message || `Backend returned HTTP ${response.status}`);
      }

      latestBooking = {
        id: data.requestId || String(Date.now()),
        eventTitle: payload.eventTitle,
        startTime: payload.startTime,
        endTime: payload.endTime,
        durationMinutes,
        description: payload.description,
        calendarLink: data.calendarLink || "",
        fileLink: data.fileLink || "",
      };

      resultsEmpty.classList.add("hidden");
      resultsContent.classList.remove("hidden");
      resultExecutionId.textContent = latestBooking.id;
      resultCalendarLink.href = latestBooking.calendarLink || "#";
      resultDriveLink.href = latestBooking.fileLink || "#";
      resultGmailStatus.textContent = `Dispatched to ${payload.email}`;

      showFormFeedback(
        "Meeting confirmed! Calendar invite, Drive summary, and Gmail confirmation sent.",
        "success"
      );
      loadServerLogs();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to reach scheduling service.";
      showFormFeedback(`Request failed: ${msg}`, "error");
      loadServerLogs();
    } finally {
      isSubmitting = false;
      submitRequestBtn.disabled = false;
      submitRequestBtn.innerHTML =
        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="18" x="3" y="4" rx="2" ry="2"></rect><line x1="16" x2="16" y1="2" y2="6"></line><line x1="8" x2="8" y1="2" y2="6"></line><line x1="3" x2="21" y1="10" y2="10"></line><path d="m9 16 2 2 4-4"></path></svg><span>Schedule Meeting</span>';
    }
  });

  // Init
  initTheme();
  if (timezoneText) timezoneText.textContent = formatTimezone();
  selectPreset("strategy-session", false);
  setAuthMode("login");
  authService.init().then((user) => renderSession(user));
})();
