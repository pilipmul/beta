/**
 * TableFilterManager
 * Reusable class for cascading column filters with auto-injected popover UI,
 * auto-injected CSS & filter icons, Sort A-Z / Z-A controls,
 * Excel-style date tree filtering (and month-only tree),
 * automatic sessionStorage persistence, PostgREST query escaping,
 * and adaptive light/dark theme support.
 */
class TableFilterManager {
  /** @type {TableFilterManager | null} */
  static #activeInstance = null;

  static #ID_MONTHS = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
  ];

  static #EN_MONTHS = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];

  static #SHORT_MONTHS_MAP = {
    jan: 0, feb: 1, mar: 2, apr: 3, may: 4, mei: 4, jun: 5,
    jul: 6, aug: 7, agu: 7, sep: 8, oct: 9, okt: 9, nov: 10, dec: 11, des: 11
  };

  #abortController = new AbortController();
  #debounceTimer = null;

  constructor(options) {
    if (!options?.tableName || !options?.supabaseClient) {
      throw new Error('TableFilterManager membutuhkan `tableName` dan `supabaseClient`.');
    }

    this.tableName = options.tableName;
    this.supabaseClient = options.supabaseClient;
    this.allColumns = options.columns ?? [];
    this.dateColumns = new Set([
      ...(options.dateColumns ?? ['date', 'created_at', 'updated_at']),
      'lastIn',
      'lastOut'
    ]);
    this.monthColumns = new Set(options.monthColumns ?? []);
    this.numericColumns = new Set(options.numericColumns ?? ['no', 'in', 'out', 'balance']);
    this.jsonbColumns = new Set(options.jsonbColumns ?? ['validasi', 'update']);
    this.localOnlyColumns = new Set(options.localOnlyColumns ?? []);
    this.clientSideOnly = Boolean(options.clientSideOnly);
    this.splitColumns = options.splitColumns ?? {};
    this.searchColumns = options.searchColumns ?? [];
    this.baseQueryModifier = options.baseQueryModifier ?? null;
    this.onFilterChange = options.onFilterChange ?? null;
    this.onAfterApply = options.onAfterApply ?? null;
    this.onSort = options.onSort ?? null;
    this.showSort = options.showSort !== false;

    this.storageKey = options.storageKey ?? null;
    this.defaultFilters = options.defaultFilters ?? {};
    this.buttonPrefix = options.buttonPrefix ?? 'btn-filter-';

    this.popoverId = options.popoverId ?? 'filterPopover';
    this.containerId = options.containerId ?? 'filterItemsList';
    this.searchInputId = options.searchInputId ?? 'filterSearchInput';
    this.selectAllId = options.selectAllId ?? 'selectAllCheckbox';

    this.globalSearchQuery = options.globalSearchQuery ?? '';
    this.filterSelections = {};
    this.activeFilterColumn = null;
    this.lastTriggerEl = null;
    this.draftFilterSelections = new Set();
    this.dbFilterOptions = {};

    this.#ensureStyles();
    this.#ensurePopoverElement();

    this.popoverEl = document.getElementById(this.popoverId);
    this.containerEl = document.getElementById(this.containerId);
    this.searchInputEl = document.getElementById(this.searchInputId);
    this.selectAllCbEl = document.getElementById(this.selectAllId);
    this.applyBtnEl = document.getElementById(options.applyBtnId ?? 'btnFilterApply');
    this.clearBtnEl = document.getElementById(options.clearBtnId ?? 'btnFilterClear');
    this.closeBtnEl = document.getElementById(options.closeBtnId ?? 'btnFilterClose');
    this.sortAscBtnEl = document.getElementById(options.sortAscBtnId ?? 'btnFilterSortAsc');
    this.sortDescBtnEl = document.getElementById(options.sortDescBtnId ?? 'btnFilterSortDesc');

    this.loadFromSession();
    this.#setupAccessibility();
    this.#bindEvents();
    this.updateButtonStyles();

    if (options.autoBindGlobals !== false) {
      this.bindGlobalHelpers();
    }
  }

  #ensureStyles() {
    if (document.getElementById('table-filter-styles')) return;
    const style = document.createElement('style');
    style.id = 'table-filter-styles';
    style.textContent = `
      th[data-tf-col] { position: relative; padding-right: 32px !important; }
      .filter-icon-btn {
        position: absolute; right: 8px; top: 50%;
        transform: translateY(-50%);
        width: 20px; height: 20px;
        display: flex; align-items: center; justify-content: center;
        border-radius: 4px; cursor: pointer; transition: all 0.15s;
        color: #9aa0a6;
      }
      .filter-icon-btn:hover { background-color: rgba(60, 64, 67, 0.4); color: #8ab4f8; }
      .filter-active .filter-icon-btn { color: #1a73e8 !important; }
      .dark .filter-active .filter-icon-btn { color: #8ab4f8 !important; }
    `;
    document.head.appendChild(style);
  }

  #extractIsoDate(val) {
    if (!val || val === '-') return null;
    const match = String(val).match(/\d{4}-\d{2}-\d{2}/);
    return match ? match[0] : null;
  }

  #parseDateValue(val) {
    if (!val || val === '-') return null;
    const str = String(val).trim();

    // Ekstrak tanggal YYYY-MM-DD jika berada di dalam teks seperti "12 (2026-12-21)"
    const isoMatch = this.#extractIsoDate(str);
    if (isoMatch) {
      const [y, m, d] = isoMatch.split('-').map(Number);
      return new Date(y, m - 1, d);
    }

    // Format: "Dec-26", "Nov-26", "Des 2026", "Jan/26"
    const mmmYy = str.match(/^([A-Za-z]{3,})[\s\-/](\d{2}|\d{4})$/);
    if (mmmYy) {
      const mKey = mmmYy[1].slice(0, 3).toLowerCase();
      const monthIdx = TableFilterManager.#SHORT_MONTHS_MAP[mKey];
      if (monthIdx !== undefined) {
        const yNum = parseInt(mmmYy[2], 10);
        const year = mmmYy[2].length === 2 ? 2000 + yNum : yNum;
        return new Date(year, monthIdx, 1);
      }
    }

    // Format: "2026-12" atau format tanggal standar lainnya
    const d = new Date(str);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  #ensurePopoverElement() {
    if (document.getElementById(this.popoverId)) return;

    const sortSectionHtml = this.showSort
      ? `
        <div class="grid grid-cols-2 gap-1.5 mb-1.5 pb-1.5 border-b border-[#dadce0] dark:border-[#3c4043]">
          <button
            type="button"
            id="btnFilterSortAsc"
            class="flex items-center justify-center gap-1 px-2 py-1 bg-[#f1f3f4] dark:bg-[#2d2d2d] hover:bg-[#e8f0fe] dark:hover:bg-[#2c384e] text-[#202124] dark:text-[#e8eaed] rounded transition-colors font-medium text-[11px] cursor-pointer"
          >
            <span>↑</span> A-Z
          </button>
          <button
            type="button"
            id="btnFilterSortDesc"
            class="flex items-center justify-center gap-1 px-2 py-1 bg-[#f1f3f4] dark:bg-[#2d2d2d] hover:bg-[#e8f0fe] dark:hover:bg-[#2c384e] text-[#202124] dark:text-[#e8eaed] rounded transition-colors font-medium text-[11px] cursor-pointer"
          >
            <span>↓</span> Z-A
          </button>
        </div>
      `
      : '';

    const wrapper = document.createElement('div');
    wrapper.innerHTML = `
      <div id="${this.popoverId}" class="hidden absolute z-[10005] w-56 bg-white dark:bg-[#202124] border border-[#dadce0] dark:border-[#3c4043] rounded-lg shadow-xl p-2 text-[#202124] dark:text-[#e8eaed] select-none">
        ${sortSectionHtml}
        <div class="mb-1.5">
          <input
            type="text"
            id="${this.searchInputId}"
            placeholder="Cari opsi..."
            autocomplete="off"
            class="w-full px-2 py-1 text-[11px] bg-[#f1f3f4] dark:bg-[#2d2d2d] border border-transparent focus:border-[#1a73e8] dark:focus:border-[#8ab4f8] focus:bg-white dark:focus:bg-[#202124] rounded outline-none text-[#202124] dark:text-[#e8eaed] placeholder-[#5f6368] dark:placeholder-[#9aa0a6]"
          />
        </div>
        <label class="flex items-center gap-2 text-[11px] font-medium text-[#202124] dark:text-[#e8eaed] hover:bg-[#e8eaed] dark:hover:bg-[#2d2d2d] p-1 rounded cursor-pointer border-b border-[#dadce0] dark:border-[#3c4043] mb-1">
          <input type="checkbox" id="${this.selectAllId}" class="filter-cb" />
          <span>(Select All)</span>
        </label>
        <div id="${this.containerId}" class="max-h-48 overflow-y-auto space-y-0.5 pr-0.5"></div>
        <div class="flex items-center justify-between pt-1.5 mt-1.5 border-t border-[#dadce0] dark:border-[#3c4043] text-[11px]">
          <button
            type="button"
            id="btnFilterClear"
            class="px-2 py-0.5 text-[#d93025] dark:text-[#f28b82] hover:bg-[#fce8e6] dark:hover:bg-[#3c2726] rounded font-medium transition-colors cursor-pointer"
          >
            Reset
          </button>
          <div class="flex items-center gap-1">
            <button
              type="button"
              id="btnFilterClose"
              class="px-2 py-0.5 text-[#5f6368] dark:text-[#bdc1c6] hover:bg-[#f1f3f4] dark:hover:bg-[#2d2d2d] rounded transition-colors cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              id="btnFilterApply"
              class="px-2.5 py-0.5 bg-[#1a73e8] dark:bg-[#8ab4f8] text-white dark:text-[#202124] hover:opacity-90 rounded font-medium transition-opacity cursor-pointer"
            >
              OK
            </button>
          </div>
        </div>
      </div>
    `.trim();

    if (wrapper.firstElementChild) {
      document.body.appendChild(wrapper.firstElementChild);
    }
  }

  #setupAccessibility() {
    if (this.popoverEl) {
      this.popoverEl.setAttribute('role', 'dialog');
      this.popoverEl.setAttribute('aria-modal', 'false');
    }

    for (const col of this.allColumns) {
      const btn = document.getElementById(`${this.buttonPrefix}${col}`)
        ?? document.querySelector(`.filter-icon-btn[data-col="${col}"]`);
      if (btn) {
        btn.setAttribute('aria-haspopup', 'dialog');
        btn.setAttribute('aria-expanded', 'false');
      }
    }
  }

  #bindEvents() {
    const { signal } = this.#abortController;

    this.sortAscBtnEl?.addEventListener(
      'click',
      () => this.#triggerSort('asc'),
      { signal }
    );

    this.sortDescBtnEl?.addEventListener(
      'click',
      () => this.#triggerSort('desc'),
      { signal }
    );

    if (this.searchInputEl) {
      this.searchInputEl.setAttribute('autocomplete', 'off');
      this.searchInputEl.addEventListener(
        'input',
        () => {
          clearTimeout(this.#debounceTimer);
          this.#debounceTimer = setTimeout(() => {
            this.renderCheckboxes();
          }, 120);
        },
        { signal }
      );
    }

    this.selectAllCbEl?.addEventListener(
      'change',
      (e) => this.toggleSelectAll(e.target.checked),
      { signal }
    );

    this.applyBtnEl?.addEventListener(
      'click',
      () => {
        this.applyFilter();
        this.onAfterApply?.();
      },
      { signal }
    );

    this.clearBtnEl?.addEventListener(
      'click',
      () => this.clearColumn(),
      { signal }
    );

    this.closeBtnEl?.addEventListener(
      'click',
      () => this.closePopover(),
      { signal }
    );

    document.addEventListener(
      'click',
      (e) => {
        if (TableFilterManager.#activeInstance !== this || !this.popoverEl) return;
        if (
          !this.popoverEl.classList.contains('hidden') &&
          !this.popoverEl.contains(e.target) &&
          !e.target.closest(`button[id^="${this.buttonPrefix}"]`) &&
          !e.target.closest('.filter-icon-btn')
        ) {
          this.closePopover();
        }
      },
      { signal }
    );

    document.addEventListener(
      'keydown',
      (e) => {
        if (
          e.key === 'Escape' &&
          TableFilterManager.#activeInstance === this &&
          this.popoverEl &&
          !this.popoverEl.classList.contains('hidden')
        ) {
          e.preventDefault();
          this.closePopover(true);
        }
      },
      { signal }
    );

    window.addEventListener(
      'scroll',
      (e) => {
        if (
          TableFilterManager.#activeInstance === this &&
          this.popoverEl &&
          !this.popoverEl.classList.contains('hidden') &&
          !this.popoverEl.contains(e.target)
        ) {
          this.closePopover();
        }
      },
      { signal, capture: true }
    );
  }

  #triggerSort(direction) {
    const col = this.activeFilterColumn;
    if (!col) return;

    if (typeof this.onSort === 'function') {
      this.closePopover();
      this.onSort(direction, col);
      return;
    }

    if (typeof window.applySort === 'function') {
      window.applySort(direction, col);
      return;
    }

    this.closePopover();
  }

  bindGlobalHelpers() {
    TableFilterManager.#activeInstance = this;
    window.closeFilterPopover = () => this.closePopover();
    window.renderFilterCheckboxes = () => this.renderCheckboxes();
    window.toggleSelectAllFilters = (checked) => this.toggleSelectAll(checked);
    window.clearFilterColumn = () => this.clearColumn();
    window.applyFilter = () => {
      this.applyFilter();
      this.onAfterApply?.();
    };
  }

  destroy() {
    clearTimeout(this.#debounceTimer);
    this.#abortController.abort();
    if (TableFilterManager.#activeInstance === this) {
      TableFilterManager.#activeInstance = null;
    }
  }

  loadFromSession() {
    if (!this.storageKey) {
      this.#applyDefaultFilters();
      return;
    }

    try {
      const raw = sessionStorage.getItem(this.storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) {
          this.filterSelections = {};
          for (const [key, vals] of Object.entries(parsed)) {
            if (Array.isArray(vals) && vals.length > 0) {
              this.filterSelections[key] = new Set(vals);
            }
          }
          return;
        }
      }
    } catch {
      sessionStorage.removeItem(this.storageKey);
    }

    this.#applyDefaultFilters();
  }

  #applyDefaultFilters() {
    this.filterSelections = {};
    for (const [key, vals] of Object.entries(this.defaultFilters)) {
      if (Array.isArray(vals) && vals.length > 0) {
        this.filterSelections[key] = new Set(vals);
      }
    }
  }

  saveToSession() {
    if (!this.storageKey) return;
    const serializable = {};
    for (const [key, set] of Object.entries(this.filterSelections)) {
      if (set?.size > 0) {
        serializable[key] = Array.from(set);
      }
    }
    sessionStorage.setItem(this.storageKey, JSON.stringify(serializable));
  }

  getActiveFilters() {
    const result = {};
    for (const [key, set] of Object.entries(this.filterSelections)) {
      if (set?.size > 0) result[key] = Array.from(set);
    }
    return result;
  }

  updateButtonStyles() {
    // Dukungan tombol ikon terpusat (.filter-icon-btn[data-col])
    document.querySelectorAll('.filter-icon-btn').forEach((btn) => {
      const colKey = btn.getAttribute('data-col');
      const th = btn.closest('th');
      if (!th) return;

      const isActive = Boolean(colKey && this.filterSelections[colKey]?.size > 0);
      btn.setAttribute('aria-pressed', String(isActive));
      th.classList.toggle('filter-active', isActive);

      if (isActive) {
        btn.innerHTML = `<svg class="w-2.5 h-2.5" aria-hidden="true" viewBox="0 0 10 6"><polygon points="1,1 9,1 5,5" fill="currentColor" stroke="none"/></svg>`;
      } else {
        btn.innerHTML = `<svg class="w-2.5 h-2.5" aria-hidden="true" viewBox="0 0 10 6"><polygon points="1,1 9,1 5,5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>`;
      }
    });

    // Dukungan tombol lama (id="btn-filter-<col>")
    for (const col of this.allColumns) {
      const btn = document.getElementById(`${this.buttonPrefix}${col}`);
      if (!btn) continue;

      const isActive = (this.filterSelections[col]?.size ?? 0) > 0;
      btn.setAttribute('aria-pressed', String(isActive));

      if (isActive) {
        btn.className = 'p-0.5 text-[#1a73e8] dark:text-[#8ab4f8] transition-transform duration-150 scale-120 inline-block';
        btn.innerHTML = `<svg class="w-2.5 h-2.5" aria-hidden="true" viewBox="0 0 10 6"><polygon points="1,1 9,1 5,5" fill="currentColor" stroke="none"/></svg>`;
      } else {
        btn.className = 'p-0.5 text-[#5f6368] dark:text-[#bdc1c6] transition-transform duration-150 scale-100 inline-block';
        btn.innerHTML = `<svg class="w-2.5 h-2.5" aria-hidden="true" viewBox="0 0 10 6"><polygon points="1,1 9,1 5,5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>`;
      }
    }
  }

  #escapePostgrestValue(val) {
    return `"${String(val).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  }

  #escapePostgrestLike(val) {
    const escaped = String(val)
      .replace(/\\/g, '\\\\')
      .replace(/%/g, '\\%')
      .replace(/_/g, '\\_')
      .replace(/"/g, '\\"');
    return `"%${escaped}%"`;
  }

  #getRowRawValue(row, colKey) {
    if (!row || typeof row !== 'object') return undefined;
    if (row[colKey] !== undefined) return row[colKey];
    const lowerKey = colKey.toLowerCase();
    if (row[lowerKey] !== undefined) return row[lowerKey];
    const matchedKey = Object.keys(row).find((k) => k.toLowerCase() === lowerKey);
    return matchedKey ? row[matchedKey] : undefined;
  }

  #extractValue(rawVal, colKey) {
    if (rawVal === null || rawVal === undefined || rawVal === '') return '-';

    if (this.jsonbColumns.has(colKey)) {
      if (Array.isArray(rawVal)) {
        return rawVal[0] != null && rawVal[0] !== '' ? String(rawVal[0]) : '-';
      }
      if (typeof rawVal === 'string') {
        try {
          const parsed = JSON.parse(rawVal);
          if (Array.isArray(parsed)) {
            return parsed[0] != null && parsed[0] !== '' ? String(parsed[0]) : '-';
          }
        } catch {
          return rawVal;
        }
      }
    }

    return String(rawVal);
  }

  #extractValuesArray(rawVal, colKey) {
    const val = this.#extractValue(rawVal, colKey);
    if (val === '-') return ['-'];

    const delimiter = this.splitColumns[colKey];
    if (delimiter) {
      const parts = val.split(delimiter).map((s) => s.trim()).filter(Boolean);
      return parts.length > 0 ? parts : ['-'];
    }

    return [val];
  }

  #filterFallbackRows(rows, excludeColumnKey) {
    let result = rows;

    const trimmedSearch = this.globalSearchQuery.trim().toLowerCase();
    if (trimmedSearch && this.searchColumns.length > 0) {
      result = result.filter((row) =>
        this.searchColumns.some((col) => {
          const val = this.#extractValue(this.#getRowRawValue(row, col), col);
          return val !== '-' && val.toLowerCase().includes(trimmedSearch);
        })
      );
    }

    for (const [colKey, selectedSet] of Object.entries(this.filterSelections)) {
      if (colKey === excludeColumnKey || !selectedSet || selectedSet.size === 0) continue;

      result = result.filter((row) => {
        const raw = this.#getRowRawValue(row, colKey);
        const rowVals = this.#extractValuesArray(raw, colKey);
        return rowVals.some((v) => selectedSet.has(v));
      });
    }

    return result;
  }

  #applySingleFilter(query, colKey, selectedSet) {
    if (!selectedSet || selectedSet.size === 0) return query;

    const selectedArray = Array.from(selectedSet);
    const hasBlank = selectedArray.includes('-');
    const nonBlankValues = selectedArray.filter((v) => v !== '-');
    const isNumeric = this.numericColumns.has(colKey);
    const isJsonb = this.jsonbColumns.has(colKey);
    const delimiter = this.splitColumns[colKey];

    if (delimiter) {
      const conditions = [];
      if (hasBlank) {
        conditions.push(`${colKey}.is.null`, `${colKey}.eq.""`);
      }
      for (const v of nonBlankValues) {
        conditions.push(`${colKey}.ilike.${this.#escapePostgrestLike(v)}`);
      }
      return conditions.length > 0 ? query.or(conditions.join(',')) : query;
    }

    if (isJsonb) {
      const targetCol = `${colKey}->>0`;
      const conditions = [];

      if (hasBlank) {
        conditions.push(`${colKey}.is.null`, `${targetCol}.is.null`, `${targetCol}.eq.""`);
      }
      for (const v of nonBlankValues) {
        conditions.push(`${targetCol}.eq.${this.#escapePostgrestValue(v)}`);
      }
      return conditions.length > 0 ? query.or(conditions.join(',')) : query;
    }

    if (hasBlank && nonBlankValues.length === 0) {
      return isNumeric ? query.is(colKey, null) : query.or(`${colKey}.is.null,${colKey}.eq.""`);
    }

    if (hasBlank && nonBlankValues.length > 0) {
      const formattedIn = nonBlankValues
        .map((v) => (isNumeric ? Number(v) : this.#escapePostgrestValue(v)))
        .join(',');

      return isNumeric
        ? query.or(`${colKey}.in.(${formattedIn}),${colKey}.is.null`)
        : query.or(`${colKey}.in.(${formattedIn}),${colKey}.is.null,${colKey}.eq.""`);
    }

    if (!hasBlank && nonBlankValues.length > 0) {
      return query.in(colKey, isNumeric ? nonBlankValues.map(Number) : nonBlankValues);
    }

    return query;
  }

  applyToSupabaseQuery(query, searchColumnsOverride = null) {
    const colsToSearch = searchColumnsOverride ?? this.searchColumns;
    const trimmedSearch = this.globalSearchQuery.trim();

    if (trimmedSearch && colsToSearch.length > 0) {
      const safePattern = this.#escapePostgrestLike(trimmedSearch);
      const orConditions = colsToSearch.map((col) => `${col}.ilike.${safePattern}`).join(',');
      query = query.or(orConditions);
    }

    for (const [colKey, selectedSet] of Object.entries(this.filterSelections)) {
      query = this.#applySingleFilter(query, colKey, selectedSet);
    }
    return query;
  }

  async toggleMenu(columnKey, event, fallbackData = []) {
    event?.stopPropagation();

    if (TableFilterManager.#activeInstance && TableFilterManager.#activeInstance !== this) {
      TableFilterManager.#activeInstance.closePopover();
    }
    TableFilterManager.#activeInstance = this;

    if (this.activeFilterColumn === columnKey && this.popoverEl && !this.popoverEl.classList.contains('hidden')) {
      this.closePopover();
      return;
    }

    this.activeFilterColumn = columnKey;
    this.lastTriggerEl = event?.currentTarget ?? null;
    this.lastTriggerEl?.setAttribute('aria-expanded', 'true');

    if (this.popoverEl && this.lastTriggerEl) {
      const rect = this.lastTriggerEl.getBoundingClientRect();
      const leftPos = Math.max(10, Math.min(rect.left + window.scrollX - 100, window.innerWidth - 234));
      this.popoverEl.style.top = `${rect.bottom + window.scrollY + 4}px`;
      this.popoverEl.style.left = `${leftPos}px`;
    }

    if (this.searchInputEl) this.searchInputEl.value = '';
    this.popoverEl?.classList.remove('hidden');
    this.searchInputEl?.focus();

    const isNumeric = this.numericColumns.has(columnKey);
    const sortFn = (a, b) => {
      if (a === '-') return 1;
      if (b === '-') return -1;
      if (isNumeric) {
        const numA = Number(a);
        const numB = Number(b);
        if (!Number.isNaN(numA) && !Number.isNaN(numB)) return numA - numB;
      }
      return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
    };

    const hasActiveData = Array.isArray(fallbackData) && fallbackData.length > 0;
    const activeSelections = this.filterSelections[columnKey] ? Array.from(this.filterSelections[columnKey]) : [];
    const isColumnFiltered = activeSelections.length > 0;

    const useLocal =
      this.clientSideOnly ||
      this.localOnlyColumns.has(columnKey) ||
      (!isColumnFiltered && hasActiveData && fallbackData.length < 200);

    if (useLocal) {
      const scopedRows = hasActiveData ? this.#filterFallbackRows(fallbackData, columnKey) : [];
      const localVals = scopedRows.flatMap((r) =>
        this.#extractValuesArray(this.#getRowRawValue(r, columnKey), columnKey)
      );
      this.dbFilterOptions[columnKey] = Array.from(new Set([...localVals, ...activeSelections])).sort(sortFn);
      this.#updateDrafts();
      return;
    }

    if (this.containerEl) {
      this.containerEl.innerHTML = `<div class="p-2 text-center text-[11px] text-[#5f6368] dark:text-[#9aa0a6]">Memuat opsi...</div>`;
    }

    try {
      const fetchedValues = await this.#fetchUniqueColumnValues(columnKey);
      this.dbFilterOptions[columnKey] = Array.from(new Set([...fetchedValues, ...activeSelections])).sort(sortFn);
    } catch {
      const scopedRows = hasActiveData ? this.#filterFallbackRows(fallbackData, columnKey) : [];
      const localVals = scopedRows.flatMap((r) =>
        this.#extractValuesArray(this.#getRowRawValue(r, columnKey), columnKey)
      );
      this.dbFilterOptions[columnKey] = Array.from(new Set([...localVals, ...activeSelections])).sort(sortFn);
    }

    if (this.activeFilterColumn === columnKey) {
      this.#updateDrafts();
    }
  }

  async #fetchUniqueColumnValues(columnKey) {
    let query = this.supabaseClient.from(this.tableName).select(columnKey).limit(5000);

    if (typeof this.baseQueryModifier === 'function') {
      query = this.baseQueryModifier(query);
    }

    const trimmedSearch = this.globalSearchQuery.trim();
    if (trimmedSearch && this.searchColumns.length > 0) {
      const safePattern = this.#escapePostgrestLike(trimmedSearch);
      const orConditions = this.searchColumns.map((col) => `${col}.ilike.${safePattern}`).join(',');
      query = query.or(orConditions);
    }

    for (const [key, selectedSet] of Object.entries(this.filterSelections)) {
      if (key === columnKey) continue;
      query = this.#applySingleFilter(query, key, selectedSet);
    }

    const { data, error } = await query;
    if (error || !data) throw error ?? new Error('Gagal mengambil opsi filter');

    return data.flatMap((r) => this.#extractValuesArray(this.#getRowRawValue(r, columnKey), columnKey));
  }

  #updateDrafts() {
    if (!this.activeFilterColumn) return;
    const activeSaved = this.filterSelections[this.activeFilterColumn];
    const allOpts = this.dbFilterOptions[this.activeFilterColumn] ?? [];
    this.draftFilterSelections = activeSaved?.size > 0 ? new Set(activeSaved) : new Set(allOpts);
    this.renderCheckboxes();
  }

  #getFilteredValues() {
    if (!this.activeFilterColumn) return [];
    const uniqueValues = this.dbFilterOptions[this.activeFilterColumn] ?? [];
    const searchVal = this.searchInputEl?.value.trim().toLowerCase() ?? '';

    if (!searchVal) return uniqueValues;

    const isDateCol = this.dateColumns.has(this.activeFilterColumn);
    const isMonthCol = this.monthColumns.has(this.activeFilterColumn);

    return uniqueValues.filter((val) => {
      if (val === '-') {
        return searchVal === '-' || 'blank'.includes(searchVal) || '(blank)'.includes(searchVal);
      }
      if (!isDateCol && !isMonthCol) {
        return val.toLowerCase().includes(searchVal);
      }

      const d = this.#parseDateValue(val);
      if (!d) return val.toLowerCase().includes(searchVal);

      const yearStr = String(d.getFullYear());
      const monthIdx = d.getMonth();
      const dayVal = String(d.getDate());

      const matchBase =
        yearStr.includes(searchVal) ||
        TableFilterManager.#ID_MONTHS[monthIdx].toLowerCase().includes(searchVal) ||
        TableFilterManager.#EN_MONTHS[monthIdx].toLowerCase().includes(searchVal) ||
        val.toLowerCase().includes(searchVal);

      return isMonthCol ? matchBase : (matchBase || dayVal.includes(searchVal));
    });
  }

  renderCheckboxes() {
    if (!this.containerEl || !this.activeFilterColumn) return;

    const fragment = document.createDocumentFragment();

    if (this.dateColumns.has(this.activeFilterColumn)) {
      const uniqueValues = this.dbFilterOptions[this.activeFilterColumn] ?? [];
      this.#buildDateTreeFragment(fragment, uniqueValues, false);
    } else if (this.monthColumns.has(this.activeFilterColumn)) {
      const uniqueValues = this.dbFilterOptions[this.activeFilterColumn] ?? [];
      this.#buildDateTreeFragment(fragment, uniqueValues, true);
    } else {
      const filteredValues = this.#getFilteredValues();
      this.#buildFlatCheckboxesFragment(fragment, filteredValues);
    }

    this.containerEl.replaceChildren(fragment);
    this.updateSelectAllState();
  }

  #buildFlatCheckboxesFragment(fragment, filteredValues) {
    if (filteredValues.length === 0) {
      const emptyEl = document.createElement('div');
      emptyEl.className = 'p-2 text-center text-[11px] text-[#5f6368] dark:text-[#9aa0a6]';
      emptyEl.textContent = 'Tidak ada opsi cocok';
      fragment.appendChild(emptyEl);
      return;
    }

    for (const val of filteredValues) {
      const label = document.createElement('label');
      label.className = 'flex items-center gap-2 text-[11px] text-[#202124] dark:text-[#e8eaed] hover:bg-[#e8eaed] dark:hover:bg-[#2d2d2d] p-1 rounded cursor-pointer truncate';

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.value = val;
      checkbox.checked = this.draftFilterSelections.has(val);
      checkbox.className = 'filter-cb';

      checkbox.addEventListener('change', () => {
        if (checkbox.checked) this.draftFilterSelections.add(val);
        else this.draftFilterSelections.delete(val);
        this.updateSelectAllState();
      });

      const span = document.createElement('span');
      span.className = 'truncate';
      span.textContent = val === '-' ? '(Blank)' : val;

      label.append(checkbox, span);
      fragment.appendChild(label);
    }
  }

  #buildDateTreeFragment(fragment, uniqueValues, monthOnly = false) {
    const searchVal = this.searchInputEl?.value.trim().toLowerCase() ?? '';
    const tree = {};
    const blanks = [];

    for (const dateStr of uniqueValues) {
      if (dateStr === '-') {
        blanks.push('-');
        continue;
      }

      const d = this.#parseDateValue(dateStr);
      if (!d) {
        blanks.push(dateStr);
        continue;
      }

      const year = d.getFullYear();
      const month = d.getMonth();
      tree[year] ??= {};
      tree[year][month] ??= [];
      tree[year][month].push(dateStr);
    }

    const years = Object.keys(tree).map(Number).sort((a, b) => b - a);

    for (const year of years) {
      const yearStr = String(year);
      const yearMatch = !searchVal || yearStr.includes(searchVal);
      const months = Object.keys(tree[year]).map(Number).sort((a, b) => b - a);
      const validMonthsForYear = [];

      for (const monthIdx of months) {
        const idName = TableFilterManager.#ID_MONTHS[monthIdx].toLowerCase();
        const enName = TableFilterManager.#EN_MONTHS[monthIdx].toLowerCase();
        const monthMatch = !searchVal || idName.includes(searchVal) || enName.includes(searchVal);

        const dates = [...tree[year][monthIdx]].sort((a, b) => {
          const isoA = this.#extractIsoDate(a) ?? a;
          const isoB = this.#extractIsoDate(b) ?? b;
          return isoB.localeCompare(isoA);
        });

        const matchingDates = dates.filter((rawVal) => {
          const isoDate = this.#extractIsoDate(rawVal) ?? rawVal;
          const dayVal = isoDate.includes('-') ? String(parseInt(isoDate.split('-')[2], 10)) : rawVal;
          if (monthOnly) {
            return !searchVal || yearMatch || monthMatch || rawVal.toLowerCase().includes(searchVal);
          }
          return !searchVal || yearMatch || monthMatch || rawVal.toLowerCase().includes(searchVal) || dayVal.includes(searchVal);
        });

        if (yearMatch || monthMatch || matchingDates.length > 0) {
          validMonthsForYear.push({
            monthIdx,
            dates: yearMatch || monthMatch ? dates : matchingDates
          });
        }
      }

      if (validMonthsForYear.length === 0) continue;

      const yearDiv = document.createElement('div');
      yearDiv.className = 'space-y-1 mb-1 year-group';

      const yearHeader = document.createElement('div');
      yearHeader.className = 'flex items-center gap-1.5 p-1 rounded hover:bg-[#f1f3f4] dark:hover:bg-[#2d2d2d] text-xs font-bold cursor-pointer';

      const isYearExpanded = Boolean(searchVal);
      const yearToggle = document.createElement('button');
      yearToggle.type = 'button';
      yearToggle.setAttribute('aria-expanded', String(isYearExpanded));
      yearToggle.className = 'text-[9px] text-[#5f6368] transition-transform inline-block w-3 text-center';
      yearToggle.textContent = isYearExpanded ? '▼' : '▶';

      const yearCb = document.createElement('input');
      yearCb.type = 'checkbox';
      yearCb.className = 'filter-cb year-cb';

      const yearLabel = document.createElement('span');
      yearLabel.textContent = yearStr;

      yearHeader.append(yearToggle, yearCb, yearLabel);
      yearDiv.appendChild(yearHeader);

      const monthsContainer = document.createElement('div');
      monthsContainer.className = `ml-3 pl-2.5 space-y-1 border-l border-[#dadce0] dark:border-[#3c4043] relative ${isYearExpanded ? '' : 'hidden'}`;

      const toggleYearExpand = (e) => {
        e.stopPropagation();
        const isHidden = monthsContainer.classList.toggle('hidden');
        yearToggle.textContent = isHidden ? '▶' : '▼';
        yearToggle.setAttribute('aria-expanded', String(!isHidden));
      };
      yearToggle.addEventListener('click', toggleYearExpand);
      yearLabel.addEventListener('click', toggleYearExpand);

      const allYearDates = [];

      for (const { monthIdx, dates } of validMonthsForYear) {
        allYearDates.push(...dates);

        const monthDiv = document.createElement('div');
        monthDiv.className = 'space-y-0.5 relative month-group';

        const monthHeader = document.createElement('div');
        monthHeader.className = 'flex items-center gap-1.5 p-0.5 rounded hover:bg-[#e8eaed] dark:hover:bg-[#2d2d2d] text-[11px] font-medium cursor-pointer';

        const monthCb = document.createElement('input');
        monthCb.type = 'checkbox';
        monthCb.className = 'filter-cb month-cb';

        const monthLabel = document.createElement('span');
        monthLabel.textContent = TableFilterManager.#ID_MONTHS[monthIdx];

        if (monthOnly) {
          const spacer = document.createElement('span');
          spacer.className = 'inline-block w-3';
          monthHeader.append(spacer, monthCb, monthLabel);
          monthLabel.addEventListener('click', (e) => {
            e.stopPropagation();
            monthCb.checked = !monthCb.checked;
            monthCb.dispatchEvent(new Event('change'));
          });
          monthDiv.appendChild(monthHeader);
        } else {
          const monthToggle = document.createElement('button');
          monthToggle.type = 'button';
          monthToggle.setAttribute('aria-expanded', 'false');
          monthToggle.className = 'text-[9px] text-[#5f6368] transition-transform inline-block w-3 text-center';
          monthToggle.textContent = '▶';

          monthHeader.append(monthToggle, monthCb, monthLabel);
          monthDiv.appendChild(monthHeader);

          const datesContainer = document.createElement('div');
          datesContainer.className = 'ml-3 pl-2.5 space-y-0.5 border-l border-dashed border-[#dadce0] dark:border-[#3c4043] relative hidden';

          const toggleMonthExpand = (e) => {
            e.stopPropagation();
            const isHidden = datesContainer.classList.toggle('hidden');
            monthToggle.textContent = isHidden ? '▶' : '▼';
            monthToggle.setAttribute('aria-expanded', String(!isHidden));
          };
          monthToggle.addEventListener('click', toggleMonthExpand);
          monthLabel.addEventListener('click', toggleMonthExpand);

          for (const rawVal of dates) {
            const dateLabel = document.createElement('label');
            dateLabel.className = 'flex items-center gap-2 text-[11px] text-[#202124] dark:text-[#e8eaed] hover:bg-[#e8eaed] dark:hover:bg-[#2d2d2d] p-0.5 rounded cursor-pointer truncate relative';

            const dateCb = document.createElement('input');
            dateCb.type = 'checkbox';
            dateCb.value = rawVal;
            dateCb.checked = this.draftFilterSelections.has(rawVal);
            dateCb.className = 'filter-cb date-leaf-cb';

            dateCb.addEventListener('change', () => {
              if (dateCb.checked) this.draftFilterSelections.add(rawVal);
              else this.draftFilterSelections.delete(rawVal);
              this.#syncDateTreeStates();
            });

            const span = document.createElement('span');
            const isoDate = this.#extractIsoDate(rawVal) ?? rawVal;
            const dayVal = isoDate.includes('-') ? String(parseInt(isoDate.split('-')[2], 10)) : rawVal;
            span.textContent = dayVal;

            dateLabel.append(dateCb, span);
            datesContainer.appendChild(dateLabel);
          }

          monthDiv.appendChild(datesContainer);
        }

        monthCb.addEventListener('change', () => {
          for (const d of dates) {
            if (monthCb.checked) this.draftFilterSelections.add(d);
            else this.draftFilterSelections.delete(d);
          }
          this.#syncDateTreeStates();
        });

        monthDiv.dataset.dates = JSON.stringify(dates);
        monthsContainer.appendChild(monthDiv);
      }

      yearCb.addEventListener('change', () => {
        for (const d of allYearDates) {
          if (yearCb.checked) this.draftFilterSelections.add(d);
          else this.draftFilterSelections.delete(d);
        }
        this.#syncDateTreeStates();
      });

      yearDiv.dataset.dates = JSON.stringify(allYearDates);
      yearDiv.appendChild(monthsContainer);
      fragment.appendChild(yearDiv);
    }

    for (const val of blanks) {
      if (searchVal && val === '-' && !('blank'.includes(searchVal) || '(blank)'.includes(searchVal) || searchVal === '-')) {
        continue;
      }
      if (searchVal && val !== '-' && !val.toLowerCase().includes(searchVal)) {
        continue;
      }

      const label = document.createElement('label');
      label.className = 'flex items-center gap-2 text-[11px] text-[#202124] dark:text-[#e8eaed] hover:bg-[#e8eaed] dark:hover:bg-[#2d2d2d] p-1 rounded cursor-pointer truncate mt-1 border-t border-[#f1f3f4] dark:border-[#3c4043]';

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.value = val;
      checkbox.checked = this.draftFilterSelections.has(val);
      checkbox.className = 'filter-cb date-leaf-cb';

      checkbox.addEventListener('change', () => {
        if (checkbox.checked) this.draftFilterSelections.add(val);
        else this.draftFilterSelections.delete(val);
        this.#syncDateTreeStates();
      });

      const span = document.createElement('span');
      span.textContent = val === '-' ? '(Blank)' : val;
      label.append(checkbox, span);
      fragment.appendChild(label);
    }

    queueMicrotask(() => this.#syncDateTreeStates());
  }

  #syncDateTreeStates() {
    if (!this.containerEl) return;

    this.containerEl.querySelectorAll('div.month-group').forEach((groupEl) => {
      const dates = JSON.parse(groupEl.dataset.dates ?? '[]');
      if (dates.length === 0) return;

      const checkedCount = dates.filter((d) => this.draftFilterSelections.has(d)).length;
      const monthCb = groupEl.querySelector('.month-cb');

      if (monthCb) {
        monthCb.checked = checkedCount === dates.length;
        monthCb.indeterminate = checkedCount > 0 && checkedCount < dates.length;
      }
    });

    this.containerEl.querySelectorAll('div.year-group').forEach((yearDiv) => {
      const dates = JSON.parse(yearDiv.dataset.dates ?? '[]');
      if (dates.length === 0) return;

      const checkedCount = dates.filter((d) => this.draftFilterSelections.has(d)).length;
      const yearCb = yearDiv.querySelector('.year-cb');

      if (yearCb) {
        yearCb.checked = checkedCount === dates.length;
        yearCb.indeterminate = checkedCount > 0 && checkedCount < dates.length;
      }
    });

    this.containerEl.querySelectorAll('.date-leaf-cb').forEach((cb) => {
      cb.checked = this.draftFilterSelections.has(cb.value);
    });

    this.updateSelectAllState();
  }

  updateSelectAllState() {
    if (!this.selectAllCbEl) return;
    const filteredValues = this.#getFilteredValues();

    if (filteredValues.length === 0) {
      this.selectAllCbEl.checked = false;
      this.selectAllCbEl.indeterminate = false;
      return;
    }

    const checkedCount = filteredValues.filter((val) => this.draftFilterSelections.has(val)).length;
    this.selectAllCbEl.checked = checkedCount === filteredValues.length;
    this.selectAllCbEl.indeterminate = checkedCount > 0 && checkedCount < filteredValues.length;
  }

  toggleSelectAll(checked) {
    const targetValues = this.#getFilteredValues();
    for (const val of targetValues) {
      if (checked) this.draftFilterSelections.add(val);
      else this.draftFilterSelections.delete(val);
    }
    this.renderCheckboxes();
  }

  clearColumn() {
    if (!this.activeFilterColumn) return;
    delete this.filterSelections[this.activeFilterColumn];
    this.draftFilterSelections = new Set(this.dbFilterOptions[this.activeFilterColumn] ?? []);
    if (this.searchInputEl) this.searchInputEl.value = '';
    this.saveToSession();
    this.updateButtonStyles();
    this.renderCheckboxes();
    this.onFilterChange?.(this.getActiveFilters());
  }

  applyFilter() {
    if (!this.activeFilterColumn) return;
    const allOpts = this.dbFilterOptions[this.activeFilterColumn] ?? [];
    if (this.draftFilterSelections.size === 0 || this.draftFilterSelections.size === allOpts.length) {
      delete this.filterSelections[this.activeFilterColumn];
    } else {
      this.filterSelections[this.activeFilterColumn] = new Set(this.draftFilterSelections);
    }
    this.saveToSession();
    this.updateButtonStyles();
    this.closePopover();
    this.onFilterChange?.(this.getActiveFilters());
  }

  closePopover(restoreFocus = false) {
    this.popoverEl?.classList.add('hidden');
    this.lastTriggerEl?.setAttribute('aria-expanded', 'false');
    if (restoreFocus) {
      this.lastTriggerEl?.focus();
    }
    this.activeFilterColumn = null;
  }
}

window.TableFilterManager = TableFilterManager;
