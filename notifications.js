/**
 * Djurnal Notification Manager (notifications.js)
 * Terintegrasi otomatis via header-template.js (Semua Modul) & dashboard.html (Top Header + Card Badges)
 */
(function () {
  const NOTIF_SUPABASE_URL = "https://sfblelnbczlvykqemhtm.supabase.co";
  const NOTIF_SUPABASE_KEY = "sb_publishable_9k7sUNqlqhRqjkUtSNpFPQ_VAspSZT0";

  let sbClient = null;
  let currentUser = null;
  let notifList = [];
  let taskReminders = [];

  function initClient() {
    if (window._supabase) return window._supabase;
    if (window.supabaseClient) return window.supabaseClient;
    if (window.supabase) {
      return window.supabase.createClient(NOTIF_SUPABASE_URL, NOTIF_SUPABASE_KEY);
    }
    return null;
  }

  function getSessionUser() {
    try {
      const raw = localStorage.getItem("user") || sessionStorage.getItem("user");
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed?.data || parsed;
    } catch {
      return null;
    }
  }

  function isSuperAdminUser(u) {
    const nama = (u?.nama || u?.username || "").toString().trim().toLowerCase();
    return nama === "dede hidayat";
  }

  function getResolvedModuleLevel(u, modKey) {
    if (!u) return "";
    if (isSuperAdminUser(u)) return "W";
    if (typeof window.getModuleAccess === "function") {
      return window.getModuleAccess(modKey);
    }

    const keyLower = String(modKey || "").trim().toLowerCase();
    const keyUpper = keyLower.toUpperCase();
    const directVal = (u[keyLower] || "").toString().trim().toUpperCase();
    if (directVal === "R" || directVal === "W") return directVal;

    if (u.akses && u.akses[keyUpper] !== undefined) {
      const aksVal = String(u.akses[keyUpper]).trim().toUpperCase();
      if (aksVal === "R" || aksVal === "W") return aksVal;
    }
    return "";
  }

  function hasModuleAccess(u, modKey) {
    const level = getResolvedModuleLevel(u, modKey);
    // Modul privat 'task' hanya untuk akses Write ('W')
    if (modKey === "task") return level === "W";
    return level === "R" || level === "W";
  }

  // Pemetaan users.position & bo ke tag PIC Event & RKM (huruf kecil)
  function getUserPicTags(u) {
    if (!u) return [];
    if (isSuperAdminUser(u)) return ["all"];

    const tags = new Set(["all"]);
    const pos = (u.position || "").toLowerCase().trim();
    const bo = (u.bo || "").toLowerCase().trim();

    // Engineering <-> ME (RKM) & engineering (Event)
    if (pos.includes("engineer") || pos.includes("teknisi") || pos.includes("technician") || pos === "me") {
      tags.add("engineering");
      tags.add("me");
    }

    // Cleaning <-> cleaning (Event)
    if (pos.includes("clean")) {
      tags.add("cleaning");
    }

    // Security <-> security (Event & RKM)
    if (pos.includes("security") || pos.includes("satpam")) {
      tags.add("security");
    }

    // General Affairs / Admin / TCBU <-> ga (RKM)
    if (pos.includes("ga") || pos.includes("general affair") || pos.includes("admin") || bo === "tcbu") {
      tags.add("ga");
    }

    // Tenant Relation <-> tro (RKM)
    if (pos.includes("tro") || pos.includes("tenant")) {
      tags.add("tro");
    }

    // Head Ops <-> head ops. (RKM)
    if (pos.includes("head ops") || pos.includes("building manager")) {
      tags.add("head ops.");
    }

    // Finance <-> fa & head fa (RKM)
    if (pos.includes("head fa")) {
      tags.add("head fa");
      tags.add("fa");
    } else if (pos.includes("fa") || pos.includes("finance") || pos.includes("accounting")) {
      tags.add("fa");
    }

    // CS, Kasir, Marketing
    if (pos.includes("cs") || pos.includes("customer")) tags.add("cs");
    if (pos.includes("kasir") || pos.includes("cashier")) tags.add("kasir");
    if (pos.includes("mkt") || pos.includes("marketing")) tags.add("mkt");

    // Officer (pengawas operasional lintas divisi)
    if (pos.includes("officer")) {
      tags.add("cleaning");
      tags.add("engineering");
      tags.add("security");
      tags.add("me");
    }

    return Array.from(tags);
  }

  function isNotifRelevant(n) {
    if (!currentUser || !n) return false;
    const userName = (currentUser.nama || currentUser.username || "").trim();

    // Jangan tampilkan notifikasi yang dibuat oleh user itu sendiri
    if (n.created_by && n.created_by.toLowerCase() === userName.toLowerCase()) return false;

    // Blokir jika user tidak punya hak akses ke modul terkait
    if (n.module === "event" && !hasModuleAccess(currentUser, "event")) return false;
    if (n.module === "rkm" && !hasModuleAccess(currentUser, "rkm")) return false;

    if (isSuperAdminUser(currentUser)) return true;

    // Filter cabang BO (untuk Event)
    const userBo = (currentUser.bo || "").toLowerCase().trim();
    if (n.target_bo && n.target_bo !== "all" && userBo !== "tcbu" && n.target_bo !== userBo) {
      return false;
    }

    // Filter kesesuaian PIC / Divisi
    const userTags = getUserPicTags(currentUser);
    const targetPics = Array.isArray(n.target_pics) ? n.target_pics.map((p) => String(p).toLowerCase()) : [];
    return targetPics.some((pic) => userTags.includes(pic));
  }

  function isUnread(n) {
    const userName = (currentUser?.nama || currentUser?.username || "").trim().toLowerCase();
    const readers = Array.isArray(n.read_by) ? n.read_by.map((r) => String(r).toLowerCase()) : [];
    return !readers.includes(userName);
  }

  function getDropdownInnerHtml() {
    return `
      <div class="px-4 py-3 bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between">
        <span class="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">Notifikasi</span>
        <button type="button" id="btnMarkAllNotifRead" class="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer bg-transparent border-0">Tandai semua dibaca</button>
      </div>
      <div id="djurnalNotifList" class="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 custom-scroll">
        <div class="p-6 text-center text-xs text-slate-400">Memuat notifikasi...</div>
      </div>
    `;
  }

function buildTopBellInnerHtml(btnStyleClass, iconSizeClass = "w-4 h-4 sm:w-5 sm:h-5") {
    return `
      <button type="button" id="djurnalNotifBtn" title="Notifikasi" class="relative transition-all flex items-center justify-center cursor-pointer ${btnStyleClass}">
        <svg class="${iconSizeClass} text-amber-500 dark:text-amber-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"/>
        </svg>
        <span id="djurnalNotifBadge" class="hidden absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-rose-600 text-white text-[9px] font-bold flex items-center justify-center shadow">0</span>
      </button>
    `;
  }

  function positionNotifDropdown() {
    const btnEl = document.getElementById("djurnalNotifBtn");
    const ddEl = document.getElementById("djurnalNotifDropdown");
    if (!btnEl || !ddEl) return;

    const rect = btnEl.getBoundingClientRect();
    const topPos = Math.max(8, rect.bottom + 8);
    const rightPos = Math.max(12, window.innerWidth - rect.right);

    ddEl.style.top = `${topPos}px`;
    if (window.innerWidth < 640) {
      ddEl.style.left = "12px";
      ddEl.style.right = "12px";
      ddEl.style.width = "auto";
    } else {
      ddEl.style.left = "auto";
      ddEl.style.right = `${rightPos}px`;
      ddEl.style.width = "24rem"; // 384px (w-96)
    }
  }

  // Render Ikon Lonceng + Panel Dropdown (Proporsional & Anti-Terpotong di Semua Halaman)
  function injectBellUI() {
    if (document.getElementById("djurnalNotifBtn")) return;

    const topHamburger = document.getElementById("hamburgerBtn");
    const tasksControls = document.querySelector(".header-controls");
    const pageHeader = Array.from(document.querySelectorAll("header")).find(
      (h) => !h.closest("#sidebar")
    );

    if (topHamburger && topHamburger.parentElement) {
      // 1. HALAMAN DENGAN #hamburgerBtn (Dashboard, Event, RKM, dll.)
      const isDarkHeader = Boolean(topHamburger.closest("header.bg-slate-900"));
      const btnStyleClass = isDarkHeader
        ? "p-1.5 sm:p-2 rounded-lg sm:rounded-xl border bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700 hover:text-white"
        : "p-1.5 sm:p-2 rounded-lg sm:rounded-xl border bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700";

      const wrapper = document.createElement("div");
      wrapper.id = "djurnalNotifWrapper";
      wrapper.className = "relative inline-flex items-center shrink-0";
      wrapper.innerHTML = buildTopBellInnerHtml(btnStyleClass);

      topHamburger.parentElement.parentNode.insertBefore(wrapper, topHamburger.parentElement);
    } else if (tasksControls) {
      // 2. HALAMAN TASKS.HTML (.header-controls -> tinggi 32px pill bulat selaras dengan Cari tugas & Due)
      const btnStyleClass = "w-8 h-8 rounded-full border border-[var(--border-color)] bg-[var(--input-bg)] hover:bg-[var(--hover-color)]";
      const wrapper = document.createElement("div");
      wrapper.id = "djurnalNotifWrapper";
      wrapper.className = "relative inline-flex items-center shrink-0";
      wrapper.innerHTML = buildTopBellInnerHtml(btnStyleClass, "w-3.5 h-3.5");

      tasksControls.appendChild(wrapper);
    } else if (pageHeader) {
      // 3. HALAMAN DENGAN TAG <header> LAINNYA
      const isDarkHeader = pageHeader.classList.contains("bg-slate-900");
      const btnStyleClass = isDarkHeader
        ? "p-1.5 sm:p-2 rounded-lg sm:rounded-xl border bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700 hover:text-white"
        : "p-1.5 sm:p-2 rounded-lg sm:rounded-xl border bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700";

      const wrapper = document.createElement("div");
      wrapper.id = "djurnalNotifWrapper";
      wrapper.className = "relative inline-flex items-center shrink-0";
      wrapper.innerHTML = buildTopBellInnerHtml(btnStyleClass);

      const headerRow = pageHeader.querySelector("div.flex.justify-between, div.flex.items-center") || pageHeader;
      const rightActionGroup = headerRow.lastElementChild;

      if (rightActionGroup && rightActionGroup !== headerRow && rightActionGroup.classList.contains("flex")) {
        rightActionGroup.insertBefore(wrapper, rightActionGroup.firstChild);
      } else {
        headerRow.appendChild(wrapper);
      }
    } else {
      // 4. FALLBACK POJOK KANAN ATAS
      const btnStyleClass = "p-2 rounded-xl border bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 shadow-xs";
      const wrapper = document.createElement("div");
      wrapper.id = "djurnalNotifWrapper";
      wrapper.className = "fixed top-3 right-4 z-[900]";
      wrapper.innerHTML = buildTopBellInnerHtml(btnStyleClass);
      document.body.appendChild(wrapper);
    }

    // Tempel panel dropdown langsung di document.body agar tidak pernah terpotong overflow parent
    const drawer = document.createElement("div");
    drawer.id = "djurnalNotifDropdown";
    drawer.className = "hidden fixed bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl overflow-hidden z-[10050] text-slate-800 dark:text-slate-100";
    drawer.innerHTML = getDropdownInnerHtml();
    document.body.appendChild(drawer);

    const btnEl = document.getElementById("djurnalNotifBtn");
    const ddEl = document.getElementById("djurnalNotifDropdown");
    const markAllBtn = document.getElementById("btnMarkAllNotifRead");

    btnEl?.addEventListener("click", (e) => {
      e.stopPropagation();
      const willOpen = ddEl?.classList.contains("hidden");
      ddEl?.classList.toggle("hidden");
      if (willOpen) positionNotifDropdown();
    });

    window.addEventListener("resize", () => {
      if (ddEl && !ddEl.classList.contains("hidden")) positionNotifDropdown();
    });

    markAllBtn?.addEventListener("click", async (e) => {
      e.stopPropagation();
      await markAllAsRead();
    });

    document.addEventListener("click", (e) => {
      if (ddEl && !ddEl.classList.contains("hidden") && !ddEl.contains(e.target) && !btnEl?.contains(e.target)) {
        ddEl.classList.add("hidden");
      }
    });
  }

  async function loadAllNotifications() {
    currentUser = getSessionUser();
    if (!sbClient || !currentUser) return;

    try {
      // 1. Ambil notifikasi Event & RKM dari tabel notifications
      const { data: notifs, error } = await sbClient
        .from("notifications")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(40);

      if (error) {
        console.warn("Supabase notifications error:", error.message);
        return;
      }

      notifList = (notifs || []).filter(isNotifRelevant);

      // 2. Pengingat Tasks Privat (due <= hari ini & belum selesai)
      taskReminders = [];
      if (hasModuleAccess(currentUser, "task")) {
        const userName = (currentUser.nama || currentUser.username || "").trim();
        const todayStr = new Date().toISOString().split("T")[0];

        let taskQuery = sbClient
          .from("task")
          .select("id, title, due, completed, pic")
          .eq("completed", false)
          .not("due", "is", null)
          .lte("due", todayStr);

        if (!isSuperAdminUser(currentUser)) {
          taskQuery = taskQuery.eq("pic", userName);
        }

        const { data: dueTasks } = await taskQuery;
        taskReminders = (dueTasks || []).map((t) => ({
          id: "task-" + t.id,
          module: "task",
          reference_id: t.id,
          target_bo: "all",
          priority: t.due < todayStr ? "High" : "Medium",
          title: t.due < todayStr ? `Task Terlewat (${t.due})` : "Task Jatuh Tempo Hari Ini",
          message: t.title,
          isTaskReminder: true,
          unread: true
        }));
      }

      renderNotificationUI();
    } catch (err) {
      console.warn("Gagal memuat notifikasi:", err);
    }
  }

  function escapeNotifHtml(str) {
    if (!str) return "";
    const div = document.createElement("div");
    div.textContent = String(str);
    return div.innerHTML;
  }

  function renderNotificationUI() {
    const unreadNotifs = notifList.filter(isUnread);
    const totalUnread = unreadNotifs.length + taskReminders.length;

    const badgeEl = document.getElementById("djurnalNotifBadge");
    if (badgeEl) {
      badgeEl.textContent = totalUnread > 99 ? "99+" : totalUnread;
      badgeEl.classList.toggle("hidden", totalUnread === 0);
    }

    // Update Badge pada Kartu Modul di dashboard.html
    updateDashboardCardBadge("event", unreadNotifs.filter((n) => n.module === "event").length, "Baru");
    updateDashboardCardBadge("RKM", unreadNotifs.filter((n) => n.module === "rkm").length, "Baru");
    updateDashboardCardBadge("tasks", taskReminders.length, "Due");

    const listContainer = document.getElementById("djurnalNotifList");
    if (!listContainer) return;

    const combined = [
      ...taskReminders,
      ...notifList.map((n) => ({ ...n, unread: isUnread(n) }))
    ];

    if (combined.length === 0) {
      listContainer.innerHTML = `<div class="p-6 text-center text-xs text-slate-400">Tidak ada notifikasi baru.</div>`;
      return;
    }

    listContainer.innerHTML = combined
      .map((item) => {
        const modLabel = item.module === "event" ? "EVENT" : item.module === "rkm" ? "RKM" : "TASK";
        const modColor =
          item.module === "event"
            ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
            : item.module === "rkm"
            ? "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300"
            : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300";

        const bgUnread = item.unread ? "bg-blue-50/60 dark:bg-blue-950/30" : "opacity-75";
        const safeBo = encodeURIComponent(item.target_bo || "all");

        return `
          <div onclick="window.handleNotifClick('${item.id}', '${item.module}', '${encodeURIComponent(item.reference_id)}', ${Boolean(item.isTaskReminder)}, '${safeBo}')"
               class="px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer transition flex items-start gap-2.5 ${bgUnread}">
            <span class="mt-0.5 px-1.5 py-0.5 rounded text-[9px] font-bold shrink-0 ${modColor}">${modLabel}</span>
            <div class="min-w-0 flex-1">
              <div class="flex items-center justify-between gap-2">
                <p class="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">${escapeNotifHtml(item.title)}</p>
                ${item.unread ? '<span class="w-2 h-2 rounded-full bg-blue-600 shrink-0"></span>' : ""}
              </div>
              <p class="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2 mt-0.5">${escapeNotifHtml(item.message)}</p>
            </div>
          </div>
        `;
      })
      .join("");
  }

  function updateDashboardCardBadge(cardId, count, suffix) {
    const card = document.getElementById(cardId);
    if (!card || card.style.display === "none") return;

    let badge = card.querySelector(".notif-card-badge");
    if (count <= 0) {
      if (badge) badge.remove();
      return;
    }

    const hasReadOnly = Boolean(card.querySelector(".access-mode-badge"));
    const topClass = hasReadOnly ? "top-9" : "top-3";

    if (!badge) {
      badge = document.createElement("span");
      card.appendChild(badge);
    }
    badge.className = `notif-card-badge absolute ${topClass} right-3 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-600 text-white shadow-xs animate-pulse`;
    badge.textContent = `${count} ${suffix}`;
  }

  // Klik item notifikasi -> Tandai dibaca & Deep Link ke case terkait
  window.handleNotifClick = async function (notifId, moduleName, encodedRefId, isTaskReminder, encodedBo) {
    const refId = decodeURIComponent(encodedRefId);
    const targetBo = decodeURIComponent(encodedBo || "all").toLowerCase();
    const userName = (currentUser?.nama || currentUser?.username || "").trim();

    if (!isTaskReminder && sbClient) {
      const target = notifList.find((n) => String(n.id) === String(notifId));
      if (target && isUnread(target)) {
        const updatedReaders = [...(Array.isArray(target.read_by) ? target.read_by : []), userName];
        target.read_by = updatedReaders;
        await sbClient.from("notifications").update({ read_by: updatedReaders }).eq("id", notifId);
      }
    }

    if (moduleName === "event" && (targetBo === "pbc" || targetBo === "pbm")) {
      sessionStorage.setItem("event_activeBo", targetBo);
    }

    const userParam = `user=${encodeURIComponent(userName)}`;
    const openParam = `open_id=${encodeURIComponent(refId)}`;

    if (moduleName === "event") {
      window.location.href = `event.html?${userParam}&${openParam}`;
    } else if (moduleName === "rkm") {
      window.location.href = `RKM.html?${userParam}&${openParam}`;
    } else if (moduleName === "task") {
      window.location.href = `tasks.html?${userParam}&${openParam}`;
    }
  };

  async function markAllAsRead() {
    if (!sbClient || !currentUser) return;
    const userName = (currentUser.nama || currentUser.username || "").trim();
    const unreads = notifList.filter(isUnread);

    for (const n of unreads) {
      const updatedReaders = [...(Array.isArray(n.read_by) ? n.read_by : []), userName];
      n.read_by = updatedReaders;
      await sbClient.from("notifications").update({ read_by: updatedReaders }).eq("id", n.id);
    }
    renderNotificationUI();
  }

  // Deep Link Receiver: Otomatis buka / sorot case saat tiba di halaman modul (?open_id=...)
  function checkDeepLinkOnModuleLoad() {
    const params = new URLSearchParams(window.location.search);
    const openId = params.get("open_id");
    if (!openId) return;

    if (typeof window.isShowingAllStatuses === "function" && !window.isShowingAllStatuses() && typeof window.toggleShowAllStatuses === "function") {
      window.toggleShowAllStatuses();
    }

    let attempts = 0;
    const timer = setInterval(() => {
      attempts++;
      if (attempts > 25) {
        clearInterval(timer);
        return;
      }

      // 1. Modul Event
      if (typeof window.openModalForId === "function" && typeof rawDataMap !== "undefined" && rawDataMap.size > 0) {
        const numId = Number(openId);
        if (rawDataMap.has(numId) || rawDataMap.has(openId)) {
          clearInterval(timer);
          window.openModalForId(rawDataMap.has(numId) ? numId : openId);
        }
      }

      // 2. Modul RKM
      if (typeof window.openModal === "function" && typeof allMasterData !== "undefined" && allMasterData.length > 0) {
        const tr = document.querySelector(`tr[data-id="${openId}"]`);
        if (tr) {
          tr.scrollIntoView({ behavior: "smooth", block: "center" });
          tr.classList.add("bg-amber-100", "dark:bg-amber-900/50");
          setTimeout(() => tr.classList.remove("bg-amber-100", "dark:bg-amber-900/50"), 3000);
          clearInterval(timer);
        }
      }

      // 3. Modul Tasks
      if (typeof window.openDetailPanel === "function" && typeof localTasks !== "undefined" && localTasks.length > 0) {
        const found = localTasks.find((t) => String(t.id) === String(openId));
        if (found) {
          clearInterval(timer);
          window.openDetailPanel(found.id);
        }
      }
    }, 300);
  }

  function startNotifications() {
    sbClient = initClient();
    currentUser = getSessionUser();
    if (!sbClient || !currentUser) return;

    if (!document.getElementById("hamburgerBtn") && !document.querySelector(".header-controls") && !document.querySelector("header")) {
      setTimeout(startNotifications, 150);
      return;
    }

    injectBellUI();
    loadAllNotifications();
    checkDeepLinkOnModuleLoad();

    // Muat ulang sekali setelah 1.5 detik untuk menangkap pembaruan sesi dari initDashboard()
    setTimeout(loadAllNotifications, 1500);

    sbClient
      .channel("djurnal-notifications-realtime")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications" }, (payload) => {
        currentUser = getSessionUser();
        if (isNotifRelevant(payload.new)) {
          notifList.unshift(payload.new);
          renderNotificationUI();
          if (typeof window.showToast === "function") {
            window.showToast(payload.new.title, payload.new.message, "success");
          }
        }
      })
      .subscribe();
  }

  window.reloadDjurnalNotifications = loadAllNotifications;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", startNotifications);
  } else {
    startNotifications();
  }
})();