/**
 * TableFilterManager
 * Reusable class for cascading column filters with dynamic popovers,
 * Excel-style tree filtering, automatic sessionStorage persistence,
 * button indicator styling, BO/site base query modification, and global HTML onclick binding.
 */
class TableFilterManager {
  constructor(options) {
    this.tableName = options.tableName;
    this.supabaseClient = options.supabaseClient;
    this.allColumns = options.columns || [];
    this.dateColumns = new Set(options.dateColumns || ['date', 'created_at', 'updated_at']);
    this.numericColumns = new Set(options.numericColumns || ['no', 'in', 'out', 'balance']);
    this.jsonbColumns = new Set(options.jsonbColumns || ['validasi', 'update']);
    this.localOnlyColumns = new Set(options.localOnlyColumns || []);
    this.splitColumns = options.splitColumns || {};
    this.searchColumns = options.searchColumns || [];
    this.baseQueryModifier = options.baseQueryModifier || null;
    this.onFilterChange = options.onFilterChange;
    this.onAfterApply = options.onAfterApply;

    // Konfigurasi Session Storage & Default Filter
    this.storageKey = options.storageKey || null;
    this.defaultFilters = options.defaultFilters || {};
    this.buttonPrefix = options.buttonPrefix || 'btn-filter-';

    this.globalSearchQuery = options.globalSearchQuery || '';
    this.filterSelections = {};
    this.activeFilterColumn = null;
    this.draftFilterSelections = new Set();
    this.dbFilterOptions = {};

    this.popoverEl = document.getElementById(options.popoverId || 'filterPopover');
    this.containerEl = document.getElementById(options.containerId || 'filterItemsList');
    this.searchInputEl = document.getElementById(options.searchInputId || 'filterSearchInput');
    this.selectAllCbEl = document.getElementById(options.selectAllId || 'selectAllCheckbox');

    this.loadFromSession();
    this._bindEvents();

    if (options.autoBindGlobals !== false) {
      this.bindGlobalHelpers();
    }
  }

  _bindEvents() {
    if (this.searchInputEl) {
      this.searchInputEl.setAttribute('autocomplete', 'off');
      this.searchInputEl.oninput = () => this.renderCheckboxes();
    }

    if (this.selectAllCbEl) {
      this.selectAllCbEl.onchange = (e) => this.toggleSelectAll(e.target.checked);
    }

    // Tutup popover otomatis saat klik di luar area filter
    if (!TableFilterManager._outsideClickBound) {
      document.addEventListener('click', (e) => {
        const activeInstance = TableFilterManager._activeInstance;
        if (!activeInstance || !activeInstance.popoverEl) return;
        if (
          !activeInstance.popoverEl.classList.contains('hidden') &&
          !activeInstance.popoverEl.contains(e.target) &&
          !e.target.closest(`button[id^="${activeInstance.buttonPrefix}"]`)
        ) {
          activeInstance.closePopover();
        }
      });
      TableFilterManager._outsideClickBound = true;
    }
  }

  // Daftarkan fungsi standar ke window agar HTML onclick langsung bekerja tanpa wrapper di modul
  bindGlobalHelpers() {
    TableFilterManager._activeInstance = this;
    window.closeFilterPopover = () => this.closePopover();
    window.renderFilterCheckboxes = () => this.renderCheckboxes();
    window.toggleSelectAllFilters = (checked) => this.toggleSelectAll(checked);
    window.clearFilterColumn = () => this.clearColumn();
    window.applyFilter = () => {
      this.applyFilter();
      if (typeof this.onAfterApply === 'function') this.onAfterApply();
    };
  }

  // Muat state filter dari sessionStorage atau terapkan defaultFilters
  loadFromSession() {
    if (!this.storageKey) {
      this._applyDefaultFilters();
      return;
    }

    try {
      const raw = sessionStorage.getItem(this.storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) {
          this.filterSelections = {};
          Object.keys(parsed).forEach(key => {
            if (Array.isArray(parsed[key]) && parsed[key].length > 0) {
              this.filterSelections[key] = new Set(parsed[key]);
            }
          });
          return;
        }
      }
    } catch {
      // Abaikan jika JSON rusak dan gunakan default
    }

    this._applyDefaultFilters();
  }

  _applyDefaultFilters() {
    this.filterSelections = {};
    Object.keys(this.defaultFilters).forEach(key => {
      const vals = this.defaultFilters[key];
      if (Array.isArray(vals) && vals.length > 0) {
        this.filterSelections[key] = new Set(vals);
      }
    });
  }

  // Simpan state filter aktif ke sessionStorage
  saveToSession() {
    if (!this.storageKey) return;
    const serializable = {};
    Object.keys(this.filterSelections).forEach(key => {
      if (this.filterSelections[key] && this.filterSelections[key].size > 0) {
        serializable[key] = Array.from(this.filterSelections[key]);
      }
    });
    sessionStorage.setItem(this.storageKey, JSON.stringify(serializable));
  }

  // Perbarui gaya ikon tombol filter di header tabel secara otomatis
  updateButtonStyles() {
    this.allColumns.forEach(col => {
      const btn = document.getElementById(`${this.buttonPrefix}${col}`);
      if (!btn) return;

      const isActive = this.filterSelections[col] && this.filterSelections[col].size > 0;

      if (isActive) {
        btn.className = "p-0.5 text-[#1a73e8] dark:text-[#8ab4f8] transition-transform duration-150 scale-120 inline-block";
        btn.innerHTML = `<svg class="w-2.5 h-2.5" viewBox="0 0 10 6"><polygon points="1,1 9,1 5,5" fill="currentColor" stroke="none"/></svg>`;
      } else {
        btn.className = "p-0.5 text-[#5f6368] dark:text-[#bdc1c6] transition-transform duration-150 scale-100 inline-block";
        btn.innerHTML = `<svg class="w-2.5 h-2.5" viewBox="0 0 10 6"><polygon points="1,1 9,1 5,5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>`;
      }
    });
  }

  // Ekstrak nilai pertama (LIFO) jika kolom bertipe JSONB array
  _extractValue(rawVal, colKey) {
    if (rawVal === null || rawVal === undefined || rawVal === '') return '-';

    if (this.jsonbColumns.has(colKey)) {
      if (Array.isArray(rawVal)) {
        return rawVal[0] !== undefined && rawVal[0] !== null && rawVal[0] !== '' ? String(rawVal[0]) : '-';
      }
      if (typeof rawVal === 'string') {
        try {
          const parsed = JSON.parse(rawVal);
          if (Array.isArray(parsed)) {
            return parsed[0] !== undefined && parsed[0] !== null && parsed[0] !== '' ? String(parsed[0]) : '-';
          }
        } catch {
          return rawVal;
        }
      }
    }

    return String(rawVal);
  }

  // Ekstrak array nilai (memecah multi-value jika kolom terdaftar di splitColumns)
  _extractValuesArray(rawVal, colKey) {
    const val = this._extractValue(rawVal, colKey);
    if (val === '-') return ['-'];

    const delimiter = this.splitColumns[colKey];
    if (delimiter) {
      const parts = val.split(delimiter).map(s => s.trim()).filter(s => s !== '');
      return parts.length > 0 ? parts : ['-'];
    }

    return [val];
  }

  _applySingleFilter(query, colKey, selectedSet) {
    if (!selectedSet || selectedSet.size === 0) return query;

    const selectedArray = Array.from(selectedSet);
    const hasBlank = selectedArray.includes('-');
    const nonBlankValues = selectedArray.filter(v => v !== '-');
    const isNumeric = this.numericColumns.has(colKey);
    const isJsonb = this.jsonbColumns.has(colKey);
    const delimiter = this.splitColumns[colKey];

    if (delimiter) {
      const conditions = [];
      if (hasBlank) {
        conditions.push(`${colKey}.is.null`);
        conditions.push(`${colKey}.eq.""`);
      }
      nonBlankValues.forEach(v => {
        conditions.push(`${colKey}.ilike.%${v}%`);
      });
      return conditions.length > 0 ? query.or(conditions.join(',')) : query;
    }

    if (isJsonb) {
      const targetCol = `${colKey}->>0`;
      const conditions = [];

      if (hasBlank) {
        conditions.push(`${colKey}.is.null`);
        conditions.push(`${targetCol}.is.null`);
        conditions.push(`${targetCol}.eq.""`);
      }

      if (nonBlankValues.length > 0) {
        nonBlankValues.forEach(v => {
          conditions.push(`${targetCol}.eq."${v.replace(/"/g, '\\"')}"`);
        });
      }

      return conditions.length > 0 ? query.or(conditions.join(',')) : query;
    }

    if (hasBlank && nonBlankValues.length === 0) {
      return isNumeric ? query.is(colKey, null) : query.or(`${colKey}.is.null,${colKey}.eq.`);
    }

    if (hasBlank && nonBlankValues.length > 0) {
      const formattedNonBlank = nonBlankValues.map(v => `${v}`).join(',');
      return isNumeric
        ? query.or(`${colKey}.in.(${formattedNonBlank}),${colKey}.is.null`)
        : query.or(`${colKey}.in.(${formattedNonBlank}),${colKey}.is.null,${colKey}.eq.`);
    }

    if (!hasBlank && nonBlankValues.length > 0) {
      return query.in(colKey, nonBlankValues);
    }

    return query;
  }

  applyToSupabaseQuery(query, searchColumnsOverride = null) {
    const colsToSearch = searchColumnsOverride || this.searchColumns;
    if (this.globalSearchQuery && colsToSearch.length > 0) {
      const orConditions = colsToSearch.map(col => `${col}.ilike.%${this.globalSearchQuery}%`).join(',');
      query = query.or(orConditions);
    }

    for (const colKey in this.filterSelections) {
      query = this._applySingleFilter(query, colKey, this.filterSelections[colKey]);
    }
    return query;
  }

  toggleMenu(columnKey, event, fallbackData = []) {
    if (event) event.stopPropagation();
    TableFilterManager._activeInstance = this;

    if (this.activeFilterColumn === columnKey && !this.popoverEl.classList.contains('hidden')) {
      this.closePopover();
      return;
    }

    this.activeFilterColumn = columnKey;

    if (event && event.currentTarget) {
      const rect = event.currentTarget.getBoundingClientRect();
      let leftPos = Math.max(10, Math.min(rect.left + window.scrollX - 100, window.innerWidth - 230));
      this.popoverEl.style.top = `${rect.bottom + window.scrollY + 4}px`;
      this.popoverEl.style.left = `${leftPos}px`;
    }

    if (this.searchInputEl) this.searchInputEl.value = '';
    this.popoverEl.classList.remove('hidden');

    const isNumeric = this.numericColumns.has(columnKey);
    const sortFn = (a, b) => {
      if (a === '-') return 1;
      if (b === '-') return -1;
      if (isNumeric) {
        const numA = Number(a);
        const numB = Number(b);
        if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
      }
      return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
    };

    const hasActiveData = Array.isArray(fallbackData) && fallbackData.length > 0;
    const activeSelections = this.filterSelections[columnKey] ? Array.from(this.filterSelections[columnKey]) : [];
    const isColumnFiltered = activeSelections.length > 0;

    // Jika kolom hanya diproses lokal, gunakan fallbackData + pilihan aktif
    if (this.localOnlyColumns.has(columnKey)) {
      const localVals = hasActiveData
        ? fallbackData.flatMap(r => this._extractValuesArray(r[columnKey], columnKey))
        : [];
      const mergedOptions = new Set([...localVals, ...activeSelections]);
      this.dbFilterOptions[columnKey] = Array.from(mergedOptions).sort(sortFn);
      this._updateDrafts();
      return;
    }

    // Jika kolom ini belum difilter dan data aktif tidak terpotong pagination (< 200),
    // gunakan langsung data aktif; jika sudah difilter atau data besar, ambil seluruh opsi lain dari database
    if (!isColumnFiltered && hasActiveData && fallbackData.length < 200) {
      const localVals = fallbackData.flatMap(r => this._extractValuesArray(r[columnKey], columnKey));
      this.dbFilterOptions[columnKey] = Array.from(new Set(localVals)).sort(sortFn);
      this._updateDrafts();
      return;
    }

    if (this.containerEl) {
      this.containerEl.innerHTML = `<div class="p-2 text-center text-[11px] text-[#5f6368] dark:text-[#9aa0a6]">Memuat opsi...</div>`;
    }

    // Ambil seluruh nilai unik dari database sesuai hak akses BO & filter kolom lain (kecuali kolom ini sendiri)
    let query = this.supabaseClient.from(this.tableName).select(columnKey);

    if (typeof this.baseQueryModifier === 'function') {
      query = this.baseQueryModifier(query);
    }

    if (this.globalSearchQuery !== '' && this.searchColumns.length > 0) {
      const orConditions = this.searchColumns.map(col => `${col}.ilike.%${this.globalSearchQuery}%`).join(',');
      query = query.or(orConditions);
    }

    for (const key in this.filterSelections) {
      if (key === columnKey) continue;
      query = this._applySingleFilter(query, key, this.filterSelections[key]);
    }

    query.then(({ data, error }) => {
      if (!error && data) {
        const vals = data.flatMap(r => this._extractValuesArray(r[columnKey], columnKey));
        const mergedOptions = new Set([...vals, ...activeSelections]);
        this.dbFilterOptions[columnKey] = Array.from(mergedOptions).sort(sortFn);
      } else {
        const localVals = hasActiveData
          ? fallbackData.flatMap(r => this._extractValuesArray(r[columnKey], columnKey))
          : [];
        this.dbFilterOptions[columnKey] = Array.from(new Set([...localVals, ...activeSelections])).sort(sortFn);
      }
      this._updateDrafts();
    }).catch(() => {
      const localVals = hasActiveData
        ? fallbackData.flatMap(r => this._extractValuesArray(r[columnKey], columnKey))
        : [];
      this.dbFilterOptions[columnKey] = Array.from(new Set([...localVals, ...activeSelections])).sort(sortFn);
      this._updateDrafts();
    });
  }

  _updateDrafts() {
    const activeSaved = this.filterSelections[this.activeFilterColumn];
    const allOpts = this.dbFilterOptions[this.activeFilterColumn] || [];
    this.draftFilterSelections = (activeSaved && activeSaved.size > 0) ? new Set(activeSaved) : new Set(allOpts);
    this.renderCheckboxes();
  }

  _getFilteredValues() {
    const uniqueValues = this.dbFilterOptions[this.activeFilterColumn] || [];
    const searchVal = this.searchInputEl ? this.searchInputEl.value.trim().toLowerCase() : '';

    if (!searchVal) return uniqueValues;

    const isDateCol = this.dateColumns.has(this.activeFilterColumn);
    const monthNames = ["januari", "februari", "maret", "april", "mei", "juni", "juli", "agustus", "september", "oktober", "november", "desember"];
    const monthNamesEn = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

    return uniqueValues.filter(val => {
      if (val === '-') return searchVal === '-' || searchVal === 'blank' || searchVal === '(blank)';
      if (!isDateCol) return val.toLowerCase().includes(searchVal);

      const d = new Date(val);
      if (isNaN(d.getTime())) return val.toLowerCase().includes(searchVal);

      const yearStr = String(d.getFullYear());
      const monthIdx = d.getMonth();
      const dayVal = String(d.getDate());

      return yearStr.includes(searchVal) ||
        monthNames[monthIdx].includes(searchVal) ||
        monthNamesEn[monthIdx].includes(searchVal) ||
        val.toLowerCase().includes(searchVal) ||
        dayVal.includes(searchVal);
    });
  }

  renderCheckboxes() {
    if (!this.containerEl) return;
    this.containerEl.innerHTML = '';

    const uniqueValues = this.dbFilterOptions[this.activeFilterColumn] || [];
    if (this.dateColumns.has(this.activeFilterColumn)) {
      this._renderDateTree(uniqueValues);
    } else {
      this._renderFlatCheckboxes(uniqueValues);
    }

    this.updateSelectAllState();
  }

  _renderFlatCheckboxes(uniqueValues) {
    const searchVal = this.searchInputEl ? this.searchInputEl.value.trim().toLowerCase() : '';

    uniqueValues.forEach(val => {
      if (searchVal && !val.toLowerCase().includes(searchVal)) return;

      const label = document.createElement('label');
      label.className = 'flex items-center gap-2 text-[11px] text-[#202124] dark:text-[#e8eaed] hover:bg-[#e8eaed] dark:hover:bg-[#2d2d2d] p-1 rounded cursor-pointer truncate';

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.value = val;
      checkbox.checked = this.draftFilterSelections.has(val);
      checkbox.className = 'filter-cb';

      checkbox.onchange = (e) => {
        if (e.target.checked) this.draftFilterSelections.add(val);
        else this.draftFilterSelections.delete(val);
        this.updateSelectAllState();
      };

      label.appendChild(checkbox);
      const span = document.createElement('span');
      span.className = 'truncate';
      span.innerText = val === '-' ? '(Blank)' : val;
      label.appendChild(span);

      this.containerEl.appendChild(label);
    });
  }

  _renderDateTree(uniqueValues) {
    const searchVal = this.searchInputEl ? this.searchInputEl.value.trim().toLowerCase() : '';
    const monthNames = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
    const monthNamesEn = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

    const tree = {};
    const blanks = [];

    uniqueValues.forEach(dateStr => {
      if (dateStr === '-') {
        blanks.push('-');
        return;
      }

      const d = new Date(dateStr);
      if (isNaN(d.getTime())) {
        blanks.push(dateStr);
        return;
      }

      const year = d.getFullYear();
      const month = d.getMonth();

      if (!tree[year]) tree[year] = {};
      if (!tree[year][month]) tree[year][month] = [];
      tree[year][month].push(dateStr);
    });

    const years = Object.keys(tree).sort((a, b) => b - a);

    years.forEach(year => {
      const yearStr = String(year);
      const yearMatch = !searchVal || yearStr.includes(searchVal);

      const months = Object.keys(tree[year]).sort((a, b) => b - a);
      let yearHasMatchingMonth = false;
      const validMonthsForYear = [];

      months.forEach(monthIdx => {
        const idName = monthNames[monthIdx].toLowerCase();
        const enName = monthNamesEn[monthIdx].toLowerCase();
        const monthMatch = !searchVal || idName.includes(searchVal) || enName.includes(searchVal);

        const dates = tree[year][monthIdx].sort().reverse();
        const matchingDates = dates.filter(isoDate => {
          const dayVal = isoDate.includes('-') ? String(parseInt(isoDate.split('-')[2], 10)) : isoDate;
          return !searchVal || yearMatch || monthMatch || isoDate.toLowerCase().includes(searchVal) || dayVal.includes(searchVal);
        });

        if (yearMatch || monthMatch || matchingDates.length > 0) {
          yearHasMatchingMonth = true;
          validMonthsForYear.push({
            monthIdx,
            dates: yearMatch || monthMatch ? dates : matchingDates
          });
        }
      });

      if (!yearHasMatchingMonth) return;

      const yearDiv = document.createElement('div');
      yearDiv.className = 'space-y-1 mb-1 year-group';

      const yearHeader = document.createElement('div');
      yearHeader.className = 'flex items-center gap-1.5 p-1 rounded hover:bg-[#f1f3f4] dark:hover:bg-[#2d2d2d] text-xs font-bold cursor-pointer';

      const yearToggle = document.createElement('span');
      yearToggle.className = 'text-[9px] text-[#5f6368] transition-transform inline-block w-3 text-center';
      const isYearExpanded = !!searchVal;
      yearToggle.innerText = isYearExpanded ? '▼' : '▶';

      const yearCb = document.createElement('input');
      yearCb.type = 'checkbox';
      yearCb.className = 'filter-cb year-cb';

      const yearLabel = document.createElement('span');
      yearLabel.innerText = year;

      yearHeader.appendChild(yearToggle);
      yearHeader.appendChild(yearCb);
      yearHeader.appendChild(yearLabel);
      yearDiv.appendChild(yearHeader);

      const monthsContainer = document.createElement('div');
      monthsContainer.className = `ml-3 pl-2.5 space-y-1 border-l border-[#dadce0] dark:border-[#3c4043] relative ${isYearExpanded ? '' : 'hidden'}`;

      yearToggle.onclick = (e) => {
        e.stopPropagation();
        const isHidden = monthsContainer.classList.toggle('hidden');
        yearToggle.innerText = isHidden ? '▶' : '▼';
      };

      const allYearDates = [];

      validMonthsForYear.forEach(({ monthIdx, dates }) => {
        allYearDates.push(...dates);

        const monthDiv = document.createElement('div');
        monthDiv.className = 'space-y-0.5 relative month-group';

        const monthHeader = document.createElement('div');
        monthHeader.className = 'flex items-center gap-1.5 p-0.5 rounded hover:bg-[#e8eaed] dark:hover:bg-[#2d2d2d] text-[11px] font-medium cursor-pointer';

        const monthToggle = document.createElement('span');
        monthToggle.className = 'text-[9px] text-[#5f6368] transition-transform inline-block w-3 text-center';
        monthToggle.innerText = '▶';

        const monthCb = document.createElement('input');
        monthCb.type = 'checkbox';
        monthCb.className = 'filter-cb month-cb';

        const monthLabel = document.createElement('span');
        monthLabel.innerText = monthNames[monthIdx];

        monthHeader.appendChild(monthToggle);
        monthHeader.appendChild(monthCb);
        monthHeader.appendChild(monthLabel);
        monthDiv.appendChild(monthHeader);

        const datesContainer = document.createElement('div');
        datesContainer.className = 'ml-3 pl-2.5 space-y-0.5 border-l border-dashed border-[#dadce0] dark:border-[#3c4043] relative hidden';

        monthToggle.onclick = (e) => {
          e.stopPropagation();
          const isHidden = datesContainer.classList.toggle('hidden');
          monthToggle.innerText = isHidden ? '▶' : '▼';
        };

        dates.forEach(isoDate => {
          const dateLabel = document.createElement('label');
          dateLabel.className = 'flex items-center gap-2 text-[11px] text-[#202124] dark:text-[#e8eaed] hover:bg-[#e8eaed] dark:hover:bg-[#2d2d2d] p-0.5 rounded cursor-pointer truncate relative';

          const dateCb = document.createElement('input');
          dateCb.type = 'checkbox';
          dateCb.value = isoDate;
          dateCb.checked = this.draftFilterSelections.has(isoDate);
          dateCb.className = 'filter-cb date-leaf-cb';

          dateCb.onchange = () => {
            if (dateCb.checked) this.draftFilterSelections.add(isoDate);
            else this.draftFilterSelections.delete(isoDate);
            this._syncDateTreeStates();
          };

          dateLabel.appendChild(dateCb);
          const span = document.createElement('span');
          const dayVal = isoDate.includes('-') ? parseInt(isoDate.split('-')[2], 10) : isoDate;
          span.innerText = dayVal;

          dateLabel.appendChild(span);
          datesContainer.appendChild(dateLabel);
        });

        monthCb.onchange = () => {
          dates.forEach(d => {
            if (monthCb.checked) this.draftFilterSelections.add(d);
            else this.draftFilterSelections.delete(d);
          });
          this._syncDateTreeStates();
        };

        monthDiv.dataset.dates = JSON.stringify(dates);
        monthDiv.appendChild(datesContainer);
        monthsContainer.appendChild(monthDiv);
      });

      yearCb.onchange = () => {
        allYearDates.forEach(d => {
          if (yearCb.checked) this.draftFilterSelections.add(d);
          else this.draftFilterSelections.delete(d);
        });
        this._syncDateTreeStates();
      };

      yearDiv.dataset.dates = JSON.stringify(allYearDates);
      yearDiv.appendChild(monthsContainer);
      this.containerEl.appendChild(yearDiv);
    });

    blanks.forEach(val => {
      if (searchVal && val !== '-' && !val.toLowerCase().includes(searchVal)) return;

      const label = document.createElement('label');
      label.className = 'flex items-center gap-2 text-[11px] text-[#202124] dark:text-[#e8eaed] hover:bg-[#e8eaed] dark:hover:bg-[#2d2d2d] p-1 rounded cursor-pointer truncate mt-1 border-t border-[#f1f3f4] dark:border-[#3c4043]';

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.value = val;
      checkbox.checked = this.draftFilterSelections.has(val);
      checkbox.className = 'filter-cb date-leaf-cb';

      checkbox.onchange = () => {
        if (checkbox.checked) this.draftFilterSelections.add(val);
        else this.draftFilterSelections.delete(val);
        this._syncDateTreeStates();
      };

      label.appendChild(checkbox);
      const span = document.createElement('span');
      span.innerText = val === '-' ? '(Blank)' : val;
      label.appendChild(span);
      this.containerEl.appendChild(label);
    });

    this._syncDateTreeStates();
  }

  _syncDateTreeStates() {
    this.containerEl.querySelectorAll('div.month-group').forEach(groupEl => {
      const dates = JSON.parse(groupEl.dataset.dates || '[]');
      if (dates.length === 0) return;

      const checkedCount = dates.filter(d => this.draftFilterSelections.has(d)).length;
      const monthCb = groupEl.querySelector('.month-cb');

      if (monthCb) {
        monthCb.checked = checkedCount === dates.length;
        monthCb.indeterminate = checkedCount > 0 && checkedCount < dates.length;
      }
    });

    this.containerEl.querySelectorAll('div.year-group').forEach(yearDiv => {
      const dates = JSON.parse(yearDiv.dataset.dates || '[]');
      if (dates.length === 0) return;

      const checkedCount = dates.filter(d => this.draftFilterSelections.has(d)).length;
      const yearCb = yearDiv.querySelector('.year-cb');

      if (yearCb) {
        yearCb.checked = checkedCount === dates.length;
        yearCb.indeterminate = checkedCount > 0 && checkedCount < dates.length;
      }
    });

    this.containerEl.querySelectorAll('.date-leaf-cb').forEach(cb => {
      cb.checked = this.draftFilterSelections.has(cb.value);
    });

    this.updateSelectAllState();
  }

  updateSelectAllState() {
    if (!this.selectAllCbEl) return;
    const filteredValues = this._getFilteredValues();

    if (filteredValues.length === 0) {
      this.selectAllCbEl.checked = false;
      this.selectAllCbEl.indeterminate = false;
      return;
    }

    const checkedCount = filteredValues.filter(val => this.draftFilterSelections.has(val)).length;
    this.selectAllCbEl.checked = checkedCount === filteredValues.length;
    this.selectAllCbEl.indeterminate = checkedCount > 0 && checkedCount < filteredValues.length;
  }

  toggleSelectAll(checked) {
    const targetValues = this._getFilteredValues();
    targetValues.forEach(val => {
      if (checked) this.draftFilterSelections.add(val);
      else this.draftFilterSelections.delete(val);
    });
    this.renderCheckboxes();
  }

  clearColumn() {
    delete this.filterSelections[this.activeFilterColumn];
    this.draftFilterSelections = new Set(this.dbFilterOptions[this.activeFilterColumn] || []);
    if (this.searchInputEl) this.searchInputEl.value = '';
    this.saveToSession();
    this.updateButtonStyles();
    this.renderCheckboxes();
    if (typeof this.onFilterChange === 'function') this.onFilterChange();
  }

  applyFilter() {
    const allOpts = this.dbFilterOptions[this.activeFilterColumn] || [];
    if (this.draftFilterSelections.size === 0 || this.draftFilterSelections.size === allOpts.length) {
      delete this.filterSelections[this.activeFilterColumn];
    } else {
      this.filterSelections[this.activeFilterColumn] = new Set(this.draftFilterSelections);
    }
    this.saveToSession();
    this.updateButtonStyles();
    this.closePopover();
    if (typeof this.onFilterChange === 'function') this.onFilterChange();
  }

  closePopover() {
    if (this.popoverEl) this.popoverEl.classList.add('hidden');
    this.activeFilterColumn = null;
  }
}

TableFilterManager._outsideClickBound = false;
TableFilterManager._activeInstance = null;