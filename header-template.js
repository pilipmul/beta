/**
 * Auto-inject Favicon untuk semua modul aplikasi Djurnal (Kompatibel GitHub Pages & Lokal)
 */
(function injectFavicon() {
    function applyFavicon() {
        if (!document.head) return;
        let favicon = document.querySelector("link[rel*='icon']");
        if (!favicon) {
            favicon = document.createElement('link');
            document.head.appendChild(favicon);
        }
        favicon.rel = 'icon';
        favicon.type = 'image/png';
        favicon.sizes = '512x512';
        favicon.href = './favicon-512.png?v=2';
    }

    if (document.head) applyFavicon();
    else document.addEventListener('DOMContentLoaded', applyFavicon);
})();

/**
 * Helper Global Hak Akses Modul ('W', 'R', atau '')
 */
window.normalizeAccessLevel = function(val) {
    if (!val) return "";
    const str = String(val).trim().toUpperCase();
    if (str === "W") return "W";
    if (str === "R") return "R";
    return "";
};

window.isSuperAdminUser = function() {
    try {
        const session = localStorage.getItem("user") || sessionStorage.getItem("user");
        if (!session) return false;
        const parsed = JSON.parse(session);
        const userData = parsed?.data || parsed;
        const displayName = (userData?.nama || userData?.username || "").toString().trim().toLowerCase();
        return displayName === "dede hidayat";
    } catch {
        return false;
    }
};

window.canSeeBoBadge = function() {
    if (window.isSuperAdminUser()) return true;
    try {
        const session = localStorage.getItem("user") || sessionStorage.getItem("user");
        if (!session) return false;
        const parsed = JSON.parse(session);
        const userData = parsed?.data || parsed;
        const userBo = (userData?.bo || "").toString().trim().toLowerCase();
        return userBo === "tcbu";
    } catch {
        return false;
    }
};

window.getModuleAccess = function(moduleKey) {
    if (window.isSuperAdminUser()) return "W";
    try {
        const session = localStorage.getItem("user") || sessionStorage.getItem("user");
        if (!session) return "";
        const parsed = JSON.parse(session);
        const userData = parsed?.data || parsed;
        if (!userData) return "";

        const keyLower = String(moduleKey || "").trim().toLowerCase();
        const keyUpper = keyLower.toUpperCase();
        const aksMap = {
            map: "MAP", event: "EVENT", eskalasi: "ESKALASI", rkm: "RKM",
            perbaikan: "PERBAIKAN", task: "TASK", sync: "SYNC", log: "LOG",
            item: "ITEM", tenant: "TENANT", hse: "HSE", assets: "ASSETS", acces: "ACCESS"
        };

        const directLevel = window.normalizeAccessLevel(userData[keyLower]);
        if (directLevel) return directLevel;

        const mappedKey = aksMap[keyLower] || keyUpper;
        if (userData.akses && userData.akses[mappedKey] !== undefined) {
            return window.normalizeAccessLevel(userData.akses[mappedKey]);
        }
        return "";
    } catch {
        return "";
    }
};

window.canReadModule = function(moduleKey) {
    const level = window.getModuleAccess(moduleKey);
    return level === "R" || level === "W";
};

window.canWriteModule = function(moduleKey) {
    return window.getModuleAccess(moduleKey) === "W";
};

/**
 * Helper Global Topbar (Dipanggil dari modul JS dengan 1 baris)
 */
window.setHeaderCount = function(count) {
    const el = document.getElementById(window._headerCountId || 'totalDataCount');
    if (el) el.textContent = count;
};

window.setHeaderBoBadge = function(text) {
    const badge = document.getElementById('activeBoBadge');
    if (badge) {
        badge.textContent = (window.canSeeBoBadge() && text) ? ` ${text}` : '';
    }
};

window.setHeaderReadOnly = function(isReadOnly) {
    const badge = document.getElementById('readOnlyBadge');
    if (badge) badge.classList.toggle('hidden', !isReadOnly);
};

window.toggleHamburgerMenu = function(e) {
    if (e) e.stopPropagation();
    const dropdown = document.getElementById('customDropdownMenu');
    if (dropdown) dropdown.classList.toggle('hidden');
};

window.renderHamburgerItems = function({
    userBo = '',
    activeBoLabel = 'PBC',
    canSwitchBo = false,
    onSwitchBo = null,
    actions = [],
    groups = []
} = {}) {
    const container = document.getElementById('custom-hamburger-content');
    if (!container) return;

    let html = '';

    // 1. Dukungan parameter groups (digunakan oleh event.js untuk Pilih BO & Pilih Divisi)
    if (Array.isArray(groups) && groups.length > 0) {
        window._headerMenuGroups = groups;
        groups.forEach((grp, gIdx) => {
            if (!grp || !Array.isArray(grp.items) || grp.items.length === 0) return;

            if (html) {
                html += `<div class="border-t border-[#dadce0] dark:border-[#3c4043] my-1"></div>`;
            }

            if (grp.title) {
                html += `<div class="px-3 pt-1.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-[#5f6368] dark:text-[#9aa0a6]">${grp.title}</div>`;
            }

            if (grp.layout === 'grid') {
                html += `<div class="p-1 flex gap-1 bg-[#f1f3f4] dark:bg-[#1e1e1e] mx-2 my-1 rounded-lg border border-[#dadce0] dark:border-[#3c4043]">`;
                grp.items.forEach((item, iIdx) => {
                    if (item.hidden) return;
                    html += `
                      <button type="button" onclick="window._headerMenuGroups[${gIdx}].items[${iIdx}].onClick(); toggleHamburgerMenu();" 
                              class="flex-1 py-1 px-2 text-center rounded-md font-semibold text-xs transition cursor-pointer ${item.active ? 'bg-[#1a73e8] text-white shadow-sm' : 'text-[#5f6368] dark:text-[#bdc1c6] hover:bg-slate-200 dark:hover:bg-slate-700'}">
                        ${item.label}
                      </button>
                    `;
                });
                html += `</div>`;
            } else {
                grp.items.forEach((item, iIdx) => {
                    if (item.hidden) return;
                    html += `
                      <button type="button" onclick="window._headerMenuGroups[${gIdx}].items[${iIdx}].onClick(); toggleHamburgerMenu();" 
                              class="w-full text-left px-3 py-2 flex items-center justify-between gap-2 transition cursor-pointer ${item.active ? 'bg-blue-50/80 dark:bg-blue-950/50 text-[#1a73e8] dark:text-[#8ab4f8] font-bold' : 'text-[#202124] dark:text-[#e8eaed] hover:bg-[#f1f3f4] dark:hover:bg-[#2d2d2d]'}">
                        <span class="flex items-center gap-2.5 truncate">
                          ${item.icon || ''}
                          <span class="truncate">${item.label}</span>
                        </span>
                        ${item.active ? '<span class="w-1.5 h-1.5 rounded-full bg-[#1a73e8] dark:bg-[#8ab4f8] shrink-0"></span>' : ''}
                      </button>
                    `;
                });
            }
        });
    } else if (canSwitchBo && typeof onSwitchBo === 'function') {
        // 2. Fallback format lama (digunakan modul lain seperti tenant.js)
        window._onHeaderSwitchBo = onSwitchBo;
        html += `
          <div class="p-1 flex gap-1 bg-[#f1f3f4] dark:bg-[#1e1e1e] mx-2 my-1.5 rounded-lg border border-[#dadce0] dark:border-[#3c4043]">
            <button type="button" onclick="window._onHeaderSwitchBo('PBC'); toggleHamburgerMenu();" 
                    class="flex-1 py-1 px-2 text-center rounded-md font-semibold text-xs transition cursor-pointer ${activeBoLabel === 'PBC' ? 'bg-[#1a73e8] text-white shadow-sm' : 'text-[#5f6368] dark:text-[#bdc1c6] hover:bg-slate-200 dark:hover:bg-slate-700'}">
              PBC
            </button>
            <button type="button" onclick="window._onHeaderSwitchBo('PBM'); toggleHamburgerMenu();" 
                    class="flex-1 py-1 px-2 text-center rounded-md font-semibold text-xs transition cursor-pointer ${activeBoLabel === 'PBM' ? 'bg-[#1a73e8] text-white shadow-sm' : 'text-[#5f6368] dark:text-[#bdc1c6] hover:bg-slate-200 dark:hover:bg-slate-700'}">
              PBM
            </button>
          </div>
        `;
    } else if (activeBoLabel) {
        const isPbm = activeBoLabel === 'PBM';
        html += `
          <div class="px-3 py-2 text-xs font-semibold ${isPbm ? 'text-emerald-600 dark:text-emerald-400' : 'text-blue-600 dark:text-blue-400'} flex items-center justify-between">
            <span>Tipe: ${activeBoLabel}</span>
            <span class="text-[10px] ${isPbm ? 'bg-emerald-100 dark:bg-emerald-950 border-emerald-500/30' : 'bg-blue-100 dark:bg-blue-950 border-blue-500/30'} px-1.5 py-0.5 rounded border">Aktif</span>
          </div>
        `;
    }

    // 3. Render daftar actions
    if (actions.length > 0) {
        if (html) html += `<div class="border-t border-[#dadce0] dark:border-[#3c4043] my-1"></div>`;
        window._headerMenuActions = actions;
        actions.forEach((act, idx) => {
            if (act.hidden) return;
            html += `
              <button type="button" onclick="window._headerMenuActions[${idx}].onClick(); toggleHamburgerMenu();" 
                      class="w-full text-left px-3 py-2 text-[#202124] dark:text-[#e8eaed] hover:bg-[#f1f3f4] dark:hover:bg-[#2d2d2d] flex items-center gap-2.5 transition cursor-pointer">
                ${act.icon || ''}
                <span>${act.label}</span>
              </button>
            `;
        });
    }

    container.innerHTML = html;
};

/**
 * Render Unified Topbar untuk Semua Modul (Tinggi Terkunci 49px via global-header.css)
 */
window.renderModuleTopbar = function(config = {}) {
    const targetId = config.targetId || 'module-topbar';
    const container = document.getElementById(targetId);
    if (!container) return;

    const {
        title = config.subtitle || 'Modul',
        moduleKey = '',
        activeBoLabel = '',
        showReadOnlyBadge = false,
        countLabel = '',
        countId = 'totalDataCount',
        showSearch = true,
        searchPlaceholder = 'Cari data...',
        searchTrigger = 'enter', // 'enter' | 'input'
        initialSearch = '',
        onSearch = null,
        showHamburger = false
    } = config;

    window._headerCountId = countId;

    const boBadgeHtml = window.canSeeBoBadge()
        ? `<span id="activeBoBadge" class="text-xs sm:text-sm font-bold text-[#5f6368] dark:text-[#9aa0a6]">${activeBoLabel ? ' ' + activeBoLabel : ''}</span>`
        : '';

    const isReadOnly = showReadOnlyBadge && moduleKey ? !window.canWriteModule(moduleKey) : false;
    const readOnlyBadgeHtml = showReadOnlyBadge
        ? `<span id="readOnlyBadge" class="${isReadOnly ? '' : 'hidden'} px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-blue-50 dark:bg-blue-950/70 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800/60">Read Only</span>`
        : '';

    const countHtml = countLabel
        ? `<p class="text-[11px] text-[#5f6368] dark:text-[#9aa0a6] font-medium whitespace-nowrap hidden sm:inline-block">
             ${countLabel}: <span id="${countId}" class="font-bold text-[#1a73e8] dark:text-[#8ab4f8]">0</span>
           </p>`
        : '';

    const searchHtml = showSearch
        ? `<div class="relative flex items-center w-full max-w-[150px] xs:max-w-[180px] sm:max-w-64">
             <svg class="absolute left-2.5 w-3.5 h-3.5 text-slate-400 pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24">
               <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/>
             </svg>
             <input type="text" id="globalSearchInput"
                    placeholder="${searchPlaceholder}"
                    class="w-full h-7 sm:h-8 bg-[#f1f3f4] dark:bg-[#2d2d2d] text-[#202124] dark:text-[#e8eaed] border border-[#dadce0] dark:border-[#3c4043] rounded-full pl-8 pr-6 text-xs outline-none focus:border-blue-500 transition-all" />
             <button type="button" id="btnClearSearch" class="absolute right-2 text-slate-400 hover:text-slate-600 dark:hover:text-white text-xs ${initialSearch ? '' : 'hidden'} cursor-pointer" title="Hapus Pencarian">✕</button>
           </div>`
        : '';

    const hamburgerHtml = showHamburger
        ? `<div class="relative flex items-center shrink-0">
             <button type="button" id="hamburgerBtn" onclick="toggleHamburgerMenu(event)" class="h-7 w-7 sm:h-8 sm:w-8 rounded-lg border transition-all flex items-center justify-center bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/20 cursor-pointer" title="Menu Opsi">
               <svg class="w-3.5 h-3.5 sm:w-4 sm:h-4 pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                 <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 12h16M4 18h16"></path>
               </svg>
             </button>
             <div id="customDropdownMenu" class="hidden absolute right-0 top-full mt-1.5 w-48 sm:w-52 bg-white dark:bg-[#252525] rounded-xl shadow-2xl border border-[#dadce0] dark:border-[#3c4043] overflow-hidden py-1 z-[99999] text-xs">
               <div id="custom-hamburger-content"></div>
             </div>
           </div>`
        : '';

    container.outerHTML = `
      <header id="djurnalModuleHeader" class="bg-white dark:bg-[#1e1e1e] border-b border-[#dadce0] dark:border-[#3c4043] px-3 sm:px-4 sticky top-0 z-40 flex items-center justify-between gap-2 shrink-0">
        <div class="flex items-center gap-2 shrink-0">
          <div class="flex items-center gap-1.5 shrink-0">
            <h2 class="font-bold text-xs sm:text-sm text-[#202124] dark:text-[#e8eaed] leading-none">${title}</h2>
            ${boBadgeHtml}
            ${readOnlyBadgeHtml}
          </div>
          <div id="topbar-left-extra" class="flex items-center gap-1.5 sm:gap-2"></div>
        </div>

        <div id="topbar-center" class="hidden md:flex items-center justify-center flex-1 min-w-0"></div>

        <div id="topbarRightActions" class="flex items-center gap-2 sm:gap-3 flex-1 justify-end max-w-md sm:max-w-lg">
          ${countHtml}
          ${searchHtml}
          ${hamburgerHtml}
        </div>
      </header>
    `;

    // Bind Search Events secara terpusat
    const searchInput = document.getElementById('globalSearchInput');
    const btnClear = document.getElementById('btnClearSearch');
    if (searchInput) {
        if (initialSearch) searchInput.value = initialSearch;

        const handleSearch = () => {
            const val = searchInput.value.trim();
            if (btnClear) btnClear.classList.toggle('hidden', val === '');
            if (typeof onSearch === 'function') onSearch(val);
            else if (typeof window.triggerGlobalSearch === 'function') window.triggerGlobalSearch(val);
        };

        if (searchTrigger === 'input') {
            searchInput.addEventListener('input', handleSearch);
        } else {
            searchInput.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') handleSearch();
            });
        }

        if (btnClear) {
            btnClear.addEventListener('click', () => {
                searchInput.value = '';
                btnClear.classList.add('hidden');
                if (typeof onSearch === 'function') onSearch('');
                else if (typeof window.clearGlobalSearch === 'function') window.clearGlobalSearch();
            });
        }
    }
};

// Tutup dropdown hamburger otomatis saat klik di luar menu (terpusat untuk semua modul)
document.addEventListener('click', (e) => {
    const dropdown = document.getElementById('customDropdownMenu');
    if (dropdown && !dropdown.classList.contains('hidden') && !dropdown.contains(e.target) && !e.target.closest('#hamburgerBtn')) {
        dropdown.classList.add('hidden');
    }
});

/**
 * Global Navigation Controller - Auto Hover Expandable Sidebar & Unified Topbar
 */
function renderHeader(config = {}) {
    const path = window.location.pathname.toLowerCase();

    const globalHeaderWrapper = document.getElementById('global-header');
    if (globalHeaderWrapper) {
        globalHeaderWrapper.innerHTML = `
          <aside id="sidebar" 
                 onmouseenter="expandSidebarOnHover()" 
                 onmouseleave="collapseSidebarOnHover()" 
                 class="sidebar-collapsed h-screen h-[100dvh] flex flex-col fixed left-0 top-0 z-50">
            
            <div class="p-2 border-b border-slate-800 flex items-center gap-2.5 h-14 shrink-0">
              <button type="button" 
                      onclick="toggleSidebar()" 
                      title="Toggle Navigation"
                      class="w-7 h-7 rounded-full bg-blue-600 hover:bg-blue-500 text-white flex items-center justify-center font-bold shrink-0 text-xs transition border-0 cursor-pointer shadow-sm">
                <span id="nav-header-avatar">U</span>
              </button>
              <div class="sidebar-text truncate">
                <h1 id="nav-header-title" class="text-[15px] font-bold leading-tight truncate">User</h1>
              </div>
            </div>

            <nav class="flex-1 px-1.5 py-3 space-y-2 overflow-y-auto custom-scroll text-xs min-h-0">
              <a href="dashboard.html" class="flex items-center gap-2.5 px-1 py-1.5 text-slate-400 hover:text-white transition no-underline" title="Dashboard">
                <svg class="w-5 h-5 text-blue-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 00-1-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 00-1 1m-6 0h6"/></svg>
                <span class="sidebar-text truncate">Dashboard</span>
              </a>
              <a id="nav-map" href="map.html" class="hidden flex items-center gap-2.5 px-1 py-1.5 text-slate-400 hover:text-white transition no-underline" title="Map">
                <svg class="w-5 h-5 text-sky-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"/><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z"/></svg>
                <span class="sidebar-text truncate">Map</span>
              </a>
              <a id="nav-event" href="event.html" class="hidden flex items-center gap-2.5 px-1 py-1.5 text-slate-400 hover:text-white transition no-underline" title="Event">
                <svg class="w-5 h-5 text-amber-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"/></svg>
                <span class="sidebar-text truncate">Event</span>
              </a>
              <a id="nav-eskalasi" href="eskalasi.html" class="hidden flex items-center gap-2.5 px-1 py-1.5 text-slate-400 hover:text-white transition no-underline" title="Eskalasi">
                <svg class="w-5 h-5 text-blue-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 10V3L4 14h7v7l9-11h-7z"/></svg>
                <span class="sidebar-text truncate">Eskalasi</span>
              </a>
              <a id="nav-rkm" href="RKM.html" class="hidden flex items-center gap-2.5 px-1 py-1.5 text-slate-400 hover:text-white transition no-underline" title="RKM">
                <svg class="w-5 h-5 text-red-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>
                <span class="sidebar-text truncate">RKM</span>
              </a>
              <a id="nav-dokPerbaikan" href="sr.html" class="hidden flex items-center gap-2.5 px-1 py-1.5 text-slate-400 hover:text-white transition no-underline" title="Dok. Perbaikan">
                <svg class="w-5 h-5 text-amber-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/></svg>
                <span class="sidebar-text truncate">Dok. Perbaikan</span>
              </a>
              <a id="nav-tasks" href="tasks.html" class="hidden flex items-center gap-2.5 px-1 py-1.5 text-slate-400 hover:text-white transition no-underline" title="Tasks">
                <svg class="w-5 h-5 text-emerald-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 012 2h2a2 2 0 012-2M9 5a2 2 0 012-2h2a2 2 0 012 2"/></svg>
                <span class="sidebar-text truncate">Tasks</span>
              </a>
              <a id="nav-syncflow" href="syncflow.html" class="hidden flex items-center gap-2.5 px-1 py-1.5 text-slate-400 hover:text-white transition no-underline" title="Syncflow">
                <svg class="w-5 h-5 text-blue-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/></svg>
                <span class="sidebar-text truncate">Syncflow</span>
              </a>
              <a id="nav-logistics" href="logistics.html" class="hidden flex items-center gap-2.5 px-1 py-1.5 text-slate-400 hover:text-white transition no-underline" title="Logistics">
                <svg class="w-5 h-5 text-emerald-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4"/></svg>
                <span class="sidebar-text truncate">Logistics</span>
              </a>
              <a id="nav-inventory" href="inventory.html" class="hidden flex items-center gap-2.5 px-1 py-1.5 text-slate-400 hover:text-white transition no-underline" title="Inventory">
                <svg class="w-5 h-5 text-red-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4"/></svg>
                <span class="sidebar-text truncate">Inventory</span>
              </a>
              <a id="nav-tenant" href="tenant.html" class="hidden flex items-center gap-2.5 px-1 py-1.5 text-slate-400 hover:text-white transition no-underline" title="Tenant">
                <svg class="w-5 h-5 text-teal-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5m0 0h5m-5 0V10m0 0V5m0 5h5m-5 0H7"/></svg>
                <span class="sidebar-text truncate">Tenant</span>
              </a>
              <a id="nav-hse" href="hse.html" class="hidden flex items-center gap-2.5 px-1 py-1.5 text-slate-400 hover:text-white transition no-underline" title="HSE">
                <svg class="w-5 h-5 text-emerald-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z"/></svg>
                <span class="sidebar-text truncate">HSE</span>
              </a>
              <a id="nav-assets" href="assets.html" class="hidden flex items-center gap-2.5 px-1 py-1.5 text-slate-400 hover:text-white transition no-underline" title="Assets">
                <svg class="w-5 h-5 text-purple-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 01-2-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10"/></svg>
                <span class="sidebar-text truncate">Assets</span>
              </a>
              <a id="nav-access" href="access.html" class="hidden flex items-center gap-2.5 px-1 py-1.5 text-slate-400 hover:text-white transition no-underline" title="Access Control">
                <svg class="w-5 h-5 text-amber-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"/></svg>
                <span class="sidebar-text truncate">Access Control</span>
              </a>
            </nav>

            <div class="p-2 border-t border-slate-800 text-xs shrink-0 bg-[#0f172a]">
              <button type="button" onclick="handleLogout()" class="w-full flex items-center gap-2.5 px-1 py-1.5 text-rose-400 hover:text-rose-300 transition cursor-pointer border-0 bg-transparent" title="Keluar">
                <svg class="w-5 h-5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1"/></svg>
                <span class="sidebar-text truncate font-medium">Keluar</span>
              </button>
            </div>
          </aside>
        `;
    }

    if (document.getElementById(config.targetId || 'module-topbar')) {
        window.renderModuleTopbar(config);
    }

    const mainContent = document.getElementById('main-content');
    if (mainContent) {
        mainContent.classList.remove('main-offset-expanded');
        mainContent.classList.add('main-offset-collapsed');
    }

    initNavbarAccess();
    highlightActiveMenu(path);
}

function expandSidebarOnHover() {
    const sidebar = document.getElementById('sidebar');
    if (sidebar?.classList.contains('sidebar-collapsed')) {
        sidebar.classList.replace('sidebar-collapsed', 'sidebar-expanded');
    }
}

function collapseSidebarOnHover() {
    const sidebar = document.getElementById('sidebar');
    if (sidebar?.classList.contains('sidebar-expanded')) {
        sidebar.classList.replace('sidebar-expanded', 'sidebar-collapsed');
    }
}

function toggleSidebar() {
    const sidebar = document.getElementById('sidebar');
    if (!sidebar) return;
    if (sidebar.classList.contains('sidebar-expanded')) {
        sidebar.classList.replace('sidebar-expanded', 'sidebar-collapsed');
    } else {
        sidebar.classList.replace('sidebar-collapsed', 'sidebar-expanded');
    }
}

function highlightActiveMenu(path) {
    document.querySelectorAll('#sidebar nav a').forEach(link => {
        const href = link.getAttribute('href').toLowerCase();
        if (path.includes(href) && href !== 'dashboard.html') {
            link.classList.add('text-white', 'font-bold');
            link.classList.remove('text-slate-400');
        }
    });
}

function handleLogout() {
    if (confirm("Apakah Anda yakin ingin keluar dari sistem?")) {
        localStorage.clear();
        sessionStorage.clear();
        window.location.replace("login.html");
    }
}

function initNavbarAccess() {
    const session = localStorage.getItem("user") || sessionStorage.getItem("user");
    if (!session) return;
    
    let user;
    try { user = JSON.parse(session); } catch { return; }

    const userData = user.data || user;
    const displayName = (userData.nama || userData.username || "User").toString().trim();
    const firstName = displayName.split(/\s+/)[0] || "User";
    
    const headerAvatarEl = document.getElementById("nav-header-avatar");
    if (headerAvatarEl) headerAvatarEl.textContent = firstName.charAt(0).toUpperCase();

    const headerTitleEl = document.getElementById("nav-header-title");
    if (headerTitleEl) headerTitleEl.textContent = firstName;

    const modules = [
        { id: "nav-map",          key: "map"       },
        { id: "nav-event",        key: "event"     },
        { id: "nav-eskalasi",     key: "eskalasi"  },
        { id: "nav-rkm",          key: "rkm"       },
        { id: "nav-dokPerbaikan", key: "perbaikan" },
        { id: "nav-tasks",        key: "task"      },
        { id: "nav-syncflow",     key: "sync"      },
        { id: "nav-logistics",    key: "log"       },
        { id: "nav-inventory",    key: "item"      },
        { id: "nav-tenant",       key: "tenant"    },
        { id: "nav-hse",          key: "hse"       },
        { id: "nav-assets",       key: "assets"    },
        { id: "nav-access",       key: "acces"     }
    ];

    modules.forEach(mod => {
        const el = document.getElementById(mod.id);
        if (!el) return;
        const level = window.getModuleAccess(mod.key);
        el.classList.toggle("hidden", !(level === "R" || level === "W"));
    });
}

(function loadNotificationsScript() {
    if (document.querySelector('script[src*="notifications.js"]')) return;
    const s = document.createElement('script');
    s.src = './notifications.js';
    s.defer = true;
    document.head.appendChild(s);
})();