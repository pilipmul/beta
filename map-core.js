// ==========================================
// CONFIG & SUPABASE CLIENT
// ==========================================
const SUPABASE_URL = "https://sfblelnbczlvykqemhtm.supabase.co";
const SUPABASE_KEY = "sb_publishable_9k7sUNqlqhRqjkUtSNpFPQ_VAspSZT0"; 
const supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

// State Gedung & Mapping Gambar Denah
let activeBuilding = 'pbc'; // 'pbc' | 'pbm'

const BUILDING_FLOOR_MAPS = {
  pbc: {
    basement: "basement.jpg",
    dasar: "dasar.jpg",
    satu: "satu.jpg",
    dua: "dua.jpg",
    rooftop: "rooftop.jpg"
  },
  pbm: {
    basement: "pbm_lb.jpg",
    dasar: "pbm_ld.jpg"
  }
};

const BUILDING_FLOOR_LABELS = {
  pbc: {
    basement: "Basement",
    dasar: "Dasar",
    satu: "Lt 1",
    dua: "Lt 2",
    rooftop: "Rooftop"
  },
  pbm: {
    basement: "Basement",
    dasar: "Dasar"
  }
};

const BUILDING_FLOOR_SHORT_CODES = {
  pbc: {
    basement: "B",
    dasar: "G",
    satu: "1",
    dua: "2",
    rooftop: "R"
  },
  pbm: {
    basement: "B",
    dasar: "G"
  }
};

// Backward Compatibility Aliases
const FLOOR_MAPS = BUILDING_FLOOR_MAPS.pbc;
const FLOOR_LABELS = BUILDING_FLOOR_LABELS.pbc;
const FLOOR_SHORT_CODES = BUILDING_FLOOR_SHORT_CODES.pbc;

// ==========================================
// STATE GLOBAL APP & MAP
// ==========================================
let currentFloor = 'basement';
let activeCategory = 'tenant'; // 'tenant' | 'hse'
let activeFilter = 'all';
let isPlacingMode = false;
let appMode = 'view';

// Transformasi Kamera & Map
let scale = 1;
let panX = 0;
let panY = 0;
let rotation = 0;
let isDraggingMap = false;
let startMouseX = 0;
let startMouseY = 0;
let animFrameReq = null;
let initialPinchDistance = null;
let initialScale = 1;

// ==========================================
// SHARED UTILITIES
// ==========================================
function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&')
    .replace(/</g, '<')
    .replace(/>/g, '>')
    .replace(/"/g, '"')
    .replace(/'/g, '');
}

function normalizeFloorName(floorStr) {
  if (!floorStr) return 'basement';
  const f = String(floorStr).trim().toLowerCase();
  if (f === 'lb' || f.includes('basement') || f === 'b') return 'basement';
  if (f === 'ld' || f.includes('ground') || f.includes('dasar') || f === 'g') return 'dasar';
  if (f.includes('1') || f === 'satu') return 'satu';
  if (f.includes('2') || f === 'dua') return 'dua';
  if (f.includes('roof') || f === 'r') return 'rooftop';
  return f;
}

// ==========================================
// HELPER PERMISSION, BUILDING ACCESS & DROPDOWN TOUCH
// ==========================================
function getUserBoAccess() {
  try {
    const session = localStorage.getItem("user") || sessionStorage.getItem("user");
    if (!session) return "pbc";
    const rawUser = JSON.parse(session);
    const userData = rawUser.data || rawUser;
    if (!userData) return "pbc";

    // Super admin otomatis mendapat akses penuh semua unit (TCBU)
    const username = (userData.nama || userData.username || "").toString().trim().toLowerCase();
    if (username === "dede hidayat") return "tcbu";

    if (!userData.bo) return "tcbu";
    const boVal = String(userData.bo).trim().toLowerCase();
    if (boVal === "all" || boVal === "admin" || boVal === "tcbu") return "tcbu";
    return boVal;
  } catch {
    return "pbc";
  }
}

function canAccessBuilding(buildingKey) {
  const userBo = getUserBoAccess();
  if (userBo === "tcbu") return true;
  return userBo === String(buildingKey).toLowerCase();
}

function canWriteMap() {
  if (window.mapAccessLevel === 'W') return true;
  if (typeof window.canWriteModule === 'function') {
    return window.canWriteModule('map');
  }
  return false;
}

function toggleDropdownMenu(containerId, e) {
  if (e) e.stopPropagation();
  const target = document.getElementById(containerId);
  
  document.querySelectorAll('.dropdown-container').forEach(el => {
    if (el.id !== containerId) el.classList.remove('is-open');
  });

  if (target) {
    target.classList.toggle('is-open');
  }
}

function closeAllDropdowns() {
  document.querySelectorAll('.dropdown-container').forEach(el => {
    el.classList.remove('is-open');
  });
}

function renderHamburgerMenuContent() {
  if (typeof renderHamburgerItems !== 'function') return;

  const actions = [];
  const allowEdit = canWriteMap();

  if (allowEdit) {
    if (appMode === 'view') {
      actions.push({
        label: 'Edit Mode',
        icon: `<i class="fa-solid fa-pen-to-square text-amber-500"></i>`,
        onClick: () => setAppMode('edit')
      });
    } else {
      actions.push({
        label: 'Kembali View Mode',
        icon: `<i class="fa-solid fa-eye text-blue-500"></i>`,
        onClick: () => setAppMode('view')
      });
    }
  }

  actions.push({
    label: 'Export Layout (PDF)',
    icon: `<i class="fa-solid fa-file-pdf text-red-500"></i>`,
    onClick: () => exportToPDF()
  });

  renderHamburgerItems({
    activeBoLabel: '',
    actions
  });
}

function setupTopbarControls() {
  let leftExtra = document.getElementById('topbar-left-extra');

  // Fallback jika header-template.js belum menyediakan #topbar-left-extra
  if (!leftExtra) {
    const topbar = document.getElementById('module-topbar');
    const titleEl = topbar ? topbar.querySelector('h1, .header-title, [id*="title"]') : null;
    if (titleEl && titleEl.parentElement) {
      leftExtra = document.createElement('div');
      leftExtra.id = 'topbar-left-extra';
      leftExtra.className = 'flex items-center gap-1.5 sm:gap-2 ml-2';
      titleEl.parentElement.insertBefore(leftExtra, titleEl.nextSibling);
    }
  }

  if (leftExtra) {
    leftExtra.innerHTML = `
      <!-- SWITCH GEDUNG (PBC / PBM) HEADER DESKTOP & MOBILE -->
      <div class="flex items-center bg-[#f1f3f4] dark:bg-[#2d2d2d] p-0.5 rounded-lg border border-[#dadce0] dark:border-[#3c4043] shrink-0">
        <button type="button" onclick="switchBuilding('pbc')" class="btn-building-pbc px-2 py-0.5 rounded-md bg-blue-600 text-white font-bold text-[11px] sm:text-xs transition cursor-pointer shadow-xs">
          PBC
        </button>
        <button type="button" onclick="switchBuilding('pbm')" class="btn-building-pbm px-2 py-0.5 rounded-md text-[#5f6368] dark:text-[#9aa0a6] hover:bg-[#e8eaed] dark:hover:bg-[#3c4043] font-bold text-[11px] sm:text-xs transition cursor-pointer">
          PBM
        </button>
      </div>

      <!-- TAMPIL DI HEADER HANYA PADA DESKTOP (>= sm) -->
      <div class="hidden sm:flex items-center gap-2 overflow-visible">
        <!-- DROPDOWN KATEGORI (DESKTOP) -->
        <div class="relative dropdown-container shrink-0" id="dropdown-category-container">
          <button type="button" onclick="toggleDropdownMenu('dropdown-category-container', event)" class="category-dropdown-btn bg-white dark:bg-[#1e1e1e] border border-[#dadce0] dark:border-[#3c4043] w-7 h-7 sm:w-8 sm:h-8 rounded-lg shadow-xs cursor-pointer transition active:scale-95 flex items-center justify-center text-[#202124] dark:text-[#e8eaed]" title="Pilih Kategori">
            <span class="current-category-label flex items-center justify-center">
              <i class="fa-solid fa-store text-[11px] sm:text-xs leading-none"></i>
            </span>
          </button>

          <div class="dropdown-menu absolute left-0 top-full pt-1 hidden z-[99999]">
            <div class="bg-white dark:bg-[#2d2d2d] border border-[#dadce0] dark:border-[#3c4043] rounded-xl shadow-2xl overflow-hidden p-1 flex flex-col gap-1">
              <button onclick="setActiveCategory('tenant')" type="button" title="Tenant" class="btn-cat-tenant w-8 h-8 rounded-lg flex items-center justify-center transition cursor-pointer text-blue-600 bg-blue-50 dark:bg-blue-900/30">
                <i class="fa-solid fa-store text-xs"></i>
              </button>
              <button onclick="setActiveCategory('hse')" type="button" title="HSE" class="btn-cat-hse w-8 h-8 rounded-lg flex items-center justify-center transition cursor-pointer text-[#202124] dark:text-[#e8eaed] hover:bg-[#f1f3f4] dark:hover:bg-[#3c4043]">
                <i class="fa-solid fa-shield-halved text-xs"></i>
              </button>
            </div>
          </div>
        </div>

        <!-- DROPDOWN LANTAI (DESKTOP) -->
        <div class="relative dropdown-container shrink-0" id="dropdown-floor-container">
          <button type="button" onclick="toggleDropdownMenu('dropdown-floor-container', event)" class="bg-white dark:bg-[#1e1e1e] border border-[#dadce0] dark:border-[#3c4043] w-7 h-7 sm:w-8 sm:h-8 rounded-lg shadow-xs cursor-pointer transition active:scale-95 flex items-center justify-center text-xs font-bold text-[#202124] dark:text-[#e8eaed]" title="Pilih Lantai">
            <span class="current-floor-label text-center font-bold">B</span>
          </button>

          <div class="dropdown-menu absolute left-0 top-full pt-1 hidden z-[99999]">
            <div class="bg-white/95 dark:bg-[#1e1e1e]/95 backdrop-blur-md border border-[#dadce0] dark:border-[#3c4043] p-1.5 rounded-xl shadow-2xl flex flex-col gap-1 font-bold text-sm">
              <button type="button" onclick="switchFloor('rooftop')" title="Rooftop" class="tab-floor-rooftop w-8 h-8 rounded-lg flex items-center justify-center transition cursor-pointer">
                R
              </button>
              <button type="button" onclick="switchFloor('dua')" title="Lantai 2" class="tab-floor-dua w-8 h-8 rounded-lg flex items-center justify-center transition cursor-pointer">
                2
              </button>
              <button type="button" onclick="switchFloor('satu')" title="Lantai 1" class="tab-floor-satu w-8 h-8 rounded-lg flex items-center justify-center transition cursor-pointer">
                1
              </button>
              <button type="button" onclick="switchFloor('dasar')" title="Dasar" class="tab-floor-dasar w-8 h-8 rounded-lg flex items-center justify-center transition cursor-pointer">
                G
              </button>
              <button type="button" onclick="switchFloor('basement')" title="Basement" class="tab-floor-basement w-8 h-8 rounded-lg flex items-center justify-center transition cursor-pointer">
                B
              </button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  const centerSlot = document.getElementById('topbar-center');
  if (centerSlot) {
    centerSlot.innerHTML = `
      <div id="active-action-bar" class="hidden items-center bg-amber-100 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-500/50 px-3 py-1 rounded-full text-xs text-amber-800 dark:text-amber-200 animate-pulse whitespace-nowrap">
        <i class="fa-solid fa-crosshairs mr-2 text-amber-600 dark:text-amber-400"></i>
        <span>Mode Plotting: Klik area denah untuk menaruh <b id="target-tenant-name"></b></span>
        <button onclick="cancelPlacement()" class="ml-3 text-[11px] bg-white dark:bg-[#2d2d2d] hover:bg-gray-100 dark:hover:bg-[#3c4043] text-[#202124] dark:text-white px-2 py-0.5 rounded border border-[#dadce0] dark:border-[#3c4043] cursor-pointer">Batal</button>
      </div>
    `;
  }

  const searchInput = document.getElementById('globalSearchInput');
  if (searchInput && searchInput.parentElement) {
    searchInput.parentElement.classList.remove('max-w-[150px]', 'xs:max-w-[180px]', 'sm:max-w-64');
    searchInput.parentElement.classList.add('w-28', 'xs:w-36', 'sm:w-52');

    const resultDropdown = document.createElement('div');
    resultDropdown.id = 'searchResultDropdown';
    resultDropdown.className = 'hidden absolute right-0 top-full mt-1.5 w-64 sm:w-72 bg-white dark:bg-[#252525] border border-[#dadce0] dark:border-[#3c4043] rounded-xl shadow-2xl overflow-hidden z-[99999] max-h-60 overflow-y-auto custom-scroll text-xs';
    searchInput.parentElement.appendChild(resultDropdown);
  }
}

// ==========================================
// INIT APP CORE & GLOBAL EVENT LISTENERS
// ==========================================
document.addEventListener('DOMContentLoaded', () => {
  if (typeof renderHeader === 'function') {
    renderHeader({
      title: 'Denah Interaktif',
      moduleKey: 'map',
      showReadOnlyBadge: true,
      showCount: false,
      searchPlaceholder: 'Cari...',
      searchTrigger: 'input',
      showHamburger: true,
      onSearch: (val) => {
        refreshActiveModule();
        renderSearchDropdownResults(val);
      }
    });
  }

  setupTopbarControls();

  const userBo = getUserBoAccess();
  if (userBo === 'pbm') {
    activeBuilding = 'pbm';
  }

  renderHamburgerMenuContent();
  initMapControls();

  switchFloor('basement');

  const img = document.getElementById('denah-img');
  if (img) {
    if (img.complete && img.naturalWidth > 0) {
      onImageLoaded();
    } else {
      img.addEventListener('load', onImageLoaded);
    }
  }
});

// GLOBAL CLICK LISTENER UNTUK MENUTUP DROPDOWN, POPUP & SEARCH RESULT
document.addEventListener('click', (e) => {
  const floatingCard = document.getElementById('floating-detail-card');

  if (!e.target.closest('.dropdown-container') && !e.target.closest('.legend-container')) {
    closeAllDropdowns();
    const legendContainer = document.getElementById('legend-info-container');
    if (legendContainer) legendContainer.classList.remove('is-open');
  }

  if (
    floatingCard && 
    !floatingCard.classList.contains('opacity-0') && 
    !floatingCard.contains(e.target) && 
    !e.target.closest('.circle-marker') && 
    !e.target.closest('.hse-marker')
  ) {
    closeFloatingCard();
  }

  if (!e.target.closest('#globalSearchInput') && !e.target.closest('#searchResultDropdown')) {
    closeSearchDropdown();
  }
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' || e.key === 'Esc') {
    closeFloatingCard();
    closeAllDropdowns();
    closeSearchDropdown();
    if (typeof cancelPlacement === 'function') cancelPlacement();
  }
});

window.addEventListener('resize', () => { resetZoomToFit(); });

// ==========================================
// GEDUNG, LANTAI & CATEGORY CONTROLLER
// ==========================================
function switchBuilding(buildingKey) {
  if (!BUILDING_FLOOR_MAPS[buildingKey] || activeBuilding === buildingKey) return;

  if (!canAccessBuilding(buildingKey)) {
    alert(`Akses Terbatas: Akun Anda hanya diizinkan mengakses unit ${getUserBoAccess().toUpperCase()}.`);
    return;
  }

  activeBuilding = buildingKey;

  if (typeof tenantsData !== 'undefined') tenantsData = [];
  if (typeof hseData !== 'undefined') hseData = [];
  if (typeof selectedTenantNo !== 'undefined') selectedTenantNo = null;
  if (typeof selectedHSENo !== 'undefined') selectedHSENo = null;

  closeFloatingCard();
  updateBuildingUI();

  if (typeof fetchTenantFromSupabase === 'function') fetchTenantFromSupabase();
  if (typeof fetchHSEFromSupabase === 'function') fetchHSEFromSupabase();

  switchFloor('basement');
}

function updateBuildingUI() {
  const isPbm = (activeBuilding === 'pbm');
  const userBo = getUserBoAccess();

  document.querySelectorAll('.btn-building-pbc').forEach(btn => {
    if (userBo !== 'tcbu' && userBo !== 'pbc') {
      btn.classList.add('hidden');
    } else {
      btn.classList.remove('hidden');
      btn.className = (activeBuilding === 'pbc')
        ? "btn-building-pbc px-2 py-0.5 rounded-md bg-blue-600 text-white font-bold text-[11px] sm:text-xs transition cursor-pointer shadow-xs"
        : "btn-building-pbc px-2 py-0.5 rounded-md text-[#5f6368] dark:text-[#9aa0a6] hover:bg-[#e8eaed] dark:hover:bg-[#3c4043] font-bold text-[11px] sm:text-xs transition cursor-pointer";
    }
  });

  document.querySelectorAll('.btn-building-pbm').forEach(btn => {
    if (userBo !== 'tcbu' && userBo !== 'pbm') {
      btn.classList.add('hidden');
    } else {
      btn.classList.remove('hidden');
      btn.className = (activeBuilding === 'pbm')
        ? "btn-building-pbm px-2 py-0.5 rounded-md bg-blue-600 text-white font-bold text-[11px] sm:text-xs transition cursor-pointer shadow-xs"
        : "btn-building-pbm px-2 py-0.5 rounded-md text-[#5f6368] dark:text-[#9aa0a6] hover:bg-[#e8eaed] dark:hover:bg-[#3c4043] font-bold text-[11px] sm:text-xs transition cursor-pointer";
    }
  });

  ['satu', 'dua', 'rooftop'].forEach(f => {
    document.querySelectorAll(`.tab-floor-${f}`).forEach(tab => {
      if (isPbm) {
        tab.classList.add('hidden');
      } else {
        tab.classList.remove('hidden');
      }
    });
  });
}

function switchFloor(floorKey) {
  if (activeBuilding === 'pbm' && !['basement', 'dasar'].includes(floorKey)) {
    floorKey = 'basement';
  }

  currentFloor = floorKey;
  cancelPlacement();
  closeFloatingCard();
  closeAllDropdowns();
  closeSearchDropdown();

  const shortCodes = BUILDING_FLOOR_SHORT_CODES[activeBuilding] || BUILDING_FLOOR_SHORT_CODES['pbc'];

  document.querySelectorAll('.current-floor-label').forEach(el => {
    el.innerText = shortCodes[floorKey] || 'B';
  });

  const mobileActiveText = document.getElementById('mobile-floor-text-active');
  if (mobileActiveText) {
    mobileActiveText.innerText = shortCodes[floorKey] || 'B';
  }

  ['basement', 'dasar', 'satu', 'dua', 'rooftop'].forEach(f => {
    document.querySelectorAll(`.tab-floor-${f}`).forEach(tab => {
      if (f === floorKey) {
        tab.className = `tab-floor-${f} w-8 h-8 sm:w-9 sm:h-9 rounded-lg flex items-center justify-center transition cursor-pointer bg-blue-600 text-white font-bold shadow-sm`;
      } else {
        tab.className = `tab-floor-${f} w-8 h-8 sm:w-9 sm:h-9 rounded-lg flex items-center justify-center transition cursor-pointer hover:bg-slate-100 dark:hover:bg-[#2d2d2d] text-[#202124] dark:text-[#e8eaed] font-bold`;
      }
    });
  });

  updateBuildingUI();

  const denahImg = document.getElementById('denah-img');
  if (denahImg) {
    denahImg.onload = onImageLoaded;
    const maps = BUILDING_FLOOR_MAPS[activeBuilding] || BUILDING_FLOOR_MAPS['pbc'];
    denahImg.src = maps[floorKey] || maps['basement'];
  }

  refreshActiveModule();
}

function setActiveCategory(cat) {
  activeCategory = cat;
  cancelPlacement();
  closeFloatingCard();
  closeAllDropdowns();
  closeSearchDropdown();

  const tLayer = document.getElementById('marker-tenant-layer');
  const hLayer = document.getElementById('marker-hse-layer');

  const btnClass = "category-dropdown-btn bg-white dark:bg-[#1e1e1e] border border-[#dadce0] dark:border-[#3c4043] w-7 h-7 sm:w-8 sm:h-8 rounded-lg shadow-xs cursor-pointer transition active:scale-95 flex items-center justify-center text-[#202124] dark:text-[#e8eaed]";

  if (cat === 'tenant') {
    document.querySelectorAll('.category-dropdown-btn').forEach(btn => {
      btn.className = btnClass;
    });
    document.querySelectorAll('.current-category-label').forEach(el => {
      el.innerHTML = `<i class="fa-solid fa-store text-[11px] sm:text-xs leading-none"></i>`;
    });
    
    document.querySelectorAll('.btn-cat-tenant').forEach(btn => {
      btn.className = "btn-cat-tenant w-8 h-8 rounded-lg flex items-center justify-center transition cursor-pointer text-blue-600 bg-blue-50 dark:bg-blue-900/30";
    });
    document.querySelectorAll('.btn-cat-hse').forEach(btn => {
      btn.className = "btn-cat-hse w-8 h-8 rounded-lg flex items-center justify-center transition cursor-pointer text-[#202124] dark:text-[#e8eaed] hover:bg-[#f1f3f4] dark:hover:bg-[#3c4043]";
    });

    if (tLayer) tLayer.style.display = 'block';
    if (hLayer) hLayer.style.display = 'none';
  } else {
    document.querySelectorAll('.category-dropdown-btn').forEach(btn => {
      btn.className = btnClass;
    });
    document.querySelectorAll('.current-category-label').forEach(el => {
      el.innerHTML = `<i class="fa-solid fa-shield-halved text-[11px] sm:text-xs leading-none"></i>`;
    });

    document.querySelectorAll('.btn-cat-hse').forEach(btn => {
      btn.className = "btn-cat-hse w-8 h-8 rounded-lg flex items-center justify-center transition cursor-pointer text-emerald-600 bg-emerald-50 dark:bg-emerald-900/30";
    });
    document.querySelectorAll('.btn-cat-tenant').forEach(btn => {
      btn.className = "btn-cat-tenant w-8 h-8 rounded-lg flex items-center justify-center transition cursor-pointer text-[#202124] dark:text-[#e8eaed] hover:bg-[#f1f3f4] dark:hover:bg-[#3c4043]";
    });

    if (tLayer) tLayer.style.display = 'none';
    if (hLayer) hLayer.style.display = 'block';
  }

  updateLegendUI();
  refreshActiveModule();
}

function refreshActiveModule() {
  if (activeCategory === 'tenant') {
    if (typeof renderTenantList === 'function') renderTenantList();
    if (typeof renderTenantMarkers === 'function') renderTenantMarkers();
  } else if (activeCategory === 'hse') {
    if (typeof renderHSEList === 'function') renderHSEList();
    if (typeof renderHSEMarkers === 'function') renderHSEMarkers();
  }
}

function setAppMode(mode) {
  if (mode === 'edit' && !canWriteMap()) {
    alert("Akses Terbatas: Anda hanya memiliki akses Read Only pada modul Denah.");
    return;
  }

  appMode = mode;
  const sidebarEdit = document.getElementById('sidebar-edit-container');

  if (sidebarEdit) {
    if (mode === 'edit') {
      sidebarEdit.classList.remove('hidden');
    } else {
      cancelPlacement();
      sidebarEdit.classList.add('hidden');
    }
  }

  renderHamburgerMenuContent();
  refreshActiveModule();
}

// ==========================================
// MAP TRANSFORM ENGINE (PAN / PINCH-ZOOM / ROTATE)
// ==========================================
function initMapControls() {
  const viewport = document.getElementById('viewport');
  if (!viewport) return;

  viewport.addEventListener('wheel', (e) => {
    e.preventDefault();
    const zoomFactor = e.deltaY < 0 ? 1.15 : 0.85;
    zoomAtPoint(zoomFactor, e.clientX, e.clientY);
  }, { passive: false });

  viewport.addEventListener('mousedown', (e) => {
    if (isPlacingMode || e.button !== 0) return;
    if (e.target.closest('.circle-marker') || e.target.closest('.hse-marker') || e.target.closest('#floating-detail-card')) return;

    isDraggingMap = true;
    startMouseX = e.clientX - panX;
    startMouseY = e.clientY - panY;
  });

  window.addEventListener('mousemove', (e) => {
    if (!isDraggingMap) return;
    panX = e.clientX - startMouseX;
    panY = e.clientY - startMouseY;
    requestUpdateMapTransform();
  });

  window.addEventListener('mouseup', () => {
    if (isDraggingMap) {
      isDraggingMap = false;
      clampBoundaries();
    }
  });

  viewport.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) {
      isDraggingMap = false;
      initialPinchDistance = getTouchDistance(e.touches);
      initialScale = scale;
    } else if (e.touches.length === 1 && !isPlacingMode) {
      if (e.target.closest('.circle-marker') || e.target.closest('.hse-marker') || e.target.closest('#floating-detail-card')) return;
      isDraggingMap = true;
      startMouseX = e.touches[0].clientX - panX;
      startMouseY = e.touches[0].clientY - panY;
    }
  }, { passive: false });

  viewport.addEventListener('touchmove', (e) => {
    if (e.touches.length === 2) {
      e.preventDefault();
      const currentDist = getTouchDistance(e.touches);
      if (initialPinchDistance && initialPinchDistance > 0) {
        const factor = currentDist / initialPinchDistance;
        const centerX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        const centerY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        
        let targetScale = initialScale * factor;
        targetScale = Math.max(0.05, Math.min(10, targetScale));
        
        zoomAtPoint(targetScale, centerX, centerY, true);
      }
    } else if (e.touches.length === 1 && isDraggingMap) {
      panX = e.touches[0].clientX - startMouseX;
      panY = e.touches[0].clientY - startMouseY;
      requestUpdateMapTransform();
    }
  }, { passive: false });

  viewport.addEventListener('touchend', (e) => {
    if (e.touches.length < 2) {
      initialPinchDistance = null;
    }
    if (e.touches.length === 0) {
      isDraggingMap = false;
      clampBoundaries();
    }
  });

  viewport.addEventListener('gesturestart', (e) => {
    e.preventDefault();
    initialScale = scale;
  });

  viewport.addEventListener('gesturechange', (e) => {
    e.preventDefault();
    let targetScale = initialScale * e.scale;
    targetScale = Math.max(0.05, Math.min(10, targetScale));
    
    zoomAtPoint(targetScale, e.clientX, e.clientY, true);
  });

  viewport.addEventListener('gestureend', (e) => {
    e.preventDefault();
    clampBoundaries();
  });

  viewport.addEventListener('click', (e) => {
    if (!isPlacingMode || appMode !== 'edit' || !canWriteMap()) return;

    const img = document.getElementById('denah-img');
    if (!img) return;
    const rect = img.getBoundingClientRect();

    const clickX = e.clientX - rect.left;
    const clickY = e.clientY - rect.top;

    if (clickX < 0 || clickX > rect.width || clickY < 0 || clickY > rect.height) {
      alert("Silakan klik tepat di dalam area gambar denah.");
      return;
    }

    const xPercent = (clickX / rect.width) * 100;
    const yPercent = (clickY / rect.height) * 100;

    if (activeCategory === 'tenant' && typeof saveTenantCoordinate === 'function') {
      saveTenantCoordinate(selectedTenantNo, xPercent, yPercent);
    } else if (activeCategory === 'hse' && typeof saveHSECoordinate === 'function') {
      saveHSECoordinate(selectedHSENo, xPercent, yPercent);
    }

    cancelPlacement();
  });
}

function getTouchDistance(touches) {
  const dx = touches[0].clientX - touches[1].clientX;
  const dy = touches[0].clientY - touches[1].clientY;
  return Math.hypot(dx, dy);
}

function zoomAtPoint(factor, clientX, clientY, isAbsoluteFactor = false) {
  const viewport = document.getElementById('viewport');
  if (!viewport) return;

  const vRect = viewport.getBoundingClientRect();
  const mouseX = (clientX !== undefined) ? (clientX - vRect.left) : (vRect.width / 2);
  const mouseY = (clientY !== undefined) ? (clientY - vRect.top) : (vRect.height / 2);

  const oldScale = scale;
  let newScale = isAbsoluteFactor ? factor : scale * factor;
  newScale = Math.max(0.05, Math.min(10, newScale));

  if (newScale === oldScale) return;

  const scaleRatio = newScale / oldScale;
  panX = mouseX - (mouseX - panX) * scaleRatio;
  panY = mouseY - (mouseY - panY) * scaleRatio;
  scale = newScale;

  if (!initialPinchDistance) {
    clampBoundaries();
  }
  
  requestUpdateMapTransform();
}

function clampBoundaries() {
  const viewport = document.getElementById('viewport');
  const img = document.getElementById('denah-img');
  if (!viewport || !img) return;

  const vRect = viewport.getBoundingClientRect();
  const naturalW = img.naturalWidth || 800;
  const naturalH = img.naturalHeight || 600;

  const normalizedRot = ((rotation % 360) + 360) % 360;
  const isRotated = (normalizedRot === 90 || normalizedRot === 270);
  const effWidth = isRotated ? naturalH : naturalW;
  const effHeight = isRotated ? naturalW : naturalH;

  const scaledW = effWidth * scale;
  const scaledH = effHeight * scale;

  const minX = vRect.width - scaledW - (vRect.width * 0.8);
  const maxX = vRect.width * 0.8;
  const minY = vRect.height - scaledH - (vRect.height * 0.8);
  const maxY = vRect.height * 0.8;

  panX = Math.min(Math.max(panX, minX), maxX);
  panY = Math.min(Math.max(panY, minY), maxY);
}

function zoomIn() { zoomAtPoint(1.25); }
function zoomOut() { zoomAtPoint(0.8); }

function rotateMap() {
  rotation += 90;
  resetZoomToFit();
}

function resetZoomToFit() {
  const viewport = document.getElementById('viewport');
  const container = document.getElementById('map-container');
  const img = document.getElementById('denah-img');

  if (!viewport || !img || !container) return;

  container.style.transformOrigin = "0 0";
  const vRect = viewport.getBoundingClientRect();

  let naturalW = img.naturalWidth || img.width;
  let naturalH = img.naturalHeight || img.height;

  if (!naturalW || !naturalH || vRect.width === 0 || vRect.height === 0) {
    setTimeout(resetZoomToFit, 50);
    return;
  }

  const normalizedRot = ((rotation % 360) + 360) % 360;
  const isRotated = (normalizedRot === 90 || normalizedRot === 270);
  const effWidth = isRotated ? naturalH : naturalW;
  const effHeight = isRotated ? naturalW : naturalH;

  const scaleX = vRect.width / effWidth;
  const scaleY = vRect.height / effHeight;
  scale = Math.min(scaleX, scaleY) * 0.9;

  const renderedW = effWidth * scale;
  const renderedH = effHeight * scale;

  panX = (vRect.width - renderedW) / 2;
  panY = (vRect.height - renderedH) / 2;

  requestUpdateMapTransform();
}

function requestUpdateMapTransform() {
  if (animFrameReq) cancelAnimationFrame(animFrameReq);
  animFrameReq = requestAnimationFrame(updateMapTransform);
}

function updateMapTransform() {
  const container = document.getElementById('map-container');
  if (!container) return;

  const img = document.getElementById('denah-img');
  const w = (img && img.naturalWidth) ? img.naturalWidth : (img ? img.width : 800);
  const h = (img && img.naturalHeight) ? img.naturalHeight : (img ? img.height : 600);

  let offsetX = 0;
  let offsetY = 0;

  const normalizedRot = ((rotation % 360) + 360) % 360;

  if (normalizedRot === 90) {
    offsetX = h * scale;
  } else if (normalizedRot === 180) {
    offsetX = w * scale;
    offsetY = h * scale;
  } else if (normalizedRot === 270) {
    offsetY = w * scale;
  }

  const finalX = panX + offsetX;
  const finalY = panY + offsetY;

  container.style.transform = `translate3d(${finalX}px, ${finalY}px, 0px) rotate(${rotation}deg) scale(${scale})`;
}

function onImageLoaded() {
  requestAnimationFrame(() => {
    resetZoomToFit();
    refreshActiveModule();
  });
}

// ==========================================
// FLOATING CARD & COMMON UI
// ==========================================
function closeFloatingCard() {
  const floatingCard = document.getElementById('floating-detail-card');
  if (floatingCard) {
    floatingCard.classList.add('translate-x-[120%]', 'opacity-0', 'pointer-events-none');
    floatingCard.classList.remove('translate-x-0', 'opacity-100', 'pointer-events-auto');
  }
  
  if (typeof selectedTenantNo !== 'undefined') selectedTenantNo = null;
  if (typeof selectedHSENo !== 'undefined') selectedHSENo = null;
  
  if (typeof renderTenantMarkers === 'function' && activeCategory === 'tenant') renderTenantMarkers();
  if (typeof renderHSEMarkers === 'function' && activeCategory === 'hse') renderHSEMarkers();
}

function cancelPlacement() {
  isPlacingMode = false;
  const actionBar = document.getElementById('active-action-bar');
  if (actionBar) {
    actionBar.classList.add('hidden');
    actionBar.classList.remove('flex');
  }
  const viewport = document.getElementById('viewport');
  if (viewport) viewport.classList.remove('placing-mode');
}

function setFilter(filterType) {
  activeFilter = filterType;
  ['all', 'plotted', 'unplotted'].forEach(f => {
    const btn = document.getElementById(`btn-filter-${f}`);
    if (btn) {
      btn.className = (f === filterType)
        ? "py-1 rounded-md bg-[#1a73e8] dark:bg-[#8ab4f8] text-white dark:text-[#121212] font-semibold text-center cursor-pointer shadow-xs"
        : "py-1 rounded-md bg-[#f1f3f4] dark:bg-[#2d2d2d] text-[#5f6368] dark:text-[#9aa0a6] hover:bg-[#e8eaed] text-center cursor-pointer";
    }
  });
  refreshActiveModule();
}

// ==========================================
// SEARCH HANDLER & LIVE SEARCH DROPDOWN ENGINE
// ==========================================
function closeSearchDropdown() {
  const dropdown = document.getElementById('searchResultDropdown');
  if (dropdown) dropdown.classList.add('hidden');
}

function renderSearchDropdownResults(searchVal) {
  const dropdown = document.getElementById('searchResultDropdown');
  if (!dropdown) return;

  if (!searchVal) {
    dropdown.classList.add('hidden');
    return;
  }

  let html = '';
  const query = searchVal.toLowerCase();

  if (activeCategory === 'tenant') {
    if (typeof tenantsData === 'undefined' || !Array.isArray(tenantsData)) return;

    const matched = tenantsData.filter(t => {
      return t.lokasi.toLowerCase().includes(query) || 
             (t.penyewa && t.penyewa.toLowerCase().includes(query)) || 
             (t.nama_toko && t.nama_toko.toLowerCase().includes(query)) ||
             String(t.no).includes(query);
    });

    if (matched.length === 0) {
      html = `<div class="p-3 text-center text-slate-400">Tenant / Penyewa tidak ditemukan (${activeBuilding.toUpperCase()})</div>`;
    } else {
      html = matched.map(t => `
        <div onclick="selectTenantFromSearch(${t.no})" class="px-3 py-2 border-b border-slate-100 dark:border-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer flex items-center justify-between">
          <div>
            <div class="font-bold text-slate-800 dark:text-slate-100">${escapeHtml(t.lokasi)}${t.nama_toko ? ` - ${escapeHtml(t.nama_toko)}` : ''}</div>
            ${t.penyewa ? `<div class="text-[11px] text-blue-600 dark:text-blue-400 font-medium">Penyewa: ${escapeHtml(t.penyewa)}</div>` : ''}
            <div class="text-[10px] text-slate-400 uppercase">Gedung: ${activeBuilding.toUpperCase()} • Lantai: ${escapeHtml(t.lantai)} • #${t.no}</div>
          </div>
          <i class="fa-solid fa-chevron-right text-[10px] text-slate-400"></i>
        </div>
      `).join('');
    }
  } else if (activeCategory === 'hse') {
    if (typeof hseData === 'undefined' || !Array.isArray(hseData)) return;

    const matched = hseData.filter(h => {
      const hseBo = String(h.bo || 'PBC').toUpperCase();
      if (hseBo !== activeBuilding.toUpperCase()) return false;

      return `${h.kategori} ${h.spek || ''} ${h.lokasi}`.toLowerCase().includes(query) || String(h.no).includes(query);
    });

    if (matched.length === 0) {
      html = `<div class="p-3 text-center text-slate-400">Data HSE tidak ditemukan (${activeBuilding.toUpperCase()})</div>`;
    } else {
      html = matched.map(h => {
        const config = (typeof getHSEVisualConfig === 'function') 
          ? getHSEVisualConfig(h.kategori) 
          : { bgColor: 'bg-slate-500', icon: 'fa-shield-halved' };

        return `
          <div onclick="selectHSEFromSearch(${h.no})" class="px-3 py-2 border-b border-slate-100 dark:border-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer flex items-center justify-between">
            <div class="flex items-center gap-2">
              <div class="w-5 h-5 rounded ${config.bgColor} text-white flex items-center justify-center text-[10px] shrink-0">
                <i class="fa-solid ${config.icon}"></i>
              </div>
              <div>
                <div class="font-bold text-slate-800 dark:text-slate-100">${escapeHtml(h.kategori)} - ${escapeHtml(h.lokasi)}</div>
                <div class="text-[10px] text-slate-400 uppercase">Gedung: ${activeBuilding.toUpperCase()} • Lantai: ${escapeHtml(h.lantai)} • #${h.no}</div>
              </div>
            </div>
            <i class="fa-solid fa-chevron-right text-[10px] text-slate-400"></i>
          </div>
        `;
      }).join('');
    }
  }

  dropdown.innerHTML = html;
  dropdown.classList.remove('hidden');
}

function selectTenantFromSearch(no) {
  closeSearchDropdown();
  
  const tenant = tenantsData.find(t => t.no === no);
  if (!tenant) return;

  const searchInput = document.getElementById('globalSearchInput');
  const btnClear = document.getElementById('btnClearSearch');

  const currentQuery = searchInput ? searchInput.value.trim().toLowerCase() : '';
  
  let selectedText = tenant.lokasi;
  if (tenant.penyewa && tenant.penyewa.toLowerCase().includes(currentQuery)) {
    selectedText = tenant.penyewa;
  } else if (tenant.nama_toko && tenant.nama_toko.toLowerCase().includes(currentQuery)) {
    selectedText = tenant.nama_toko;
  }

  if (searchInput) {
    searchInput.value = selectedText;
  }
  if (btnClear) {
    btnClear.classList.remove('hidden');
  }

  if (typeof selectTenant === 'function') {
    selectTenant(no);
  }

  refreshActiveModule();
}

function selectHSEFromSearch(no) {
  closeSearchDropdown();
  
  const hseItem = hseData.find(h => h.no === no);
  if (!hseItem) return;

  const searchInput = document.getElementById('globalSearchInput');
  const btnClear = document.getElementById('btnClearSearch');

  const selectedText = hseItem.lokasi !== '-' ? hseItem.lokasi : `${hseItem.kategori} #${hseItem.no}`;

  if (searchInput) {
    searchInput.value = selectedText;
  }
  if (btnClear) {
    btnClear.classList.remove('hidden');
  }

  if (typeof selectHSE === 'function') {
    selectHSE(no);
  }

  refreshActiveModule();
}

async function exportToPDF() {
  const denahImg = document.getElementById('denah-img');
  if (!denahImg) return;

  try {
    const imgW = denahImg.naturalWidth || denahImg.width || 800;
    const imgH = denahImg.naturalHeight || denahImg.height || 600;

    const canvas = document.createElement('canvas');
    const scaleFactor = 2;
    canvas.width = imgW * scaleFactor;
    canvas.height = imgH * scaleFactor;
    const ctx = canvas.getContext('2d');
    ctx.scale(scaleFactor, scaleFactor);

    ctx.drawImage(denahImg, 0, 0, imgW, imgH);

    if (typeof tenantsData !== 'undefined') {
      const floorTenants = tenantsData.filter(t => t.lantai === currentFloor);

      floorTenants.forEach(t => {
        if (!t.koordinat || t.koordinat.x == null) return;

        const xPx = (t.koordinat.x / 100) * imgW;
        const yPx = (t.koordinat.y / 100) * imgH;
        const radius = ((t.ukuran || 38) / 2);
        const status = String(t.status || '').toLowerCase();
        
        let fillColor = 'rgba(239, 68, 68, 0.4)';
        if (status.includes('sewa')) fillColor = 'rgba(59, 130, 246, 0.4)';
        else if (status.includes('kosong')) fillColor = 'rgba(249, 115, 22, 0.4)';
        else if (status.includes('terjual')) fillColor = 'rgba(34, 197, 94, 0.4)';
        else if (status.includes('fasum')) fillColor = 'rgba(6, 182, 212, 0.4)';

        ctx.beginPath();
        ctx.arc(xPx, yPx, radius, 0, 2 * Math.PI, false);
        ctx.fillStyle = fillColor;
        ctx.fill();
      });
    }

    const imgData = canvas.toDataURL('image/jpeg', 0.92);
    const { jsPDF } = window.jspdf;

    const orientation = imgW > imgH ? 'landscape' : 'portrait';
    const pdf = new jsPDF({ orientation, unit: 'px', format: [imgW, imgH] });

    pdf.addImage(imgData, 'JPEG', 0, 0, imgW, imgH);
    pdf.save(`Denah_Layout_${activeBuilding.toUpperCase()}_${currentFloor.toUpperCase()}_${new Date().toISOString().slice(0, 10)}.pdf`);

  } catch (err) {
    console.error("Gagal export PDF:", err);
    alert('Gagal mengunduh PDF: ' + err.message);
  }
}

// ==========================================
// LEGENDA INFORMASI LOGIC & COUNTER
// ==========================================
function toggleLegendMenu(e) {
  if (e) e.stopPropagation();
  const target = document.getElementById('legend-info-container');
  if (target) target.classList.toggle('is-open');
}

function updateLegendUI() {
  const badge = document.getElementById('legend-type-badge');
  const tenantContent = document.getElementById('legend-content-tenant');
  const hseContent = document.getElementById('legend-content-hse');

  if (!tenantContent || !hseContent) return;

  if (typeof activeCategory !== 'undefined' && activeCategory === 'hse') {
    if (badge) {
      badge.innerText = 'HSE';
      badge.className = 'text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded font-mono font-semibold bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300';
    }
    tenantContent.classList.add('hidden');
    hseContent.classList.remove('hidden');
    calculateHSECounts();
  } else {
    if (badge) {
      badge.innerText = 'Tenant';
      badge.className = 'text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded font-mono font-semibold bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300';
    }
    tenantContent.classList.remove('hidden');
    hseContent.classList.add('hidden');
    calculateTenantCounts();
  }
}

function calculateTenantCounts() {
  if (typeof tenantsData === 'undefined' || !Array.isArray(tenantsData)) return;

  let sewa = 0, kosong = 0, terjual = 0, fasum = 0, hilang = 0;

  tenantsData.forEach(t => {
    const v = (typeof getLatestValue === 'function')
      ? getLatestValue(t.validasi).toLowerCase()
      : String(t.validasi || '').trim().toLowerCase();

    if (v === 'tutup') {
      hilang++;
      return;
    }

    const s = String(t.status || '').trim().toLowerCase();
    if (s.includes('sewa')) sewa++;
    else if (s.includes('kosong')) kosong++;
    else if (s.includes('terjual')) terjual++;
    else if (s.includes('fasum')) fasum++;
    else hilang++;
  });

  const elSewa = document.getElementById('count-tenant-sewa');
  const elKosong = document.getElementById('count-tenant-kosong');
  const elTerjual = document.getElementById('count-tenant-terjual');
  const elFasum = document.getElementById('count-tenant-fasum');
  const elHilang = document.getElementById('count-tenant-hilang');

  if (elSewa) elSewa.innerText = sewa;
  if (elKosong) elKosong.innerText = kosong;
  if (elTerjual) elTerjual.innerText = terjual;
  if (elFasum) elFasum.innerText = fasum;
  if (elHilang) elHilang.innerText = hilang;
}

function calculateHSECounts() {
  if (typeof hseData === 'undefined' || !Array.isArray(hseData)) return;

  let cctv = 0, apar = 0, hydrant = 0, bak = 0, guardtour = 0;
  let escalator = 0, ahu = 0, lift = 0, genset = 0, pju = 0, deepwell = 0;

  hseData.forEach(h => {
    const hseBo = String(h.bo || 'PBC').toUpperCase();
    if (hseBo !== activeBuilding.toUpperCase()) return;

    const key = String(h.kategori || '').trim().toLowerCase().replace(/\s+/g, '_');
    if (key.includes('cctv')) cctv++;
    else if (key.includes('apar')) apar++;
    else if (key.includes('hydrant')) hydrant++;
    else if (key.includes('bak') || key.includes('kontrol')) bak++;
    else if (key.includes('guard') || key.includes('tour') || key.includes('pin')) guardtour++;
    else if (key.includes('escalator') || key.includes('eskalator')) escalator++;
    else if (key.includes('ahu') || key.includes('air_handling')) ahu++;
    else if (key.includes('lift') || key.includes('elevator')) lift++;
    else if (key.includes('genset') || key.includes('generator')) genset++;
    else if (key.includes('pju') || key.includes('penerangan')) pju++;
    else if (key.includes('deepwell') || key.includes('deep_well') || key.includes('sumur')) deepwell++;
  });

  const elCctv = document.getElementById('count-hse-cctv');
  const elApar = document.getElementById('count-hse-apar');
  const elHydrant = document.getElementById('count-hse-hydrant');
  const elBak = document.getElementById('count-hse-bak');
  const elGuardtour = document.getElementById('count-hse-guardtour');
  const elEscalator = document.getElementById('count-hse-escalator');
  const elAhu = document.getElementById('count-hse-ahu');
  const elLift = document.getElementById('count-hse-lift');
  const elGenset = document.getElementById('count-hse-genset');
  const elPju = document.getElementById('count-hse-pju');
  const elDeepwell = document.getElementById('count-hse-deepwell');

  if (elCctv) elCctv.innerText = cctv;
  if (elApar) elApar.innerText = apar;
  if (elHydrant) elHydrant.innerText = hydrant;
  if (elBak) elBak.innerText = bak;
  if (elGuardtour) elGuardtour.innerText = guardtour;
  if (elEscalator) elEscalator.innerText = escalator;
  if (elAhu) elAhu.innerText = ahu;
  if (elLift) elLift.innerText = lift;
  if (elGenset) elGenset.innerText = genset;
  if (elPju) elPju.innerText = pju;
  if (elDeepwell) elDeepwell.innerText = deepwell;
}

// SINKRONISASI OTOMATIS DATA LEGENDA SAAT SWITCH KAT
window.addEventListener('DOMContentLoaded', () => {
  if (typeof renderTenantList === 'function') {
    const originalRenderTenantList = renderTenantList;
    window.renderTenantList = function() {
      originalRenderTenantList();
      if (typeof activeCategory !== 'undefined' && activeCategory === 'tenant') calculateTenantCounts();
    };
  }

  if (typeof renderHSEList === 'function') {
    const originalRenderHSEList = renderHSEList;
    window.renderHSEList = function() {
      originalRenderHSEList();
      if (typeof activeCategory !== 'undefined' && activeCategory === 'hse') calculateHSECounts();
    };
  }

  updateLegendUI();
});
