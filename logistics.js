const SUPABASE_URL = 'https://sfblelnbczlvykqemhtm.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_9k7sUNqlqhRqjkUtSNpFPQ_VAspSZT0';
const _supabase = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// ==================== DETEKSI BO & MULTI-TABLE ====================
function getCurrentUserMeta() {
  try {
    const raw = localStorage.getItem('user') || sessionStorage.getItem('user');
    if (!raw) return { bo: 'pbc', isSuperAdmin: false };
    const parsed = JSON.parse(raw);
    const userData = parsed.data || parsed;
    const username = String(userData?.nama || userData?.username || '').trim().toLowerCase();
    const rawBo = String(userData?.bo || '').trim().toLowerCase();
    const isSuperAdmin = username === 'dede hidayat' || rawBo === 'tcbu' || rawBo === 'all';
    return { bo: rawBo || 'pbc', isSuperAdmin };
  } catch {
    return { bo: 'pbc', isSuperAdmin: false };
  }
}

const USER_META = getCurrentUserMeta();
const CAN_SWITCH_BO = USER_META.isSuperAdmin;

let currentBo = (() => {
  if (CAN_SWITCH_BO) {
    const saved = (sessionStorage.getItem('logistics_activeBo') || 'pbc').toLowerCase();
    return saved === 'pbm' ? 'pbm' : 'pbc';
  }
  return USER_META.bo === 'pbm' ? 'pbm' : 'pbc';
})();

function getActiveInventoryTable() {
  return currentBo === 'pbm' ? 'inventory_pbm' : 'inventory';
}

function getActiveItemTable() {
  return currentBo === 'pbm' ? 'item_pbm' : 'item';
}

function getStoragePrefix() {
  return `logistics_${currentBo}_`;
}

// ===================================================================

const PAGE_SIZE = 200;
let currentPage = 1;
let totalRows = 0;
let rawDataMap = new Map();
let fetchedData = [];

let dbUsersList = [];
let dbItemsList = [];
let dbExportItemsList = [];
let selectedExportItems = [];

let tableFilter = null;
let realtimeChannel = null;

let globalSearchQuery = sessionStorage.getItem(`${getStoragePrefix()}globalSearchQuery`) || '';
let sortConfig = JSON.parse(sessionStorage.getItem(`${getStoragePrefix()}sortConfig`)) || { column: null, direction: null };

function initTableFilter() {
  const activeTable = getActiveInventoryTable();
  const storageKey = `${getStoragePrefix()}filterSelections`;

  tableFilter = new TableFilterManager({
    tableName: activeTable,
    supabaseClient: _supabase,
    columns: ['no', 'user', 'item', 'in', 'out', 'date', 'note', 'trx_code', 'balance', 'project'],
    searchColumns: ['user', 'item', 'note', 'trx_code', 'project'],
    numericColumns: ['no', 'in', 'out', 'balance'],
    dateColumns: ['date'],
    storageKey: storageKey,
    globalSearchQuery: globalSearchQuery,
    onFilterChange: () => {
      currentPage = 1;
      saveStateToSession();
      fetchTableData();
    },
    onSort: (direction, column) => {
      sortConfig = { column, direction };
      currentPage = 1;
      saveStateToSession();
      fetchTableData();
    }
  });
}

function canWriteLogistics() {
  if (window.logisticsAccessLevel === 'W' || window.logisticsAccessLevel === 'R') {
    return window.logisticsAccessLevel === 'W';
  }
  if (typeof window.canWriteModule === 'function') {
    return window.canWriteModule('log');
  }
  return false;
}

function saveStateToSession() {
  const prefix = getStoragePrefix();
  sessionStorage.setItem(`${prefix}globalSearchQuery`, tableFilter ? tableFilter.globalSearchQuery : globalSearchQuery);
  sessionStorage.setItem(`${prefix}sortConfig`, JSON.stringify(sortConfig));
  sessionStorage.setItem('logistics_activeBo', currentBo);
  if (tableFilter) tableFilter.saveToSession();
}

function switchBo(targetBo) {
  if (!CAN_SWITCH_BO) return;
  const nextBo = targetBo === 'pbm' ? 'pbm' : 'pbc';
  if (nextBo === currentBo) return;

  currentBo = nextBo;
  sessionStorage.setItem('logistics_activeBo', currentBo);

  if (typeof window.setHeaderBoBadge === 'function') {
    window.setHeaderBoBadge(currentBo.toUpperCase());
  }

  const prefix = getStoragePrefix();
  globalSearchQuery = sessionStorage.getItem(`${prefix}globalSearchQuery`) || '';
  sortConfig = JSON.parse(sessionStorage.getItem(`${prefix}sortConfig`)) || { column: null, direction: null };

  const searchInput = document.getElementById('globalSearchInput');
  if (searchInput) searchInput.value = globalSearchQuery;

  currentPage = 1;
  initTableFilter();
  subscribeRealtime();
  setupLogisticsHamburgerMenu();
  preloadSuggestions();
  fetchTableData();
}

function setupLogisticsHamburgerMenu() {
  if (typeof window.renderHamburgerItems !== 'function') return;

  const actions = [
    {
      label: "New Trx",
      hidden: !canWriteLogistics(),
      icon: `<svg class="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4"></path></svg>`,
      onClick: () => openModal('add')
    },
    {
      label: "Export CSV",
      icon: `<svg class="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"></path></svg>`,
      onClick: () => openExportModal()
    }
  ];

  window.renderHamburgerItems({
    activeBoLabel: '',
    actions
  });

  if (CAN_SWITCH_BO) {
    injectBoToggleInHamburger();
  }
}

function injectBoToggleInHamburger() {
  const existing = document.getElementById('boToggleSwitchWrapper');
  if (existing) existing.remove();

  const topbar = document.getElementById('module-topbar') || document;

  const tipeEl = Array.from(topbar.querySelectorAll('div, span, p'))
    .find(el => el.children.length === 0 && el.textContent.trim().startsWith('Tipe:'));

  let headerRow = tipeEl ? (tipeEl.closest('div')?.parentElement || tipeEl.parentElement) : null;
  let menuContainer = headerRow ? headerRow.parentElement : null;

  if (!menuContainer) {
    const firstActionBtn = Array.from(topbar.querySelectorAll('button'))
      .find(btn => {
        const txt = btn.textContent.trim();
        return txt === 'New Trx' || txt === 'Export CSV';
      });
    menuContainer = firstActionBtn ? firstActionBtn.parentElement : null;
  }

  if (!menuContainer) return;

  if (headerRow) {
    headerRow.style.display = 'none';
  }

  const isPbm = currentBo === 'pbm';
  const wrapper = document.createElement('div');
  wrapper.id = 'boToggleSwitchWrapper';
  wrapper.className = 'px-3 pt-2.5 pb-1.5';

  wrapper.innerHTML = `
    <div class="relative flex items-center bg-[#f1f3f4] dark:bg-[#2d2d2d] rounded-full p-0.5 select-none cursor-pointer w-full"
         onclick="event.stopPropagation(); switchBo('${isPbm ? 'pbc' : 'pbm'}')">
      <!-- Slider Background (Geser Kiri-Kanan) -->
      <div class="absolute top-0.5 bottom-0.5 w-[calc(50%-2px)] rounded-full bg-white dark:bg-[#8ab4f8] shadow-sm transition-transform duration-200 ease-in-out ${isPbm ? 'translate-x-[calc(100%+4px)]' : 'translate-x-0'}"></div>

      <!-- Label Kiri: PBC -->
      <button type="button"
              onclick="event.stopPropagation(); switchBo('pbc')"
              class="relative z-10 flex-1 text-center text-[11px] font-bold py-1 rounded-full transition-colors cursor-pointer ${!isPbm ? 'text-[#1a73e8] dark:text-[#202124]' : 'text-[#5f6368] dark:text-[#9aa0a6]'}">
        PBC
      </button>

      <!-- Label Kanan: PBM -->
      <button type="button"
              onclick="event.stopPropagation(); switchBo('pbm')"
              class="relative z-10 flex-1 text-center text-[11px] font-bold py-1 rounded-full transition-colors cursor-pointer ${isPbm ? 'text-[#1a73e8] dark:text-[#202124]' : 'text-[#5f6368] dark:text-[#9aa0a6]'}">
        PBM
      </button>
    </div>
  `;

  menuContainer.prepend(wrapper);
}

function subscribeRealtime() {
  if (realtimeChannel) {
    _supabase.removeChannel(realtimeChannel);
    realtimeChannel = null;
  }

  const activeTable = getActiveInventoryTable();
  realtimeChannel = _supabase
    .channel(`public:${activeTable}`)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: activeTable }, (payload) => {
      handleRealtimeUpdate(payload.new);
    })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: activeTable }, () => {
      fetchTableData();
    })
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: activeTable }, () => {
      fetchTableData();
    })
    .subscribe();
}

document.addEventListener('DOMContentLoaded', () => {
  if (typeof renderHeader === 'function') {
    renderHeader({
      title: "Logistics",
      moduleKey: "log",
      activeBoLabel: currentBo.toUpperCase(),
      showReadOnlyBadge: true,
      countLabel: "Total Transaksi",
      countId: "totalDataCount",
      showSearch: true,
      searchPlaceholder: "Cari transaksi...",
      searchTrigger: "enter",
      initialSearch: globalSearchQuery,
      onSearch: (val) => handleGlobalSearch(val),
      showHamburger: true
    });
  }

  if (typeof window.setHeaderReadOnly === 'function') {
    window.setHeaderReadOnly(!canWriteLogistics());
  }

  initTableFilter();
  setupLogisticsHamburgerMenu();
  fetchTableData();
  preloadSuggestions();
  subscribeRealtime();
});

document.addEventListener('click', (e) => {
  if (!e.target.closest('#inputUser') && !e.target.closest('#userSuggestList')) {
    const el = document.getElementById('userSuggestList');
    if (el) el.classList.add('hidden');
  }
  if (!e.target.closest('#inputItem') && !e.target.closest('#itemSuggestList')) {
    const el = document.getElementById('itemSuggestList');
    if (el) el.classList.add('hidden');
  }
});

function handleRealtimeUpdate(newRow) {
  if (!newRow || !newRow.no) return;

  rawDataMap.set(newRow.no, newRow);

  const idx = fetchedData.findIndex(r => r.no === newRow.no);
  if (idx !== -1) {
    fetchedData[idx] = newRow;
  }

  const tr = document.querySelector(`tr[data-no="${newRow.no}"]`);
  if (!tr) return;

  const allowEdit = canWriteLogistics();
  const projectText = newRow.project ? escapeHtml(newRow.project) : (allowEdit ? 'Edit' : 'Detail');
  const projectBtn = `<button type="button" onclick="openModalForNo(${newRow.no})" title="${allowEdit ? 'Edit Transaksi' : 'Lihat Detail Transaksi'} #${newRow.no}" class="inline-block max-w-full px-2.5 py-0.5 bg-[#e8f0fe] dark:bg-[#2c384e] hover:bg-[#d2e3fc] dark:hover:bg-[#3a4963] text-[#1a73e8] dark:text-[#8ab4f8] rounded-full border border-[#1a73e8]/20 dark:border-[#8ab4f8]/20 font-medium text-[11px] truncate transition cursor-pointer">${projectText}</button>`;

  const cellValues = [
    { selector: '.cell-no', html: newRow.no },
    { selector: '.cell-user', html: escapeHtml(newRow.user || '-'), title: escapeHtml(newRow.user || '') },
    { selector: '.cell-item', html: escapeHtml(newRow.item || '-') },
    { selector: '.cell-in', html: newRow.in ?? '' },
    { selector: '.cell-out', html: newRow.out ?? '' },
    { selector: '.cell-date', html: escapeHtml(newRow.date || '-') },
    { selector: '.cell-note', html: escapeHtml(newRow.note || '-') },
    { selector: '.cell-trx_code', html: escapeHtml(newRow.trx_code || '-') },
    { selector: '.cell-balance', html: newRow.balance ?? '-' },
    { selector: '.cell-project', html: projectBtn }
  ];

  cellValues.forEach(col => {
    const cell = tr.querySelector(col.selector);
    if (cell) {
      if (cell.innerHTML !== String(col.html)) cell.innerHTML = col.html;
      if (col.title !== undefined) cell.title = col.title;
    }
  });
}

async function preloadSuggestions() {
  const activeItemTable = getActiveItemTable();
  try {
    const [usersRes, itemsRes] = await Promise.all([
      _supabase.from('users').select('nama').order('nama', { ascending: true }),
      _supabase.from(activeItemTable).select('*').order('item', { ascending: true })
    ]);

    if (usersRes.data) dbUsersList = Array.from(new Set(usersRes.data.map(u => u.nama).filter(Boolean)));
    if (itemsRes.data) {
      dbItemsList = itemsRes.data.filter(i => i && i.item);
    } else {
      dbItemsList = [];
    }
  } catch (err) {
    console.error('Gagal mengambil data referensi saran:', err);
  }
}

function handleUserSuggest() {
  if (!canWriteLogistics()) return;
  const inputVal = document.getElementById('inputUser').value.trim().toLowerCase();
  const listEl = document.getElementById('userSuggestList');

  if (!inputVal) {
    listEl.classList.add('hidden');
    listEl.innerHTML = '';
    return;
  }

  const filtered = dbUsersList.filter(name => name.toLowerCase().includes(inputVal));
  if (filtered.length === 0) {
    listEl.classList.add('hidden');
    return;
  }

  listEl.innerHTML = '';
  filtered.forEach(name => {
    const itemDiv = document.createElement('div');
    itemDiv.className = 'px-3 py-1.5 hover:bg-[#e8f0fe] dark:hover:bg-[#2c384e] hover:text-[#1a73e8] dark:hover:text-[#8ab4f8] text-[#202124] dark:text-[#e8eaed] cursor-pointer transition';
    itemDiv.innerText = name;
    itemDiv.onclick = () => {
      document.getElementById('inputUser').value = name;
      listEl.classList.add('hidden');
    };
    listEl.appendChild(itemDiv);
  });

  listEl.classList.remove('hidden');
}

function handleItemSuggest() {
  if (!canWriteLogistics()) return;
  const inputVal = document.getElementById('inputItem').value.trim().toLowerCase();
  const listEl = document.getElementById('itemSuggestList');

  if (!inputVal) {
    listEl.classList.add('hidden');
    listEl.innerHTML = '';
    return;
  }

  const filtered = dbItemsList.filter(data => {
    const name = typeof data === 'object' ? data.item : data;
    return name && name.toLowerCase().includes(inputVal);
  });

  if (filtered.length === 0) {
    listEl.classList.add('hidden');
    return;
  }

  listEl.innerHTML = '';
  filtered.forEach(data => {
    const itemName = typeof data === 'object' ? data.item : data;
    const itemStock = typeof data === 'object' ? (data.stock ?? data.stok ?? data.qty ?? data.balance ?? '-') : '-';

    const itemDiv = document.createElement('div');
    itemDiv.className = 'px-3 py-1.5 hover:bg-[#e8f0fe] dark:hover:bg-[#2c384e] hover:text-[#1a73e8] dark:hover:text-[#8ab4f8] text-[#202124] dark:text-[#e8eaed] cursor-pointer transition flex items-center justify-between gap-2';

    itemDiv.innerHTML = `
      <span class="truncate font-medium text-xs">${escapeHtml(itemName)}</span>
      <span class="text-[10px] px-2 py-0.5 rounded-full bg-[#f1f3f4] dark:bg-[#3c4043] text-[#5f6368] dark:text-[#bdc1c6] font-normal whitespace-nowrap">${escapeHtml(String(itemStock))}</span>
    `;

    itemDiv.onclick = () => {
      document.getElementById('inputItem').value = itemName;
      listEl.classList.add('hidden');
    };
    listEl.appendChild(itemDiv);
  });

  listEl.classList.remove('hidden');
}

function handleGlobalSearch(val = '') {
  globalSearchQuery = String(val || '').trim();
  if (tableFilter) tableFilter.globalSearchQuery = globalSearchQuery;
  currentPage = 1;
  saveStateToSession();
  fetchTableData();
}

function triggerGlobalSearch(val) {
  const input = document.getElementById('globalSearchInput');
  handleGlobalSearch(val !== undefined ? val : (input ? input.value : ''));
}

function clearGlobalSearch() {
  handleGlobalSearch('');
}

async function fetchTableData() {
  const tbody = document.getElementById('tableBody');
  if (!tbody) return;
  tbody.innerHTML = `<tr><td colspan="10" class="p-6 text-center text-[#5f6368] dark:text-[#9aa0a6]">Memuat data...</td></tr>`;

  const activeTable = getActiveInventoryTable();

  try {
    let countQuery = _supabase.from(activeTable).select('*', { count: 'exact', head: true });
    if (tableFilter) countQuery = tableFilter.applyToSupabaseQuery(countQuery);

    const { count, error: countErr } = await countQuery;
    if (countErr) throw countErr;

    totalRows = count || 0;
    if (typeof window.setHeaderCount === 'function') {
      window.setHeaderCount(totalRows);
    }

    if (totalRows === 0) {
      tbody.innerHTML = `<tr><td colspan="10" class="p-6 text-center text-[#5f6368] dark:text-[#9aa0a6]">Tidak ditemukan transaksi (${currentBo.toUpperCase()}) yang sesuai.</td></tr>`;
      fetchedData = [];
      updatePaginationUI();
      if (tableFilter) tableFilter.updateButtonStyles();
      return;
    }

    const totalPages = Math.ceil(totalRows / PAGE_SIZE);
    if (currentPage > totalPages) currentPage = totalPages;

    const fromIndex = (currentPage - 1) * PAGE_SIZE;
    const toIndex = Math.min(currentPage * PAGE_SIZE - 1, totalRows - 1);

    let dataQuery = _supabase.from(activeTable).select('*');
    if (tableFilter) dataQuery = tableFilter.applyToSupabaseQuery(dataQuery);

    if (sortConfig.column && sortConfig.direction) {
      dataQuery = dataQuery.order(sortConfig.column, { ascending: sortConfig.direction === 'asc' });
    } else {
      dataQuery = dataQuery.order('no', { ascending: false });
    }

    dataQuery = dataQuery.range(fromIndex, toIndex);

    const { data, error } = await dataQuery;
    if (error) throw error;

    fetchedData = data || [];
    rawDataMap.clear();
    fetchedData.forEach(row => rawDataMap.set(row.no, row));

    renderTable();

  } catch (err) {
    alert('Gagal mengambil data: ' + err.message);
  }
}

function renderTable() {
  const tbody = document.getElementById('tableBody');
  if (!tbody) return;
  tbody.innerHTML = '';

  if (fetchedData.length === 0) {
    tbody.innerHTML = `<tr><td colspan="10" class="p-6 text-center text-[#5f6368] dark:text-[#9aa0a6]">Tidak ada data yang sesuai filter.</td></tr>`;
    updatePaginationUI();
    if (tableFilter) tableFilter.updateButtonStyles();
    return;
  }

  const allowEdit = canWriteLogistics();

  fetchedData.forEach(row => {
    const tr = document.createElement('tr');
    tr.setAttribute('data-no', row.no);
    tr.className = 'hover:bg-[#f8f9fa] dark:hover:bg-[#252525] border-b border-[#f1f3f4] dark:border-[#2d2d2d] text-[#202124] dark:text-[#e8eaed] transition-colors';

    const projectText = row.project ? escapeHtml(row.project) : (allowEdit ? 'Edit' : 'Detail');
    const projectBtn = `<button type="button" onclick="openModalForNo(${row.no})" title="${allowEdit ? 'Edit Transaksi' : 'Lihat Detail Transaksi'} #${row.no}" class="inline-block max-w-full px-2.5 py-0.5 bg-[#e8f0fe] dark:bg-[#2c384e] hover:bg-[#d2e3fc] dark:hover:bg-[#3a4963] text-[#1a73e8] dark:text-[#8ab4f8] rounded-full border border-[#1a73e8]/20 dark:border-[#8ab4f8]/20 font-medium text-[11px] truncate transition cursor-pointer">${projectText}</button>`;

    tr.innerHTML = `
      <td class="cell-no p-2 text-center font-mono text-[#5f6368] dark:text-[#9aa0a6]">${row.no}</td>
      <td class="cell-user p-2 truncate" title="${escapeHtml(row.user || '')}">${escapeHtml(row.user || '-')}</td>
      <td class="cell-item p-2 font-medium text-[#202124] dark:text-[#f1f3f4] break-words">${escapeHtml(row.item || '-')}</td>
      <td class="cell-in p-2 text-center text-[#137333] dark:text-[#81c995] font-semibold">${row.in ?? ''}</td>
      <td class="cell-out p-2 text-center text-[#d93025] dark:text-[#f28b82] font-semibold">${row.out ?? ''}</td>
      <td class="cell-date p-2 font-mono text-[#5f6368] dark:text-[#9aa0a6] truncate">${escapeHtml(row.date || '-')}</td>
      <td class="cell-note p-2 text-[#5f6368] dark:text-[#bdc1c6] break-words">${escapeHtml(row.note || '-')}</td>
      <td class="cell-trx_code p-2 font-mono text-[#5f6368] dark:text-[#9aa0a6] break-all">${escapeHtml(row.trx_code || '-')}</td>
      <td class="cell-balance p-2 text-center text-[#202124] dark:text-[#f1f3f4] bg-[#f8f9fa] dark:bg-[#252525] font-bold">${row.balance ?? '-'}</td>
      <td class="cell-project p-2 text-center">${projectBtn}</td>
    `;
    tbody.appendChild(tr);
  });

  updatePaginationUI();
  if (tableFilter) tableFilter.updateButtonStyles();
}

function toggleFilterMenu(columnKey, event) {
  if (tableFilter) tableFilter.toggleMenu(columnKey, event, fetchedData);
}

function applySort(direction, column) {
  sortConfig = { column: column || (tableFilter ? tableFilter.activeFilterColumn : null), direction };
  if (tableFilter) tableFilter.closePopover();
  currentPage = 1;
  saveStateToSession();
  fetchTableData();
}

function updatePaginationUI() {
  const totalPages = Math.ceil(totalRows / PAGE_SIZE) || 1;
  const startRow = totalRows === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const endRow = Math.min(currentPage * PAGE_SIZE, totalRows);

  document.getElementById('pageInfo').innerText = `Menampilkan ${startRow}-${endRow} dari ${totalRows} data (${currentBo.toUpperCase()})`;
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
  const allowWrite = canWriteLogistics();

  if (mode === 'add' && !allowWrite) {
    alert("Anda hanya memiliki akses Read Only pada modul Logistics.");
    return;
  }

  const modal = document.getElementById('modal');
  const form = document.getElementById('inventoryForm');
  const title = document.getElementById('modalTitle');
  const btnDelete = document.getElementById('btnDeleteInModal');
  const btnSave = document.getElementById('btnSaveTrx');

  form.reset();
  document.getElementById('editNo').value = '';

  if (mode === 'add') {
    title.innerText = `Tambah Transaksi Baru (${currentBo.toUpperCase()})`;
    btnDelete.classList.add('hidden');
    document.getElementById('inputDate').value = new Date().toISOString().slice(0, 10);
  } else if (mode === 'edit' && data) {
    title.innerText = allowWrite
      ? `Edit Transaksi #${data.no} (${currentBo.toUpperCase()})`
      : `Detail Transaksi #${data.no} (${currentBo.toUpperCase()} - Read Only)`;
    if (allowWrite) {
      btnDelete.classList.remove('hidden');
    } else {
      btnDelete.classList.add('hidden');
    }

    document.getElementById('editNo').value = data.no;
    document.getElementById('inputUser').value = data.user || '';
    document.getElementById('inputItem').value = data.item || '';
    document.getElementById('inputIn').value = data.in ?? '';
    document.getElementById('inputOut').value = data.out ?? '';
    document.getElementById('inputDate').value = data.date || '';
    document.getElementById('inputTrxCode').value = data.trx_code || '';
    document.getElementById('inputNote').value = data.note || '';
  }

  form.querySelectorAll('input:not([type="hidden"]), textarea, select').forEach(el => {
    el.disabled = !allowWrite;
  });
  if (btnSave) {
    btnSave.classList.toggle('hidden', !allowWrite);
  }

  modal.classList.remove('hidden');
}

function openModalForNo(no) {
  const data = rawDataMap.get(no);
  if (data) openModal('edit', data);
}

function closeModal() {
  document.getElementById('modal').classList.add('hidden');
}

async function saveData(e) {
  e.preventDefault();
  if (!canWriteLogistics()) {
    alert("Anda hanya memiliki akses Read Only pada modul Logistics.");
    return;
  }

  const activeTable = getActiveInventoryTable();
  const no = document.getElementById('editNo').value;
  const userInput = document.getElementById('inputUser').value.trim();
  const itemInput = document.getElementById('inputItem').value.trim();

  const matchedUser = dbUsersList.find(name => name && name.toLowerCase() === userInput.toLowerCase());
  if (!matchedUser) {
    alert('Nama tidak terdaftar! Silakan pilih nama dari daftar saran yang tersedia.');
    return;
  }

  const matchedItem = dbItemsList.find(d => {
    const itemName = typeof d === 'object' ? d.item : d;
    return itemName && itemName.toLowerCase() === itemInput.toLowerCase();
  });

  if (!matchedItem) {
    alert(`Item tidak terdaftar di master ${currentBo.toUpperCase()}! Silakan pilih item dari daftar yang tersedia.`);
    return;
  }

  const user = matchedUser;
  const item = typeof matchedItem === 'object' ? matchedItem.item : matchedItem;

  const inVal = document.getElementById('inputIn').value ? parseInt(document.getElementById('inputIn').value, 10) : null;
  const outVal = document.getElementById('inputOut').value ? parseInt(document.getElementById('inputOut').value, 10) : null;
  const date = document.getElementById('inputDate').value || null;
  const trx_code = document.getElementById('inputTrxCode').value.trim() || null;
  const note = document.getElementById('inputNote').value.trim() || null;

  const payload = { user, item, in: inVal, out: outVal, date, trx_code, note };

  try {
    if (no) {
      const { error } = await _supabase.from(activeTable).update(payload).eq('no', no);
      if (error) throw error;
    } else {
      const { error } = await _supabase.from(activeTable).insert([payload]);
      if (error) throw error;
    }

    closeModal();
    if (tableFilter) tableFilter.dbFilterOptions = {};
  } catch (err) {
    alert('Gagal menyimpan data: ' + err.message);
  }
}

async function deleteDataInModal() {
  if (!canWriteLogistics()) {
    alert("Anda hanya memiliki akses Read Only pada modul Logistics.");
    return;
  }
  const no = document.getElementById('editNo').value;
  if (!no) return;

  if (!confirm(`Apakah Anda yakin ingin menghapus transaksi #${no} (${currentBo.toUpperCase()})?`)) return;

  const activeTable = getActiveInventoryTable();

  try {
    const { error } = await _supabase.from(activeTable).delete().eq('no', no);
    if (error) throw error;

    closeModal();
    if (tableFilter) tableFilter.dbFilterOptions = {};
  } catch (err) {
    alert('Gagal menghapus data: ' + err.message);
  }
}

async function openExportModal() {
  const modal = document.getElementById('exportModal');
  const activeTable = getActiveInventoryTable();

  try {
    const { data, error } = await _supabase.from(activeTable).select('item').not('item', 'is', null);
    if (error) throw error;

    dbExportItemsList = Array.from(new Set(data.map(i => i.item).filter(Boolean))).sort();
    selectedExportItems = [...dbExportItemsList];

    renderExportItemCheckboxes();

    document.getElementById('exportItemSearch').value = '';
    document.getElementById('exportStartDate').value = '';
    document.getElementById('exportEndDate').value = '';

    modal.classList.remove('hidden');
  } catch (err) {
    alert('Gagal memuat daftar item untuk export: ' + err.message);
  }
}

function closeExportModal() {
  document.getElementById('exportModal').classList.add('hidden');
}

function renderExportItemCheckboxes() {
  const container = document.getElementById('exportItemsContainer');
  const searchVal = document.getElementById('exportItemSearch').value.trim().toLowerCase();
  const itemList = dbExportItemsList;

  container.innerHTML = '';

  itemList.forEach(item => {
    if (searchVal && !item.toLowerCase().includes(searchVal)) return;

    const isChecked = selectedExportItems.includes(item);

    const label = document.createElement('label');
    label.className = 'flex items-center gap-2 text-[11px] text-[#202124] dark:text-[#e8eaed] hover:bg-[#e8eaed] dark:hover:bg-[#2d2d2d] p-1 rounded cursor-pointer truncate';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.value = item;
    checkbox.checked = isChecked;
    checkbox.onchange = (e) => handleExportItemCbChange(e.target);
    checkbox.className = 'export-item-cb filter-cb';

    label.appendChild(checkbox);

    const span = document.createElement('span');
    span.className = 'truncate';
    span.innerText = item;
    label.appendChild(span);

    container.appendChild(label);
  });

  document.getElementById('exportItemCount').innerText = `Terpilih: ${selectedExportItems.length}/${itemList.length}`;
  document.getElementById('exportSelectAllCb').checked = (selectedExportItems.length === itemList.length && itemList.length > 0);
}

function handleExportItemCbChange(cb) {
  if (cb.checked) {
    if (!selectedExportItems.includes(cb.value)) selectedExportItems.push(cb.value);
  } else {
    selectedExportItems = selectedExportItems.filter(i => i !== cb.value);
  }

  const allCount = dbExportItemsList.length;
  document.getElementById('exportItemCount').innerText = `Terpilih: ${selectedExportItems.length}/${allCount}`;
  document.getElementById('exportSelectAllCb').checked = (selectedExportItems.length === allCount);
}

function toggleSelectAllExportItems(checked) {
  selectedExportItems = checked ? [...dbExportItemsList] : [];
  document.querySelectorAll('.export-item-cb').forEach(cb => { cb.checked = checked; });

  const allCount = dbExportItemsList.length;
  document.getElementById('exportItemCount').innerText = `Terpilih: ${selectedExportItems.length}/${allCount}`;
}

async function processExportCSV() {
  if (selectedExportItems.length === 0) {
    alert('Silakan pilih minimal satu item untuk diexport.');
    return;
  }

  const activeTable = getActiveInventoryTable();
  const startDate = document.getElementById('exportStartDate').value;
  const endDate = document.getElementById('exportEndDate').value;

  try {
    let query = _supabase.from(activeTable).select('*').in('item', selectedExportItems).order('no', { ascending: false });

    if (startDate) query = query.gte('date', startDate);
    if (endDate) query = query.lte('date', endDate);

    const { data, error } = await query;
    if (error) throw error;
    if (!data || data.length === 0) {
      alert('Tidak ada data yang sesuai dengan filter yang dipilih.');
      return;
    }

    const headers = ['no', 'user', 'item', 'in', 'out', 'date', 'note', 'trx_code', 'balance', 'project'];
    const csvRows = [headers.join(',')];

    data.forEach(row => {
      const values = headers.map(header => `"${String(row[header] ?? '').replace(/"/g, '""')}"`);
      csvRows.push(values.join(','));
    });

    const csvContent = 'data:text/csv;charset=utf-8,' + csvRows.join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `${activeTable}_export_${new Date().toISOString().slice(0,10)}.csv`);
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

window.switchBo = switchBo;