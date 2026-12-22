// ═══════════════════════════════════════════════════════════════════════════
// render.js — Main render function (renders current tab into #main)
// ═══════════════════════════════════════════════════════════════════════════
import * as S from './state.js';
import { fmt, today, getNormalPrice, allPubs, allCats } from './helpers.js';
import { totalStock, fifoSim } from './fifo.js';
import { getPoStatus, getPoTotal, getStatusLabel } from './preorder.js';
import * as Laporan from './laporan.js';
import * as LaporanKeuangan from './laporan-keuangan.js';
import * as Shopee from './shopee.js';

export function render() {
  // Preserve focus + cursor position across re-render (search inputs that trigger render on every keystroke)
  const _focusSnapshot = (() => {
    const el = document.activeElement;
    if (!el || !el.id) return null;
    const trackedIds = ['cf-search', 'stok-search-input', 'po-search', 'lk-persediaan-search', 'sale-search'];
    if (!trackedIds.includes(el.id)) return null;
    return { id: el.id, start: el.selectionStart, end: el.selectionEnd };
  })();

  const lowStock = S.books.filter(b => totalStock(b) <= 5);
  const pill = document.getElementById('low-pill');
  const txt  = document.getElementById('low-text');
  if (pill && txt) { pill.classList.toggle('show', lowStock.length > 0); txt.textContent = `${lowStock.length} buku hampir habis`; }

  // Helper: truncate bundle title for mobile-friendly display
  const bundleShort = (x) => {
    if (!x.bundleItems || !x.bundleItems.length) return x.bookTitle;
    const first = x.bundleItems[0];
    const rest = x.bundleItems.length - 1;
    return rest > 0
      ? `${first.bookTitle} ×${first.qty} <span style="color:var(--text3)">+${rest} lainnya</span>`
      : `${first.bookTitle} ×${first.qty}`;
  };
  const bundleFull = (x) => {
    if (!x.bundleItems || !x.bundleItems.length) return x.bookTitle;
    return x.bundleItems.map(i => `${i.bookTitle} ×${i.qty}`).join(' + ');
  };

  const filtered = S.sales.filter(s => s.date >= S.period.from && s.date <= S.period.to);
  const totalRev  = filtered.reduce((s,x) => x.isBundle ? s + (x.finalPrice||x.finalSellPrice||0) : s + x.qty*(x.finalPrice||x.finalSellPrice||0), 0);
  const totalCOGS = filtered.reduce((s,x) => s + x.cogs, 0);
  const totalProfit = totalRev - totalCOGS;
  const overCount  = filtered.filter(s=>s.priceOverride&&!s.isBundle).length;
  const bundleCount = filtered.filter(s=>s.isBundle).length;

  const area = document.getElementById('main');
  if (!area) return;

  // ── DASHBOARD ──────────────────────────────────────────────────────────────
  if (S.currentTab === 'dashboard') {
    area.innerHTML = `
      <div class="page-hdr">
        <div><div class="page-title">Dashboard</div><div class="page-sub">Ringkasan performa toko</div></div>
        <div class="period-bar" style="margin-bottom:0">
          <label>Periode</label>
          <input type="date" value="${S.period.from}" onchange="setPeriodFrom(this.value)">
          <span class="period-sep">—</span>
          <input type="date" value="${S.period.to}" onchange="setPeriodTo(this.value)">
        </div>
      </div>

      <div class="save-notice"><div class="save-dot"></div>Data tersimpan di browser ini · <strong style="color:var(--text2)">${S.books.length} buku</strong> terdaftar</div>

      ${lowStock.length ? `<div class="alert-bar" id="alert-bar-wrap">
        <div class="alert-bar-toggle" onclick="
          const body=document.getElementById('alert-bar-body');
          const chev=document.getElementById('alert-bar-chev');
          body.classList.toggle('open');
          chev.classList.toggle('open');
        ">
          <span>⚠ Stok hampir habis: <strong>${lowStock.length} buku</strong></span>
          <span class="alert-bar-chevron" id="alert-bar-chev">▼</span>
        </div>
        <div class="alert-bar-body" id="alert-bar-body">
          <div class="low-stock-chips" style="margin-top:8px">
            ${lowStock.map(b=>`<span class="low-chip">${b.title} <strong>(${totalStock(b)})</strong></span>`).join('')}
          </div>
        </div>
      </div>` : ''}

      <div class="stat-grid">
        <div class="stat-card">
          <div class="stat-icon" style="background:#dcfce7">💰</div>
          <div class="stat-label">Revenue</div>
          <div class="stat-value" style="color:var(--green)">${fmt(totalRev)}</div>
          <div class="stat-sub">${filtered.reduce((s,x)=>s+x.qty,0)} buku terjual</div>
        </div>
        <div class="stat-card">
          <div class="stat-icon" style="background:#fee2e2">📦</div>
          <div class="stat-label">HPP (FIFO)</div>
          <div class="stat-value" style="color:var(--red)">${fmt(totalCOGS)}</div>
          <div class="stat-sub">Harga modal akurat</div>
        </div>
        <div class="stat-card">
          <div class="stat-icon" style="background:#ede9fe">✨</div>
          <div class="stat-label">Profit Bersih</div>
          <div class="stat-value" style="color:var(--accent)">${fmt(totalProfit)}</div>
          <div class="stat-sub">Margin ${totalRev?Math.round(totalProfit/totalRev*100):0}%</div>
        </div>
        <div class="stat-card">
          <div class="stat-icon" style="background:#ffedd5">🏷️</div>
          <div class="stat-label">Diskon</div>
          <div class="stat-value" style="color:var(--orange)">${overCount}</div>
          <div class="stat-sub">+${bundleCount} bundling</div>
        </div>
      </div>

      <div class="card">
        <div class="card-title">Transaksi Terakhir</div>
        ${filtered.length === 0 ? `<div style="text-align:center;padding:32px;color:var(--text3);font-size:13px">Belum ada transaksi di periode ini</div>` : `
        <div class="table-wrap hide-mobile">
          <table>
            <thead><tr><th>Tanggal</th><th>Buku</th><th>Qty</th><th>Harga Final</th><th>Profit</th><th>Via</th></tr></thead>
            <tbody>
              ${[...filtered].reverse().slice(0,7).map(x => `
                <tr class="${x.isBundle?'bundle-row':''}">
                  <td style="color:var(--text3);white-space:nowrap">${x.date}</td>
                  <td style="font-weight:600">${x.isBundle?`<span class="badge bundle-badge" style="font-size:10px;margin-right:4px">📦</span>`:''}<span style="color:${x.isBundle?'#7c3aed':'inherit'}">${x.isBundle ? bundleShort(x) : x.bookTitle}</span></td>
                  <td>${x.qty}</td>
                  <td>${x.isBundle
                    ? `<strong style="color:#7c3aed">${fmt(x.finalPrice||x.finalSellPrice)}</strong>`
                    : x.priceOverride
                      ? `<strong style="color:var(--orange)">${fmt(x.finalPrice||x.finalSellPrice)}</strong>`
                      : `<strong>${fmt(x.finalPrice||x.finalSellPrice)}</strong>`}</td>
                  <td style="color:var(--green);font-weight:600">${fmt(x.profit)}</td>
                  <td><span class="badge ${x.via==='scan'?'badge-accent':'badge-gray'}">${x.via}</span></td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
        <div class="mobile-cards show-mobile">
          ${[...filtered].reverse().slice(0,7).map(x => `
            <div class="trx-card ${x.isBundle?'trx-bundle':''}">
              <div class="trx-card-top">
                <span class="trx-card-title">${x.isBundle ? `📦 Bundle (${x.qty} buku)` : x.bookTitle}${!x.isBundle && x.qty>1 ? ` ×${x.qty}` : ''}</span>
                <span class="trx-card-date">${x.date}</span>
              </div>
              ${x.isBundle ? `<div class="trx-card-detail">${bundleShort(x)}</div>` : ''}
              <div class="trx-card-bottom">
                <span class="trx-card-price" style="color:${x.isBundle?'#7c3aed':x.priceOverride?'var(--orange)':'var(--text)'}">${fmt(x.finalPrice||x.finalSellPrice)}</span>
                <span class="trx-card-profit">+${fmt(x.profit)}</span>
                <span class="badge ${x.via==='scan'?'badge-accent':'badge-gray'}" style="font-size:10px">${x.via}</span>
              </div>
            </div>`).join('')}
        </div>`}
      </div>`;
  }

  // ── STOK ───────────────────────────────────────────────────────────────────
  if (S.currentTab === 'stok') {
    const pubs = allPubs(), cats = allCats();
    const q = S.stokSearch.toLowerCase().trim();
    const fb = S.books.filter(b => {
      const ms = !q || [b.title, b.author, b.publisher, String(b.barcode||''), b.category].some(v => v?.toLowerCase().includes(q));
      return ms && (!S.stokPub||b.publisher===S.stokPub) && (!S.stokCat||b.category===S.stokCat);
    });

    area.innerHTML = `
      <div class="page-hdr">
        <div><div class="page-title">Stok Buku</div><div class="page-sub">${fb.length} dari ${S.books.length} judul</div></div>
        <div class="page-actions">
          <button class="btn btn-ghost" onclick="openDraftList()" title="${S.drafts?.length ? S.drafts.length+' draft tersimpan' : 'Belum ada draft'}">
            📝 Draft${S.drafts?.length ? ` (${S.drafts.length})` : ''}
          </button>
          <button class="btn btn-ghost" onclick="exportStokExcel()" title="Export buku tampil (sesuai filter) ke Excel">
            ↓ Export Excel
          </button>
          <button class="btn btn-ghost" onclick="toggleImportPanel()" style="${S.showImportPanel?'background:var(--accent-s);color:var(--accent);border-color:var(--accent-t)':''}">
            ↑ Import CSV
          </button>
          <button class="btn btn-primary" onclick="openAddBook()">+ Tambah Buku</button>
        </div>
      </div>

      <!-- IMPORT PANEL (inline, collapsible) -->
      ${S.showImportPanel ? `
      <div class="card" style="border:1.5px solid var(--accent-t);background:linear-gradient(to bottom,var(--accent-s),var(--surface));margin-bottom:20px">

        <!-- Header -->
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:18px">
          <div>
            <div style="font-size:14px;font-weight:700;color:var(--accent)">↑ Import Buku via CSV</div>
            <div style="font-size:12px;color:var(--text3);margin-top:2px">Upload banyak buku sekaligus · barcode duplikat otomatis jadi batch FIFO baru</div>
          </div>
          <button class="btn btn-ghost btn-sm" onclick="toggleImportPanel()">✕ Tutup</button>
        </div>

        <!-- Step 1: Template -->
        <div style="display:flex;align-items:center;gap:14px;padding:12px 16px;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-s);margin-bottom:12px;flex-wrap:wrap">
          <div style="width:28px;height:28px;border-radius:50%;background:var(--accent);color:#fff;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;flex-shrink:0">1</div>
          <div style="flex:1;min-width:180px">
            <div style="font-size:13px;font-weight:600">Download template CSV</div>
            <div style="font-size:11px;color:var(--text3);margin-top:2px">
              Kolom: <code style="background:var(--bg);padding:1px 5px;border-radius:3px">judul</code>
              <code style="background:var(--bg);padding:1px 5px;border-radius:3px">penulis</code>
              <code style="background:var(--bg);padding:1px 5px;border-radius:3px">penerbit</code>
              <code style="background:var(--bg);padding:1px 5px;border-radius:3px">kategori</code>
              <code style="background:var(--bg);padding:1px 5px;border-radius:3px">barcode</code>
              <code style="background:var(--bg);padding:1px 5px;border-radius:3px">harga_beli</code>
              <code style="background:var(--bg);padding:1px 5px;border-radius:3px">harga_normal</code>
              <code style="background:var(--bg);padding:1px 5px;border-radius:3px">stok_awal</code>
            </div>
          </div>
          <button class="btn btn-ghost btn-sm" onclick="downloadTemplate()">↓ Download Template (.xlsx)</button>
        </div>

        <!-- Step 2: Upload -->
        <div style="display:flex;align-items:flex-start;gap:14px;padding:12px 16px;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-s);margin-bottom:${S.importRows.length?'12px':'0'};flex-wrap:wrap">
          <div style="width:28px;height:28px;border-radius:50%;background:${S.importRows.length?'var(--green)':'var(--accent)'};color:#fff;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;flex-shrink:0;margin-top:2px">2</div>
          <div style="flex:1;min-width:180px">
            <div style="font-size:13px;font-weight:600;margin-bottom:8px">${S.importRows.length ? `File dibaca — ${S.importRows.length} baris ditemukan` : 'Upload file CSV'}</div>
            <label style="display:inline-flex;align-items:center;gap:8px;padding:9px 16px;background:var(--bg);border:1.5px dashed var(--border2);border-radius:var(--radius-s);cursor:pointer;font-size:12px;font-weight:500;color:var(--text2);transition:all .15s"
              onmouseover="this.style.borderColor='var(--accent)';this.style.color='var(--accent)'"
              onmouseout="this.style.borderColor='var(--border2)';this.style.color='var(--text2)'">
              📄 Pilih file Excel atau CSV
              <input type="file" accept=".xlsx,.xls,.csv,.ods" style="display:none" onchange="handleImportFile(this)">
            </label>
            ${S.importRows.length ? `
            <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">
              <span class="badge badge-accent">✦ ${S.importRows.filter(r=>r._status==='new').length} buku baru</span>
              <span class="badge badge-blue">+ ${S.importRows.filter(r=>r._status==='batch').length} batch baru</span>
              ${S.importRows.filter(r=>r._status==='error').length ? `<span class="badge badge-red">✕ ${S.importRows.filter(r=>r._status==='error').length} error</span>` : ''}
            </div>` : ''}
          </div>
          ${S.importRows.length ? `<button class="btn btn-ghost btn-sm" onclick="toggleImportPanel()" style="margin-top:2px">Ganti file</button>` : ''}
        </div>

        <!-- Step 3: Preview table -->
        ${S.importRows.length ? `
        <div style="padding:12px 16px;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-s)">
          <div style="display:flex;align-items:center;gap:14px;margin-bottom:14px;flex-wrap:wrap;gap:10px">
            <div style="width:28px;height:28px;border-radius:50%;background:var(--accent);color:#fff;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;flex-shrink:0">3</div>
            <div style="flex:1">
              <div style="font-size:13px;font-weight:600">Review & konfirmasi</div>
              <div style="font-size:11px;color:var(--text3)">${S.importRows.filter(r=>r._checked&&r._status!=='error').length} baris dipilih</div>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              <button class="btn btn-ghost btn-sm" onclick="selectAllImport()">Pilih Semua</button>
              <button class="btn btn-ghost btn-sm" onclick="unselectAllImport()">Batal Semua</button>
              <button class="btn btn-primary btn-sm" onclick="commitImport()" ${S.importRows.filter(r=>r._checked&&r._status!=='error').length===0?'disabled style="opacity:.5;cursor:not-allowed"':''}>
                ✓ Import ${S.importRows.filter(r=>r._checked&&r._status!=='error').length} Buku
              </button>
            </div>
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr>
                <th style="width:32px"></th>
                <th>Judul</th><th>Penerbit</th><th>Barcode</th>
                <th>Modal</th><th>Normal</th><th>Stok</th><th>Status</th>
              </tr></thead>
              <tbody>
                ${S.importRows.map((r,i) => `
                  <tr style="cursor:${r._status!=='error'?'pointer':'default'};${r._status==='error'?'opacity:.5':''}" onclick="${r._status!=='error'?`toggleImportRow(${i})`:''}">
                    <td>
                      ${r._status==='error'
                        ? `<span style="color:var(--red);font-size:15px">✕</span>`
                        : `<input type="checkbox" ${r._checked?'checked':''} onclick="event.stopPropagation();toggleImportRow(${i})" style="width:15px;height:15px;cursor:pointer;accent-color:var(--accent)">`}
                    </td>
                    <td><div style="font-weight:600">${r.judul||'—'}</div>${r.penulis?`<div style="font-size:11px;color:var(--text3)">${r.penulis}</div>`:''}</td>
                    <td style="font-size:12px;color:var(--text2)">${r.penerbit||'—'}</td>
                    <td style="font-family:monospace;font-size:11px;color:var(--text3)">${r.barcode||'—'}</td>
                    <td style="color:var(--text2)">${r.hargaBeli?fmt(r.hargaBeli):'—'}</td>
                    <td style="font-weight:600">${r.hargaNormal?fmt(r.hargaNormal):'—'}</td>
                    <td>${r.stokAwal||0} pcs</td>
                    <td>
                      ${r._status==='new'   ? `<span class="badge badge-green">Buku baru</span>` : ''}
                      ${r._status==='batch' ? `<span class="badge badge-blue">+ Batch baru</span><div style="font-size:10px;color:var(--text3);margin-top:2px">${r._note}</div>` : ''}
                      ${r._status==='error' ? `<span class="badge badge-red">${r._note}</span>` : ''}
                    </td>
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>` : `
        <div style="margin-top:10px;padding:12px 16px;background:var(--surface);border:1px dashed var(--border);border-radius:var(--radius-s);font-size:12px;color:var(--text3);line-height:2">
          <strong style="color:var(--text2)">Tips:</strong>
          Barcode sudah ada → otomatis jadi batch FIFO baru ·
          <code style="background:var(--bg);padding:1px 4px;border-radius:3px">stok_awal</code> &
          <code style="background:var(--bg);padding:1px 4px;border-radius:3px">harga_beli</code> boleh 0 ·
          Upload <strong>.xlsx</strong> langsung dari Excel tanpa perlu convert, atau .csv juga bisa
        </div>`}

        ${S.importDone && !S.importRows.length ? `
        <div style="margin-top:12px;display:flex;align-items:center;gap:10px;padding:12px 16px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:var(--radius-s)">
          <span style="font-size:18px">✅</span>
          <div style="font-size:13px;font-weight:600;color:var(--green)">Import berhasil! Data sudah tersimpan.</div>
          <button class="btn btn-ghost btn-sm" style="margin-left:auto" onclick="toggleImportPanel()">Import lagi</button>
        </div>` : ''}
      </div>` : ''}

      <div class="search-row">
        <div style="position:relative;flex:1;min-width:200px">
          <input
            class="search-input"
            id="stok-search-input"
            placeholder="Cari judul, penulis, penerbit, barcode / ISBN..."
            value="${S.stokSearch}"
            oninput="onSearchInput(this)"
            onkeydown="onSearchKeydown(this,event)"
            style="width:100%;padding-right:${S.stokSearch?'80px':'12px'}"
            autocomplete="off"
          >
          ${S.stokSearch ? `
          <button onclick="clearSearch()"
            style="position:absolute;right:8px;top:50%;transform:translateY(-50%);background:var(--border);border:none;border-radius:4px;padding:2px 8px;font-size:11px;cursor:pointer;color:var(--text2);font-family:inherit">
            ✕ Clear
          </button>` : ''}
        </div>
        <div style="display:flex;align-items:center;gap:6px;padding:7px 12px;background:var(--surface);border:1px solid var(--border2);border-radius:var(--radius-s);font-size:11px;color:var(--text3);white-space:nowrap;cursor:default" title="Klik field search lalu scan barcode dengan scanner fisik">
          <span style="font-size:14px">⌖</span> Scanner ready
        </div>
      </div>

      ${pubs.length ? `<div class="filter-row">
        <span class="filter-label">Penerbit</span>
        <span class="filter-chip ${!S.stokPub?'active':''}" onclick="setStokPub('')">Semua</span>
        ${pubs.map(p=>`<span class="filter-chip ${S.stokPub===p?'active':''}" onclick="setStokPub('${p.replace(/'/g,"\\'")}')">${p}</span>`).join('')}
      </div>` : ''}

      ${cats.length ? `<div class="filter-row">
        <span class="filter-label">Kategori</span>
        <span class="filter-chip ${!S.stokCat?'active':''}" onclick="setStokCat('')">Semua</span>
        ${cats.map(c=>`<span class="filter-chip ${S.stokCat===c?'active':''}" onclick="setStokCat('${c.replace(/'/g,"\\'")}')">${c}</span>`).join('')}
      </div>` : ''}

      ${S.books.length === 0 ? `
        <div class="card" style="text-align:center;padding:48px 24px">
          <div style="font-size:40px;margin-bottom:12px">📚</div>
          <div style="font-size:16px;font-weight:600;color:var(--text);margin-bottom:6px">Belum ada buku</div>
          <div style="font-size:13px;color:var(--text3);margin-bottom:20px">Tambah buku pertama kamu untuk mulai mencatat stok dan penjualan</div>
          <button class="btn btn-primary" onclick="openAddBook()">+ Tambah Buku Pertama</button>
        </div>` :
        fb.length === 0 ? `<div class="card" style="text-align:center;padding:32px;color:var(--text3)">
          <div style="font-size:24px;margin-bottom:8px">🔍</div>
          <div style="font-size:13px;font-weight:600;color:var(--text2);margin-bottom:4px">Tidak ada buku yang cocok</div>
          <div style="font-size:12px">${S.stokSearch ? `Barcode / kata kunci "<strong>${S.stokSearch}</strong>" tidak ditemukan` : 'Coba ubah filter'}</div>
          ${S.stokSearch && S.scannerJustFired ? `<div style="margin-top:12px"><button class="btn btn-primary btn-sm" onclick="openAddBook()">+ Tambah buku baru dengan barcode ini</button></div>` : ''}
        </div>` :
        fb.map(b => {
          const stock = totalStock(b);
          const active = b.batches.filter(bt=>bt.remaining>0).sort((a,c)=>a.date.localeCompare(c.date));
          const nextBP = active.length ? active[0].buyPrice : 0;
          return `
          <div class="book-card">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:8px">
              <div style="flex:1;min-width:200px">
                <div style="font-size:15px;font-weight:700;color:var(--text)">${b.title}</div>
                <div class="book-meta">
                  ${b.author ? `<span style="color:var(--text2);font-size:12px">✍ ${b.author}</span>` : ''}
                  ${b.publisher ? `<span class="badge badge-blue">🏢 ${b.publisher}</span>` : ''}
                  ${b.category ? `<span class="badge badge-gray">${b.category}</span>` : ''}
                  <span style="font-family:monospace;font-size:11px;color:var(--text3)">${b.barcode}</span>
                </div>
                <div style="display:flex;gap:16px;margin-top:10px;font-size:12px;flex-wrap:wrap">
                  ${nextBP ? `<span style="color:var(--text3)">Modal: <strong style="color:var(--text2)">${fmt(nextBP)}</strong></span>` : ''}
                  <span>Normal: <strong style="color:var(--accent)">${fmt(getNormalPrice(b))}</strong></span>
                  ${nextBP ? `<span>Margin: <strong style="color:${getNormalPrice(b)>nextBP?'var(--green)':'var(--red)'}">${Math.round((getNormalPrice(b)-nextBP)/getNormalPrice(b)*100)}%</strong></span>` : ''}
                </div>
              </div>
              <div class="book-actions">
                <span class="badge ${stock<=5?'badge-red':'badge-green'}" style="font-size:12px;padding:4px 10px">${stock} pcs</span>
                <button class="btn btn-ghost btn-sm" onclick='openEditBook(${JSON.stringify(b.id)})'>Edit</button>
                <button class="btn btn-green btn-sm" onclick='openAddRestock(${JSON.stringify(b.id)})'>+ Restock</button>
                <button class="btn btn-ghost btn-sm" onclick='openStokOpname(${JSON.stringify(b.id)})' style="color:var(--amber);border-color:var(--amber-s)">📋 Opname</button>
                <button class="btn btn-danger btn-sm" onclick='deleteBook(${JSON.stringify(b.id)})'>Hapus</button>
              </div>
            </div>
            ${active.length ? `
            <div class="batch-list">
              <div style="font-size:11px;font-weight:600;color:var(--text3);text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px">Antrian Batch FIFO</div>
              ${active.map((bt,i) => `
                <div class="batch-item">
                  <div class="batch-num ${i===0?'next':'later'}">${i+1}</div>
                  <div style="flex:1"><strong>${bt.remaining}</strong> pcs <span style="color:var(--text3)">sisa dari ${bt.qty}</span></div>
                  <div>Beli: <strong>${fmt(bt.buyPrice)}</strong></div>
                  <div style="color:var(--text3)">Masuk: ${bt.date}</div>
                  ${i===0 ? `<span class="badge badge-accent">next</span>` : ''}
                </div>`).join('')}
            </div>` : `<div style="margin-top:10px;font-size:12px;color:var(--red)">⚠ Stok habis</div>`}
          </div>`;
        }).join('')}`;
  }

  // ── SCANNER ────────────────────────────────────────────────────────────────
  if (S.currentTab === 'scanner') {
    area.innerHTML = `
      <div class="page-hdr">
        <div><div class="page-title">Scanner Barcode</div><div class="page-sub">Catat buku masuk atau keluar dengan scan</div></div>
      </div>
      <div class="mode-cards">
        <div class="mode-card ${S.scanMode==='sale'&&!S.scanBundleMode?'active-sale':''}" onclick="setScanModeSale()">
          <div class="mode-card-icon" style="background:var(--green-s)">🛒</div>
          <div class="mode-card-title" style="color:${S.scanMode==='sale'&&!S.scanBundleMode?'var(--green)':'var(--text)'}">Mode Jual</div>
          <div class="mode-card-desc">Scan → stok keluar satuan (FIFO)</div>
        </div>
        <div class="mode-card ${S.scanBundleMode?'active-sale':''}" style="${S.scanBundleMode?'border-color:#7c3aed;background:#fdf4ff':''}" onclick="setScanModeBundle()">
          <div class="mode-card-icon" style="background:#f3e8ff">📦</div>
          <div class="mode-card-title" style="color:${S.scanBundleMode?'#7c3aed':'var(--text)'}">Mode Bundle</div>
          <div class="mode-card-desc">Scan beberapa buku → 1 harga bundle</div>
        </div>
        <div class="mode-card ${S.scanMode==='restock'?'active-restock':''}" onclick="setScanModeRestock()">
          <div class="mode-card-icon" style="background:var(--blue-s)">📥</div>
          <div class="mode-card-title" style="color:${S.scanMode==='restock'?'var(--blue)':'var(--text)'}">Mode Restock</div>
          <div class="mode-card-desc">Scan → batch baru masuk stok</div>
        </div>
      </div>
      ${(S.scanMode||S.scanBundleMode) ? `
      <div class="scan-area">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
          <div style="font-weight:700;color:${S.scanBundleMode?'#7c3aed':S.scanMode==='sale'?'var(--green)':'var(--blue)'}">
            ${S.scanBundleMode?'📦 Mode Bundle Aktif':S.scanMode==='sale'?'🟢 Mode Jual Aktif':'🔵 Mode Restock Aktif'}
          </div>
          <button class="btn btn-ghost btn-sm" onclick="closeScanMode()">Tutup Mode</button>
        </div>
        <div class="field">
          <label>${S.scanBundleMode?'Scan buku satu per satu':'Scan barcode di sini'}</label>
          <input class="inp" id="scan-hw-input" autofocus
            placeholder="${S.scanBundleMode?'Scan buku pertama, lanjut scan buku berikutnya...':'Arahkan scanner atau ketik barcode...'}"
            style="font-size:15px;letter-spacing:2px;font-family:monospace;${S.scanBundleMode?'border-color:#7c3aed;':''}"
            onkeydown="if(event.key==='Enter'){${S.scanBundleMode?'processScanBundle(this.value)':'processScan(this.value)'};this.value=''}">
          <div class="hint" style="margin-top:6px">
            ${S.scanBundleMode
              ? '📦 Scan tiap buku → otomatis masuk list bundle · scan buku sama = qty +1'
              : '💡 Scanner USB/Bluetooth langsung terbaca otomatis · atau klik buku di bawah untuk simulasi'}
          </div>
        </div>

        ${S.scanBundleMode ? `
        <!-- ── BUNDLE SCAN UI ── -->
        <div style="margin-top:4px">
          ${S.scanBundleItems.length ? `
          <div style="margin-bottom:12px">
            <div style="font-size:12px;font-weight:600;color:#7c3aed;margin-bottom:8px">
              📦 Buku dalam bundle (${S.scanBundleItems.length} judul · ${S.scanBundleItems.reduce((s,i)=>s+i.qty,0)} buku):
            </div>
            ${S.scanBundleItems.map(item => {
              const { cogs } = fifoSim(item.book, item.qty);
              return `<div class="bundle-item-row" style="border-color:#e9d5ff">
                <div style="flex:1">
                  <div style="font-weight:600;font-size:13px">${item.book.title}</div>
                  <div style="font-size:11px;color:var(--text3)">HPP FIFO: ${fmt(Math.round(cogs/item.qty))}/pcs · Stok: ${totalStock(item.book)}</div>
                </div>
                <div style="display:flex;align-items:center;gap:6px">
                  <button class="btn btn-ghost btn-xs" onclick='changeScanBundleQty(${JSON.stringify(item.bookId)},-1)'>−</button>
                  <span style="font-weight:700;min-width:20px;text-align:center">${item.qty}</span>
                  <button class="btn btn-ghost btn-xs" onclick='changeScanBundleQty(${JSON.stringify(item.bookId)},+1)'>+</button>
                  <button class="btn btn-danger btn-xs" style="margin-left:4px" onclick='removeScanBundleItem(${JSON.stringify(item.bookId)})'>✕</button>
                </div>
              </div>`;
            }).join('')}

            ${(()=>{
              const totalHPP = S.scanBundleItems.reduce((s,item)=>{ const{cogs}=fifoSim(item.book,item.qty); return s+cogs; }, 0);
              const price = +( document.getElementById('scan-bundle-price')?.value || 0 );
              const profit = price - totalHPP;
              return `<div class="bundle-summary-bar" style="margin-top:10px">
                <div style="flex:1;font-size:12px">
                  <div>Total HPP modal: <strong style="color:var(--red)">${fmt(totalHPP)}</strong></div>
                </div>
                ${price ? `<div style="font-size:12px;text-align:right">
                  <div style="color:var(--text3)">Profit:</div>
                  <div style="font-weight:700;font-size:15px;color:${profit>=0?'var(--green)':'var(--red)'}">${fmt(profit)}</div>
                </div>` : ''}
              </div>`;
            })()}

            <div style="margin-top:12px;background:var(--bg);border:1px solid var(--border);border-radius:var(--radius-s);padding:12px">
              <div class="field" style="margin-bottom:8px">
                <label style="font-size:12px">Harga Jual Total Bundle (Rp) *</label>
                <input class="inp" id="scan-bundle-price" type="number" placeholder="Masukkan harga bundle..."
                  oninput="render()" style="border-color:#7c3aed">
              </div>
              <div class="field" style="margin-bottom:0">
                <label style="font-size:12px">Catatan (opsional)</label>
                <input class="inp" id="scan-bundle-note" placeholder="e.g. paket hemat..." value="">
              </div>
              <div class="field" style="margin-top:8px;margin-bottom:0">
                <label style="font-size:12px">Tanggal</label>
                <input class="inp" id="scan-bundle-date" type="date" value="${today()}" max="${today()}" style="max-width:180px">
              </div>
            </div>

            <div style="display:flex;gap:8px;margin-top:12px">
              <button class="btn btn-primary" style="background:#7c3aed;border-color:#7c3aed" onclick="confirmScanBundle()">
                ✓ Simpan Bundle
              </button>
              <button class="btn btn-ghost" onclick="resetScanBundleList()">Reset List</button>
            </div>
          </div>` : `
          <div style="text-align:center;padding:20px;color:var(--text3);font-size:13px;background:var(--bg);border-radius:var(--radius-s)">
            Scan buku pertama untuk memulai bundle...
          </div>`}

          <!-- Daftar buku untuk klik simulasi (bundle mode) -->
          <div style="margin-top:16px;border-top:1px solid var(--border);padding-top:14px">
            <div style="font-size:11px;font-weight:600;color:var(--text3);text-transform:uppercase;letter-spacing:.5px;margin-bottom:10px">Klik untuk tambah ke bundle</div>
            <div style="display:flex;flex-direction:column;gap:6px">
              ${S.books.filter(b=>totalStock(b)>0).map(b=>`
                <div onclick="processScanBundle('${b.barcode}')"
                  style="cursor:pointer;display:flex;justify-content:space-between;align-items:center;padding:10px 14px;background:var(--bg);border:1px solid ${S.scanBundleItems.find(i=>i.bookId===b.id)?'#7c3aed':'var(--border)'};border-radius:var(--radius-s);transition:all .15s"
                  onmouseover="this.style.borderColor='#7c3aed'" onmouseout="this.style.borderColor='${S.scanBundleItems.find(i=>i.bookId===b.id)?'#7c3aed':'var(--border)'}'">
                  <div>
                    <span style="font-weight:600">${b.title}</span>
                    ${S.scanBundleItems.find(i=>i.bookId===b.id) ? `<span class="badge bundle-badge" style="margin-left:6px;font-size:10px">×${S.scanBundleItems.find(i=>i.bookId===b.id).qty}</span>` : ''}
                  </div>
                  <span class="badge ${totalStock(b)<=5?'badge-red':'badge-green'}">${totalStock(b)}</span>
                </div>`).join('')}
            </div>
          </div>
        </div>` :

        S.scanResult ? `
        <div class="scan-result">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:12px;flex-wrap:wrap;gap:8px">
            <div>
              <div style="font-size:15px;font-weight:700">${S.scanResult.title}</div>
              <div style="font-size:12px;color:var(--text3);margin-top:3px">${S.scanResult.author||''} ${S.scanResult.publisher?`· <span class="badge badge-blue" style="font-size:10px">🏢 ${S.scanResult.publisher}</span>`:''}</div>
            </div>
            <span class="badge ${totalStock(S.scanResult)<=5?'badge-red':'badge-green'}" style="font-size:12px;padding:4px 10px">${totalStock(S.scanResult)} pcs</span>
          </div>

          ${S.scanMode==='sale' ? `
          <div style="background:var(--accent-s);border-radius:var(--radius-s);padding:10px 12px;margin-bottom:12px;font-size:12px;color:var(--accent)">
            <strong>Batch FIFO berikutnya:</strong><br>
            ${S.scanResult.batches.filter(b=>b.remaining>0).sort((a,c)=>a.date.localeCompare(c.date)).slice(0,2).map((bt,i)=>`${i+1}. ${bt.remaining} pcs · Beli ${fmt(bt.buyPrice)} · Masuk ${bt.date}`).join('<br>')}
          </div>` : ''}

          <div style="display:flex;gap:10px;align-items:center;margin-bottom:12px">
            <label style="font-size:12px;font-weight:600;color:var(--text2);white-space:nowrap">Jumlah:</label>
            <input type="number" class="inp" style="width:90px" min="1" value="${S.scanQty}" oninput="setScanQty(+this.value)">
          </div>

          ${S.scanMode==='sale' ? `
          <div class="override-panel">
            <div class="override-title">💰 Harga Jual</div>
            <div style="display:flex;gap:10px;align-items:flex-end">
              <div style="flex:1">
                <div style="font-size:11px;font-weight:600;color:var(--text3);margin-bottom:4px">Harga Normal</div>
                <input class="inp" type="number" value="${getNormalPrice(S.scanResult)}" readonly style="background:var(--bg)">
              </div>
              <div style="flex:1">
                <div style="font-size:11px;font-weight:600;color:var(--text3);margin-bottom:4px">Harga Final <span id="scan-over-tag" style="display:${(S.scanOverPrice!=null&&S.scanOverPrice!==getNormalPrice(S.scanResult))?'inline':'none'};color:var(--orange);font-size:10px">✎ diskon</span></div>
                <input class="inp" type="number"
                  value="${S.scanOverPrice!=null?S.scanOverPrice:getNormalPrice(S.scanResult)}"
                  id="scan-price-final" oninput="onScanPriceInput(this)" style="border-color:var(--accent)">
              </div>
              ${(()=>{const normalP=getNormalPrice(S.scanResult);const d=(S.scanOverPrice!=null?S.scanOverPrice:normalP)-normalP;
                if(d<0)return`<div class="price-diff-pill diff-down" id="scan-diff-pill">${fmt(d)}</div>`;
                if(d>0)return`<div class="price-diff-pill diff-up" id="scan-diff-pill">+${fmt(d)}</div>`;
                return`<div class="price-diff-pill diff-same" id="scan-diff-pill">—</div>`;
              })()}
            </div>
            <div id="scan-note-wrap" style="display:${(S.scanOverPrice!=null&&S.scanOverPrice!==getNormalPrice(S.scanResult))?'block':'none'};margin-top:10px;margin-bottom:0">
            <div class="field" style="margin-bottom:0">
              <label>Catatan <span style="color:var(--text3);font-weight:400">(wajib diisi)</span></label>
              <input class="inp" placeholder="e.g. diskon, harga event..." id="scan-note-input" value="${S.scanOverNote}" oninput="onScanNoteInput(this)">
            </div>
            </div>
          </div>

          ${(()=>{
            const fp=S.scanOverPrice!=null?S.scanOverPrice:getNormalPrice(S.scanResult);
            const{cogs,details}=fifoSim(S.scanResult,S.scanQty);
            const rev=S.scanQty*fp,profit=rev-cogs;
            return`<div class="preview-box" style="margin-top:10px">
              <strong>Preview FIFO:</strong><br>${details.map(d=>`Batch ${d.batchDate}: ${d.qty} × ${fmt(d.buyPrice)}`).join('<br>')}
              <div class="preview-stats">
                <div><div class="preview-stat-label">Revenue</div><div class="preview-stat-value" style="color:var(--green)" id="scan-prev-rev">${fmt(rev)}</div></div>
                <div><div class="preview-stat-label">HPP</div><div class="preview-stat-value" style="color:var(--red)" id="scan-prev-hpp">${fmt(cogs)}</div></div>
                <div><div class="preview-stat-label">Profit</div><div class="preview-stat-value" style="color:${profit>=0?'var(--green)':'var(--red)'}" id="scan-prev-prof">${fmt(profit)}</div></div>
              </div>
            </div>`;
          })()}` : ''}

          <div style="display:flex;gap:8px;margin-top:14px;align-items:flex-end">
            <button class="btn ${S.scanMode==='sale'?'btn-primary':'btn-green'}" onclick="confirmScan()">
              ✓ Konfirmasi ${S.scanMode==='sale'?'Jual':'Restock'}
            </button>
            <button class="btn btn-ghost" onclick="cancelScanResult()">Batal</button>
            ${S.scanMode==='sale'?`<div class="field" style="margin-bottom:0;margin-left:auto"><label style="font-size:11px">Tanggal</label><input class="inp" id="scan-sale-date" type="date" value="${today()}" max="${today()}" style="max-width:160px;font-size:12px"></div>`:''}
          </div>
        </div>` : ''}

        ${!S.scanBundleMode ? `<div style="margin-top:16px;border-top:1px solid var(--border);padding-top:14px">
          <div style="font-size:11px;font-weight:600;color:var(--text3);text-transform:uppercase;letter-spacing:.5px;margin-bottom:10px">Klik untuk simulasi scan</div>
          <div style="display:flex;flex-direction:column;gap:6px">
            ${S.books.map(b=>`
              <div onclick="processScan('${b.barcode}')" style="cursor:pointer;display:flex;justify-content:space-between;align-items:center;padding:10px 14px;background:var(--bg);border:1px solid var(--border);border-radius:var(--radius-s);transition:all .15s" onmouseover="this.style.borderColor='var(--accent)'" onmouseout="this.style.borderColor='var(--border)'">
                <div>
                  <span style="font-weight:600">${b.title}</span>
                  ${b.publisher?`<span class="badge badge-blue" style="font-size:10px;margin-left:6px">${b.publisher}</span>`:''}
                </div>
                <div style="display:flex;gap:8px;align-items:center">
                  <span style="font-family:monospace;font-size:11px;color:var(--text3)">${b.barcode}</span>
                  <span class="badge ${totalStock(b)<=5?'badge-red':'badge-green'}">${totalStock(b)}</span>
                </div>
              </div>`).join('')}
          </div>
        </div>` : ''}
      </div>` : `
      <div class="card" style="text-align:center;padding:40px 24px;color:var(--text3)">
        <div style="font-size:36px;margin-bottom:12px">📷</div>
        <div style="font-size:14px;font-weight:600;color:var(--text2);margin-bottom:4px">Pilih mode di atas untuk mulai scan</div>
        <div style="font-size:12px">Mode Jual untuk catat penjualan · Mode Restock untuk catat barang masuk</div>
      </div>`}`;
  }

  // ── PENJUALAN ──────────────────────────────────────────────────────────────
  if (S.currentTab === 'penjualan') {
    // Pencarian buku: semua kata harus ada di judul, atau barcode cocok. Bundle dicek per isi.
    const saleWords = S.saleSearch.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const barcodeById = saleWords.length ? new Map(S.books.map(b => [String(b.id), String(b.barcode || '').toLowerCase()])) : null;
    const hitBook = it => {
      const title = String(it.bookTitle || '').toLowerCase();
      return saleWords.every(w => title.includes(w)) || (barcodeById.get(String(it.bookId)) || '').includes(saleWords.join(' '));
    };
    const saleItems = x => x.isBundle && x.bundleItems?.length ? x.bundleItems : [x];
    const penjualanFiltered = S.sales.filter(s => s.date >= S.period.from && s.date <= S.period.to
      && (!saleWords.length || saleItems(s).some(hitBook)));
    const hitQty = saleWords.length ? penjualanFiltered.reduce((n, x) => n + saleItems(x).filter(hitBook).reduce((q, i) => q + (Number(i.qty) || 0), 0), 0) : 0;
    // Saat mencari, buku yang cocok ditampilkan duluan di baris bundle (sisanya "+N lainnya")
    const hitFirst = x => saleWords.length && x.bundleItems?.length
      ? { ...x, bundleItems: [...x.bundleItems.filter(hitBook), ...x.bundleItems.filter(i => !hitBook(i))] } : x;
    const bsRows = S.bulkSalesRows;
    const bsValid = bsRows.filter(r => r._status !== 'error');
    const bsError = bsRows.filter(r => r._status === 'error');
    const bsChecked = bsRows.filter(r => r._checked && r._status !== 'error');

    area.innerHTML = `
      <div class="page-hdr">
        <div><div class="page-title">Riwayat Penjualan</div><div class="page-sub">${penjualanFiltered.length} transaksi periode ini${saleWords.length ? ` · ${hitQty} pcs buku yang dicari` : ''} · hapus = stok kembali</div></div>
        <div class="page-actions">
          <button class="btn btn-ghost" onclick="toggleBulkSalesPanel()" style="${S.showBulkSalesPanel?'background:#dbeafe;color:#2563eb;border-color:#93c5fd':'background:#eff6ff;color:#2563eb;border-color:#bfdbfe'}">
            📤 Upload Bulk
          </button>
          <button class="btn btn-ghost" onclick="openSaleManual()">+ Catat Manual</button>
          <button class="btn btn-ghost" onclick="openBundleModal()" style="background:#f3e8ff;color:#7c3aed;border-color:#e9d5ff">📦 Bundling</button>
          <button class="btn btn-primary" onclick="goTab('scanner')">⌖ Scanner</button>
        </div>
      </div>

      <!-- BULK SALES PANEL (inline, collapsible) -->
      ${S.showBulkSalesPanel ? `
      <div class="card" style="border:1.5px solid #bfdbfe;background:linear-gradient(to bottom,#eff6ff,var(--surface));margin-bottom:20px">

        <!-- Header -->
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:18px">
          <div>
            <div style="font-size:14px;font-weight:700;color:#2563eb">📤 Upload Penjualan Bulk</div>
            <div style="font-size:12px;color:var(--text3);margin-top:2px">Upload data penjualan event sekaligus · lookup by barcode · FIFO otomatis</div>
          </div>
          <button class="btn btn-ghost btn-sm" onclick="toggleBulkSalesPanel()">✕ Tutup</button>
        </div>

        <!-- Step 1: Template -->
        <div style="display:flex;align-items:center;gap:14px;padding:12px 16px;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-s);margin-bottom:12px;flex-wrap:wrap">
          <div style="width:28px;height:28px;border-radius:50%;background:#2563eb;color:#fff;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;flex-shrink:0">1</div>
          <div style="flex:1;min-width:180px">
            <div style="font-size:13px;font-weight:600">Download template</div>
            <div style="font-size:11px;color:var(--text3);margin-top:2px">
              Kolom: <code style="background:var(--bg);padding:1px 5px;border-radius:3px">barcode</code>
              <code style="background:var(--bg);padding:1px 5px;border-radius:3px">qty</code>
              <code style="background:var(--bg);padding:1px 5px;border-radius:3px">harga_jual</code>
              <code style="background:var(--bg);padding:1px 5px;border-radius:3px">tanggal</code>
              <code style="background:var(--bg);padding:1px 5px;border-radius:3px">catatan</code>
              <code style="background:var(--bg);padding:1px 5px;border-radius:3px">customer</code>
            </div>
          </div>
          <button class="btn btn-ghost btn-sm" onclick="downloadBulkSalesTemplate()">↓ Download Template (.xlsx)</button>
        </div>

        <!-- Step 2: Upload -->
        <div style="display:flex;align-items:flex-start;gap:14px;padding:12px 16px;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-s);margin-bottom:${bsRows.length?'12px':'0'};flex-wrap:wrap">
          <div style="width:28px;height:28px;border-radius:50%;background:${bsRows.length?'var(--green)':'#2563eb'};color:#fff;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;flex-shrink:0;margin-top:2px">2</div>
          <div style="flex:1;min-width:180px">
            <div style="font-size:13px;font-weight:600;margin-bottom:8px">${bsRows.length ? `File dibaca — ${bsRows.length} baris ditemukan` : 'Upload file Excel atau CSV'}</div>
            <label style="display:inline-flex;align-items:center;gap:8px;padding:9px 16px;background:var(--bg);border:1.5px dashed var(--border2);border-radius:var(--radius-s);cursor:pointer;font-size:12px;font-weight:500;color:var(--text2);transition:all .15s"
              onmouseover="this.style.borderColor='#2563eb';this.style.color='#2563eb'"
              onmouseout="this.style.borderColor='var(--border2)';this.style.color='var(--text2)'">
              📄 Pilih file Excel atau CSV
              <input type="file" accept=".xlsx,.xls,.csv,.ods,.tsv" style="display:none" onchange="handleBulkSalesFile(this)">
            </label>
            ${bsRows.length ? `
            <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">
              <span class="badge badge-green">✓ ${bsValid.length} valid</span>
              ${bsError.length ? `<span class="badge badge-red">✕ ${bsError.length} error</span>` : ''}
            </div>` : ''}
          </div>
          ${bsRows.length ? `<button class="btn btn-ghost btn-sm" onclick="toggleBulkSalesPanel()" style="margin-top:2px">Ganti file</button>` : ''}
        </div>

        <!-- Step 3: Preview table -->
        ${bsRows.length ? `
        <div style="padding:12px 16px;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-s)">
          <div style="display:flex;align-items:center;gap:14px;margin-bottom:14px;flex-wrap:wrap;gap:10px">
            <div style="width:28px;height:28px;border-radius:50%;background:#2563eb;color:#fff;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;flex-shrink:0">3</div>
            <div style="flex:1">
              <div style="font-size:13px;font-weight:600">Review & konfirmasi</div>
              <div style="font-size:11px;color:var(--text3)">${bsChecked.length} baris dipilih</div>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              <button class="btn btn-ghost btn-sm" onclick="selectAllBulkSales()">Pilih Semua</button>
              <button class="btn btn-ghost btn-sm" onclick="unselectAllBulkSales()">Batal Semua</button>
              <button class="btn btn-primary btn-sm" onclick="processBulkSales()" ${bsChecked.length===0?'disabled style="opacity:.5;cursor:not-allowed"':''}>
                ✓ Proses ${bsChecked.length} Transaksi
              </button>
            </div>
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr>
                <th style="width:32px"></th>
                <th>Barcode</th><th>Judul</th><th>Qty</th>
                <th>Harga Jual</th><th>Tanggal</th><th>Customer</th><th>Status</th>
              </tr></thead>
              <tbody>
                ${(() => {
                  // Pre-compute grouped customer keys (count > 1 among checked+valid)
                  // for visual hint in preview — mirrors processBulkSales logic.
                  const cnt = {};
                  bsRows.filter(r => r._checked && r._status !== 'error').forEach(r => {
                    const k = (r.customer||'').toLowerCase().trim();
                    if (k) cnt[k] = (cnt[k]||0) + 1;
                  });
                  return bsRows.map((r,i) => {
                  const book = r._book;
                  const normalP = book ? getNormalPrice(book) : 0;
                  const displayPrice = r.harga_jual || normalP;
                  const custKey = (r.customer||'').toLowerCase().trim();
                  const isGrouped = custKey && cnt[custKey] > 1;
                  return `
                  <tr style="cursor:${r._status!=='error'?'pointer':'default'};${r._status==='error'?'opacity:.5':''}" onclick="${r._status!=='error'?`toggleBulkSalesRow(${i})`:''}">
                    <td>
                      ${r._status==='error'
                        ? `<span style="color:var(--red);font-size:15px">✕</span>`
                        : `<input type="checkbox" ${r._checked?'checked':''} onclick="event.stopPropagation();toggleBulkSalesRow(${i})" style="width:15px;height:15px;cursor:pointer;accent-color:#2563eb">`}
                    </td>
                    <td style="font-family:monospace;font-size:11px;color:var(--text3)">${r.barcode||'—'}</td>
                    <td style="font-weight:600">${book ? book.title : '<span style="color:var(--red)">—</span>'}</td>
                    <td>${r.qty}</td>
                    <td>${book ? fmt(displayPrice) : '—'}</td>
                    <td style="font-size:12px;color:var(--text3)">${r.tanggal || today()}</td>
                    <td style="font-size:12px">${r.customer ? `${r.customer}${isGrouped ? ' <span class="badge" style="font-size:10px;padding:1px 5px;background:#f3e8ff;color:#7c3aed">grup</span>' : ''}` : '<span style="color:var(--text3)">—</span>'}</td>
                    <td>
                      ${r._status==='valid'   ? `<span class="badge badge-green">✓ Valid</span>` : ''}
                      ${r._status==='warning' ? `<span class="badge badge-orange">⚠ ${r._error}</span>` : ''}
                      ${r._status==='error'   ? `<span class="badge badge-red">${r._error}</span>` : ''}
                    </td>
                  </tr>`;
                }).join('');
                })()}
              </tbody>
            </table>
          </div>
        </div>` : `
        <div style="margin-top:10px;padding:12px 16px;background:var(--surface);border:1px dashed var(--border);border-radius:var(--radius-s);font-size:12px;color:var(--text3);line-height:2">
          <strong style="color:var(--text2)">Tips:</strong>
          <code style="background:var(--bg);padding:1px 4px;border-radius:3px">harga_jual</code> kosong → pakai harga normal ·
          <code style="background:var(--bg);padding:1px 4px;border-radius:3px">tanggal</code> kosong → pakai hari ini ·
          Upload <strong>.xlsx</strong> langsung dari Excel, atau .csv juga bisa
        </div>`}

        ${S.bulkSalesDone && !bsRows.length ? `
        <div style="margin-top:12px;display:flex;align-items:center;gap:10px;padding:12px 16px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:var(--radius-s)">
          <span style="font-size:18px">✅</span>
          <div style="font-size:13px;font-weight:600;color:var(--green)">Bulk upload berhasil! Transaksi sudah tercatat.</div>
          <button class="btn btn-ghost btn-sm" style="margin-left:auto" onclick="toggleBulkSalesPanel()">Upload lagi</button>
        </div>` : ''}
      </div>` : ''}

      <div class="period-bar" style="margin-bottom:16px">
        <label>Periode</label>
        <input type="date" value="${S.period.from}" onchange="setPeriodFrom(this.value)">
        <span class="period-sep">—</span>
        <input type="date" value="${S.period.to}" onchange="setPeriodTo(this.value)">
        <input class="inp" id="sale-search" type="text" placeholder="🔍 Cari judul buku / barcode…" autocomplete="off" style="flex:1;min-width:200px;width:auto"
          value="${S.saleSearch.replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;')}" oninput="setSaleSearch(this.value)">
        ${S.saleSearch ? `<button class="btn btn-ghost btn-sm" onclick="setSaleSearch('')">✕ Kosongkan</button>` : ''}
      </div>
      ${penjualanFiltered.length === 0 ? `
        <div class="card" style="text-align:center;padding:48px 24px">
          <div style="font-size:36px;margin-bottom:12px">💳</div>
          <div style="font-size:15px;font-weight:600;margin-bottom:6px">${S.sales.length === 0 ? 'Belum ada transaksi' : saleWords.length ? 'Buku ini tidak ada di penjualan periode ini' : 'Tidak ada transaksi di periode ini'}</div>
          <div style="font-size:13px;color:var(--text3);margin-bottom:20px">${S.sales.length === 0 ? 'Catat penjualan manual atau gunakan scanner' : saleWords.length ? 'Coba kata kunci lain atau ubah rentang tanggal di atas' : 'Coba ubah rentang tanggal di atas'}</div>
          ${S.sales.length === 0 ? `<div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap">
            <button class="btn btn-ghost" onclick="toggleBulkSalesPanel()" style="background:#eff6ff;color:#2563eb;border-color:#bfdbfe">📤 Upload Bulk</button>
            <button class="btn btn-ghost" onclick="openSaleManual()">+ Catat Manual</button>
            <button class="btn btn-ghost" onclick="openBundleModal()" style="background:#f3e8ff;color:#7c3aed;border-color:#e9d5ff">📦 Bundling</button>
            <button class="btn btn-primary" onclick="goTab('scanner')">⌖ Buka Scanner</button>
          </div>` : ''}
        </div>` : `
      <div class="card">
        <div class="table-wrap">
          <table>
            <thead><tr><th>Tanggal</th><th>Buku / Bundle</th><th>Qty</th><th>Modal/pcs</th><th>Harga Final</th><th>Profit</th><th>Via</th><th>Catatan</th><th></th></tr></thead>
            <tbody>
              ${[...penjualanFiltered].reverse().map(x => {
                const returCount = (x.returLog || []).reduce((s,r)=>s+(r.qty||0),0);
                const returBadge = returCount > 0
                  ? `<span class="badge badge-orange" style="font-size:10px;margin-left:4px" title="${(x.returLog||[]).map(r=>`${r.date} ${r.bookTitle} ×${r.qty} (${r.returnedToStock?'balik':'hilang'}) refund ${fmt(r.refundAmount)}`).join(' · ').replace(/"/g,'&quot;')}">↩ ${returCount}</span>`
                  : '';
                if (x.isBundle) {
                  return `
                    <tr class="bundle-row">
                      <td style="color:var(--text3);white-space:nowrap">${x.date}</td>
                      <td><span class="badge bundle-badge" style="font-size:10px;margin-right:4px">📦</span><strong style="color:#7c3aed" title="${bundleFull(x)}">${bundleShort(hitFirst(x))}</strong>${returBadge}</td>
                      <td style="color:#7c3aed;font-size:12px">${x.qty} buku</td>
                      <td style="color:var(--text2);font-size:12px">${fmt(Math.round((x.cogs||0)/(x.qty||1)))}</td>
                      <td><strong style="color:#7c3aed">${fmt(x.finalPrice||x.finalSellPrice)}</strong></td>
                      <td style="color:var(--green);font-weight:600;white-space:nowrap">${fmt(x.profit)}</td>
                      <td><span class="badge badge-gray">${x.via}</span></td>
                      <td style="color:var(--text3);font-size:12px;max-width:120px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${x.editNote ? 'Edit: '+x.editNote.replace(/"/g,'&quot;') : ''}">${x.editNote ? '<span style="color:var(--amber)" title="Pernah di-edit">✎ </span>' : ''}${x.note||'—'}</td>
                      <td style="white-space:nowrap">
                        <button class="btn btn-ghost btn-xs" title="Edit harga modal/final" onclick='openEditSaleModal(${JSON.stringify(x.id)})'>Edit</button>
                        <button class="btn btn-ghost btn-xs" style="color:var(--orange)" title="Catat retur (buku balik/hilang)" onclick='openReturModal(${JSON.stringify(x.id)})'>↩ Retur</button>
                        <button class="btn btn-danger btn-xs" onclick='deleteSaleBundle(${JSON.stringify(x.id)})'>Hapus</button>
                      </td>
                    </tr>`;
                }
                return `
                  <tr>
                    <td style="color:var(--text3);white-space:nowrap">${x.date}</td>
                    <td style="font-weight:600">${x.bookTitle}${returBadge}</td>
                    <td>${x.qty}</td>
                    <td style="color:var(--text2);font-size:12px">${fmt(x.buyPrice||Math.round((x.cogs||0)/(x.qty||1)))}</td>
                    <td>${x.priceOverride
                      ? `<strong style="color:var(--orange)">${fmt(x.finalPrice||x.finalSellPrice)}</strong> <span class="badge badge-orange" style="font-size:10px">diskon</span>`
                      : `<strong>${fmt(x.finalPrice||x.finalSellPrice)}</strong>`}</td>
                    <td style="color:var(--green);font-weight:600;white-space:nowrap">${fmt(x.profit)}</td>
                    <td><span class="badge ${x.via==='scan'?'badge-accent':'badge-gray'}">${x.via}</span></td>
                    <td style="color:var(--text3);font-size:12px;max-width:120px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${x.note||'—'}</td>
                    <td style="white-space:nowrap">
                      <button class="btn btn-ghost btn-xs" title="Edit harga modal/final" onclick='openEditSaleModal(${JSON.stringify(x.id)})'>Edit</button>
                      <button class="btn btn-ghost btn-xs" style="color:var(--orange)" title="Catat retur (buku balik/hilang)" onclick='openReturModal(${JSON.stringify(x.id)})'>↩ Retur</button>
                      <button class="btn btn-danger btn-xs" onclick='deleteSale(${JSON.stringify(x.id)})' title="Hapus transaksi & kembalikan stok">Hapus</button>
                    </td>
                  </tr>`;
              }).join('')}
            </tbody>
          </table>
      </div>`}`;
  }

  // ── RESTOCK ────────────────────────────────────────────────────────────────
  if (S.currentTab === 'restock') {
    area.innerHTML = `
      <div class="page-hdr">
        <div><div class="page-title">Restock / Buku Masuk</div><div class="page-sub">${S.restocks.length} riwayat masuk</div></div>
      </div>
      ${S.restocks.length === 0 ? `
        <div class="card" style="text-align:center;padding:48px 24px">
          <div style="font-size:36px;margin-bottom:12px">📥</div>
          <div style="font-size:15px;font-weight:600;margin-bottom:6px">Belum ada restock</div>
          <div style="font-size:13px;color:var(--text3)">Tambahkan stok dari halaman Stok Buku atau gunakan Scanner mode Restock</div>
        </div>` : `
      <div class="card">
        <div class="table-wrap">
          <table>
            <thead><tr><th>Tanggal</th><th>Buku</th><th>Qty Masuk</th><th>Harga Beli</th><th>Total Modal</th><th></th></tr></thead>
            <tbody>
              ${[...S.restocks].reverse().map(x => `
                <tr>
                  <td style="color:var(--text3)">${x.date}</td>
                  <td style="font-weight:600">${x.bookTitle}</td>
                  <td><span class="badge badge-blue">+${x.qty}</span></td>
                  <td>${fmt(x.buyPrice)}</td>
                  <td style="font-weight:600">${fmt(x.qty*x.buyPrice)}</td>
                  <td><button class="btn btn-danger btn-xs" onclick='deleteRestock(${JSON.stringify(x.id)})'>Hapus</button></td>
                </tr>`).join('')}
            </tbody>
          </table>
      </div>`}`;
  }

  // ── SHOPEE ─────────────────────────────────────────────────────────────────
  if (S.currentTab === 'shopee') {
    const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const dayLabel = d => d
      ? new Date(d+'T00:00:00').toLocaleDateString('id-ID', { weekday:'long', day:'numeric', month:'short', year:'numeric' })
      : 'Belum dikirim';
    const sh = S.shopee;
    const head = `
      <div class="page-hdr">
        <div><div class="page-title">Shopee</div><div class="page-sub">Pesanan Shopee → transaksi Penjualan · ${sh.loaded ? `data terakhir ditarik ${esc(Shopee.lastPulled(sh.orders) || '—')}` : 'data belum termuat'}</div></div>
        <div class="period-bar" style="margin-bottom:0">
          <label>Mulai dari</label>
          <input type="date" value="${S.shopeeFrom}" onchange="setShopeeFrom(this.value)">
          <button class="btn btn-primary btn-sm" ${S.shopeePulling || !sh.mapLoaded ? 'disabled' : ''} onclick="shopeePullNow()">${S.shopeePulling ? '⏳ Menarik… (±30 detik)' : '🔄 Tarik sekarang'}</button>
        </div>
      </div>`;

    if (!sh.loaded) {
      area.innerHTML = head + `
        <div class="card" style="text-align:center;padding:48px 24px">
          <div style="font-size:36px;margin-bottom:12px">🛒</div>
          <div style="font-size:15px;font-weight:600;margin-bottom:6px">Data Shopee belum termuat</div>
          <div style="font-size:13px;color:var(--text3)">Data Shopee hanya diambil dari Google Sheets saat app dibuka. Refresh app saat online.</div>
        </div>`;
      return;
    }

    const V = Shopee.buildView({ orders: sh.orders, links: sh.links, map: sh.map, books: S.books, sales: S.sales, from: S.shopeeFrom });
    const stateBadge = p => {
      if (p.state === 'ready')       return '<span class="badge badge-green">✅ Siap dicatat</span>';
      if (p.state === 'unmapped')    return '<span class="badge badge-amber">⚠️ Belum dipetakan</span>';
      if (p.state === 'nonet')       return '<span class="badge badge-amber">⚠️ Net belum ada</span>';
      if (p.state === 'held')        return `<span class="badge badge-gray">⏸ Ditahan (${esc(p.o.status)})</span>`;
      if (p.state === 'missingbook') return '<span class="badge badge-red">⚠️ Buku di mapping tidak ditemukan</span>';
      if (p.state === 'short')       return p.shortages.map(s => `<span class="badge badge-red">⚠️ Stok kurang: ${esc(s.title)} kurang ${s.short}</span>`).join(' ');
      return '';
    };
    const bookTitle = id => S.books.find(b => String(b.id) === String(id))?.title || `#${id}`;
    const mapLink = (key, label) => `<a href="javascript:void(0)" style="color:var(--accent);font-weight:600;white-space:nowrap" onclick='openShopeeMap(${JSON.stringify(key)})'>${label}</a>`;
    const lineText = l => `${l.mapped ? '✅' : '⚠️'} ${esc(l.itemName)}${l.modelName ? ` <span style="color:var(--text3)">· ${esc(l.modelName)}</span>` : ''} ×${l.qty}
      ${l.mapped
        ? `<div style="color:var(--text3);padding-left:20px">→ ${l.mapped.map(b => `${esc(bookTitle(b.bookId))} ×${b.qty}`).join(' + ')} · ${mapLink(l.key, 'ubah')}</div>`
        : ` · ${mapLink(l.key, 'petakan')}`}`;
    // Rincian kartu "Belum dicatat": status selain siap (yang siap sudah di kartu sebelah)
    const stateLabels = [['short', 'stok kurang', 'var(--red)'], ['unmapped', 'belum dipetakan', 'var(--amber)'], ['nonet', 'net belum ada', 'var(--amber)'], ['missingbook', 'buku tidak ditemukan', 'var(--red)'], ['held', 'ditahan', 'var(--text2)']];
    const stateBreakdown = stateLabels.filter(([k]) => V.summary.byState[k])
      .map(([k, label, color]) => `<span style="color:${color};font-weight:600">${V.summary.byState[k]} ${label}</span>`).join(' · ');
    // Filter tanggal bagian 2: default tanggal terlama; kalau tanggal pilihan sudah habis → tanggal terlama
    const dayKeys = V.groups.map(g => g.date || 'none');
    const dayFilter = Shopee.resolveDay(V.groups, S.shopeeDateFilter);
    const dayIdx = dayKeys.indexOf(dayFilter);
    const shownGroups = dayFilter === 'all' ? V.groups : V.groups.filter(g => (g.date || 'none') === dayFilter);
    const shownReady = shownGroups.reduce((s, g) => s + g.items.filter(p => p.state === 'ready').length, 0);
    const reasonText = { batal: 'Batal / retur setelah dicatat → cek Retur', selisih: 'Net final beda dengan yang dicatat', status: 'Status belum dikenal' };
    const adjText = c => {
      const sisa = -c.adj.amount - c.adj.refunded;
      return `<strong>Penyesuaian ${c.adj.amount < 0 ? '−' : '+'}${fmt(Math.abs(c.adj.amount))}</strong> setelah dana cair
        <div style="font-size:12px;color:var(--text3)">Penghasilan akhir ${fmt(c.o.netIncome + c.adj.amount)}${c.adj.refunded ? ` · di Retur ${fmt(c.adj.refunded)}, ${sisa > 0 ? 'kurang' : 'lebih'} ${fmt(Math.abs(sisa))}` : ''}</div>
        <div style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap">
          ${c.adj.amount < 0 ? `<button class="btn btn-primary btn-xs" onclick='openReturModal(${JSON.stringify(c.sale.id)})'>↩ Retur</button>` : ''}
          <button class="btn btn-ghost btn-xs" onclick='shopeeAdjDone(${JSON.stringify(c.o.orderSn)})'>Tandai beres</button>
        </div>`;
    };

    area.innerHTML = head + `
      ${V.manualSince ? `<div class="alert-bar"><span>⚠ Ada <strong>${V.manualSince} transaksi Penjualan</strong> dengan catatan "shopee" sejak ${S.shopeeFrom}. Pastikan pesanan itu tidak dicatat dua kali — atau geser tanggal "Mulai dari".</span></div>` : ''}

      <div class="stat-grid">
        <div class="stat-card">
          <div class="stat-icon" style="background:#ffedd5">🧾</div>
          <div class="stat-label">Belum dicatat</div>
          <div class="stat-value">${V.summary.unrecorded}</div>
          <div class="stat-sub">Net ${fmt(V.summary.unrecordedNet)}</div>
          ${stateBreakdown ? `<div class="stat-sub" style="margin-top:4px">${stateBreakdown}</div>` : ''}
        </div>
        <div class="stat-card">
          <div class="stat-icon" style="background:#dcfce7">✅</div>
          <div class="stat-label">Siap dicatat</div>
          <div class="stat-value" style="color:var(--green)">${V.summary.ready}</div>
          <div class="stat-sub">Net ${fmt(V.summary.readyNet)}</div>
        </div>
        <div class="stat-card">
          <div class="stat-icon" style="background:#fef3c7">🔗</div>
          <div class="stat-label">Listing belum dipetakan</div>
          <div class="stat-value" style="color:var(--amber)">${V.summary.unmappedListings}</div>
          <div class="stat-sub">Petakan sekali, berlaku semua tanggal</div>
        </div>
        <div class="stat-card">
          <div class="stat-icon" style="background:#fee2e2">🔍</div>
          <div class="stat-label">Perlu dicek</div>
          <div class="stat-value" style="color:var(--red)">${V.summary.needCheck}</div>
          <div class="stat-sub">Batal / selisih / penyesuaian</div>
        </div>
      </div>

      <div class="card">
        <div class="card-title">1. Listing belum dipetakan <span style="color:var(--text3);font-weight:400">· urut jumlah pesanan terbanyak</span></div>
        ${V.unmapped.length === 0 ? '<div style="color:var(--text3);font-size:13px">Semua listing sudah dipetakan 🎉</div>' : `
        <div class="table-wrap">
          <table>
            <thead><tr><th>Listing Shopee</th><th>Pesanan</th><th>Qty</th><th>Saran buku</th><th></th></tr></thead>
            <tbody>
              ${V.unmapped.map(u => `
                <tr>
                  <td style="font-weight:600">${esc(u.itemName)}${u.modelName ? `<div style="font-weight:400;color:var(--text3);font-size:12px">${esc(u.modelName)}</div>` : ''}</td>
                  <td>${u.orderCount}</td>
                  <td>${u.qty}</td>
                  <td style="font-size:12px;color:var(--text2)">${u.suggestions.length ? u.suggestions.map(b => esc(b.title)).join('<br>') : '<span style="color:var(--text3)">—</span>'}</td>
                  <td><button class="btn btn-primary btn-sm" onclick='openShopeeMap(${JSON.stringify(u.key)})'>Petakan</button></td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>`}
      </div>

      <div class="card">
        <div class="card-title">2. Pesanan per tanggal kirim <span style="color:var(--text3);font-weight:400">· terlama dulu</span></div>
        ${V.groups.length === 0 ? '<div style="color:var(--text3);font-size:13px">Tidak ada pesanan yang belum dicatat</div>' : `
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:12px">
            <button class="btn btn-ghost btn-sm" ${dayIdx <= 0 ? 'disabled' : ''} onclick='setShopeeDate(${JSON.stringify(dayKeys[dayIdx - 1] || '')})'>←</button>
            <select class="inp" style="width:auto;min-width:260px" onchange="setShopeeDate(this.value)">
              ${V.groups.map(g => {
                const k = g.date || 'none';
                const ready = g.items.filter(p => p.state === 'ready').length;
                return `<option value="${k}" ${k === dayFilter ? 'selected' : ''}>${dayLabel(g.date)} · ${g.items.length} pesanan · ${ready} siap</option>`;
              }).join('')}
              <option value="all" ${dayFilter === 'all' ? 'selected' : ''}>Semua tanggal · ${V.summary.unrecorded} pesanan</option>
            </select>
            <button class="btn btn-ghost btn-sm" ${dayIdx < 0 || dayIdx >= dayKeys.length - 1 ? 'disabled' : ''} onclick='setShopeeDate(${JSON.stringify(dayKeys[dayIdx + 1] || '')})'>→</button>
            <button class="btn btn-green btn-sm" style="margin-left:auto" ${shownReady ? '' : 'disabled'} onclick="openShopeeCatatSemua()">Catat semua yang siap (${shownReady})</button>
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>No. Pesanan</th><th>Produk</th><th>Kurir → catatan</th><th>Net</th><th>HPP</th><th>Status</th></tr></thead>
              <tbody>
                ${shownGroups.map(g => `
                <tr><td colspan="6" style="background:var(--bg);font-weight:600;font-size:13px">${dayLabel(g.date)} <span style="color:var(--text3);font-weight:400">· ${g.items.length} pesanan</span></td></tr>
                ${g.items.map(p => `
                  <tr>
                    <td style="white-space:nowrap">${esc(p.o.orderSn)}<div style="color:var(--text3);font-size:12px">${esc(p.o.buyer)}</div></td>
                    <td style="font-size:12px">${p.lines.map(lineText).join('<br>')}</td>
                    <td style="font-size:12px">${esc(p.o.shippingCarrier) || '<span class="badge badge-amber">⚠️ kurir kosong</span>'}<div style="color:var(--text3)">${esc(p.note)}</div></td>
                    <td style="white-space:nowrap">${p.o.netIncome === null ? '—' : fmt(p.o.netIncome)}${p.o.netIncome !== null && !p.o.netFinal ? '<div style="color:var(--text3);font-size:11px">estimasi</div>' : ''}${p.o.adjustment ? `<div style="color:var(--red);font-size:11px">penyesuaian ${p.o.adjustment < 0 ? '−' : '+'}${fmt(Math.abs(p.o.adjustment))}</div>` : ''}</td>
                    <td style="white-space:nowrap">${p.state === 'ready' ? fmt(p.hpp) : '—'}</td>
                    <td>${stateBadge(p)}${p.state === 'ready' ? `<div style="margin-top:6px"><button class="btn btn-green btn-xs" onclick='openShopeeCatat(${JSON.stringify(p.o.orderSn)})'>Catat</button></div>` : p.state === 'short' ? `<div style="margin-top:6px"><button class="btn btn-ghost btn-xs" onclick='openShopeeCatat(${JSON.stringify(p.o.orderSn)})'>Sesuaikan &amp; catat</button></div>` : ''}</td>
                  </tr>`).join('')}`).join('')}
              </tbody>
            </table>
          </div>`}
      </div>

      <div class="card">
        <div class="card-title">3. Perlu dicek</div>
        ${V.needCheck.length === 0 ? '<div style="color:var(--text3);font-size:13px">Tidak ada</div>' : `
        <div class="table-wrap">
          <table>
            <thead><tr><th>No. Pesanan</th><th>Status</th><th>Masalah</th><th>Net sekarang</th><th>Net dicatat</th></tr></thead>
            <tbody>
              ${V.needCheck.map(c => `
                <tr>
                  <td>${esc(c.o.orderSn)}</td>
                  <td><span class="badge badge-gray">${esc(c.o.status)}</span></td>
                  <td>${c.reason === 'penyesuaian' ? adjText(c) : reasonText[c.reason] || c.reason}</td>
                  <td>${c.o.netIncome === null ? '—' : fmt(c.o.netIncome)}</td>
                  <td>${c.link ? fmt(c.link.netRecorded) : '—'}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>`}
      </div>`;
    return;
  }

  // ── LAPORAN ────────────────────────────────────────────────────────────────
  if (S.currentTab === 'laporan') {
    Laporan.renderInto(area);
    return;
  }

  // ── LAPORAN KEUANGAN (SAK EMKM) ────────────────────────────────────────────
  if (S.currentTab === 'laporan-keuangan') {
    LaporanKeuangan.renderInto(area);
    return;
  }

  // ── PREORDER ───────────────────────────────────────────────────────────────
  if (S.currentTab === 'preorder') {
    const fmtDate = d => { if (!d) return '—'; const [y,m,day]=d.split('-'); return `${day}/${m}/${y}`; };
    const pos = (S.preorders || []).map(po => ({ ...po, status: getPoStatus(po), total: getPoTotal(po) }));

    const filterStatus = document.getElementById('po-filter-status')?.value || 'all';
    const searchQ = (document.getElementById('po-search')?.value || '').toLowerCase().trim();

    const poFiltered = pos.filter(po => {
      const matchStatus = filterStatus === 'all' || po.status === filterStatus;
      const matchSearch = !searchQ || po.publisher.toLowerCase().includes(searchQ) ||
        (po.items||[]).some(i => i.title.toLowerCase().includes(searchQ));
      return matchStatus && matchSearch;
    });

    poFiltered.sort((a,b) => {
      const order = { overdue:0, unpaid:1, partial:2, paid:3 };
      if (order[a.status] !== order[b.status]) return order[a.status] - order[b.status];
      return (a.dueDate||a.openDate||'').localeCompare(b.dueDate||b.openDate||'');
    });

    const totalOutstanding = pos.filter(p=>p.status!=='paid').reduce((s,p)=>s+(p.total-(p.paidAmount||0)),0);
    const totalPaid    = pos.filter(p=>p.status==='paid').reduce((s,p)=>s+p.total,0);
    const countOverdue = pos.filter(p=>p.status==='overdue').length;
    const countUnpaid  = pos.filter(p=>p.status==='unpaid').length;

    const statusCfg = {
      paid:    { label: 'Lunas',          dot: '#22c55e', bg: '#f0fdf4', color: '#16a34a', border: '#bbf7d0' },
      partial: { label: 'Bayar Sebagian', dot: '#a78bfa', bg: '#faf5ff', color: '#7c3aed', border: '#e9d5ff' },
      unpaid:  { label: 'Belum Bayar',    dot: '#fbbf24', bg: '#fffbeb', color: '#b45309', border: '#fde68a' },
      overdue: { label: 'Terlambat',      dot: '#f87171', bg: '#fff1f2', color: '#e11d48', border: '#fecdd3' },
    };

    const dynamicBadges = (po) => {
      if (po.status === 'paid') return '';
      const now = new Date(); now.setHours(0,0,0,0);
      const badges = [];
      const diffDays = (dateStr) => {
        if (!dateStr) return null;
        const d = new Date(dateStr); d.setHours(0,0,0,0);
        return Math.round((d - now) / 86400000);
      };
      const closeDays = diffDays(po.closeDate);
      if (closeDays !== null && closeDays >= 0 && closeDays <= 7) {
        const label = closeDays === 0 ? 'Close PO hari ini' : `Close PO ${closeDays}h lagi`;
        const cls = closeDays === 0 ? 'po-badge-urgent' : closeDays <= 3 ? 'po-badge-warn' : 'po-badge-info';
        badges.push(`<span class="po-dyn-badge ${cls}">${label}</span>`);
      }
      const dueDays = diffDays(po.dueDate);
      if (dueDays !== null && dueDays <= 7) {
        let label, cls;
        if (dueDays < 0)       { label = `Deadline lewat ${Math.abs(dueDays)}h`; cls = 'po-badge-overdue'; }
        else if (dueDays === 0){ label = 'Deadline hari ini!';                   cls = 'po-badge-urgent'; }
        else                   { label = `Deadline ${dueDays}h lagi`;            cls = dueDays <= 3 ? 'po-badge-warn' : 'po-badge-info'; }
        badges.push(`<span class="po-dyn-badge ${cls}">${label}</span>`);
      }
      return badges.join('');
    };

    const tableRows = poFiltered.length === 0
      ? `<tr><td colspan="6" style="text-align:left;padding:40px 14px;color:var(--text3);font-size:13px">
          ${searchQ ? `Tidak ada hasil untuk "${searchQ}"` : 'Belum ada preorder. Buat PO pertama.'}
         </td></tr>`
      : poFiltered.map(po => {
          const cfg       = statusCfg[po.status] || statusCfg.unpaid;
          const remaining = po.total - (po.paidAmount || 0);
          const isPaid    = po.status === 'paid';
          const isOverdue = po.status === 'overdue';
          const bookCount = (po.items||[]).reduce((s,i) => s + Number(i.qty||0), 0);
          const pct       = po.total > 0 ? Math.min(100, Math.round((po.paidAmount||0) / po.total * 100)) : 0;
          const expandId  = 'po-exp-' + po.id;

          const itemsHtml = (po.items||[]).map(item =>
            `<div class="po-item-line">
              <span class="po-item-line-title" title="${item.title}">${item.title}</span>
              <span class="po-item-line-meta">${item.qty}&thinsp;pcs &middot; ${fmt(item.pricePerPcs)}/pcs</span>
            </div>`
          ).join('');

          const dateRows = [
            ['Open PO',           po.openDate],
            ['Close PO',          po.closeDate],
            ['Ready Penerbit',    po.readyDate],
            ['Deadline DP',       po.dpDueDate],
            ['Deadline Pelunasan',po.dueDate],
          ].filter(([,d]) => d);

          const expandRow = `
            <tr class="po-detail-row" id="${expandId}" style="display:none">
              <td colspan="6" class="po-detail-cell">
                <div class="po-detail-inner">
                  <div class="po-detail-grid">
                    <div class="po-detail-dates">
                      <div class="po-detail-section-label">Tanggal</div>
                      ${dateRows.map(([label, date]) => `
                        <div class="po-detail-date-row">
                          <span class="po-detail-date-label">${label}</span>
                          <span class="po-detail-date-val">${fmtDate(date)}</span>
                        </div>`).join('')}
                    </div>
                    <div class="po-detail-payment">
                      <div class="po-detail-section-label">Pembayaran</div>
                      <div class="po-detail-progress-bar-wrap">
                        <div class="po-detail-progress-bar-fill" style="width:${pct}%;background:${isPaid?'#22c55e':isOverdue?'#f87171':'var(--accent)'}"></div>
                      </div>
                      <div class="po-detail-progress-stats">
                        <span class="po-detail-progress-pct">${pct}% terbayar</span>
                        <span class="po-detail-progress-amount">${fmt(po.paidAmount||0)} dari ${fmt(po.total)}</span>
                      </div>
                      ${po.lastPayDate ? `<div class="po-detail-lastpay">Terakhir bayar: ${fmtDate(po.lastPayDate)}</div>` : ''}
                      ${po.bookArrived ? `<div class="po-detail-arrived">✓ Stok sudah masuk ke inventori</div>` : ''}
                    </div>
                  </div>
                </div>
              </td>
            </tr>`;

          return `
            <tr class="po-main-row${isOverdue?' po-main-row-overdue':''}"
              onclick="(function(){
                const r=document.getElementById('${expandId}');
                const ch=document.getElementById('chev-${po.id}');
                const open=r.style.display==='table-row';
                r.style.display=open?'none':'table-row';
                ch.style.transform=open?'':'rotate(90deg)';
              })()">

              <td class="po-col-publisher">
                <div class="po-pub-row">
                  <svg id="chev-${po.id}" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="flex-shrink:0;color:var(--text3);transition:transform .2s"><polyline points="9 18 15 12 9 6"/></svg>
                  <span class="po-pub-name">${po.publisher}</span>
                  ${dynamicBadges(po)}
                </div>
                <div class="po-items-block">${itemsHtml}</div>
                <div class="po-meta-line">${bookCount} buku &middot; ${(po.items||[]).length} judul${po.bookArrived ? ' &middot; <span style="color:#16a34a;font-weight:600">✓ Stok masuk</span>' : ''}</div>
              </td>

              <td class="po-col-status">
                <span class="po-status-pill" style="background:${cfg.bg};color:${cfg.color};border:1px solid ${cfg.border}">
                  <span style="width:6px;height:6px;border-radius:50%;background:${cfg.dot};display:inline-block;flex-shrink:0"></span>
                  ${cfg.label}
                </span>
              </td>

              <td class="po-col-total">
                <span class="po-amount-total">${fmt(po.total)}</span>
                ${po.paidAmount > 0 && !isPaid ? `<span class="po-amount-sub">Dibayar: ${fmt(po.paidAmount)}</span>` : ''}
              </td>

              <td class="po-col-sisa">
                ${remaining > 0
                  ? `<span class="po-amount-sisa">${fmt(remaining)}</span>`
                  : `<span class="po-amount-lunas">—</span>`}
              </td>

              <td class="po-col-action-primary" onclick="event.stopPropagation()">
                ${!isPaid
                  ? `<button class="btn btn-ghost btn-xs po-btn-pay" onclick="openQuickPayPo('${po.id}')">Bayar</button>`
                  : ''}
                ${isPaid && !po.bookArrived
                  ? `<button class="btn btn-ghost btn-xs po-btn-arrive" onclick="openBukuDatang('${po.id}')">Buku Datang</button>`
                  : ''}
              </td>

              <td class="po-col-action-secondary" onclick="event.stopPropagation()">
                <button class="btn btn-ghost btn-xs" title="Edit" onclick="openEditPreorder('${po.id}')">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                </button>
                <button class="btn btn-ghost btn-xs" title="Hapus" style="color:var(--red)" onclick="deletePreorder('${po.id}')">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                </button>
              </td>
            </tr>
            ${expandRow}`;
        }).join('');

    area.innerHTML = `
      <div class="page-hdr">
        <div>
          <div class="page-title">Preorder Buku</div>
          <div class="page-sub">Kelola PO ke penerbit &amp; track pembayaran</div>
        </div>
        <button class="btn btn-primary" onclick="openAddPreorder()">+ Buat PO</button>
      </div>

      <div class="stat-grid">
        <div class="stat-card">
          <div class="stat-icon" style="background:#dbeafe">💳</div>
          <div class="stat-label">Outstanding</div>
          <div class="stat-value" style="color:#2563eb">${fmt(totalOutstanding)}</div>
          <div class="stat-sub">Belum lunas</div>
        </div>
        <div class="stat-card">
          <div class="stat-icon" style="background:#fff1f2">⚠️</div>
          <div class="stat-label">Terlambat</div>
          <div class="stat-value" style="color:#e11d48">${countOverdue} <span style="font-size:14px;font-weight:500">PO</span></div>
          <div class="stat-sub">Lewat deadline</div>
        </div>
        <div class="stat-card">
          <div class="stat-icon" style="background:#fffbeb">⏳</div>
          <div class="stat-label">Belum Bayar</div>
          <div class="stat-value" style="color:#b45309">${countUnpaid} <span style="font-size:14px;font-weight:500">PO</span></div>
          <div class="stat-sub">Perlu dibayar</div>
        </div>
        <div class="stat-card">
          <div class="stat-icon" style="background:#f0fdf4">✅</div>
          <div class="stat-label">Total Lunas</div>
          <div class="stat-value" style="color:#16a34a">${fmt(totalPaid)}</div>
          <div class="stat-sub">Sudah dibayar</div>
        </div>
      </div>

      <div class="search-row" style="margin-bottom:10px">
        <div class="search-input-wrap" style="flex:1;min-width:180px">
          <input class="search-input" type="text" id="po-search"
            placeholder="Cari penerbit, judul buku..."
            oninput="render()" value="${searchQ}" style="width:100%">
          <button class="search-clear-btn" onclick="clearInputField('po-search')" type="button">✕ Clear</button>
        </div>
      </div>

      <div class="filter-row" style="margin-bottom:16px">
        <span class="filter-label">Status</span>
        ${['all','overdue','unpaid','partial','paid'].map(s => {
          const labels = { all:'Semua', overdue:'Terlambat', unpaid:'Belum Bayar', partial:'Sebagian', paid:'Lunas' };
          const counts = {
            all:     pos.length,
            overdue: pos.filter(p=>p.status==='overdue').length,
            unpaid:  pos.filter(p=>p.status==='unpaid').length,
            partial: pos.filter(p=>p.status==='partial').length,
            paid:    pos.filter(p=>p.status==='paid').length,
          };
          return `<span class="filter-chip ${filterStatus===s?'active':''}"
            onclick="document.getElementById('po-filter-status').value='${s}';render()">
            ${labels[s]}${counts[s]>0?` <span style="font-size:10px;opacity:.65">${counts[s]}</span>`:''}
          </span>`;
        }).join('')}
        <select id="po-filter-status" style="display:none" onchange="render()">
          <option value="all">all</option><option value="overdue">overdue</option>
          <option value="unpaid">unpaid</option><option value="partial">partial</option>
          <option value="paid">paid</option>
        </select>
      </div>

      <div class="card" style="padding:0;overflow:hidden">
          <table class="po-table">
            <colgroup>
              <col style="width:40%">
              <col style="width:13%">
              <col style="width:13%">
              <col style="width:10%">
              <col style="width:14%">
              <col style="width:10%">
            </colgroup>
            <thead>
              <tr>
                <th>Penerbit / Buku</th>
                <th>Status</th>
                <th>Total PO</th>
                <th>Sisa</th>
                <th>Aksi</th>
                <th></th>
              </tr>
            </thead>
            <tbody>${tableRows}</tbody>
          </table>
      </div>`;

    const sel = document.getElementById('po-filter-status');
    if (sel) sel.value = filterStatus;
  }

  // ── CASHFLOW ───────────────────────────────────────────────────────────────
  if (S.currentTab === 'cashflow') {
    // Import helpers from cashflow module (available via window bridge)
    const ledger  = window._cfBuildLedger  ? window._cfBuildLedger(S.period.from, S.period.to)  : [];
    if (window._cfAttachRunningBalance) window._cfAttachRunningBalance(ledger, 0);
    const summary    = window._cfCalcSummary       ? window._cfCalcSummary(ledger)       : { totalCashIn:0, totalCashOut:0, netCashflow:0, dpPending:0 };
    const allTimeDp  = window._cfAllTimePendingDp  ? window._cfAllTimePendingDp()        : { total:0, count:0 };
    const incomeBreakdown  = window._cfIncomeBreakdown  ? window._cfIncomeBreakdown(ledger)  : { total:0, items:[] };
    const expenseBreakdown = window._cfExpenseBreakdown ? window._cfExpenseBreakdown(ledger) : { total:0, items:[] };
    const expandIn  = S.cashflowExpandIn  && incomeBreakdown.total  > 0;
    const expandOut = S.cashflowExpandOut && expenseBreakdown.total > 0;

    const filterType = document.getElementById('cf-filter-type')?.value || 'all';
    const filterCat  = document.getElementById('cf-filter-cat')?.value  || 'all';
    const searchQ    = (document.getElementById('cf-search')?.value || '').toLowerCase().trim();

    const displayLedger = ledger.filter(e => {
      const matchType   = filterType === 'all' || e.type === filterType;
      const matchCat    = filterCat  === 'all' || e.category === filterCat;
      const matchSearch = !searchQ   || e.note.toLowerCase().includes(searchQ) || (window._cfCategoryLabels?.[e.category]||'').toLowerCase().includes(searchQ);
      return matchType && matchCat && matchSearch;
    });

    const fmtDate = d => { if (!d) return '—'; const [y,m,day]=d.split('-'); return `${day}/${m}/${y}`; };

    const catLabel = c => window._cfCategoryLabels?.[c] || c;

    const categoryBadgeStyle = (cat, type) => {
      const styles = {
        penjualan:          'background:#dcfce7;color:#16a34a',
        dp_customer:        'background:#faf5ff;color:#7c3aed',
        pinjaman_pemilik:   'background:#eff6ff;color:#1d4ed8',
        bayar_po:           'background:#fee2e2;color:#dc2626',
        ongkir:             'background:#fff7ed;color:#c2410c',
        operasional:        'background:#f0f9ff;color:#0369a1',
        iklan_marketing:    'background:#fdf4ff;color:#a21caf',
        pelunasan_pinjaman: 'background:#eef2ff;color:#1e3a8a',
        retur_penjualan:    'background:#fff7ed;color:#ea580c',
        lainnya:            'background:#f5f5f4;color:#57534e',
      };
      return styles[cat] || (type==='income' ? 'background:#dcfce7;color:#16a34a' : 'background:#fee2e2;color:#dc2626');
    };

    const rows = displayLedger.length === 0
      ? `<tr><td colspan="7" style="text-align:center;padding:32px;color:var(--text3);font-size:13px">
          ${ledger.length === 0 ? 'Belum ada data cashflow di periode ini' : 'Tidak ada entri yang cocok dengan filter'}
         </td></tr>`
      : displayLedger.map(e => {
          const isPending  = e.isAdvance && !e.delivered;
          const isAuto     = e.source === 'auto';
          const isIncome   = e.type   === 'income';
          const bal        = e.runningBalance ?? 0;
          const balColor   = bal < 0 ? 'var(--red)' : 'var(--text2)';

          return `<tr style="${isPending ? 'opacity:.75;font-style:italic' : ''}">
            <td style="color:var(--text3);white-space:nowrap;font-size:12px">${fmtDate(e.date)}</td>
            <td>
              <div style="font-size:13px;font-weight:${isAuto?'500':'600'}">${e.note}</div>
              ${isPending ? `<div style="font-size:11px;color:#7c3aed;margin-top:2px">⏳ Buku belum dikirim</div>` : ''}
            </td>
            <td>
              <span style="font-size:11px;font-weight:600;padding:3px 8px;border-radius:20px;${categoryBadgeStyle(e.category, e.type)}">
                ${catLabel(e.category)}
              </span>
              ${isAuto ? `<span style="font-size:10px;color:var(--text3);margin-left:4px">auto</span>` : ''}
            </td>
            <td style="text-align:right;font-weight:600;color:var(--green)">
              ${isIncome ? fmt(e.amount) : '—'}
            </td>
            <td style="text-align:right;font-weight:600;color:var(--red)">
              ${!isIncome ? fmt(e.amount) : '—'}
            </td>
            <td style="text-align:right;font-weight:600;white-space:nowrap;color:${balColor}">
              ${fmt(bal)}
            </td>
            <td style="text-align:right">
              ${isAuto ? '' : `
                <div style="display:flex;gap:4px;justify-content:flex-end;align-items:center">
                  ${isPending ? `
                    <button class="btn btn-ghost btn-xs" onclick="cfMarkDelivered('${e.id}')" title="Tandai sudah dikirim" style="color:var(--green);border-color:var(--green);font-size:10px;padding:3px 7px">
                      ✓ Delivered
                    </button>` : ''}
                  <button class="btn btn-ghost btn-xs" onclick="openEditCashflow('${e.id}')" title="Edit">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                  </button>
                  <button class="btn btn-ghost btn-xs" onclick="deleteCashflow('${e.id}')" title="Hapus" style="color:var(--red);border-color:var(--red-s)">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                  </button>
                </div>`}
            </td>
          </tr>`;
        }).join('');

    area.innerHTML = `
      <div class="page-hdr">
        <div>
          <div class="page-title">Cashflow</div>
          <div class="page-sub">Ledger pemasukan &amp; pengeluaran toko</div>
        </div>
        <button class="btn btn-primary" onclick="openAddCashflow()">+ Tambah Entri</button>
      </div>

      <div class="period-bar" style="margin-bottom:16px">
        <label>Periode</label>
        <input type="date" value="${S.period.from}" onchange="setPeriodFrom(this.value)">
        <span class="period-sep">—</span>
        <input type="date" value="${S.period.to}" onchange="setPeriodTo(this.value)">
      </div>

      <!-- Summary strip -->
      <div class="stat-grid">
        <div class="stat-card" onclick="toggleCashflowExpand('in')" style="cursor:pointer;${expandIn?'box-shadow:0 0 0 2px var(--green) inset':''}" title="Klik untuk lihat breakdown pemasukan">
          <div class="stat-icon" style="background:#dcfce7">💰</div>
          <div class="stat-label">Total Cash In <span style="font-size:10px;color:var(--text3);margin-left:4px">${expandIn?'▾':'▸'}</span></div>
          <div class="stat-value" style="color:var(--green)">${fmt(summary.totalCashIn)}</div>
          <div class="stat-sub">Termasuk DP pending</div>
        </div>
        <div class="stat-card" onclick="toggleCashflowExpand('out')" style="cursor:pointer;${expandOut?'box-shadow:0 0 0 2px var(--red) inset':''}" title="Klik untuk lihat breakdown pengeluaran">
          <div class="stat-icon" style="background:#fee2e2">💸</div>
          <div class="stat-label">Total Cash Out <span style="font-size:10px;color:var(--text3);margin-left:4px">${expandOut?'▾':'▸'}</span></div>
          <div class="stat-value" style="color:var(--red)">${fmt(summary.totalCashOut)}</div>
          <div class="stat-sub">Semua pengeluaran</div>
        </div>
        <div class="stat-card">
          <div class="stat-icon" style="background:#ede9fe">📊</div>
          <div class="stat-label">Net Cashflow</div>
          <div class="stat-value" style="color:${summary.netCashflow>=0?'var(--accent)':'var(--red)'}">${fmt(summary.netCashflow)}</div>
          <div class="stat-sub">Diluar DP pending</div>
        </div>
        <div class="stat-card">
          <div class="stat-icon" style="background:#faf5ff">⏳</div>
          <div class="stat-label">DP Pending</div>
          <div class="stat-value" style="color:#7c3aed">${fmt(summary.dpPending)}</div>
          <div class="stat-sub">Periode ini</div>
        </div>
      </div>

      ${allTimeDp.total > 0 ? `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;background:#faf5ff;border:1px solid #e9d5ff;border-radius:var(--radius-s);margin-bottom:16px;font-size:12px;color:#7c3aed;flex-wrap:wrap">
        <div style="display:flex;align-items:center;gap:8px">
          <span>⚠</span>
          <span><strong>DP Pending (semua waktu):</strong> ${fmt(allTimeDp.total)} · ${allTimeDp.count} entri belum delivered</span>
        </div>
        <span style="font-size:11px;color:var(--text3)">Filter "DP / Uang Muka" untuk lihat detail</span>
      </div>` : ''}

      ${expandIn ? `
      <div class="card" style="padding:14px 16px;margin-bottom:16px;border-left:4px solid var(--green)">
        <div style="display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:10px;flex-wrap:wrap">
          <div style="font-size:13px;font-weight:700;color:var(--text2)">Breakdown Pemasukan</div>
          <div style="font-size:11px;color:var(--text3)">Total ${fmt(incomeBreakdown.total)} · ${incomeBreakdown.items.length} kategori</div>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px">
          ${incomeBreakdown.items.map(it => `
            <div>
              <div style="display:flex;justify-content:space-between;gap:8px;font-size:12px;margin-bottom:3px">
                <span style="color:var(--text2)">${it.label}</span>
                <span><strong>${fmt(it.amount)}</strong> <span style="color:var(--text3)">(${it.pct.toFixed(1)}%)</span></span>
              </div>
              <div style="height:6px;background:#f3f4f6;border-radius:3px;overflow:hidden">
                <div style="height:100%;width:${it.pct}%;background:var(--green);border-radius:3px"></div>
              </div>
            </div>
          `).join('')}
        </div>
      </div>` : ''}

      ${expandOut ? `
      <div class="card" style="padding:14px 16px;margin-bottom:16px;border-left:4px solid var(--red)">
        <div style="display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:10px;flex-wrap:wrap">
          <div style="font-size:13px;font-weight:700;color:var(--text2)">Breakdown Pengeluaran</div>
          <div style="font-size:11px;color:var(--text3)">Total ${fmt(expenseBreakdown.total)} · ${expenseBreakdown.items.length} kategori</div>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px">
          ${expenseBreakdown.items.map(it => `
            <div>
              <div style="display:flex;justify-content:space-between;gap:8px;font-size:12px;margin-bottom:3px">
                <span style="color:var(--text2)">${it.label}</span>
                <span><strong>${fmt(it.amount)}</strong> <span style="color:var(--text3)">(${it.pct.toFixed(1)}%)</span></span>
              </div>
              <div style="height:6px;background:#f3f4f6;border-radius:3px;overflow:hidden">
                <div style="height:100%;width:${it.pct}%;background:var(--red);border-radius:3px"></div>
              </div>
            </div>
          `).join('')}
        </div>
      </div>` : ''}

      <!-- Filters -->
      <div class="search-row" style="margin-bottom:12px">
        <div class="search-input-wrap" style="flex:1;min-width:180px">
          <input class="search-input" type="text" id="cf-search"
            placeholder="Cari keterangan, kategori..."
            oninput="render()" value="${searchQ}"
            style="width:100%">
          <button class="search-clear-btn" onclick="clearInputField('cf-search')" type="button">✕ Clear</button>
        </div>
        <select class="inp" id="cf-filter-type" onchange="render()" style="max-width:140px;font-size:13px">
          <option value="all"     ${filterType==='all'    ?'selected':''}>Semua Tipe</option>
          <option value="income"  ${filterType==='income' ?'selected':''}>Pemasukan</option>
          <option value="expense" ${filterType==='expense'?'selected':''}>Pengeluaran</option>
        </select>
        <select class="inp" id="cf-filter-cat" onchange="render()" style="max-width:160px;font-size:13px">
          <option value="all"                ${filterCat==='all'               ?'selected':''}>Semua Kategori</option>
          <option value="penjualan"          ${filterCat==='penjualan'         ?'selected':''}>Penjualan</option>
          <option value="dp_customer"        ${filterCat==='dp_customer'       ?'selected':''}>DP / Uang Muka</option>
          <option value="pinjaman_pemilik"   ${filterCat==='pinjaman_pemilik'  ?'selected':''}>Pinjaman Pemilik</option>
          <option value="bayar_po"           ${filterCat==='bayar_po'          ?'selected':''}>Bayar PO/Belanja Buku</option>
          <option value="ongkir"             ${filterCat==='ongkir'            ?'selected':''}>Ongkir</option>
          <option value="operasional"        ${filterCat==='operasional'       ?'selected':''}>Operasional</option>
          <option value="iklan_marketing"    ${filterCat==='iklan_marketing'   ?'selected':''}>Iklan/Marketing</option>
          <option value="pelunasan_pinjaman" ${filterCat==='pelunasan_pinjaman'?'selected':''}>Pelunasan Pinjaman Pemilik</option>
          <option value="lainnya"            ${filterCat==='lainnya'           ?'selected':''}>Lainnya</option>
        </select>
      </div>

      <!-- Ledger table -->
      <div class="card" style="padding:0;overflow:hidden">
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Tanggal</th>
                <th>Keterangan</th>
                <th>Kategori</th>
                <th style="text-align:right">Masuk</th>
                <th style="text-align:right">Keluar</th>
                <th style="text-align:right">Saldo</th>
                <th style="text-align:right"></th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
            ${displayLedger.length > 0 ? `
            <tfoot>
              <tr style="background:var(--surface);font-weight:700;font-size:13px">
                <td colspan="3" style="padding:10px 12px;color:var(--text2)">Total periode ini</td>
                <td style="text-align:right;padding:10px 12px;color:var(--green)">${fmt(displayLedger.filter(e=>e.type==='income').reduce((s,e)=>s+e.amount,0))}</td>
                <td style="text-align:right;padding:10px 12px;color:var(--red)">${fmt(displayLedger.filter(e=>e.type==='expense').reduce((s,e)=>s+e.amount,0))}</td>
                <td style="text-align:right;padding:10px 12px;color:${(displayLedger[0]?.runningBalance ?? 0) < 0 ? 'var(--red)' : 'var(--text2)'}">${fmt(displayLedger[0]?.runningBalance ?? 0)}</td>
                <td></td>
              </tr>
            </tfoot>` : ''}
          </table>
      </div>

      <p style="font-size:11px;color:var(--text3);margin-top:12px;line-height:1.6">
        * Pemasukan dari penjualan dicatat saat transaksi diproses, bukan saat dana Shopee cair.<br>
        * Entri <span style="font-size:10px;color:var(--text3)">auto</span> tidak bisa diedit — ubah langsung di tab Penjualan atau Preorder.
      </p>`;

  }

    // Reset scanner flag after each render
  setTimeout(() => { S.set.scannerJustFired(false); }, 100);

  // Restore focus + cursor position on tracked search inputs after re-render
  if (_focusSnapshot) {
    setTimeout(() => {
      const inp = document.getElementById(_focusSnapshot.id);
      if (inp && document.activeElement !== inp) {
        inp.focus();
        try { inp.setSelectionRange(_focusSnapshot.start, _focusSnapshot.end); } catch(_){}
      }
    }, 0);
  } else if (S.currentTab === 'stok' && S.stokSearch) {
    // Keep focus on stok search after render so scanner can fire again
    setTimeout(() => {
      const inp = document.getElementById('stok-search-input');
      if (inp && document.activeElement !== inp) inp.focus();
    }, 80);
  }
}


