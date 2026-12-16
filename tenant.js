const SUPABASE_URL = 'https://sfblelnbczlvykqemhtm.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_9k7sUNqlqhRqjkUtSNpFPQ_VAspSZT0';
const _supabase = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const PAGE_SIZE = 200;
let currentPage = 1;
let totalRows = 0;
let rawDataMap = new Map();
let fetchedData = [];

let currentSourceTable = 'tenant';
let userBo = '';
let realtimeChannel = null;
let tableFilter = null;

let globalSearchQuery = sessionStorage.getItem('tenant_globalSearchQuery') || '';
let sortConfig = JSON.parse(sessionStorage.getItem('tenant_sortConfig')) || { column: null, direction: null };

function getuserData() {
  try {
    const session = localStorage.getItem("user") || sessionStorage.getItem("user");
    if (!session) return null;
    const raw = JSON.parse(session);
    return raw.data || raw;
  } catch {
    return null;
  }
}

function canWriteTenant() {
  return typeof window.canWriteModule === 'function'
    ? window.canWriteModule('tenant')
    : window.tenantAccessLevel === 'W';
}

function getActiveBoLabel() {
  return currentSourceTable === 'tenant_pbm' ? 'PBM' : 'PBC';
}

function initUserBoAccess() {
  const userData = getuserData();
  if (userData?.bo) userBo = String(userData.bo).toLowerCase().trim();

  if (userBo === 'pbm') currentSourceTable = 'tenant_pbm';
  else if (userBo === 'pbc') currentSourceTable = 'tenant';
  else currentSourceTable = sessionStorage.getItem('tenant_activeTable') || 'tenant';
}

function initTableFilter() {
  if (typeof TableFilterManager !== 'undefined') {
    tableFilter = new TableFilterManager({
      tableName: currentSourceTable,
      supabaseClient: _supabase,
      columns: ['no', 'lokasi', 'nama_toko', 'luas', 'tipe', 'penyewa', 'komoditi', 'status', 'cp', 'validasi', 'update'],
      searchColumns: ['lokasi', 'nama_toko', 'tipe', 'penyewa', 'status', 'komoditi', 'cp'],
      numericColumns: ['no'],
      dateColumns: ['update'],
      jsonbColumns: ['validasi', 'update'],
      storageKey: 'tenant_filterSelections',
      globalSearchQuery,
      onFilterChange: () => {
        currentPage = 1;
        saveStateToSession();
        fetchTableData();
      }
    });
  }
}

function saveStateToSession() {
  sessionStorage.setItem('tenant_globalSearchQuery', tableFilter ? tableFilter.globalSearchQuery : globalSearchQuery);
  sessionStorage.setItem('tenant_sortConfig', JSON.stringify(sortConfig));
  sessionStorage.setItem('tenant_activeTable', currentSourceTable);
  if (tableFilter) tableFilter.saveToSession();
}

function syncTenantHamburgerMenu() {
  if (typeof renderHamburgerItems !== 'function') return;
  const boLabel = getActiveBoLabel();

  renderHamburgerItems({
    userBo,
    activeBoLabel: boLabel,
    canSwitchBo: userBo === 'tcbu',
    onSwitchBo: (bo) => switchTenantSource(bo === 'PBM' ? 'tenant_pbm' : 'tenant'),
    actions: [
      {
        hidden: !canWriteTenant(),
        label: `Tambah Data ${boLabel}`,
        icon: `<svg class="w-4 h-4 text-blue-600 dark:text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4"></path></svg>`,
        onClick: () => openModal('add')
      },
      {
        label: 'Export CSV',
        icon: `<svg class="w-4 h-4 text-emerald-600 dark:text-emerald-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"></path></svg>`,
        onClick: () => exportCSV()
      }
    ]
  });
}

function switchTenantSource(targetTable) {
  if (currentSourceTable === targetTable) return;

  currentSourceTable = targetTable;
  currentPage = 1;

  if (tableFilter) {
    tableFilter.tableName = currentSourceTable;
    tableFilter.filterSelections = {};
    tableFilter.dbFilterOptions = {};
  }

  saveStateToSession();
  if (typeof setHeaderBoBadge === 'function') setHeaderBoBadge(getActiveBoLabel());
  syncTenantHamburgerMenu();
  setupRealtimeSubscription();
  fetchTableData();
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

function parseJsonbFirst(val) {
  if (!val) return '-';
  if (Array.isArray(val)) return val[0] || '-';
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      if (Array.isArray(parsed)) return parsed[0] || '-';
    } catch {
      return val;
    }
  }
  return String(val);
}

function setupRealtimeSubscription() {
  if (realtimeChannel) _supabase.removeChannel(realtimeChannel);

  realtimeChannel = _supabase
    .channel(`public:${currentSourceTable}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: currentSourceTable }, () => {
      fetchTableData();
    })
    .subscribe();
}

document.addEventListener('DOMContentLoaded', () => {
  initUserBoAccess();
  initTableFilter();

  if (typeof renderHeader === 'function') {
    renderHeader({
      title: 'Tenant',
      moduleKey: 'tenant',
      showBoBadge: true,
      activeBoLabel: getActiveBoLabel(),
      showReadOnlyBadge: true,
      countLabel: 'Total Tenant',
      searchPlaceholder: 'Cari lokasi, nama toko, penyewa...',
      searchTrigger: 'enter',
      initialSearch: globalSearchQuery,
      showHamburger: true,
      onSearch: (val) => {
        globalSearchQuery = val;
        if (tableFilter) tableFilter.globalSearchQuery = globalSearchQuery;
        currentPage = 1;
        saveStateToSession();
        fetchTableData();
      }
    });
  }

  syncTenantHamburgerMenu();
  fetchTableData();
  setupRealtimeSubscription();
});

function applySupabaseFilters(query) {
  if (tableFilter) tableFilter.globalSearchQuery = globalSearchQuery;

  if (globalSearchQuery) {
    const rawTerm = globalSearchQuery.trim();
    const q = `%${rawTerm}%`;
    const searchConditions = [
      `lokasi.ilike.${q}`, `nama_toko.ilike.${q}`, `tipe.ilike.${q}`,
      `penyewa.ilike.${q}`, `status.ilike.${q}`, `komoditi.ilike.${q}`, `cp.ilike.${q}`
    ];
    if (!isNaN(rawTerm) && rawTerm !== '') searchConditions.push(`no.eq.${parseInt(rawTerm, 10)}`);
    query = query.or(searchConditions.join(','));
  }

  if (tableFilter && typeof tableFilter.applyToSupabaseQuery === 'function') {
    query = tableFilter.applyToSupabaseQuery(query, []);
  }
  return query;
}

async function fetchTableData() {
  const tbody = document.getElementById('tableBody');
  tbody.innerHTML = `<tr><td colspan="11" class="p-6 text-center text-[#5f6368] dark:text-[#9aa0a6]">Memuat data ${getActiveBoLabel()}...</td></tr>`;

  try {
    let dataQuery = _supabase.from(currentSourceTable).select('*');
    dataQuery = applySupabaseFilters(dataQuery);

    if (sortConfig.column && sortConfig.direction) {
      dataQuery = dataQuery.order(sortConfig.column, { ascending: sortConfig.direction === 'asc' });
    } else {
      dataQuery = dataQuery.order('no', { ascending: true });
    }

    const { data, error } = await dataQuery;
    if (error) throw error;

    let rows = data || [];

    if (globalSearchQuery) {
      const term = globalSearchQuery.trim().toLowerCase();
      rows = rows.filter(row => {
        const fields = [
          row.no, row.lokasi, row.nama_toko, row.luas, row.tipe,
          row.penyewa, row.status, row.komoditi, row.cp,
          parseJsonbFirst(row.validasi), parseJsonbFirst(row.update)
        ];
        return fields.some(f => String(f || '').toLowerCase().includes(term));
      });
    }

    totalRows = rows.length;
    if (typeof setHeaderCount === 'function') setHeaderCount(totalRows);

    if (totalRows === 0) {
      tbody.innerHTML = `<tr><td colspan="11" class="p-6 text-center text-[#5f6368] dark:text-[#9aa0a6]">Data tenant (${getActiveBoLabel()}) tidak ditemukan.</td></tr>`;
      fetchedData = [];
      updatePaginationUI();
      if (tableFilter) tableFilter.updateButtonStyles();
      return;
    }

    const totalPages = Math.ceil(totalRows / PAGE_SIZE);
    if (currentPage > totalPages) currentPage = totalPages;

    const fromIndex = (currentPage - 1) * PAGE_SIZE;
    const toIndex = Math.min(currentPage * PAGE_SIZE, totalRows);

    fetchedData = rows.slice(fromIndex, toIndex);
    rawDataMap.clear();
    fetchedData.forEach(row => rawDataMap.set(row.no, row));

    renderTable();
  } catch (err) {
    console.error(err);
    tbody.innerHTML = `<tr><td colspan="11" class="p-6 text-center text-red-500 font-medium">Gagal memuat data dari Supabase.<br><span class="text-xs text-[#5f6368] dark:text-[#9aa0a6] font-normal">Error: ${escapeHtml(err.message)}</span></td></tr>`;
  }
}

function renderTable() {
  const tbody = document.getElementById('tableBody');
  tbody.innerHTML = '';

  if (fetchedData.length === 0) {
    tbody.innerHTML = `<tr><td colspan="11" class="p-6 text-center text-[#5f6368] dark:text-[#9aa0a6]">Tidak ada data yang sesuai filter.</td></tr>`;
    updatePaginationUI();
    if (tableFilter) tableFilter.updateButtonStyles();
    return;
  }

  const allowEdit = canWriteTenant();

  fetchedData.forEach(row => {
    const tr = document.createElement('tr');
    tr.className = 'hover:bg-[#f8f9fa] dark:hover:bg-[#252525] border-b border-[#f1f3f4] dark:border-[#2d2d2d] text-[#202124] dark:text-[#e8eaed] transition-colors group';

    const noContent = allowEdit 
      ? `<button onclick="openModalForNo(${row.no})" title="Edit Tenant #${row.no}" class="font-mono text-xs font-semibold text-[#5f6368] dark:text-[#9aa0a6] group-hover:text-[#1a73e8] dark:group-hover:text-[#8ab4f8] transition-colors cursor-pointer select-none">${row.no}</button>`
      : `<span class="font-mono text-xs font-semibold text-[#5f6368] dark:text-[#9aa0a6]">${row.no}</span>`;

    const statusVal = String(row.status || '').toLowerCase();
    let statusBadgeClass = 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300';
    if (statusVal.includes('tersewa') || statusVal.includes('active') || statusVal.includes('isi') || statusVal.includes('sewa')) {
      statusBadgeClass = 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-400 border border-emerald-500/20';
    } else if (statusVal.includes('vacant') || statusVal.includes('kosong')) {
      statusBadgeClass = 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-400 border border-amber-500/20';
    }

    const currentValidasi = parseJsonbFirst(row.validasi);
    const currentUpdate = parseJsonbFirst(row.update);

    tr.innerHTML = `
      <td class="p-2.5 text-center">${noContent}</td>
      <td class="p-2.5 font-medium text-[#202124] dark:text-[#f1f3f4] break-words">${escapeHtml(row.lokasi || '-')}</td>
      <td class="p-2.5 font-semibold text-[#202124] dark:text-[#f1f3f4] break-words">${escapeHtml(row.nama_toko || '-')}</td>
      <td class="p-2.5 text-center text-[#5f6368] dark:text-[#9aa0a6] truncate">${escapeHtml(row.luas || '-')}</td>
      <td class="p-2.5 text-[#5f6368] dark:text-[#9aa0a6] truncate">${escapeHtml(row.tipe || '-')}</td>
      <td class="p-2.5 font-medium text-[#202124] dark:text-[#f1f3f4] break-words">${escapeHtml(row.penyewa || '-')}</td>
      <td class="p-2.5 text-[#5f6368] dark:text-[#9aa0a6] truncate">${escapeHtml(row.komoditi || '-')}</td>
      <td class="p-2.5 text-center">
        <span class="inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold ${statusBadgeClass}">
          ${escapeHtml(row.status || '-')}
        </span>
      </td>
      <td class="p-2.5 text-[#5f6368] dark:text-[#9aa0a6] truncate" title="${escapeHtml(row.cp || '')}">${escapeHtml(row.cp || '-')}</td>
      <td class="p-2.5 text-center">
        <button onclick="showHistoryModal(${row.no})" title="Lihat riwayat validasi #${row.no}" class="font-mono text-xs font-semibold text-[#5f6368] dark:text-[#9aa0a6] hover:text-[#1a73e8] dark:hover:text-[#8ab4f8] transition-colors cursor-pointer select-none">
          ${escapeHtml(currentValidasi)}
        </button>
      </td>
      <td class="p-2.5 text-center text-[#5f6368] dark:text-[#9aa0a6] font-mono text-[11px] truncate">${escapeHtml(currentUpdate)}</td>
    `;
    tbody.appendChild(tr);
  });

  updatePaginationUI();
  if (tableFilter) tableFilter.updateButtonStyles();
}

function showHistoryModal(no) {
  const data = rawDataMap.get(no);
  if (!data) return;

  const historyList = document.getElementById('historyListContent');
  let validasiArr = Array.isArray(data.validasi) ? data.validasi : (data.validasi ? [data.validasi] : []);
  let updateArr = Array.isArray(data.update) ? data.update : (data.update ? [data.update] : []);

  if (typeof data.validasi === 'string') {
    try { validasiArr = JSON.parse(data.validasi); } catch { validasiArr = [data.validasi]; }
  }
  if (typeof data.update === 'string') {
    try { updateArr = JSON.parse(data.update); } catch { updateArr = [data.update]; }
  }

  if (!Array.isArray(validasiArr)) validasiArr = [validasiArr];
  if (!Array.isArray(updateArr)) updateArr = [updateArr];

  if (validasiArr.length === 0 || (validasiArr.length === 1 && !validasiArr[0])) {
    historyList.innerHTML = `<div class="text-[#5f6368] dark:text-[#9aa0a6] text-center italic py-2">Belum ada riwayat validasi</div>`;
  } else {
    const maxLength = Math.max(validasiArr.length, updateArr.length);
    let itemsHtml = '';
    for (let i = 0; i < maxLength; i++) {
      itemsHtml += `
        <div class="flex items-center justify-between py-1.5 border-b border-[#f1f3f4] dark:border-[#2d2d2d] last:border-0">
          <span class="font-bold text-[#1a73e8] dark:text-[#8ab4f8]">${escapeHtml(updateArr[i] || '-')}</span>
          <span class="font-medium text-[#202124] dark:text-[#e8eaed]">${escapeHtml(validasiArr[i] || '-')}</span>
        </div>`;
    }
    historyList.innerHTML = itemsHtml;
  }

  document.getElementById('historyModal').classList.remove('hidden');
}

function closeHistoryModal() {
  document.getElementById('historyModal').classList.add('hidden');
}

function toggleFilterMenu(columnKey, event) {
  if (tableFilter) tableFilter.toggleMenu(columnKey, event, fetchedData);
}

function applySort(direction) {
  if (tableFilter) {
    sortConfig = { column: tableFilter.activeFilterColumn, direction };
    tableFilter.closePopover();
    currentPage = 1;
    saveStateToSession();
    fetchTableData();
  }
}

function updatePaginationUI() {
  const totalPages = Math.ceil(totalRows / PAGE_SIZE) || 1;
  const startRow = totalRows === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const endRow = Math.min(currentPage * PAGE_SIZE, totalRows);

  document.getElementById('pageInfo').innerText = `Menampilkan ${startRow}-${endRow} dari ${totalRows} data`;
  document.getElementById('totalPagesText').innerText = `/ ${totalPages}`;
  document.getElementById('jumpPageInput').value = currentPage;

  const isFirstPage = currentPage <= 1;
  const isLastPage = currentPage >= totalPages;

  document.getElementById('btnHome').disabled = isFirstPage;
  document.getElementById('btnPrev').disabled = isFirstPage;
  document.getElementById('btnNext').disabled = isLastPage;
  document.getElementById('btnEnd').disabled = isLastPage;
}

function goToHome() { if (currentPage !== 1) { currentPage = 1; fetchTableData(); } }
function goToEnd() { const tp = Math.ceil(totalRows / PAGE_SIZE) || 1; if (currentPage !== tp) { currentPage = tp; fetchTableData(); } }
function changePage(delta) {
  const tp = Math.ceil(totalRows / PAGE_SIZE) || 1;
  const next = currentPage + delta;
  if (next >= 1 && next <= tp) { currentPage = next; fetchTableData(); }
}
function jumpToPage() {
  const tp = Math.ceil(totalRows / PAGE_SIZE) || 1;
  let val = parseInt(document.getElementById('jumpPageInput').value, 10);
  if (isNaN(val) || val < 1) val = 1;
  if (val > tp) val = tp;
  currentPage = val;
  fetchTableData();
}

function openModal(mode, data = null) {
  if (!canWriteTenant()) {
    alert("Akses Terbatas: Anda hanya memiliki hak akses membaca (Read Only).");
    return;
  }

  const modal = document.getElementById('modal');
  const form = document.getElementById('tenantForm');
  const title = document.getElementById('modalTitle');
  const btnDelete = document.getElementById('btnDeleteInModal');

  form.reset();
  document.getElementById('editNo').value = '';
  const tagTabel = `(${getActiveBoLabel()})`;

  if (mode === 'add') {
    title.innerText = `Tambah Tenant Baru ${tagTabel}`;
    btnDelete.classList.add('hidden');
  } else if (mode === 'edit' && data) {
    title.innerText = `Edit Tenant ${tagTabel} #${data.no}`;
    btnDelete.classList.remove('hidden');

    document.getElementById('editNo').value = data.no;
    document.getElementById('inputLokasi').value = data.lokasi || '';
    document.getElementById('inputLantai').value = data.lantai || '';
    document.getElementById('inputNamaToko').value = data.nama_toko || '';
    document.getElementById('inputLuas').value = data.luas || '';
    document.getElementById('inputTipe').value = data.tipe || '';
    document.getElementById('inputPenyewa').value = data.penyewa || '';
    document.getElementById('inputStatus').value = data.status || '';
    document.getElementById('inputKomoditi').value = data.komoditi || '';
    document.getElementById('inputCp').value = data.cp || '';
    document.getElementById('inputValidasi').value = parseJsonbFirst(data.validasi);
  }

  modal.classList.remove('hidden');
}

function openModalForNo(no) {
  if (!canWriteTenant()) return;
  const data = rawDataMap.get(no);
  if (data) openModal('edit', data);
}

function closeModal() {
  document.getElementById('modal').classList.add('hidden');
}

async function saveData(e) {
  e.preventDefault();
  if (!canWriteTenant()) {
    alert("Akses Ditolak: Anda tidak memiliki izin untuk menyimpan data.");
    return;
  }

  const editNo = document.getElementById('editNo').value;
  const currentDate = new Date().toISOString().split('T')[0];
  const newValidasiInput = document.getElementById('inputValidasi').value.trim();

  let validasiArray = [];
  let updateArray = [];

  try {
    if (editNo) {
      const existingData = rawDataMap.get(parseInt(editNo, 10)) || {};
      validasiArray = Array.isArray(existingData.validasi) ? [...existingData.validasi] : (existingData.validasi ? [existingData.validasi] : []);
      updateArray = Array.isArray(existingData.update) ? [...existingData.update] : (existingData.update ? [existingData.update] : []);

      if (typeof existingData.validasi === 'string') {
        try { validasiArray = JSON.parse(existingData.validasi); } catch { validasiArray = [existingData.validasi]; }
      }
      if (typeof existingData.update === 'string') {
        try { updateArray = JSON.parse(existingData.update); } catch { updateArray = [existingData.update]; }
      }

      if (!Array.isArray(validasiArray)) validasiArray = [validasiArray];
      if (!Array.isArray(updateArray)) updateArray = [updateArray];

      if (newValidasiInput && newValidasiInput !== (validasiArray[0] || '')) {
        validasiArray.unshift(newValidasiInput);
        updateArray.unshift(currentDate);
      }

      const payload = {
        lokasi: document.getElementById('inputLokasi').value.trim() || null,
        lantai: document.getElementById('inputLantai').value.trim() || null,
        nama_toko: document.getElementById('inputNamaToko').value.trim() || null,
        luas: document.getElementById('inputLuas').value.trim() || null,
        tipe: document.getElementById('inputTipe').value.trim() || null,
        penyewa: document.getElementById('inputPenyewa').value.trim() || null,
        status: document.getElementById('inputStatus').value.trim() || null,
        komoditi: document.getElementById('inputKomoditi').value.trim() || null,
        cp: document.getElementById('inputCp').value.trim() || null,
        validasi: validasiArray,
        update: updateArray
      };

      const { error } = await _supabase.from(currentSourceTable).update(payload).eq('no', editNo);
      if (error) throw error;
    } else {
      if (newValidasiInput) {
        validasiArray = [newValidasiInput];
        updateArray = [currentDate];
      }

      const { data: maxNoData, error: maxNoError } = await _supabase
        .from(currentSourceTable).select('no').order('no', { ascending: false }).limit(1);
      if (maxNoError) throw maxNoError;

      const nextNo = (maxNoData?.[0]?.no ? parseInt(maxNoData[0].no, 10) : 0) + 1;

      const payload = {
        no: nextNo,
        lokasi: document.getElementById('inputLokasi').value.trim() || null,
        lantai: document.getElementById('inputLantai').value.trim() || null,
        nama_toko: document.getElementById('inputNamaToko').value.trim() || null,
        luas: document.getElementById('inputLuas').value.trim() || null,
        tipe: document.getElementById('inputTipe').value.trim() || null,
        penyewa: document.getElementById('inputPenyewa').value.trim() || null,
        status: document.getElementById('inputStatus').value.trim() || null,
        komoditi: document.getElementById('inputKomoditi').value.trim() || null,
        cp: document.getElementById('inputCp').value.trim() || null,
        validasi: validasiArray,
        update: updateArray
      };

      const { error } = await _supabase.from(currentSourceTable).insert([payload]);
      if (error) throw error;
    }

    closeModal();
    if (tableFilter) tableFilter.dbFilterOptions = {};
    await fetchTableData();
  } catch (err) {
    alert('Gagal menyimpan data tenant: ' + err.message);
  }
}

async function deleteDataInModal() {
  if (!canWriteTenant()) {
    alert("Akses Ditolak: Anda tidak memiliki izin untuk menghapus data.");
    return;
  }

  const no = document.getElementById('editNo').value;
  if (!no || !confirm(`Apakah Anda yakin ingin menghapus data tenant #${no}?`)) return;

  try {
    const { error } = await _supabase.from(currentSourceTable).delete().eq('no', no);
    if (error) throw error;

    closeModal();
    if (tableFilter) tableFilter.dbFilterOptions = {};
    await fetchTableData();
  } catch (err) {
    alert('Gagal menghapus data tenant: ' + err.message);
  }
}

async function exportCSV() {
  try {
    let query = _supabase.from(currentSourceTable).select('*').order('no', { ascending: true });
    query = applySupabaseFilters(query);

    const { data, error } = await query;
    if (error) throw error;

    if (!data || data.length === 0) {
      alert('Tidak ada data untuk diexport.');
      return;
    }

    const headers = ['no', 'lokasi', 'lantai', 'nama_toko', 'luas', 'tipe', 'penyewa', 'status', 'komoditi', 'cp', 'validasi', 'update'];
    const csvRows = [headers.join(',')];

    data.forEach(row => {
      const values = headers.map(header => {
        const rawVal = row[header];
        const val = (header === 'validasi' || header === 'update') ? parseJsonbFirst(rawVal) : rawVal;
        return `"${String(val ?? '').replace(/"/g, '""')}"`;
      });
      csvRows.push(values.join(','));
    });

    const link = document.createElement('a');
    link.setAttribute('href', encodeURI('data:text/csv;charset=utf-8,' + csvRows.join('\n')));
    link.setAttribute('download', `${currentSourceTable}_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } catch (err) {
    alert('Gagal mengunduh CSV: ' + err.message);
  }
}
