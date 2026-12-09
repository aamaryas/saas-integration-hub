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
      duration: 15,
      title: "Quick Sync",
      notes: "Agenda:\n- Status check-in\n- Blockers\n- Next steps",
    },
    "product-demo": {
      duration: 30,
      title: "Product Demo",
      notes: "Agenda:\n- Platform walkthrough\n- Integration review\n- Q&A",
    },
    "strategy-session": {
      duration: 60,
      title: "Strategy Session",
      notes: "Agenda:\n- Goals & scope\n- Architecture review\n- Milestones",
    },
  };

  const QUICK_SLOT_MINUTES = Array.from({ length: 48 }, (_, i) => i * 30);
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
        throw new Error("Invalid email or password.");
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
  const portalShell = document.getElementById("app-shell-portal");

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
  const guestThemeToggleBtn = document.getElementById("guest-theme-toggle-btn");
  const themeLabel = document.getElementById("theme-label");

  const navSchedule = document.getElementById("nav-schedule");
  const navBookings = document.getElementById("nav-bookings");
  const navPublicLink = document.getElementById("nav-public-link");
  const navBookingsCount = document.getElementById("nav-bookings-count");

  const healthStatusBtn = document.getElementById("health-status-btn");
  const healthDot = document.getElementById("health-dot");
  const healthStatusText = document.getElementById("health-status-text");
  const healthLatency = document.getElementById("health-latency");

  const userDisplayEmail = document.getElementById("user-display-email");
  const logoutBtn = document.getElementById("logout-btn");

  const guestTopbar = document.getElementById("guest-topbar");
  const guestTopbarLabel = document.getElementById("guest-topbar-label");
  const guestSigninBtn = document.getElementById("guest-signin-btn");

  const viewSchedule = document.getElementById("view-schedule");
  const viewBookings = document.getElementById("view-bookings");
  const scheduleHeading = document.getElementById("schedule-heading");

  const confirmationCard = document.getElementById("confirmation-card");
  const confirmTitle = document.getElementById("confirm-title");
  const confirmId = document.getElementById("confirm-id");
  const confirmMeta = document.getElementById("confirm-meta");
  const confirmCalendarLink = document.getElementById("confirm-calendar-link");
  const confirmDriveLink = document.getElementById("confirm-drive-link");
  const confirmIcsBtn = document.getElementById("confirm-ics-btn");
  const confirmCopyDocBtn = document.getElementById("confirm-copy-doc-btn");
  const confirmCloseBtn = document.getElementById("confirm-close-btn");

  const presetBtns = document.querySelectorAll("#preset-group .segmented-btn");
  const hubForm = document.getElementById("hub-request-form");
  const reqTitle = document.getElementById("req-title");
  const reqName = document.getElementById("req-name");
  const reqEmail = document.getElementById("req-email");
  const reqNotes = document.getElementById("req-notes");
  const formFeedback = document.getElementById("form-feedback");
  const submitRequestBtn = document.getElementById("submit-request-btn");
  const resetFormBtn = document.getElementById("reset-form-btn");

  const calPrevBtn = document.getElementById("cal-prev-btn");
  const calNextBtn = document.getElementById("cal-next-btn");
  const calMonthLabel = document.getElementById("cal-month-label");
  const calDays = document.getElementById("cal-days");
  const selectedDateLabel = document.getElementById("selected-date-label");
  const timezoneText = document.getElementById("timezone-text");
  const meetingRangeDisplay = document.getElementById("meeting-range-display");
  const customTimeInput = document.getElementById("custom-time-input");
  const slotValidationMsg = document.getElementById("slot-validation-msg");
  const timeSlotsList = document.getElementById("time-slots-list");
  const customDurationRow = document.getElementById("custom-duration-row");
  const customDurationInput = document.getElementById("custom-duration-input");
  const durationFormatted = document.getElementById("duration-formatted");

  const refreshLogsBtn = document.getElementById("refresh-logs-btn");
  const exportCsvBtn = document.getElementById("export-csv-btn");
  const kpiTotal = document.getElementById("kpi-total");
  const kpiConfirmed = document.getElementById("kpi-confirmed");
  const kpiConflicts = document.getElementById("kpi-conflicts");
  const logsSearchInput = document.getElementById("logs-search-input");
  const statusFilterBtns = document.querySelectorAll("[data-status-filter]");
  const logsTbody = document.getElementById("logs-tbody");

  // State
  const urlParams = new URLSearchParams(window.location.search);
  const guestHandle = (urlParams.get("book") || "").trim();
  const isGuestMode = Boolean(guestHandle);

  const todayInit = new Date();
  todayInit.setHours(0, 0, 0, 0);

  let authMode = "login";
  let isSubmitting = false;
  let activeUser = null;
  let selectedPresetKey = "strategy-session";
  let selectedDuration = 60;
  let selectedDate = new Date(todayInit);
  let viewYear = selectedDate.getFullYear();
  let viewMonth = selectedDate.getMonth();
  let selectedTimeMinutes = null;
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
    }, 2400);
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
    if (themeLabel) {
      themeLabel.textContent = resolved === "dark" ? "Light mode" : "Dark mode";
    }
    for (const btn of [themeToggleBtn, authThemeToggleBtn, guestThemeToggleBtn]) {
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

  function detectTimezone() {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      return "UTC";
    }
  }

  function deriveDisplayName(user) {
    if (user.name && user.name.trim() && user.name.trim().toLowerCase() !== "a mar") {
      return user.name.trim();
    }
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

  function normalizeHostHandle(raw) {
    const cleaned = String(raw || "").trim().toLowerCase();
    if (!cleaned) return "";
    const localPart = cleaned.includes("@") ? cleaned.split("@")[0] : cleaned;
    return localPart.replace(/[^a-z0-9._-]+/g, "-");
  }

  function toDateKey(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function isValidDuration(mins) {
    return Number.isFinite(mins) && mins >= 5 && mins <= 480;
  }

  function formatDuration(mins) {
    const clean = Math.round(Number(mins) || 0);
    if (clean < 60) return `${clean}m`;
    const hours = Math.floor(clean / 60);
    const rem = clean % 60;
    return rem === 0 ? `${hours}h` : `${hours}h ${rem}m`;
  }

  function formatMinutesToHHMM(totalMinutes) {
    const normalized = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
    const h = Math.floor(normalized / 60);
    const m = normalized % 60;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  }

  function parseHHMMToMinutes(val) {
    if (typeof val !== "string") return null;
    const match = /^(\d{1,2}):(\d{2})$/.exec(val.trim());
    if (!match) return null;
    const h = Number(match[1]);
    const m = Number(match[2]);
    if (h < 0 || h > 23 || m < 0 || m > 59) return null;
    return h * 60 + m;
  }

  function getSlotStartMs(date, totalMinutes) {
    const normalized = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
    const hour24 = Math.floor(normalized / 60);
    const minute = normalized % 60;
    return new Date(
      date.getFullYear(),
      date.getMonth(),
      date.getDate(),
      hour24,
      minute,
      0,
      0
    ).getTime();
  }

  function formatMeetingRange(date, startMinutes, durationMinutes) {
    const durLabel = isValidDuration(durationMinutes) ? formatDuration(durationMinutes) : "Invalid";
    if (startMinutes === null || !Number.isFinite(startMinutes)) {
      return `Select time · ${durLabel}`;
    }
    const startStr = formatMinutesToHHMM(startMinutes);
    if (!isValidDuration(durationMinutes)) {
      return `${startStr} · ${durLabel}`;
    }
    const startMs = getSlotStartMs(date, startMinutes);
    const endDate = new Date(startMs + durationMinutes * 60 * 1000);
    const endStr = `${String(endDate.getHours()).padStart(2, "0")}:${String(endDate.getMinutes()).padStart(2, "0")}`;
    const nextDay = toDateKey(endDate) !== toDateKey(date) ? " (+1d)" : "";
    return `${startStr} – ${endStr}${nextDay} · ${durLabel}`;
  }

  function isSlotInPast(date, totalMinutes) {
    if (totalMinutes === null || !Number.isFinite(totalMinutes)) return true;
    return getSlotStartMs(date, totalMinutes) <= Date.now() + 5 * 60 * 1000;
  }

  function isSlotBooked(date, totalMinutes, durationMinutes) {
    if (totalMinutes === null || !Number.isFinite(totalMinutes)) return false;
    const safeDur = isValidDuration(durationMinutes) ? durationMinutes : 60;
    const slotStartMs = getSlotStartMs(date, totalMinutes);
    const slotEndMs = slotStartMs + safeDur * 60 * 1000;

    for (const log of allServerLogs) {
      if (log.status !== "success") continue;
      const rawStart = log.startTime || log.createdAt;
      if (!rawStart) continue;
      const bStart = new Date(rawStart).getTime();
      if (Number.isNaN(bStart)) continue;
      let bEnd = log.endTime ? new Date(log.endTime).getTime() : bStart + 60 * 60 * 1000;
      if (Number.isNaN(bEnd) || bEnd <= bStart) {
        bEnd = bStart + 60 * 60 * 1000;
      }
      if (slotStartMs < bEnd && slotEndMs > bStart) {
        return true;
      }
    }
    return false;
  }

  function findFirstAvailableSlot(date, durationMinutes) {
    const orderedSlots = [
      ...QUICK_SLOT_MINUTES.filter((m) => m >= 540),
      ...QUICK_SLOT_MINUTES.filter((m) => m < 540),
    ];
    for (const slotMin of orderedSlots) {
      if (!isSlotInPast(date, slotMin) && !isSlotBooked(date, slotMin, durationMinutes)) {
        return slotMin;
      }
    }
    return null;
  }

  function selectNextAvailableSlot(startFromDate) {
    const base = new Date(startFromDate);
    base.setHours(0, 0, 0, 0);
    const todayFloor = new Date();
    todayFloor.setHours(0, 0, 0, 0);
    if (base < todayFloor) {
      base.setTime(todayFloor.getTime());
    }

    const searchDur = isValidDuration(selectedDuration) ? selectedDuration : 60;
    for (let offset = 0; offset < 60; offset += 1) {
      const candidate = new Date(base);
      candidate.setDate(base.getDate() + offset);
      const openMin = findFirstAvailableSlot(candidate, searchDur);
      if (openMin !== null) {
        selectedDate = candidate;
        viewYear = candidate.getFullYear();
        viewMonth = candidate.getMonth();
        selectedTimeMinutes = openMin;
        return true;
      }
    }

    selectedTimeMinutes = null;
    return false;
  }

  function syncTimeControlsAndValidation() {
    if (meetingRangeDisplay) {
      meetingRangeDisplay.textContent = formatMeetingRange(
        selectedDate,
        selectedTimeMinutes,
        selectedDuration
      );
    }
    if (customTimeInput && selectedTimeMinutes !== null && document.activeElement !== customTimeInput) {
      customTimeInput.value = formatMinutesToHHMM(selectedTimeMinutes);
    }
    if (!slotValidationMsg) return;

    let warning = "";
    if (!isValidDuration(selectedDuration)) {
      warning = "Duration must be between 5 and 480 minutes.";
    } else if (selectedTimeMinutes === null) {
      warning = "Select a valid start time (00:00–23:59).";
    } else if (isSlotInPast(selectedDate, selectedTimeMinutes)) {
      warning = "Selected time is in the past. Please choose a future time.";
    } else if (isSlotBooked(selectedDate, selectedTimeMinutes, selectedDuration)) {
      warning = "This time range overlaps a confirmed booking.";
    }

    if (warning) {
      slotValidationMsg.textContent = warning;
      slotValidationMsg.classList.remove("hidden");
    } else {
      slotValidationMsg.textContent = "";
      slotValidationMsg.classList.add("hidden");
    }
  }

  function updateSubmitState() {
    if (!submitRequestBtn) return;
    const valid =
      !isSubmitting &&
      isValidDuration(selectedDuration) &&
      selectedTimeMinutes !== null &&
      !isSlotInPast(selectedDate, selectedTimeMinutes) &&
      !isSlotBooked(selectedDate, selectedTimeMinutes, selectedDuration);
    submitRequestBtn.disabled = !valid;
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
          const durForCheck = isValidDuration(selectedDuration) ? selectedDuration : 60;
          if (
            selectedTimeMinutes === null ||
            isSlotInPast(selectedDate, selectedTimeMinutes) ||
            isSlotBooked(selectedDate, selectedTimeMinutes, durForCheck)
          ) {
            selectedTimeMinutes = findFirstAvailableSlot(selectedDate, durForCheck);
          }
          renderCalendar();
          renderTimeSlots(true);
        });
      }
      calDays.appendChild(btn);
    }
  }

  function renderTimeSlots(scrollToSelected = false) {
    if (!timeSlotsList || !selectedDateLabel) return;
    selectedDateLabel.textContent = selectedDate.toLocaleDateString(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
    });

    if (selectedTimeMinutes === null) {
      selectedTimeMinutes = findFirstAvailableSlot(
        selectedDate,
        isValidDuration(selectedDuration) ? selectedDuration : 60
      );
    }

    timeSlotsList.innerHTML = "";
    let selectedBtnEl = null;
    for (const slotMin of QUICK_SLOT_MINUTES) {
      const isBooked = isSlotBooked(selectedDate, slotMin, selectedDuration);
      const isPast = isSlotInPast(selectedDate, slotMin);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "slot-btn";
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", String(selectedTimeMinutes === slotMin && !isBooked && !isPast));

      const labelSpan = document.createElement("span");
      labelSpan.textContent = formatMinutesToHHMM(slotMin);
      btn.appendChild(labelSpan);

      if (isBooked) {
        btn.classList.add("is-booked");
        btn.disabled = true;
        const tag = document.createElement("span");
        tag.className = "slot-booked-tag";
        tag.textContent = "Booked";
        btn.appendChild(tag);
      } else if (isPast) {
        btn.disabled = true;
      } else {
        if (selectedTimeMinutes === slotMin) {
          btn.classList.add("is-selected");
          selectedBtnEl = btn;
        }
        btn.addEventListener("click", () => {
          selectedTimeMinutes = slotMin;
          renderTimeSlots(false);
        });
      }

      timeSlotsList.appendChild(btn);
    }

    if (scrollToSelected && selectedBtnEl) {
      selectedBtnEl.scrollIntoView({ block: "nearest" });
    }

    syncTimeControlsAndValidation();
    updateSubmitState();
  }

  function selectPreset(presetKey, forceFill = false) {
    selectedPresetKey = presetKey;
    presetBtns.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.preset === presetKey);
    });

    if (presetKey === "custom") {
      if (customDurationRow) customDurationRow.classList.remove("hidden");
      const rawCustom = customDurationInput ? Number(customDurationInput.value) : 45;
      selectedDuration = isValidDuration(rawCustom) ? Math.round(rawCustom) : 45;
      if (customDurationInput && !isValidDuration(rawCustom)) {
        customDurationInput.value = "45";
      }
      if (durationFormatted) {
        durationFormatted.textContent = formatDuration(selectedDuration);
      }
      renderTimeSlots(false);
      return;
    }

    if (customDurationRow) customDurationRow.classList.add("hidden");
    const preset = PRESETS[presetKey];
    if (!preset) return;
    selectedDuration = preset.duration;

    const currentTitle = reqTitle.value.trim();
    if (forceFill || !currentTitle || PRESET_TITLES.has(currentTitle)) {
      reqTitle.value = preset.title;
    }

    const currentNotes = reqNotes.value.trim();
    if (forceFill || !currentNotes || PRESET_NOTES.has(currentNotes)) {
      reqNotes.value = preset.notes;
    }

    renderTimeSlots(false);
  }

  function switchView(viewName) {
    const showBookings = viewName === "bookings" && !isGuestMode;
    viewSchedule.classList.toggle("hidden", showBookings);
    viewBookings.classList.toggle("hidden", !showBookings);
    navSchedule.classList.toggle("active", !showBookings);
    navBookings.classList.toggle("active", showBookings);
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
    authError.classList.add("hidden");
  }

  async function checkBackendHealth() {
    if (!healthDot || !healthStatusText) return;
    healthDot.className = "dot dot-pending";
    healthStatusText.textContent = "Checking";
    healthLatency.classList.add("hidden");

    const started = performance.now();
    try {
      const res = await fetch(API_ENDPOINTS.healthz, { method: "GET" });
      const elapsedMs = Math.round(performance.now() - started);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      await res.json();
      healthDot.className = "dot dot-online";
      healthStatusText.textContent = "Operational";
      healthLatency.textContent = `${elapsedMs}ms`;
      healthLatency.classList.remove("hidden");
    } catch {
      healthDot.className = "dot dot-offline";
      healthStatusText.textContent = "Offline";
    }
  }

  function toIcsTimestamp(date) {
    return date.toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  }

  function downloadIcs(booking) {
    const start = booking.startTime ? new Date(booking.startTime) : new Date(booking.createdAt || Date.now());
    const durationMin = Number(booking.durationMinutes || selectedDuration || 60);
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
      "PRODID:-//SaaS Hub//EN",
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

  function makeSvgIcon(pathMarkup) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", "14");
    svg.setAttribute("height", "14");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.5");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    svg.innerHTML = pathMarkup;
    return svg;
  }

  function renderStatusPill(status) {
    const pill = document.createElement("span");
    const dot = document.createElement("span");
    dot.className = "dot";

    const label = document.createElement("span");
    if (status === "success") {
      pill.className = "status-pill status-pill-confirmed";
      dot.classList.add("dot-online");
      label.textContent = "Confirmed";
    } else if (status === "conflict") {
      pill.className = "status-pill status-pill-conflict";
      dot.classList.add("dot-pending");
      label.textContent = "Unavailable";
    } else {
      pill.className = "status-pill status-pill-error";
      dot.classList.add("dot-offline");
      label.textContent = status === "pending" ? "Pending" : "Failed";
    }

    pill.appendChild(dot);
    pill.appendChild(label);
    return pill;
  }

  function updateSummaryStrip(logs) {
    const total = logs.length;
    const confirmed = logs.filter((l) => l.status === "success").length;
    const conflicts = logs.filter((l) => l.status === "conflict").length;
    if (kpiTotal) kpiTotal.textContent = String(total);
    if (kpiConfirmed) kpiConfirmed.textContent = String(confirmed);
    if (kpiConflicts) kpiConflicts.textContent = String(conflicts);
    if (navBookingsCount) navBookingsCount.textContent = String(total);
  }

  function rescheduleBooking(log) {
    if (log.name) reqName.value = log.name;
    if (log.email) reqEmail.value = log.email;
    if (log.eventTitle) reqTitle.value = log.eventTitle;
    if (log.description) reqNotes.value = log.description;
    switchView("schedule");
    window.scrollTo({ top: 0, behavior: "smooth" });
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
      td.colSpan = 5;
      td.textContent =
        userScopedLogs.length === 0
          ? "No bookings yet. Schedule your first meeting from the Schedule tab."
          : "No bookings match the current filter.";
      tr.appendChild(td);
      logsTbody.appendChild(tr);
      return;
    }

    for (const log of currentFilteredLogs) {
      const tr = document.createElement("tr");

      const dtTd = document.createElement("td");
      dtTd.textContent = log.createdAt ? new Date(log.createdAt).toLocaleString() : "—";
      tr.appendChild(dtTd);

      const titleTd = document.createElement("td");
      titleTd.textContent = log.eventTitle || "—";
      tr.appendChild(titleTd);

      const emailTd = document.createElement("td");
      emailTd.textContent = log.email || "—";
      tr.appendChild(emailTd);

      const statusTd = document.createElement("td");
      statusTd.appendChild(renderStatusPill(log.status));
      tr.appendChild(statusTd);

      const actionsTd = document.createElement("td");
      const wrap = document.createElement("div");
      wrap.className = "row-actions";

      if (log.calendarLink) {
        const calA = document.createElement("a");
        calA.href = log.calendarLink;
        calA.target = "_blank";
        calA.rel = "noopener noreferrer";
        calA.className = "icon-action";
        calA.title = "Open in Calendar";
        calA.setAttribute("aria-label", "Open in Calendar");
        calA.appendChild(
          makeSvgIcon('<rect width="18" height="18" x="3" y="4" rx="2"></rect><path d="M16 2v4"></path><path d="M8 2v4"></path><path d="M3 10h18"></path>')
        );
        wrap.appendChild(calA);
      }

      if (log.fileLink) {
        const docA = document.createElement("a");
        docA.href = log.fileLink;
        docA.target = "_blank";
        docA.rel = "noopener noreferrer";
        docA.className = "icon-action";
        docA.title = "View Summary Doc";
        docA.setAttribute("aria-label", "View Summary Doc");
        docA.appendChild(
          makeSvgIcon('<path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"></path><polyline points="14 2 14 8 20 8"></polyline>')
        );
        wrap.appendChild(docA);
      }

      if (log.status === "success") {
        const icsBtn = document.createElement("button");
        icsBtn.type = "button";
        icsBtn.className = "icon-action";
        icsBtn.title = "Download .ics";
        icsBtn.setAttribute("aria-label", "Download .ics");
        icsBtn.appendChild(
          makeSvgIcon('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" x2="12" y1="15" y2="3"></line>')
        );
        icsBtn.addEventListener("click", () => downloadIcs(log));
        wrap.appendChild(icsBtn);
      }

      const reschedBtn = document.createElement("button");
      reschedBtn.type = "button";
      reschedBtn.className = "icon-action";
      reschedBtn.title = "Reschedule";
      reschedBtn.setAttribute("aria-label", "Reschedule");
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
    const headers = ["Date", "Meeting", "Attendee", "Status", "Calendar Link", "Summary Doc Link"];
    const escapeCell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = currentFilteredLogs.map((log) =>
      [
        log.createdAt ? new Date(log.createdAt).toISOString() : "",
        log.eventTitle || "",
        log.email || "",
        log.status === "success" ? "Confirmed" : log.status === "conflict" ? "Unavailable" : "Failed",
        log.calendarLink || "",
        log.fileLink || "",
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
    if (isGuestMode) {
      if (!guestHandle) {
        allServerLogs = [];
        userScopedLogs = [];
        return;
      }
    } else if (!activeUser?.email) {
      allServerLogs = [];
      userScopedLogs = [];
      return;
    }

    if (refreshLogsBtn) refreshLogsBtn.disabled = true;
    try {
      const scopeParam = isGuestMode
        ? `host=${encodeURIComponent(normalizeHostHandle(guestHandle))}`
        : `ownerEmail=${encodeURIComponent(activeUser.email.trim().toLowerCase())}`;
      const res = await fetch(`${API_ENDPOINTS.logs}?limit=50&${scopeParam}`, { method: "GET" });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      allServerLogs = data.logs || [];
      if (
        selectedTimeMinutes === null ||
        isSlotInPast(selectedDate, selectedTimeMinutes) ||
        isSlotBooked(selectedDate, selectedTimeMinutes, selectedDuration)
      ) {
        selectNextAvailableSlot(selectedDate);
        renderCalendar();
      }
      renderTimeSlots(true);

      if (!isGuestMode) {
        userScopedLogs = allServerLogs;
        updateSummaryStrip(userScopedLogs);
        renderFilteredLogs();
      }
    } catch (err) {
      if (!isGuestMode && logsTbody) {
        logsTbody.innerHTML = "";
        const tr = document.createElement("tr");
        tr.className = "empty-row";
        const td = document.createElement("td");
        td.colSpan = 5;
        td.textContent = `Unable to load bookings: ${err.message}`;
        tr.appendChild(td);
        logsTbody.appendChild(tr);
      }
    } finally {
      if (refreshLogsBtn) refreshLogsBtn.disabled = false;
    }
  }

  function enterGuestMode() {
    const formattedName = formatHandleName(guestHandle);
    authView.classList.add("hidden");
    portalShell.classList.remove("hidden");
    portalShell.classList.add("guest-mode");
    guestTopbar.classList.remove("hidden");
    guestTopbarLabel.textContent = `Book with ${formattedName}`;
    scheduleHeading.textContent = `Book a meeting with ${formattedName}`;
    switchView("schedule");

    selectNextAvailableSlot(new Date());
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

    portalShell.classList.remove("guest-mode");
    guestTopbar.classList.add("hidden");
    scheduleHeading.textContent = "Schedule";

    if (user) {
      authView.classList.add("hidden");
      portalShell.classList.remove("hidden");
      userDisplayEmail.textContent = user.email;
      const cleanName = deriveDisplayName(user);
      if (!reqName.value && cleanName) reqName.value = cleanName;
      if (!reqEmail.value && user.email) reqEmail.value = user.email;
      switchView("schedule");
      selectNextAvailableSlot(new Date());
      renderCalendar();
      renderTimeSlots();
      checkBackendHealth();
      loadServerLogs();
    } else {
      allServerLogs = [];
      userScopedLogs = [];
      portalShell.classList.add("hidden");
      authView.classList.remove("hidden");
    }
  }

  function showFormFeedback(message, variant) {
    formFeedback.textContent = message;
    formFeedback.className = `inline-alert alert-${variant}`;
    formFeedback.classList.remove("hidden");
  }

  // Event Listeners
  [themeToggleBtn, authThemeToggleBtn, guestThemeToggleBtn].forEach((btn) => {
    if (btn) btn.addEventListener("click", toggleTheme);
  });

  if (navSchedule) navSchedule.addEventListener("click", () => switchView("schedule"));
  if (navBookings) navBookings.addEventListener("click", () => switchView("bookings"));

  if (navPublicLink) {
    navPublicLink.addEventListener("click", () => {
      const emailPrefix = normalizeHostHandle(activeUser?.email || "team") || "team";
      const baseOrigin = window.location.origin.startsWith("http")
        ? window.location.origin
        : "https://saas-hub-cloud.vercel.app";
      copyText(`${baseOrigin}/?book=${encodeURIComponent(emailPrefix)}`, "Booking link copied");
    });
  }

  if (guestSigninBtn) {
    guestSigninBtn.addEventListener("click", () => {
      window.location.href = window.location.pathname;
    });
  }

  if (healthStatusBtn) healthStatusBtn.addEventListener("click", checkBackendHealth);
  if (refreshLogsBtn) refreshLogsBtn.addEventListener("click", loadServerLogs);
  if (exportCsvBtn) exportCsvBtn.addEventListener("click", exportFilteredCsv);
  if (confirmCloseBtn) confirmCloseBtn.addEventListener("click", () => confirmationCard.classList.add("hidden"));

  if (confirmIcsBtn) {
    confirmIcsBtn.addEventListener("click", () => {
      if (latestBooking) downloadIcs(latestBooking);
    });
  }

  if (confirmCopyDocBtn) {
    confirmCopyDocBtn.addEventListener("click", () => {
      copyText(confirmDriveLink.href, "Doc link copied");
    });
  }

  tabLogin.addEventListener("click", () => setAuthMode("login"));
  tabRegister.addEventListener("click", () => setAuthMode("register"));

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

  presetBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      selectPreset(btn.dataset.preset, false);
    });
  });

  if (customDurationInput) {
    customDurationInput.addEventListener("input", () => {
      const val = Number(customDurationInput.value);
      selectedPresetKey = "custom";
      if (isValidDuration(val)) {
        selectedDuration = Math.round(val);
        if (durationFormatted) {
          durationFormatted.textContent = formatDuration(selectedDuration);
        }
      } else {
        selectedDuration = NaN;
        if (durationFormatted) {
          durationFormatted.textContent = "5–480m";
        }
      }
      renderTimeSlots(false);
    });
  }

  if (customTimeInput) {
    const handleCustomTime = () => {
      const parsed = parseHHMMToMinutes(customTimeInput.value);
      selectedTimeMinutes = parsed;
      renderTimeSlots(parsed !== null && parsed % 30 === 0);
    };
    customTimeInput.addEventListener("input", handleCustomTime);
    customTimeInput.addEventListener("change", handleCustomTime);
  }

  if (logsSearchInput) {
    logsSearchInput.addEventListener("input", () => {
      searchQuery = logsSearchInput.value;
      renderFilteredLogs();
    });
  }

  statusFilterBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      statusFilter = btn.dataset.statusFilter || "all";
      statusFilterBtns.forEach((b) => b.classList.toggle("active", b === btn));
      renderFilteredLogs();
    });
  });

  authForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    authError.classList.add("hidden");

    const name = authNameInput.value;
    const email = authEmailInput.value;
    const password = authPasswordInput.value;

    if (!email.trim() || password.length < 6 || (authMode === "register" && !name.trim())) {
      authError.textContent = "Complete all required fields (minimum 6-character password).";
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
    if (customDurationInput) customDurationInput.value = "45";
    selectPreset("strategy-session", true);
    selectNextAvailableSlot(new Date());
    renderCalendar();
    renderTimeSlots(true);
    formFeedback.classList.add("hidden");
  });

  hubForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (isSubmitting) return;
    formFeedback.classList.add("hidden");

    if (!reqName.value.trim() || !reqEmail.value.trim() || !reqTitle.value.trim()) {
      showFormFeedback("Enter meeting title, attendee name, and email.", "danger");
      return;
    }

    if (!isValidDuration(selectedDuration)) {
      showFormFeedback("Duration must be between 5 and 480 minutes.", "danger");
      updateSubmitState();
      return;
    }

    if (
      selectedTimeMinutes === null ||
      isSlotInPast(selectedDate, selectedTimeMinutes) ||
      isSlotBooked(selectedDate, selectedTimeMinutes, selectedDuration)
    ) {
      showFormFeedback("Please select an available future time slot.", "danger");
      updateSubmitState();
      return;
    }

    const startDate = new Date(getSlotStartMs(selectedDate, selectedTimeMinutes));
    if (startDate.getTime() <= Date.now() + 5 * 60 * 1000) {
      showFormFeedback("Please select a future time slot.", "danger");
      renderTimeSlots(false);
      return;
    }
    const endDate = new Date(startDate.getTime() + selectedDuration * 60 * 1000);

    const bookingOwnerEmail = isGuestMode
      ? (guestHandle.includes("@") ? guestHandle.trim().toLowerCase() : "")
      : (activeUser?.email || "").trim().toLowerCase();
    const bookingHostHandle = isGuestMode
      ? normalizeHostHandle(guestHandle)
      : normalizeHostHandle(activeUser?.email || reqEmail.value);

    const payload = {
      name: reqName.value.trim(),
      email: reqEmail.value.trim(),
      eventTitle: reqTitle.value.trim(),
      startTime: startDate.toISOString(),
      endTime: endDate.toISOString(),
      durationMinutes: selectedDuration,
      description: reqNotes.value.trim(),
      ownerEmail: bookingOwnerEmail,
      hostHandle: bookingHostHandle,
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
        throw new Error(data.error || data.message || `Request failed (${response.status})`);
      }

      latestBooking = {
        id: data.requestId || String(Date.now()),
        eventTitle: payload.eventTitle,
        startTime: payload.startTime,
        endTime: payload.endTime,
        durationMinutes: selectedDuration,
        description: payload.description,
        calendarLink: data.calendarLink || "",
        fileLink: data.fileLink || "",
      };

      const bookedStartMinutes = selectedTimeMinutes;
      allServerLogs.unshift({
        id: latestBooking.id,
        createdAt: new Date().toISOString(),
        startTime: payload.startTime,
        endTime: payload.endTime,
        eventTitle: payload.eventTitle,
        email: payload.email,
        name: payload.name,
        ownerEmail: bookingOwnerEmail,
        hostHandle: bookingHostHandle,
        description: payload.description,
        status: "success",
        calendarLink: latestBooking.calendarLink,
        fileLink: latestBooking.fileLink,
      });

      confirmTitle.textContent = payload.eventTitle;
      confirmId.textContent = latestBooking.id;
      confirmMeta.textContent = `${startDate.toLocaleDateString()} · ${formatMeetingRange(startDate, bookedStartMinutes, selectedDuration)} · ${payload.email}`;
      confirmCalendarLink.href = latestBooking.calendarLink || "#";
      confirmDriveLink.href = latestBooking.fileLink || "#";
      confirmationCard.classList.remove("hidden");

      selectNextAvailableSlot(selectedDate);
      renderCalendar();
      renderTimeSlots(true);

      showFormFeedback("Meeting scheduled and confirmation dispatched.", "success");
      loadServerLogs();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to reach scheduling service.";
      showFormFeedback(msg, "danger");
      loadServerLogs();
    } finally {
      isSubmitting = false;
      submitRequestBtn.textContent = "Schedule meeting";
      updateSubmitState();
    }
  });

  // Init
  initTheme();
  if (timezoneText) timezoneText.textContent = detectTimezone();
  selectPreset("strategy-session", false);
  setAuthMode("login");
  authService.init().then((user) => renderSession(user));
})();
