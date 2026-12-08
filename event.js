const SUPABASE_URL = 'https://sfblelnbczlvykqemhtm.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_9k7sUNqlqhRqjkUtSNpFPQ_VAspSZT0';
const GOOGLE_DRIVE_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbz1hEe3lHhkLKX_lM0JiG1YB0_3sFsTXzjsT3-wUfwVFdHFbMUSFiOBGZ2sSAKUVBLO/exec";

const _supabase = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const PAGE_SIZE = 200;
let currentPage = 1;
let totalRows = 0;
let rawDataMap = new Map();
let fetchedData = [];

// Kamera & File Handler State
let currentStream = null;
let currentFacingMode = "environment";
let selectedImageFile = null;

let currentUserSession = {
  nama: "Operational User",
  division: sessionStorage.getItem('event_activeDivision') || 'cleaning',
  userBo: 'tcbu', // BO asli dari tabel users (tcbu, pbc, pbm)
  activeBo: sessionStorage.getItem('event_activeBo') || 'pbc' // BO tampilan aktif (pbc atau pbm)
};

let globalSearchQuery = sessionStorage.getItem('event_globalSearchQuery') || '';
let sortConfig = JSON.parse(sessionStorage.getItem('event_sortConfig')) || { column: null, direction: null };

function formatDateDDMMMYY(dateString) {
  if (!dateString || dateString === '-') return '-';
  const date = new Date(dateString);
  if (isNaN(date.getTime())) return dateString;

  const day = String(date.getDate()).padStart(2, '0');
  const monthNames = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
  const month = monthNames[date.getMonth()];
  const year = String(date.getFullYear()).slice(-2);

  return `${day}-${month}-${year}`;
}

const tableFilter = new TableFilterManager({
  tableName: 'event',
  supabaseClient: _supabase,
  columns: ['id', 'timestamp', 'logged_by', 'location', 'category', 'priority', 'subject', 'status'],
  globalSearchQuery: globalSearchQuery,
  popoverId: 'filterPopover',
  containerId: 'filterItemsList',
  searchInputId: 'filterSearchInput',
  selectAllId: 'selectAllCheckbox',
  onFilterChange: () => {
    currentPage = 1;
    saveStateToSession();
    fetchTableData();
  }
});

try {
  const savedFilters = JSON.parse(sessionStorage.getItem('event_filterSelections'));
  if (savedFilters && typeof savedFilters === 'object' && Object.keys(savedFilters).length > 0) {
    Object.keys(savedFilters).forEach(key => {
      if (Array.isArray(savedFilters[key])) {
        tableFilter.filterSelections[key] = new Set(savedFilters[key]);
      }
    });
  } else {
    tableFilter.filterSelections['status'] = new Set(['Open', 'In Progress']);
  }
} catch {
  tableFilter.filterSelections = {
    status: new Set(['Open', 'In Progress'])
  };
}

function getUserData() {
  try {
    const session = localStorage.getItem("user") || sessionStorage.getItem("user");
    if (!session) return null;
    const parsed = JSON.parse(session);
    return parsed?.data || parsed;
  } catch {
    return null;
  }
}

function isSuperAdmin() {
  const userData = getUserData();
  const displayName = (userData?.nama || userData?.username || "").toString().trim().toLowerCase();
  return displayName === "dede hidayat";
}

function canWriteEvent() {
  if (isSuperAdmin()) return true;
  if (typeof window.canWriteModule === 'function') {
    return window.canWriteModule('event');
  }
  return window.eventAccessLevel === 'W';
}

function getUserSessionName() {
  const userData = getUserData();
  if (!userData) return "Operational User";
  return userData.nama || userData.username || "Operational User";
}

// Ambil BO asli user dari session/DB
function getUserBo() {
  const userData = getUserData();
  const bo = (userData?.bo || currentUserSession.userBo || '').toString().trim().toLowerCase();
  if (['tcbu', 'pbc', 'pbm'].includes(bo)) return bo;
  return 'tcbu';
}

// Cek apakah user memiliki hak toggle PBC <-> PBM (user tcbu atau Super Admin)
function canSwitchBo() {
  if (isSuperAdmin()) return true;
  return getUserBo() === 'tcbu';
}

// Mendapatkan BO aktif saat ini ('pbc' atau 'pbm')
function getActiveBo() {
  if (!canSwitchBo()) {
    const fixedBo = getUserBo();
    return ['pbc', 'pbm'].includes(fixedBo) ? fixedBo : 'pbc';
  }
  const saved = (currentUserSession.activeBo || sessionStorage.getItem('event_activeBo') || 'pbc').toLowerCase();
  return ['pbc', 'pbm'].includes(saved) ? saved : 'pbc';
}

// Berpindah tampilan BO (khusus user tcbu)
function switchBo(bo) {
  if (!canSwitchBo()) return;
  const targetBo = String(bo).toLowerCase();
  if (!['pbc', 'pbm'].includes(targetBo)) return;

  currentUserSession.activeBo = targetBo;
  sessionStorage.setItem('event_activeBo', targetBo);

  renderHamburgerMenu();
  currentPage = 1;
  saveStateToSession();
  fetchTableData();
}

// Cek visibilitas baris saat Realtime Update berdasarkan BO aktif
function isRowVisibleForActiveBo(row) {
  if (!row) return false;
  const rowBo = (row.bo || '').toString().trim().toLowerCase();
  return rowBo === getActiveBo();
}

// Terapkan filter BO aktif ke query Supabase
function applyBoFilter(query) {
  return query.eq('bo', getActiveBo());
}

function getDivisionFromPosition(position) {
  if (!position) return 'cleaning';
  const pos = position.toLowerCase();

  if (pos.includes('cleaner') || pos.includes('cleaning')) return 'cleaning';
  if (pos.includes('engineer') || pos.includes('engineering')) return 'engineering';
  if (pos.includes('security') || pos.includes('satpam')) return 'security';

  return 'cleaning';
}

function hasFullDivisionAccess() {
  if (isSuperAdmin()) return true;
  const userData = getUserData();
  const pos = (userData?.position || '').toLowerCase();
  return pos.includes('officer');
}

// Helper: cek apakah baris dimiliki oleh divisi aktif ATAU ditugaskan via PIC JSONB
function isRowVisibleForDivision(row, division) {
  if (!row || !division) return false;
  const targetDiv = division.toLowerCase();
  const owner = (row.division_owner || '').toLowerCase();
  const pics = Array.isArray(row.pic) ? row.pic.map(p => String(p).toLowerCase()) : [];
  return owner === targetDiv || pics.includes(targetDiv);
}

// Helper: filter Supabase untuk division_owner ATAU pic (jsonb array contains)
function applyDivisionOrPicFilter(query, division) {
  const divLower = division.toLowerCase();
  return query.or(`division_owner.eq.${divLower},pic.cs.${JSON.stringify([divLower])}`);
}

// PIC Multi-Select Dropdown Helpers
function togglePicDropdown(e) {
  if (e) e.stopPropagation();
  const menu = document.getElementById('picDropdownMenu');
  if (menu) menu.classList.toggle('hidden');
}

function getSelectedPics() {
  return Array.from(document.querySelectorAll('input[name="picDivision"]:checked'))
    .map(cb => cb.value.toLowerCase());
}

function setSelectedPics(picArray) {
  const normalized = Array.isArray(picArray) ? picArray.map(p => String(p).toLowerCase()) : [];
  document.querySelectorAll('input[name="picDivision"]').forEach(cb => {
    cb.checked = normalized.includes(cb.value.toLowerCase());
  });
  updatePicLabel();
}

function updatePicLabel() {
  const selected = getSelectedPics();
  const labelEl = document.getElementById('picDropdownLabel');
  if (!labelEl) return;

  if (selected.length === 0) {
    labelEl.textContent = 'PIC';
    labelEl.classList.add('text-[#5f6368]', 'dark:text-[#9aa0a6]');
    labelEl.classList.remove('text-[#202124]', 'dark:text-[#e8eaed]', 'font-medium');
  } else {
    labelEl.textContent = selected.map(s => s.charAt(0).toUpperCase() + s.slice(1)).join(', ');
    labelEl.classList.remove('text-[#5f6368]', 'dark:text-[#9aa0a6]');
    labelEl.classList.add('text-[#202124]', 'dark:text-[#e8eaed]', 'font-medium');
  }
}

function saveStateToSession() {
  sessionStorage.setItem('event_activeDivision', currentUserSession.division);
  sessionStorage.setItem('event_activeBo', getActiveBo());
  sessionStorage.setItem('event_globalSearchQuery', tableFilter.globalSearchQuery);
  sessionStorage.setItem('event_sortConfig', JSON.stringify(sortConfig));

  const serializableFilters = {};
  Object.keys(tableFilter.filterSelections).forEach(key => {
    if (tableFilter.filterSelections[key] && tableFilter.filterSelections[key].size > 0) {
      serializableFilters[key] = Array.from(tableFilter.filterSelections[key]);
    }
  });
  sessionStorage.setItem('event_filterSelections', JSON.stringify(serializableFilters));
}

function toggleConnDropdown(e) {
  if (e) e.stopPropagation();
  const dropdown = document.getElementById('customDropdownMenu');
  if (dropdown) dropdown.classList.toggle('hidden');
}

function switchDivision(div) {
  const userData = getUserData();
  const userPosition = userData?.position || '';
  const userDivision = getDivisionFromPosition(userPosition);
  const fullAccess = hasFullDivisionAccess();

  if (!fullAccess && div !== userDivision) {
    alert(`Akses ditolak! Akun Anda (${userPosition}) hanya memiliki izin untuk modul ${userDivision}.`);
    return;
  }

  currentUserSession.division = div;
  sessionStorage.setItem('event_activeDivision', div);

  setupDynamicFormCategory();
  renderHamburgerMenu();
  currentPage = 1;
  saveStateToSession();
  fetchTableData();
}

function setupDynamicFormCategory(divisionOverride = null) {
  const categorySelect = document.getElementById('inputCategory');
  if (!categorySelect) return;
  categorySelect.innerHTML = '<option value="" disabled selected>Kategori</option>';

  const categories = {
    cleaning: ['Routine Cleanup', 'Deep Cleaning', 'Chemical Spill', 'Restock Trigger', 'Neglect Notice'],
    engineering: ['Machine Breakdown', 'Preventive Maintenance', 'Asset Replacement', 'Utility Failure'],
    security: ['Facility Patrol', 'Access Breach', 'Property Lost/Found', 'Theft Incident', 'Gate Protocol']
  };

  const targetDiv = divisionOverride || currentUserSession.division;
  const targetCategories = categories[targetDiv] || [];
  targetCategories.forEach(cat => {
    const opt = document.createElement('option');
    opt.value = cat;
    opt.innerText = cat;
    categorySelect.appendChild(opt);
  });
}

function isShowingAllStatuses() {
  const statusFilter = tableFilter.filterSelections['status'];
  return !statusFilter || statusFilter.size === 0 || statusFilter.size >= 3;
}

function toggleShowAllStatuses() {
  if (isShowingAllStatuses()) {
    tableFilter.filterSelections['status'] = new Set(['Open', 'In Progress']);
  } else {
    delete tableFilter.filterSelections['status'];
  }
  
  currentPage = 1;
  saveStateToSession();
  renderHamburgerMenu();
  fetchTableData();
}

function renderHamburgerMenu() {
  const customContainer = document.getElementById('custom-hamburger-content');
  if (!customContainer) return;

  const showingAll = isShowingAllStatuses();
  const currentDiv = currentUserSession.division;
  const currentBo = getActiveBo();
  const canWrite = canWriteEvent();
  const showBoToggle = canSwitchBo();

  const cleanerIconSvg = `
    <svg class="w-4 h-4 shrink-0 text-[#1a73e8] dark:text-[#8ab4f8]" viewBox="0 0 24 24" fill="currentColor">
      <path d="M22.4524 1.92267C22.7452 2.21557 22.7452 2.69044 22.4524 2.98333L15.5238 9.91189C17.2589 12.1667 17.0935 15.4132 15.0277 17.479L14.1963 18.3105L11.4091 22.4912C11.2845 22.6782 11.0826 22.7994 10.859 22.8215C10.6354 22.8437 10.4136 22.7644 10.2548 22.6055L1.76948 14.1202C1.6106 13.9614 1.53132 13.7396 1.55346 13.516C1.5756 13.2924 1.69683 13.0905 1.88378 12.9659L6.06475 10.1786L6.89601 9.3473C8.96179 7.28152 12.2083 7.11617 14.4631 8.85123L21.3917 1.92267C21.6846 1.62978 22.1595 1.62978 22.4524 1.92267ZM7.60312 10.7615L13.6135 16.7719L13.9671 16.4184C15.6268 14.7586 15.6268 12.0677 13.9671 10.408C12.3074 8.74823 9.6164 8.74823 7.95668 10.408L7.60312 10.7615ZM6.44689 11.7266L3.47704 13.7065L10.6685 20.898L12.6484 17.9281L6.44689 11.7266Z"/>
    </svg>
  `;

  const addEntryBtnHtml = canWrite ? `
    <button onclick="openModal('add'); toggleConnDropdown();" class="w-full text-left px-3.5 py-2.5 hover:bg-[#f1f3f4] dark:hover:bg-[#2d2d2d] flex items-center gap-2.5 text-xs text-[#202124] dark:text-[#e8eaed] transition cursor-pointer">
      <svg class="w-4 h-4 text-blue-600 dark:text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4"></path></svg>
      <span>Tambah Entry</span>
    </button>
  ` : '';

  const boToggleHtml = showBoToggle ? `
    <div class="px-3.5 py-1.5 text-[10px] font-bold text-[#5f6368] dark:text-[#9aa0a6] uppercase tracking-wider bg-[#f8f9fa] dark:bg-[#1e1e1e] border-t border-[#dadce0] dark:border-[#3c4043]">Pilih BO</div>
    <div class="px-3 py-2 grid grid-cols-2 gap-1.5 border-b border-[#dadce0] dark:border-[#3c4043]">
      <button type="button" onclick="switchBo('pbc'); toggleConnDropdown();" class="py-1.5 px-2 rounded-lg text-xs font-bold text-center transition cursor-pointer ${currentBo === 'pbc' ? 'bg-[#1a73e8] text-white dark:bg-[#8ab4f8] dark:text-[#202124] shadow-xs' : 'bg-[#f1f3f4] dark:bg-[#2d2d2d] text-[#5f6368] dark:text-[#bdc1c6] hover:bg-[#e8eaed] dark:hover:bg-[#353535]'}">
        PBC
      </button>
      <button type="button" onclick="switchBo('pbm'); toggleConnDropdown();" class="py-1.5 px-2 rounded-lg text-xs font-bold text-center transition cursor-pointer ${currentBo === 'pbm' ? 'bg-[#1a73e8] text-white dark:bg-[#8ab4f8] dark:text-[#202124] shadow-xs' : 'bg-[#f1f3f4] dark:bg-[#2d2d2d] text-[#5f6368] dark:text-[#bdc1c6] hover:bg-[#e8eaed] dark:hover:bg-[#353535]'}">
        PBM
      </button>
    </div>
  ` : '';

  customContainer.innerHTML = `
    <!-- General Actions -->
    ${addEntryBtnHtml}
    
    <button onclick="toggleShowAllStatuses(); toggleConnDropdown();" class="w-full text-left px-3.5 py-2.5 hover:bg-[#f1f3f4] dark:hover:bg-[#2d2d2d] flex items-center gap-2.5 text-xs text-[#202124] dark:text-[#e8eaed] transition cursor-pointer">
      <svg class="w-4 h-4 ${showingAll ? 'text-amber-500' : 'text-purple-500'}" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/></svg>
      <span>${showingAll ? 'Sembunyikan Resolved' : 'Tampilkan Semua Status'}</span>
    </button>

    <button onclick="openExportModal(); toggleConnDropdown();" class="w-full text-left px-3.5 py-2.5 hover:bg-[#f1f3f4] dark:hover:bg-[#2d2d2d] flex items-center gap-2.5 text-xs text-[#202124] dark:text-[#e8eaed] transition cursor-pointer">
      <svg class="w-4 h-4 text-emerald-600 dark:text-emerald-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"></path></svg>
      <span>Export CSV</span>
    </button>

    <!-- BO Toggle (Khusus User TCBU) -->
    ${boToggleHtml}

    <!-- Division Selector Inside Hamburger Menu -->
    <div class="px-3.5 py-1.5 text-[10px] font-bold text-[#5f6368] dark:text-[#9aa0a6] uppercase tracking-wider bg-[#f8f9fa] dark:bg-[#1e1e1e] ${!showBoToggle ? 'border-t border-[#dadce0] dark:border-[#3c4043]' : ''}">Pilih Divisi</div>
    
    <button onclick="switchDivision('cleaning'); toggleConnDropdown();" class="w-full text-left px-3.5 py-2.5 hover:bg-[#f1f3f4] dark:hover:bg-[#2d2d2d] flex items-center justify-between text-xs text-[#202124] dark:text-[#e8eaed] transition cursor-pointer ${currentDiv === 'cleaning' ? 'bg-blue-50/60 dark:bg-blue-950/40 font-bold text-[#1a73e8] dark:text-[#8ab4f8]' : ''}">
      <div class="flex items-center gap-2.5">
        ${cleanerIconSvg}
        <span>Cleaner</span>
      </div>
      ${currentDiv === 'cleaning' ? '<span>✓</span>' : ''}
    </button>

    <button onclick="switchDivision('engineering'); toggleConnDropdown();" class="w-full text-left px-3.5 py-2.5 hover:bg-[#f1f3f4] dark:hover:bg-[#2d2d2d] flex items-center justify-between text-xs text-[#202124] dark:text-[#e8eaed] transition cursor-pointer ${currentDiv === 'engineering' ? 'bg-blue-50/60 dark:bg-blue-950/40 font-bold text-[#1a73e8] dark:text-[#8ab4f8]' : ''}">
      <div class="flex items-center gap-2.5">
        <svg class="w-4 h-4 shrink-0 text-[#1a73e8] dark:text-[#8ab4f8]" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"/><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/></svg>
        <span>Engineering</span>
      </div>
      ${currentDiv === 'engineering' ? '<span>✓</span>' : ''}
    </button>

    <button onclick="switchDivision('security'); toggleConnDropdown();" class="w-full text-left px-3.5 py-2.5 hover:bg-[#f1f3f4] dark:hover:bg-[#2d2d2d] flex items-center justify-between text-xs text-[#202124] dark:text-[#e8eaed] transition cursor-pointer ${currentDiv === 'security' ? 'bg-blue-50/60 dark:bg-blue-950/40 font-bold text-[#1a73e8] dark:text-[#8ab4f8]' : ''}">
      <div class="flex items-center gap-2.5">
        <svg class="w-4 h-4 shrink-0 text-[#1a73e8] dark:text-[#8ab4f8]" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z"/></svg>
        <span>Security</span>
      </div>
      ${currentDiv === 'security' ? '<span>✓</span>' : ''}
    </button>
  `;
}

async function syncUserBoFromDatabase() {
  const userData = getUserData();
  if (!userData) return;

  if (userData.bo && ['tcbu', 'pbc', 'pbm'].includes(String(userData.bo).trim().toLowerCase())) {
    currentUserSession.userBo = String(userData.bo).trim().toLowerCase();
    return;
  }

  try {
    let query = _supabase.from('users').select('bo').limit(1);
    if (userData.id) {
      query = query.eq('id', userData.id);
    } else if (userData.username) {
      query = query.eq('username', userData.username);
    } else if (userData.nama) {
      query = query.eq('nama', userData.nama);
    } else {
      return;
    }

    const { data, error } = await query.maybeSingle();
    if (!error && data?.bo) {
      const normalizedBo = String(data.bo).trim().toLowerCase();
      if (['tcbu', 'pbc', 'pbm'].includes(normalizedBo)) {
        currentUserSession.userBo = normalizedBo;
        const storageKey = localStorage.getItem("user") ? "localStorage" : "sessionStorage";
        const rawStr = storageKey === "localStorage" ? localStorage.getItem("user") : sessionStorage.getItem("user");
        if (rawStr) {
          const parsed = JSON.parse(rawStr);
          if (parsed.data) {
            parsed.data.bo = normalizedBo;
          } else {
            parsed.bo = normalizedBo;
          }
          if (storageKey === "localStorage") {
            localStorage.setItem("user", JSON.stringify(parsed));
          } else {
            sessionStorage.setItem("user", JSON.stringify(parsed));
          }
        }
      }
    }
  } catch (err) {
    console.warn("Gagal sinkronisasi BO user:", err);
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  currentUserSession.nama = getUserSessionName();
  await syncUserBoFromDatabase();
  currentUserSession.userBo = getUserBo();

  // Set tampilan BO aktif awal
  if (canSwitchBo()) {
    const savedBo = (sessionStorage.getItem('event_activeBo') || 'pbc').toLowerCase();
    currentUserSession.activeBo = ['pbc', 'pbm'].includes(savedBo) ? savedBo : 'pbc';
  } else {
    currentUserSession.activeBo = getActiveBo();
  }

  if (!canWriteEvent()) {
    const badge = document.getElementById('readOnlyBadge');
    if (badge) badge.classList.remove('hidden');
  }

  const userData = getUserData();
  if (!hasFullDivisionAccess() && userData && userData.position) {
    currentUserSession.division = getDivisionFromPosition(userData.position);
  }

  if (typeof renderHeader === 'function') {
    renderHeader();
  }

  renderHamburgerMenu();

  if (globalSearchQuery) {
    const searchInput = document.getElementById('globalSearchInput');
    const btnClear = document.getElementById('btnClearSearch');
    if (searchInput) searchInput.value = globalSearchQuery;
    if (btnClear) btnClear.classList.remove('hidden');
  }

  switchDivision(currentUserSession.division);
  setupDropzone();

  _supabase
    .channel('public:event')
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'event' }, (payload) => {
      handleRealtimeUpdate(payload.new);
    })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'event' }, (payload) => {
      if (isRowVisibleForActiveBo(payload.new)) {
        fetchTableData();
      }
    })
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'event' }, () => {
      fetchTableData();
    })
    .subscribe();
});

document.addEventListener('click', (e) => {
  const btn = e.target.closest('#hamburgerBtn');
  const dropdown = document.getElementById('customDropdownMenu');

  if (btn) {
    e.stopPropagation();
    toggleConnDropdown(e);
    return;
  }

  if (dropdown && !dropdown.classList.contains('hidden') && !dropdown.contains(e.target)) {
    dropdown.classList.add('hidden');
  }

  const picWrapper = document.getElementById('picDropdownWrapper');
  const picMenu = document.getElementById('picDropdownMenu');
  if (picWrapper && picMenu && !picMenu.classList.contains('hidden') && !picWrapper.contains(e.target)) {
    picMenu.classList.add('hidden');
  }

  const popover = document.getElementById('filterPopover');
  if (popover && !popover.classList.contains('hidden') && !popover.contains(e.target) && !e.target.closest('button[id^="btn-filter-"]')) {
    tableFilter.closePopover();
  }
});

function handleRealtimeUpdate(newRow) {
  if (!newRow || !newRow.id) return;

  const isVisible = isRowVisibleForActiveBo(newRow) && isRowVisibleForDivision(newRow, currentUserSession.division);
  const existingIdx = fetchedData.findIndex(r => r.id === newRow.id);

  if (!isVisible) {
    if (existingIdx !== -1) {
      rawDataMap.delete(newRow.id);
      fetchedData.splice(existingIdx, 1);
      renderTable();
    }
    return;
  }

  rawDataMap.set(newRow.id, newRow);

  if (existingIdx !== -1) {
    fetchedData[existingIdx] = newRow;
    renderTable();
  } else {
    fetchTableData();
  }
}

function triggerGlobalSearch() {
  const val = document.getElementById('globalSearchInput').value.trim();
  tableFilter.globalSearchQuery = val;
  currentPage = 1;
  document.getElementById('btnClearSearch').classList.toggle('hidden', val === '');
  saveStateToSession();
  fetchTableData();
}

function clearGlobalSearch() {
  document.getElementById('globalSearchInput').value = '';
  document.getElementById('btnClearSearch').classList.add('hidden');
  tableFilter.globalSearchQuery = '';
  currentPage = 1;
  saveStateToSession();
  fetchTableData();
}

function updateFilterButtonStyles() {
  const allColumns = ['id', 'timestamp', 'logged_by', 'location', 'category', 'priority', 'subject', 'status'];

  allColumns.forEach(col => {
    const btn = document.getElementById(`btn-filter-${col}`);
    if (!btn) return;

    const isActive = tableFilter.filterSelections[col] && tableFilter.filterSelections[col].size > 0;

    if (isActive) {
      btn.className = "p-0.5 text-[#1a73e8] dark:text-[#8ab4f8] transition-transform duration-150 scale-120 inline-block";
      btn.innerHTML = `<svg class="w-2.5 h-2.5" viewBox="0 0 10 6"><polygon points="1,1 9,1 5,5" fill="currentColor" stroke="none"/></svg>`;
    } else {
      btn.className = "p-0.5 text-[#5f6368] dark:text-[#bdc1c6] transition-transform duration-150 scale-100 inline-block";
      btn.innerHTML = `<svg class="w-2.5 h-2.5" viewBox="0 0 10 6"><polygon points="1,1 9,1 5,5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>`;
    }
  });
}

async function fetchTableData() {
  const tbody = document.getElementById('eventTableBody');
  const cardContainer = document.getElementById('mobileCardContainer');

  tbody.innerHTML = `<tr><td colspan="9" class="p-6 text-center text-[#5f6368] dark:text-[#9aa0a6]">Memuat data...</td></tr>`;
  if (cardContainer) cardContainer.innerHTML = `<div class="p-4 text-center text-[#5f6368] dark:text-[#9aa0a6] text-xs">Memuat data...</div>`;

  try {
    let countQuery = _supabase.from('event').select('*', { count: 'exact', head: true });
    countQuery = applyBoFilter(countQuery);
    countQuery = applyDivisionOrPicFilter(countQuery, currentUserSession.division);
    countQuery = tableFilter.applyToSupabaseQuery(countQuery, ['logged_by', 'location', 'category', 'subject', 'details', 'action_taken']);

    const { count, error: countErr } = await countQuery;
    if (countErr) throw countErr;

    totalRows = count || 0;

    if (totalRows === 0) {
      tbody.innerHTML = `<tr><td colspan="9" class="p-6 text-center text-[#5f6368] dark:text-[#9aa0a6]">Tidak ada data entry ditemukan.</td></tr>`;
      if (cardContainer) cardContainer.innerHTML = `<div class="p-4 text-center text-[#5f6368] dark:text-[#9aa0a6] text-xs">Tidak ada data entry ditemukan.</div>`;
      fetchedData = [];
      updatePaginationUI();
      updateFilterButtonStyles();
      return;
    }

    const totalPages = Math.ceil(totalRows / PAGE_SIZE);
    if (currentPage > totalPages) currentPage = totalPages;

    const fromIndex = (currentPage - 1) * PAGE_SIZE;
    const toIndex = Math.min(currentPage * PAGE_SIZE - 1, totalRows - 1);

    let dataQuery = _supabase.from('event').select('*');
    dataQuery = applyBoFilter(dataQuery);
    dataQuery = applyDivisionOrPicFilter(dataQuery, currentUserSession.division);
    dataQuery = tableFilter.applyToSupabaseQuery(dataQuery, ['logged_by', 'location', 'category', 'subject', 'details', 'action_taken']);

    if (sortConfig.column && sortConfig.direction) {
      dataQuery = dataQuery.order(sortConfig.column, { ascending: sortConfig.direction === 'asc' });
    } else {
      dataQuery = dataQuery.order('id', { ascending: false });
    }

    dataQuery = dataQuery.range(fromIndex, toIndex);

    const { data, error } = await dataQuery;
    if (error) throw error;

    fetchedData = data || [];
    rawDataMap.clear();
    fetchedData.forEach(row => rawDataMap.set(row.id, row));

    renderTable();

  } catch (err) {
    console.error("Gagal mengambil data event:", err);
    const errMessage = `<div class="p-4 text-center text-red-500 text-xs">Gagal memuat data event.<br>${escapeHtml(err.message)}</div>`;
    tbody.innerHTML = `<tr><td colspan="9" class="p-6 text-center text-red-500 font-medium">Gagal memuat data event.<br><span class="text-xs font-normal">${escapeHtml(err.message)}</span></td></tr>`;
    if (cardContainer) cardContainer.innerHTML = errMessage;
  }
}

function renderTable() {
  const tbody = document.getElementById('eventTableBody');
  const cardContainer = document.getElementById('mobileCardContainer');

  tbody.innerHTML = '';
  if (cardContainer) cardContainer.innerHTML = '';

  if (fetchedData.length === 0) {
    tbody.innerHTML = `<tr><td colspan="9" class="p-6 text-center text-[#5f6368] dark:text-[#9aa0a6]">Tidak ada data entry ditemukan.</td></tr>`;
    if (cardContainer) cardContainer.innerHTML = `<div class="p-4 text-center text-[#5f6368] dark:text-[#9aa0a6] text-xs">Tidak ada data entry ditemukan.</div>`;
    updatePaginationUI();
    updateFilterButtonStyles();
    return;
  }

  fetchedData.forEach(row => {
    const priorityBadge = row.priority === 'High' 
      ? `<span class="px-2 py-0.5 text-[10px] font-bold rounded bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-400">HIGH</span>`
      : row.priority === 'Medium'
      ? `<span class="px-2 py-0.5 text-[10px] font-bold rounded bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-400">MED</span>`
      : `<span class="px-2 py-0.5 text-[10px] font-bold rounded bg-gray-100 text-gray-600 dark:bg-zinc-800 dark:text-zinc-400">LOW</span>`;

    const statusBadge = row.status === 'Resolved'
      ? `<span class="px-2 py-0.5 text-[10px] font-medium rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800">Resolved</span>`
      : row.status === 'In Progress'
      ? `<span class="px-2 py-0.5 text-[10px] font-medium rounded-full bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-400 border border-blue-200 dark:border-blue-800">In Progress</span>`
      : `<span class="px-2 py-0.5 text-[10px] font-medium rounded-full bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-400 border border-rose-200 dark:border-rose-800">Open</span>`;

    const pics = Array.isArray(row.pic) ? row.pic : [];
    const picBadgesHtml = pics.length > 0
      ? `<div class="flex flex-wrap items-center gap-1 mt-1">
          <span class="text-[10px] text-[#5f6368] dark:text-[#9aa0a6]">PIC:</span>
          ${pics.map(p => `<span class="px-1.5 py-0.2 rounded bg-purple-50 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300 border border-purple-200 dark:border-purple-800/60 text-[10px] font-semibold capitalize">${escapeHtml(p)}</span>`).join('')}
        </div>`
      : '';

    const hasPhoto = row.link && (row.link.startsWith('http://') || row.link.startsWith('https://'));
    const photoBtn = hasPhoto 
      ? `<button onclick="openPhotoModal('${escapeHtml(row.link)}', 'Log #${row.id}')" class="px-2.5 py-1 bg-[#e8f0fe] dark:bg-[#2c384e] text-[#1a73e8] dark:text-[#8ab4f8] rounded-full border border-[#1a73e8]/20 text-[11px] font-medium active:scale-95 transition">Foto</button>`
      : `<span class="text-[#5f6368] dark:text-[#9aa0a6] text-xs">-</span>`;

    // DESKTOP ROW
    const tr = document.createElement('tr');
    tr.setAttribute('data-id', row.id);
    tr.className = 'hover:bg-[#f8f9fa] dark:hover:bg-[#252525] border-b border-[#f1f3f4] dark:border-[#2d2d2d] text-[#202124] dark:text-[#e8eaed] transition-colors';

    tr.innerHTML = `
      <td class="cell-id p-2.5 text-center"><button onclick="openModalForId(${row.id})" class="font-mono text-[#1a73e8] dark:text-[#8ab4f8] hover:underline font-bold">${row.id}</button></td>
      <td class="cell-timestamp p-2.5 font-mono text-[#5f6368] dark:text-[#9aa0a6] text-[11px] truncate">${escapeHtml(formatDateDDMMMYY(row.timestamp))}</td>
      <td class="cell-logged_by p-2.5 font-medium truncate">${escapeHtml(row.logged_by || '-')}</td>
      <td class="cell-location p-2.5 text-[#5f6368] dark:text-[#9aa0a6] truncate">${escapeHtml(row.location || '-')}</td>
      <td class="cell-category p-2.5"><span class="bg-[#f1f3f4] dark:bg-[#2d2d2d] px-2 py-0.5 rounded font-mono text-[11px]">${escapeHtml(row.category || '-')}</span></td>
      <td class="cell-priority p-2.5 text-center">${priorityBadge}</td>
      <td class="cell-subject p-2.5 max-w-xs">
        <div class="font-bold truncate">${escapeHtml(row.subject)}</div>
        <div class="text-[#5f6368] dark:text-[#9aa0a6] text-[11px] line-clamp-2 mt-0.5">${escapeHtml(row.details)}</div>
        ${picBadgesHtml}
        ${row.action_taken ? `<div class="text-[11px] text-emerald-600 dark:text-emerald-400 font-mono mt-1">↳ Action: ${escapeHtml(row.action_taken)}</div>` : ''}
      </td>
      <td class="cell-link p-2.5 text-center">${photoBtn}</td>
      <td class="cell-status p-2.5 text-center">${statusBadge}</td>
    `;
    tbody.appendChild(tr);

    // MOBILE CARD VIEW
    if (cardContainer) {
      const card = document.createElement('div');
      card.className = "pt-2.5 pb-2.5 space-y-1.5 text-xs";
      card.innerHTML = `
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-1.5">
            <button onclick="openModalForId(${row.id})" class="font-mono font-bold text-[#1a73e8] dark:text-[#8ab4f8]">#${row.id}</button>
            <span class="text-[11px] font-mono text-[#5f6368] dark:text-[#9aa0a6]">• ${escapeHtml(formatDateDDMMMYY(row.timestamp))}</span>
          </div>
          <div class="flex items-center gap-1.5">
            ${priorityBadge}
            ${statusBadge}
          </div>
        </div>

        <div>
          <div class="font-bold text-[#202124] dark:text-[#e8eaed] text-xs">${escapeHtml(row.subject)}</div>
          <div class="text-[#5f6368] dark:text-[#9aa0a6] text-[11px] line-clamp-2 mt-0.5">${escapeHtml(row.details)}</div>
          ${picBadgesHtml}
        </div>

        ${row.action_taken ? `<div class="text-[11px] text-emerald-600 dark:text-emerald-400 font-mono">↳ Action: ${escapeHtml(row.action_taken)}</div>` : ''}

        <div class="flex items-center justify-between pt-1 text-[11px] text-[#5f6368] dark:text-[#9aa0a6]">
          <div class="flex items-center gap-2 truncate">
            <span>📍 ${escapeHtml(row.location || '-')}</span>
            <span>👤 ${escapeHtml(row.logged_by || '-')}</span>
          </div>
          <div class="shrink-0 ml-2">
            ${photoBtn}
          </div>
        </div>
      `;
      cardContainer.appendChild(card);
    }
  });

  updatePaginationUI();
  updateFilterButtonStyles();
}

function toggleFilterMenu(columnKey, event) {
  tableFilter.toggleMenu(columnKey, event, fetchedData);
}

function closeFilterPopover() {
  tableFilter.closePopover();
}

function renderFilterCheckboxes() {
  tableFilter.renderCheckboxes();
}

function toggleSelectAllFilters(checked) {
  tableFilter.toggleSelectAll(checked);
}

function clearFilterColumn() {
  tableFilter.clearColumn();
}

function applyFilter() {
  tableFilter.applyFilter();
  renderHamburgerMenu();
}

function applySort(direction) {
  sortConfig = { column: tableFilter.activeFilterColumn, direction };
  closeFilterPopover();
  currentPage = 1;
  saveStateToSession();
  fetchTableData();
}

function updatePaginationUI() {
  const totalPages = Math.ceil(totalRows / PAGE_SIZE) || 1;
  const startRow = totalRows === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const endRow = Math.min(currentPage * PAGE_SIZE, totalRows);

  document.getElementById('pageInfo').innerText = `${startRow}-${endRow} / ${totalRows}`;
  document.getElementById('totalPagesText').innerText = `/ ${totalPages}`;
  document.getElementById('jumpPageInput').value = currentPage;

  const isFirstPage = currentPage <= 1;
  const isLastPage = currentPage >= totalPages;

  document.getElementById('btnHome').disabled = isFirstPage;
  document.getElementById('btnPrev').disabled = isFirstPage;
  document.getElementById('btnNext').disabled = isLastPage;
  document.getElementById('btnEnd').disabled = isLastPage;
}

function goToHome() {
  if (currentPage !== 1) {
    currentPage = 1;
    fetchTableData();
  }
}

function goToEnd() {
  const totalPages = Math.ceil(totalRows / PAGE_SIZE) || 1;
  if (currentPage !== totalPages) {
    currentPage = totalPages;
    fetchTableData();
  }
}

function changePage(delta) {
  const totalPages = Math.ceil(totalRows / PAGE_SIZE) || 1;
  const newPage = currentPage + delta;

  if (newPage >= 1 && newPage <= totalPages) {
    currentPage = newPage;
    fetchTableData();
  }
}

function jumpToPage() {
  const totalPages = Math.ceil(totalRows / PAGE_SIZE) || 1;
  const input = document.getElementById('jumpPageInput');
  let val = parseInt(input.value, 10);

  if (isNaN(val) || val < 1) val = 1;
  if (val > totalPages) val = totalPages;

  currentPage = val;
  fetchTableData();
}

function openModal(mode, data = null) {
  const canWrite = canWriteEvent();
  if (mode === 'add' && !canWrite) {
    alert("Anda hanya memiliki akses Read Only pada modul Event.");
    return;
  }

  const modal = document.getElementById('modal');
  const form = document.getElementById('eventForm');
  const title = document.getElementById('modalTitle');
  const btnDelete = document.getElementById('btnDeleteInModal');
  const btnSave = document.getElementById('btnSaveEvent');
  const docControls = document.getElementById('docAttachmentControls');
  const btnRemovePhoto = document.getElementById('btnRemovePhoto');
  const picBtn = document.getElementById('picDropdownBtn');
  const picMenu = document.getElementById('picDropdownMenu');

  form.reset();
  setSelectedPics([]);
  if (picMenu) picMenu.classList.add('hidden');
  removeSelectedFile();
  stopCameraStream();
  switchDocMode('upload');
  document.getElementById('editId').value = '';

  const activeBoUpper = getActiveBo().toUpperCase();

  if (mode === 'add') {
    title.innerText = `Tambah Entry ${activeBoUpper}`;
    btnDelete.classList.add('hidden');
    setupDynamicFormCategory();
    document.getElementById('inputPriority').value = '';
    document.getElementById('inputStatus').value = '';
  } else if (mode === 'edit' && data) {
    title.innerText = canWrite ? `Edit Entry #${data.id}` : `Detail Entry #${data.id} (Read Only)`;
    if (canWrite) {
      btnDelete.classList.remove('hidden');
    } else {
      btnDelete.classList.add('hidden');
    }

    // Load kategori sesuai division_owner asal task agar opsi terpilih selalu muncul
    setupDynamicFormCategory(data.division_owner || currentUserSession.division);

    document.getElementById('editId').value = data.id;
    document.getElementById('inputLocation').value = data.location || '';
    document.getElementById('inputCategory').value = data.category || '';
    document.getElementById('inputPriority').value = data.priority || 'Low';
    document.getElementById('inputStatus').value = data.status || 'Open';
    setSelectedPics(data.pic || []);
    document.getElementById('inputSubject').value = data.subject || '';
    document.getElementById('inputDetails').value = data.details || '';
    document.getElementById('inputActionTaken').value = data.action_taken || '';
    document.getElementById('inputLink').value = data.link || '';

    if (data.link) showImagePreview(data.link, 'Foto Tersimpan');
  }

  // Terapkan kunci form bila mode Read Only (R)
  form.querySelectorAll('input:not([type="hidden"]), select, textarea').forEach(el => {
    el.disabled = !canWrite;
  });
  if (picBtn) picBtn.disabled = !canWrite;
  if (docControls) docControls.classList.toggle('hidden', !canWrite);
  if (btnRemovePhoto) btnRemovePhoto.classList.toggle('hidden', !canWrite);
  if (btnSave) btnSave.classList.toggle('hidden', !canWrite);

  modal.classList.remove('hidden');
}

function openModalForId(id) {
  const data = rawDataMap.get(id);
  if (data) openModal('edit', data);
}

function closeModal() {
  stopCameraStream();
  const picMenu = document.getElementById('picDropdownMenu');
  if (picMenu) picMenu.classList.add('hidden');
  document.getElementById('modal').classList.add('hidden');
}

// UPLOAD KE GOOGLE DRIVE (LOKASI STORAGE SAMA DENGAN sr.js)
async function uploadToGoogleDrive(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = async () => {
      const base64Data = reader.result.split(',')[1];
      const payload = {
        fileName: `event_${Date.now()}_${file.name || 'capture.jpg'}`,
        mimeType: file.type || 'image/jpeg',
        base64Data: base64Data
      };

      try {
        const response = await fetch(GOOGLE_DRIVE_SCRIPT_URL, {
          method: 'POST',
          body: JSON.stringify(payload)
        });

        const rawText = await response.text();
        let resData;

        try {
          resData = JSON.parse(rawText);
        } catch (parseErr) {
          if (rawText.includes("<!DOCTYPE") || rawText.includes("<html")) {
            throw new Error("Server Google Apps Script mengembalikan halaman HTML/Error. Pastikan Web App diset ke 'Anyone' (Siapa Saja).");
          } else {
            throw new Error(`Respon server bukan JSON valid: "${rawText}"`);
          }
        }

        if (resData.status === 'success') {
          resolve(resData.url);
        } else {
          reject(new Error(resData.message || "Gagal mengunggah gambar ke Drive."));
        }
      } catch (err) {
        reject(err);
      }
    };
    reader.onerror = error => reject(error);
    reader.readAsDataURL(file);
  });
}

function switchDocMode(mode) {
  stopCameraStream();

  const secUpload = document.getElementById('docSectionUpload');
  const secCamera = document.getElementById('docSectionCamera');
  const secUrl = document.getElementById('docSectionUrl');

  const tabUpload = document.getElementById('tabUpload');
  const tabCamera = document.getElementById('tabCamera');
  const tabUrl = document.getElementById('tabUrl');

  [secUpload, secCamera, secUrl].forEach(el => el.classList.add('hidden'));
  [tabUpload, tabCamera, tabUrl].forEach(tab => {
    tab.className = "px-3 py-2 border-b-2 border-transparent text-[#5f6368] dark:text-[#9aa0a6]";
  });

  if (mode === 'upload') {
    secUpload.classList.remove('hidden');
    tabUpload.className = "px-3 py-2 border-b-2 border-[#1a73e8] text-[#1a73e8] dark:text-[#8ab4f8] font-bold";
  } else if (mode === 'camera') {
    secCamera.classList.remove('hidden');
    tabCamera.className = "px-3 py-2 border-b-2 border-[#1a73e8] text-[#1a73e8] dark:text-[#8ab4f8] font-bold";
    startCameraStream();
  } else if (mode === 'url') {
    secUrl.classList.remove('hidden');
    tabUrl.className = "px-3 py-2 border-b-2 border-[#1a73e8] text-[#1a73e8] dark:text-[#8ab4f8] font-bold";
  }
}

function setupDropzone() {
  const zone = document.getElementById('dropzonePhoto');
  const fileInput = document.getElementById('fileInputPhoto');

  if (!zone || !fileInput) return;

  zone.addEventListener('click', () => {
    if (!canWriteEvent()) return;
    fileInput.click();
  });

  zone.addEventListener('dragover', (e) => {
    e.preventDefault();
    if (!canWriteEvent()) return;
    zone.classList.add('border-[#1a73e8]', 'bg-blue-50/20');
  });

  zone.addEventListener('dragleave', () => {
    zone.classList.remove('border-[#1a73e8]', 'bg-blue-50/20');
  });

  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    zone.classList.remove('border-[#1a73e8]', 'bg-blue-50/20');
    if (!canWriteEvent()) return;
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFileSelected(e.dataTransfer.files);
    }
  });
}

function handleFileSelected(files) {
  if (!canWriteEvent()) return;
  if (!files || files.length === 0) return;
  const file = files[0];

  if (!file.type.startsWith('image/')) {
    alert('Format file tidak didukung. Harap pilih gambar.');
    return;
  }

  selectedImageFile = file;

  const reader = new FileReader();
  reader.onload = (e) => {
    showImagePreview(e.target.result, file.name);
  };
  reader.readAsDataURL(file);
}

async function startCameraStream() {
  if (!canWriteEvent()) return;
  stopCameraStream();
  const video = document.getElementById('cameraVideo');

  try {
    currentStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: currentFacingMode }
    });
    video.srcObject = currentStream;
  } catch (err) {
    alert('Gagal mengakses kamera: ' + err.message);
  }
}

function stopCameraStream() {
  if (currentStream) {
    currentStream.getTracks().forEach(track => track.stop());
    currentStream = null;
  }
}

function toggleCameraFacing() {
  currentFacingMode = (currentFacingMode === "environment") ? "user" : "environment";
  startCameraStream();
}

function capturePhotoFromCamera() {
  if (!canWriteEvent()) return;
  const video = document.getElementById('cameraVideo');
  const canvas = document.getElementById('cameraCanvas');

  if (!video || !currentStream) return;

  const maxDimension = 800;
  let width = video.videoWidth || 640;
  let height = video.videoHeight || 480;

  if (width > height && width > maxDimension) {
    height = Math.round((height * maxDimension) / width);
    width = maxDimension;
  } else if (height > maxDimension) {
    width = Math.round((width * maxDimension) / height);
    height = maxDimension;
  }

  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  ctx.drawImage(video, 0, 0, width, height);

  canvas.toBlob((blob) => {
    if (!blob) {
      alert("Gagal memproses tangkapan kamera.");
      return;
    }
    selectedImageFile = new File([blob], `event_camera_${Date.now()}.jpg`, { type: 'image/jpeg' });

    const previewUrl = URL.createObjectURL(blob);
    showImagePreview(previewUrl, `Foto Kamera (${new Date().toLocaleTimeString('id-ID')})`);

    stopCameraStream();
    switchDocMode('upload');
  }, 'image/jpeg', 0.85);
}

function applyUrlLink() {
  if (!canWriteEvent()) return;
  const url = document.getElementById('inputUrlLink').value.trim();
  if (url) {
    selectedImageFile = null;
    document.getElementById('inputLink').value = url;
    showImagePreview(url, "URL Link foto");
  }
}

function showImagePreview(url, name = 'Foto Terpilih') {
  document.getElementById('imgPreviewPhoto').src = url;
  document.getElementById('fileNamePhoto').innerText = name;
  document.getElementById('previewContainerPhoto').classList.remove('hidden');
}

function removeSelectedFile() {
  selectedImageFile = null;
  const fileInput = document.getElementById('fileInputPhoto');
  if (fileInput) fileInput.value = '';
  document.getElementById('inputLink').value = '';
  document.getElementById('previewContainerPhoto').classList.add('hidden');
}

function openPhotoModal(url, title = '') {
  document.getElementById('modalImage').src = url;
  document.getElementById('modalPhotoTitle').innerText = title || 'Preview Photo';
  document.getElementById('imageModal').classList.remove('hidden');
}

function closePhotoModal() {
  document.getElementById('imageModal').classList.add('hidden');
}

async function saveData(e) {
  e.preventDefault();

  if (!canWriteEvent()) {
    alert("Anda hanya memiliki akses Read Only pada modul Event.");
    return;
  }

  const submitBtn = e.target.querySelector('button[type="submit"]');
  if (submitBtn) submitBtn.disabled = true;

  const idVal = document.getElementById('editId').value;
  let photoUrl = document.getElementById('inputLink').value.trim();

  if (photoUrl.startsWith('data:image')) {
    photoUrl = '';
  }

  try {
    if (selectedImageFile) {
      if (submitBtn) submitBtn.innerText = "Uploading foto...";
      photoUrl = await uploadToGoogleDrive(selectedImageFile);
    }

    if (submitBtn) submitBtn.innerText = "Menyimpan...";

    const selectedPics = getSelectedPics();

    const payload = {
      location: document.getElementById('inputLocation').value.trim(),
      category: document.getElementById('inputCategory').value,
      priority: document.getElementById('inputPriority').value,
      status: document.getElementById('inputStatus').value,
      pic: selectedPics,
      subject: document.getElementById('inputSubject').value.trim(),
      details: document.getElementById('inputDetails').value.trim(),
      action_taken: document.getElementById('inputActionTaken').value.trim(),
      link: photoUrl
    };

    if (idVal) {
      // Pertahankan division_owner, logged_by, dan bo asli saat update
      const existingRow = rawDataMap.get(Number(idVal)) || rawDataMap.get(idVal);
      payload.division_owner = existingRow?.division_owner || currentUserSession.division;
      payload.logged_by = existingRow?.logged_by || currentUserSession.nama;
      payload.bo = existingRow?.bo || getActiveBo();

      const { error } = await _supabase.from('event').update(payload).eq('id', idVal);
      if (error) throw error;
    } else {
      // Entry baru otomatis masuk sesuai BO dari tampilan yang sedang aktif
      payload.bo = getActiveBo();
      payload.logged_by = currentUserSession.nama;
      payload.division_owner = currentUserSession.division;
      payload.timestamp = new Date().toISOString();
      const { error } = await _supabase.from('event').insert([payload]);
      if (error) throw error;
    }

    selectedImageFile = null;
    closeModal();
    fetchTableData();
  } catch (err) {
    alert("Gagal memproses data: " + (err.message || err));
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerText = "Simpan";
    }
  }
}

async function deleteDataInModal() {
  if (!canWriteEvent()) {
    alert("Anda hanya memiliki akses Read Only pada modul Event.");
    return;
  }

  const idVal = document.getElementById('editId').value;
  if (!idVal || !confirm(`Apakah Anda yakin ingin menghapus entry event #${idVal}?`)) return;

  try {
    const { error } = await _supabase.from('event').delete().eq('id', idVal);
    if (error) throw error;

    closeModal();
    fetchTableData();
  } catch (err) {
    alert("Gagal menghapus data: " + err.message);
  }
}

function openExportModal() {
  document.getElementById('exportDivisionText').value = `${currentUserSession.division} (${getActiveBo().toUpperCase()})`;
  document.getElementById('exportStartDate').value = '';
  document.getElementById('exportEndDate').value = '';
  document.getElementById('exportModal').classList.remove('hidden');
}

function closeExportModal() {
  document.getElementById('exportModal').classList.add('hidden');
}

async function processExportCSV() {
  const startDate = document.getElementById('exportStartDate').value;
  const endDate = document.getElementById('exportEndDate').value;

  try {
    let query = _supabase.from('event').select('*').order('id', { ascending: false });
    query = applyBoFilter(query);
    query = applyDivisionOrPicFilter(query, currentUserSession.division);

    if (startDate) query = query.gte('timestamp', startDate);
    if (endDate) query = query.lte('timestamp', endDate);

    const { data, error } = await query;
    if (error) throw error;

    if (!data || data.length === 0) {
      alert('Tidak ada data yang sesuai untuk diexport.');
      return;
    }

    const headers = ['id', 'timestamp', 'bo', 'logged_by', 'division_owner', 'pic', 'location', 'category', 'priority', 'subject', 'details', 'action_taken', 'status', 'link'];
    const csvRows = [headers.join(',')];

    data.forEach(row => {
      const values = headers.map(header => {
        const val = header === 'pic' && Array.isArray(row[header]) ? row[header].join(', ') : (row[header] ?? '');
        return `"${String(val).replace(/"/g, '""')}"`;
      });
      csvRows.push(values.join(','));
    });

    const csvContent = 'data:text/csv;charset=utf-8,' + csvRows.join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `event_${getActiveBo()}_${currentUserSession.division}_export_${new Date().toISOString().slice(0,10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    closeExportModal();

  } catch (err) {
    alert('Gagal mengunduh CSV: ' + err.message);
  }
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&')
    .replace(/</g, '<')
    .replace(/>/g, '>')
    .replace(/"/g, '"')
    .replace(/'/g, '');
}