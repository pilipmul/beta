/**
 * Logika Utama Modul Inventory (Mode Casual & Switching Tampilan)
 * Terintegrasi murni dengan TableFilterManager (table-filter.js) & header-template.js
 */

const SUPABASE_URL = 'https://sfblelnbczlvykqemhtm.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_9k7sUNqlqhRqjkUtSNpFPQ_VAspSZT0';
const _supabase = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const PAGE_SIZE = 200;
let currentPage = 1;
let totalRows = 0;
let rawDataMap = new Map();
let fetchedData = [];

let casualFilterManager = null;
let currentViewMode = 'casual'; // 'casual' atau 'analisa'

let globalSearchQuery = sessionStorage.getItem('inventory_globalSearchQuery') || '';
let sortConfig = JSON.parse(sessionStorage.getItem('inventory_sortConfig')) || { column: null, direction: null };

function canWriteInventory() {
  if (typeof window.canWriteModule === 'function') {
    return window.canWriteModule('item') || window.canWriteModule('inventory');
  }
  return window.inventoryAccessLevel === 'W';
}

function saveStateToSession() {
  sessionStorage.setItem('inventory_globalSearchQuery', globalSearchQuery);
  sessionStorage.setItem('inventory_sortConfig', JSON.stringify(sortConfig));
  if (casualFilterManager) casualFilterManager.saveToSession();
}

function switchViewMode(mode) {
  currentViewMode = mode;

  if (typeof setHeaderBadge === 'function') {
    if (mode === 'analisa') {
      setHeaderBadge('Analisa View', 'indigo');
    } else {
      setHeaderBadge('Casual View', 'blue');
    }
  }

  renderHamburgerMenu();
  renderCurrentView();
}

function renderHamburgerMenu() {
  if (typeof renderHamburgerItems !== 'function') return;

  const actions = [];

  if (currentViewMode === 'casual') {
    actions.push({
      label: 'Analisys View',
      icon: `<svg class="w-4 h-4 text-indigo-600 dark:text-indigo-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"></path></svg>`,
      onClick: () => switchViewMode('analisa')
    });
  } else {
    actions.push({
      label: 'Casual View',
      icon: `<svg class="w-4 h-4 text-blue-600 dark:text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 10h16M4 14h16M4 18h16"></path></svg>`,
      onClick: () => switchViewMode('casual')
    });
  }

  if (canWriteInventory() && currentViewMode === 'casual') {
    actions.push({
      label: 'Add Item',
      icon: `<svg class="w-4 h-4 text-emerald-600 dark:text-emerald-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4"></path></svg>`,
      onClick: () => openModal('add')
    });
  }

  actions.push({
    label: 'Export CSV',
    icon: `<svg class="w-4 h-4 text-emerald-600 dark:text-emerald-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"></path></svg>`,
    onClick: () => exportCSV()
  });

  renderHamburgerItems({
    activeBoLabel: '',
    actions
  });
}

function renderCurrentView() {
  const container = document.getElementById('dynamicContainer');
  if (!container) return;

  if (currentViewMode === 'casual') {
    container.innerHTML = getCasualViewHtml();
    initCasualFilterManager();
    fetchTableData();
  } else if (currentViewMode === 'analisa') {
    if (casualFilterManager) casualFilterManager.closePopover();
    if (typeof getAnalisaViewHtml === 'function') {
      container.innerHTML = getAnalisaViewHtml();
      if (typeof runSpecificAnalysis === 'function') {
        runSpecificAnalysis();
      }
    }
  }
}

function initCasualFilterManager() {
  if (typeof TableFilterManager === 'undefined') return;

  if (!casualFilterManager) {
    casualFilterManager = new TableFilterManager({
      tableName: 'item',
      supabaseClient: _supabase,
      columns: ['no', 'item', 'code', 'satuan', 'coa', 'balance', 'project'],
      searchColumns: ['item', 'code', 'satuan', 'coa', 'project'],
      numericColumns: ['no', 'balance'],
      dateColumns: [],
      storageKey: 'inventory_filterSelections',
      globalSearchQuery: globalSearchQuery,
      onFilterChange: () => {
        currentPage = 1;
        saveStateToSession();
        fetchTableData();
      }
    });
  } else {
    if (typeof casualFilterManager.ensurePopover === 'function') {
      casualFilterManager.ensurePopover();
    }
    casualFilterManager.globalSearchQuery = globalSearchQuery;
    casualFilterManager.bindGlobalHelpers();
  }
}

function getCasualViewHtml() {
  return `
    <div class="bg-white dark:bg-[#1e1e1e] rounded-xl sm:rounded-2xl shadow-sm border border-[#dadce0] dark:border-[#3c4043] overflow-hidden relative">
      <div class="overflow-x-auto custom-scroll w-full">
        <table class="w-full text-left border-collapse text-xs min-w-[700px]">
          <thead class="bg-[#f8f9fa] dark:bg-[#252525] text-[#5f6368] dark:text-[#bdc1c6] uppercase font-semibold tracking-wider border-b border-[#dadce0] dark:border-[#3c4043]">
            <tr>
              <th scope="col" class="p-2.5 w-[7%] relative text-center">
                <div class="flex items-center justify-center gap-0.5"><span class="truncate">No</span><button id="btn-filter-no" onclick="toggleFilterMenu('no', event)"></button></div>
              </th>
              <th scope="col" class="p-2.5 w-[35%] relative">
                <div class="flex items-center justify-between gap-0.5"><span class="truncate">Item</span><button id="btn-filter-item" onclick="toggleFilterMenu('item', event)"></button></div>
              </th>
              <th scope="col" class="p-2.5 w-[15%] relative">
                <div class="flex items-center justify-between gap-0.5"><span class="truncate">Code</span><button id="btn-filter-code" onclick="toggleFilterMenu('code', event)"></button></div>
              </th>
              <th scope="col" class="p-2.5 w-[8%] text-center relative">
                <div class="flex items-center justify-center gap-0.5"><span class="truncate">Satuan</span><button id="btn-filter-satuan" onclick="toggleFilterMenu('satuan', event)"></button></div>
              </th>
              <th scope="col" class="p-2.5 w-[12%] relative">
                <div class="flex items-center justify-between gap-0.5"><span class="truncate">COA</span><button id="btn-filter-coa" onclick="toggleFilterMenu('coa', event)"></button></div>
              </th>
              <th scope="col" class="p-2.5 w-[8%] text-center relative">
                <div class="flex items-center justify-center gap-0.5"><span class="truncate">Balance</span><button id="btn-filter-balance" onclick="toggleFilterMenu('balance', event)"></button></div>
              </th>
              <th scope="col" class="p-2.5 w-[15%] text-center relative">
                <div class="flex items-center justify-center gap-0.5"><span class="truncate">Project</span><button id="btn-filter-project" onclick="toggleFilterMenu('project', event)"></button></div>
              </th>
            </tr>
          </thead>
          <tbody id="tableBody" class="divide-y divide-[#f1f3f4] dark:divide-[#2d2d2d] font-medium">
            <tr>
              <td colspan="7" class="p-6 text-center text-[#5f6368] dark:text-[#9aa0a6]">Memuat data...</td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- PAGINATION BAR -->
      <div class="flex flex-col sm:flex-row justify-between items-center p-2.5 sm:p-3 bg-[#f8f9fa] dark:bg-[#252525] border-t border-[#dadce0] dark:border-[#3c4043] text-xs gap-2 sm:gap-3">
        <span id="pageInfo" class="text-[#5f6368] dark:text-[#9aa0a6] text-[11px] sm:text-xs">Menampilkan 0 data</span>
        
        <div class="flex items-center gap-2 sm:gap-3">
          <div class="flex items-center gap-1 text-[#5f6368] dark:text-[#9aa0a6]">
            <span>Hal:</span>
            <input type="number" id="jumpPageInput" min="1" 
                   onkeydown="if(event.key==='Enter') jumpToPage()"
                   class="w-10 sm:w-12 bg-white dark:bg-[#1e1e1e] border border-[#dadce0] dark:border-[#3c4043] rounded-lg px-1 py-0.5 text-center text-[#202124] dark:text-[#e8eaed] focus:outline-none focus:border-[#1a73e8]" />
            <span id="totalPagesText">/ 1</span>
            <button onclick="jumpToPage()" 
                    class="px-2 py-0.5 bg-[#e8f0fe] dark:bg-[#2c384e] hover:bg-[#d2e3fc] dark:hover:bg-[#3a4963] text-[#1a73e8] dark:text-[#8ab4f8] rounded-lg font-medium transition cursor-pointer">
              Go
            </button>
          </div>

          <div class="flex items-center gap-1">
            <button id="btnHome" onclick="goToHome()" title="Halaman Pertama"
                    class="p-1 sm:px-1.5 text-[#5f6368] dark:text-[#9aa0a6] hover:text-[#1a73e8] dark:hover:text-[#8ab4f8] disabled:opacity-30 disabled:cursor-not-allowed font-mono font-bold transition-colors cursor-pointer">
              |<
            </button>
            <button id="btnPrev" onclick="changePage(-1)" title="Sebelumnya"
                    class="p-1 sm:px-1.5 text-[#5f6368] dark:text-[#9aa0a6] hover:text-[#1a73e8] dark:hover:text-[#8ab4f8] disabled:opacity-30 disabled:cursor-not-allowed font-mono font-bold transition-colors cursor-pointer">
              <
            </button>
            <button id="btnNext" onclick="changePage(1)" title="Berikutnya"
                    class="p-1 sm:px-1.5 text-[#5f6368] dark:text-[#9aa0a6] hover:text-[#1a73e8] dark:hover:text-[#8ab4f8] disabled:opacity-30 disabled:cursor-not-allowed font-mono font-bold transition-colors cursor-pointer">
              >
            </button>
            <button id="btnEnd" onclick="goToEnd()" title="Halaman Terakhir"
                    class="p-1 sm:px-1.5 text-[#5f6368] dark:text-[#9aa0a6] hover:text-[#1a73e8] dark:hover:text-[#8ab4f8] disabled:opacity-30 disabled:cursor-not-allowed font-mono font-bold transition-colors cursor-pointer">
              >|
            </button>
          </div>
        </div>
      </div>

    </div>
  `;
}

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&')
    .replace(/</g, '<')
    .replace(/>/g, '>')
    .replace(/"/g, '"')
    .replace(/'/g, '');
}

document.addEventListener('DOMContentLoaded', () => {
  if (typeof renderHeader === 'function') {
    renderHeader({
      title: 'Inventory',
      moduleKey: 'item',
      badgeText: 'Casual View',
      badgeTone: 'blue',
      showReadOnlyBadge: true,
      countLabel: 'Total Item',
      searchPlaceholder: 'Cari item, code, project...',
      searchTrigger: 'enter',
      initialSearch: globalSearchQuery,
      showHamburger: true,
      onSearch: (val) => {
        globalSearchQuery = val;
        window.globalSearchQuery = val;
        if (casualFilterManager) casualFilterManager.globalSearchQuery = val;
        currentPage = 1;
        saveStateToSession();

        if (currentViewMode === 'casual') {
          fetchTableData();
        } else if (currentViewMode === 'analisa') {
          if (typeof applyAndRenderAnalisaTable === 'function') {
            applyAndRenderAnalisaTable();
          }
        }
      }
    });
  }

  renderHamburgerMenu();
  renderCurrentView();

  _supabase
    .channel('public:item')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'item' }, () => {
      if (currentViewMode === 'casual') fetchTableData();
      else if (typeof runSpecificAnalysis === 'function') runSpecificAnalysis();
    })
    .subscribe();
});

async function fetchTableData() {
  const tbody = document.getElementById('tableBody');
  if (!tbody) return;
  tbody.innerHTML = `<tr><td colspan="7" class="p-6 text-center text-[#5f6368] dark:text-[#9aa0a6]">Memuat data...</td></tr>`;

  try {
    let countQuery = _supabase.from('item').select('*', { count: 'exact', head: true });
    if (casualFilterManager) countQuery = casualFilterManager.applyToSupabaseQuery(countQuery);

    const { count, error: countErr } = await countQuery;
    if (countErr) throw countErr;

    totalRows = count || 0;
    if (typeof setHeaderCount === 'function') setHeaderCount(totalRows);

    if (totalRows === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="p-6 text-center text-[#5f6368] dark:text-[#9aa0a6]">Data inventory tidak ditemukan.</td></tr>`;
      fetchedData = [];
      updatePaginationUI();
      if (casualFilterManager) casualFilterManager.updateButtonStyles();
      return;
    }

    const totalPages = Math.ceil(totalRows / PAGE_SIZE);
    if (currentPage > totalPages) currentPage = totalPages;

    const fromIndex = (currentPage - 1) * PAGE_SIZE;
    const toIndex = Math.min(currentPage * PAGE_SIZE - 1, totalRows - 1);

    let dataQuery = _supabase.from('item').select('*');
    if (casualFilterManager) dataQuery = casualFilterManager.applyToSupabaseQuery(dataQuery);

    if (sortConfig.column && sortConfig.direction) {
      dataQuery = dataQuery.order(sortConfig.column, { ascending: sortConfig.direction === 'asc' });
    } else {
      dataQuery = dataQuery.order('no', { ascending: true });
    }

    dataQuery = dataQuery.range(fromIndex, toIndex);

    const { data, error } = await dataQuery;
    if (error) throw error;

    fetchedData = data || [];
    rawDataMap.clear();
    fetchedData.forEach(row => rawDataMap.set(row.no, row));

    window.fullData = fetchedData;

    renderTable();

  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="7" class="p-6 text-center text-red-500 font-medium">Gagal memuat data dari Supabase.<br><span class="text-xs text-[#5f6368] dark:text-[#9aa0a6] font-normal">Error: ${escapeHtml(err.message)}</span></td></tr>`;
  }
}

function renderTable() {
  const tbody = document.getElementById('tableBody');
  if (!tbody) return;
  tbody.innerHTML = '';

  if (fetchedData.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="p-6 text-center text-[#5f6368] dark:text-[#9aa0a6]">Tidak ada data yang sesuai filter.</td></tr>`;
    updatePaginationUI();
    if (casualFilterManager) casualFilterManager.updateButtonStyles();
    return;
  }

  const allowEdit = canWriteInventory();

  fetchedData.forEach(row => {
    const tr = document.createElement('tr');
    tr.className = 'hover:bg-[#f8f9fa] dark:hover:bg-[#252525] border-b border-[#f1f3f4] dark:border-[#2d2d2d] text-[#202124] dark:text-[#e8eaed] transition-colors';

    const projectText = escapeHtml(row.project || '-');
    const projectBtn = `<button onclick="openModalForNo(${row.no})" title="${allowEdit ? 'Edit Item' : 'Lihat Detail Item'} #${row.no}" class="inline-block max-w-full px-2.5 py-0.5 bg-[#e8f0fe] dark:bg-[#2c384e] hover:bg-[#d2e3fc] dark:hover:bg-[#3a4963] text-[#1a73e8] dark:text-[#8ab4f8] rounded-full border border-[#1a73e8]/20 dark:border-[#8ab4f8]/20 font-medium text-[11px] truncate transition cursor-pointer">${projectText}</button>`;

    tr.innerHTML = `
      <td class="p-2.5 text-center font-mono text-[#5f6368] dark:text-[#9aa0a6]">${row.no}</td>
      <td class="p-2.5 font-medium text-[#202124] dark:text-[#f1f3f4] break-words">${escapeHtml(row.item || '-')}</td>
      <td class="p-2.5 font-mono text-[#5f6368] dark:text-[#9aa0a6] truncate" title="${escapeHtml(row.code || '')}">${escapeHtml(row.code || '-')}</td>
      <td class="p-2.5 text-center text-[#5f6368] dark:text-[#9aa0a6] truncate">${escapeHtml(row.satuan || '-')}</td>
      <td class="p-2.5 font-mono text-[#5f6368] dark:text-[#9aa0a6] truncate" title="${escapeHtml(row.coa || '')}">${escapeHtml(row.coa || '-')}</td>
      <td class="p-2.5 text-center font-bold text-[#202124] dark:text-[#f1f3f4] bg-[#f8f9fa] dark:bg-[#252525]">${row.balance ?? '0'}</td>
      <td class="p-2.5 text-center truncate">${projectBtn}</td>
    `;
    tbody.appendChild(tr);
  });

  updatePaginationUI();
  if (casualFilterManager) casualFilterManager.updateButtonStyles();
}

function toggleFilterMenu(columnKey, event) {
  if (casualFilterManager) {
    casualFilterManager.globalSearchQuery = globalSearchQuery || '';
    casualFilterManager.toggleMenu(columnKey, event, fetchedData);
  }
}

function applySort(direction) {
  const colKey = casualFilterManager ? casualFilterManager.activeFilterColumn : null;
  if (!colKey) return;
  sortConfig = { column: colKey, direction };
  if (casualFilterManager) casualFilterManager.closePopover();
  currentPage = 1;
  saveStateToSession();
  fetchTableData();
}

function updatePaginationUI() {
  const pageInfo = document.getElementById('pageInfo');
  if (!pageInfo) return;

  const totalPages = Math.ceil(totalRows / PAGE_SIZE) || 1;
  const startRow = totalRows === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const endRow = Math.min(currentPage * PAGE_SIZE, totalRows);

  pageInfo.innerText = `Menampilkan ${startRow}-${endRow} dari ${totalRows} data`;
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
  const allowWrite = canWriteInventory();

  if (mode === 'add' && !allowWrite) {
    alert("Anda hanya memiliki akses Read Only pada modul Inventory.");
    return;
  }

  const modal = document.getElementById('modal');
  const form = document.getElementById('itemForm');
  const title = document.getElementById('modalTitle');
  const btnDelete = document.getElementById('btnDeleteInModal');
  const btnSave = document.getElementById('btnSaveItem');

  form.reset();
  document.getElementById('editNo').value = '';

  if (mode === 'add') {
    title.innerText = 'Add New Item';
    btnDelete.classList.add('hidden');
  } else if (mode === 'edit' && data) {
    title.innerText = allowWrite ? `Edit Item #${data.no}` : `Detail Item #${data.no} (Read Only)`;
    if (allowWrite) {
      btnDelete.classList.remove('hidden');
    } else {
      btnDelete.classList.add('hidden');
    }

    document.getElementById('editNo').value = data.no;
    document.getElementById('inputItem').value = data.item || '';
    document.getElementById('inputCode').value = data.code || '';
    document.getElementById('inputUnit').value = data.satuan || '';
    document.getElementById('inputProject').value = data.project || '';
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
  if (!canWriteInventory()) {
    alert("Anda hanya memiliki akses Read Only pada modul Inventory.");
    return;
  }

  const editNo = document.getElementById('editNo').value;
  const item = document.getElementById('inputItem').value.trim();
  const code = document.getElementById('inputCode').value.trim() || null;
  const satuan = document.getElementById('inputUnit').value.trim() || null;
  const project = document.getElementById('inputProject').value.trim() || null;

  try {
    if (editNo) {
      const payloadUpdate = { item, code, satuan, project };

      const { error } = await _supabase
        .from('item')
        .update(payloadUpdate)
        .eq('no', editNo);

      if (error) throw error;
    } else {
      const { data: maxNoData, error: maxNoError } = await _supabase
        .from('item')
        .select('no')
        .order('no', { ascending: false })
        .limit(1);

      if (maxNoError) throw maxNoError;

      let nextNo = 1;
      if (maxNoData && maxNoData.length > 0 && maxNoData[0].no) {
        nextNo = parseInt(maxNoData[0].no, 10) + 1;
      }

      const payloadInsert = { no: nextNo, item, code, satuan, project };

      const { error } = await _supabase
        .from('item')
        .insert([payloadInsert]);

      if (error) throw error;
    }

    closeModal();
    if (casualFilterManager) casualFilterManager.dbFilterOptions = {};
    await fetchTableData();

  } catch (err) {
    alert('Gagal menyimpan item: ' + err.message);
  }
}

async function deleteDataInModal() {
  if (!canWriteInventory()) {
    alert("Anda hanya memiliki akses Read Only pada modul Inventory.");
    return;
  }
  const no = document.getElementById('editNo').value;
  if (!no) return;

  if (!confirm(`Apakah Anda yakin ingin menghapus item #${no}?`)) return;

  try {
    const { error } = await _supabase
      .from('item')
      .delete()
      .eq('no', no);

    if (error) throw error;

    closeModal();
    if (casualFilterManager) casualFilterManager.dbFilterOptions = {};
    await fetchTableData();

  } catch (err) {
    alert('Gagal menghapus item: ' + err.message);
  }
}

async function exportCSV() {
  if (currentViewMode === 'analisa') {
    if (typeof exportAnalisaCSV === 'function') {
      exportAnalisaCSV();
    } else {
      alert('Fungsi export analisa belum siap.');
    }
    return;
  }

  try {
    let query = _supabase.from('item').select('*').order('no', { ascending: true });
    if (casualFilterManager) query = casualFilterManager.applyToSupabaseQuery(query);

    const { data, error } = await query;
    if (error) throw error;

    if (!data || data.length === 0) {
      alert('Tidak ada data untuk diexport.');
      return;
    }

    const headers = ['no', 'item', 'code', 'satuan', 'coa', 'balance', 'project'];
    const csvRows = [headers.join(',')];

    data.forEach(row => {
      const values = headers.map(header => `"${String(row[header] ?? '').replace(/"/g, '""')}"`);
      csvRows.push(values.join(','));
    });

    const csvContent = 'data:text/csv;charset=utf-8,' + csvRows.join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `item_master_${new Date().toISOString().slice(0,10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

  } catch (err) {
    alert('Gagal mengunduh CSV: ' + err.message);
  }
}

window.switchViewMode = switchViewMode;
