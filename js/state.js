// ═══════════════════════════════════════════════════════════════════════════
// state.js — Centralized app state, localStorage, Google Sheets sync
// ═══════════════════════════════════════════════════════════════════════════

// ── Core data ────────────────────────────────────────────────────────────────
export let books = [], sales = [], restocks = [], preorders = [], cashflows = [];
// Drafts buku — sinkron ke Sheets via sheet "Drafts" (biar bisa lanjut di device lain)
export let drafts = [];
// Pengaturan Laporan Keuangan — key-value object, sinkron ke sheet "pengaturan_laporan"
// Fields: cut_off_date, saldo_pembukaan_kas, modal_awal, nama_usaha, alamat_usaha
export let laporanSettings = {};
// Rekonsiliasi bulanan — array of { bulan, shopee_in_transit, buku_in_transit, note, created_at }
export let rekonsiliasi = [];
// Data Shopee dari loadData (sheet shopee_orders / shopee_links / shopee_map).
// TIDAK disimpan ke localStorage. Yang ikut syncToSheets: `map` (shopee_map) dan `links`
// (shopee_links), hanya kalau mapLoaded — lihat syncPayload().
export let shopee = { loaded: false, mapLoaded: false, orders: [], links: [], map: [], connected: false, lastResult: null };
// Tanggal mulai tab Shopee: pesanan dikirim sebelum tanggal ini dianggap sudah diinput manual.
// Preferensi per perangkat (localStorage), bukan data.
const SHOPEE_FROM_KEY = 'perpbrian_shopee_from';
export let shopeeFrom = localStorage.getItem(SHOPEE_FROM_KEY) || '2026-11-29';
export function setShopeeFrom(v) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v || '')) return;
  shopeeFrom = v; localStorage.setItem(SHOPEE_FROM_KEY, v);
}
function localDate() {
  const d = new Date();
  return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
}
export let period = { from: localDate().slice(0,7)+'-01', to: localDate() };

// ── UI / Scanner / Import / Bundle state ─────────────────────────────────────
export let currentTab = 'dashboard';
export let stokSearch = '', stokPub = '', stokCat = '';
// Pencarian buku di tab Penjualan (judul / barcode, termasuk isi bundle)
export let saleSearch = '';
export let searchDebounceTimer = null;
export let scannerJustFired = false;
export let scanMode = null, scanResult = null, scanQty = 1;
export let scanOverPrice = null, scanOverNote = '';
export let barcodeBuffer = '', lastKeyTime = 0;
export let scanBundleMode = false, scanBundleItems = [];
export let importRows = [], importDone = false, showImportPanel = false;
export let bulkSalesRows = [], bulkSalesDone = false, showBulkSalesPanel = false;
export let bundleItems = [], bundlePrice = 0, bundleNote = '';
export let manualCartItems = [];
export let cashflowExpandIn = false, cashflowExpandOut = false;
// Modal "Petakan listing" Shopee: { key, itemName, modelName, books:[{bookId, qty}], isEdit }
export let shopeeMapDraft = null;
// Filter tanggal bagian 2 tab Shopee: null = otomatis (tanggal terlama), 'all', atau 'yyyy-mm-dd' / 'none' (belum dikirim)
export let shopeeDateFilter = null;
// Modal Catat 1 pesanan: { orderSn, books:[{bookId, qty, max}] } — qty bisa dikurangi (batal sebagian)
export let shopeeCatatDraft = null;
// true selama "Tarik sekarang" berjalan (tombol dikunci supaya gak dobel)
export let shopeePulling = false;

// ── Setters (needed because only declaring module can reassign) ──────────────
export const set = {
  books(v){ books=v; }, sales(v){ sales=v; }, restocks(v){ restocks=v; },
  preorders(v){ preorders=v; }, cashflows(v){ cashflows=v; }, drafts(v){ drafts=v; },
  laporanSettings(v){ laporanSettings=v; },
  rekonsiliasi(v){ rekonsiliasi=v; },
  period(v){ period=v; },
  currentTab(v){ currentTab=v; }, stokSearch(v){ stokSearch=v; }, stokPub(v){ stokPub=v; },
  saleSearch(v){ saleSearch=v; },
  stokCat(v){ stokCat=v; }, searchDebounceTimer(v){ searchDebounceTimer=v; },
  scannerJustFired(v){ scannerJustFired=v; }, scanMode(v){ scanMode=v; },
  scanResult(v){ scanResult=v; }, scanQty(v){ scanQty=v; },
  scanOverPrice(v){ scanOverPrice=v; }, scanOverNote(v){ scanOverNote=v; },
  barcodeBuffer(v){ barcodeBuffer=v; }, lastKeyTime(v){ lastKeyTime=v; },
  scanBundleMode(v){ scanBundleMode=v; }, scanBundleItems(v){ scanBundleItems=v; },
  importRows(v){ importRows=v; }, importDone(v){ importDone=v; },
  showImportPanel(v){ showImportPanel=v; },
  bulkSalesRows(v){ bulkSalesRows=v; }, bulkSalesDone(v){ bulkSalesDone=v; },
  showBulkSalesPanel(v){ showBulkSalesPanel=v; },
  bundleItems(v){ bundleItems=v; }, bundlePrice(v){ bundlePrice=v; }, bundleNote(v){ bundleNote=v; },
  manualCartItems(v){ manualCartItems=v; },
  cashflowExpandIn(v){ cashflowExpandIn=v; }, cashflowExpandOut(v){ cashflowExpandOut=v; },
  shopeeMapDraft(v){ shopeeMapDraft=v; },
  shopeeDateFilter(v){ shopeeDateFilter=v; },
  shopeeCatatDraft(v){ shopeeCatatDraft=v; },
  shopeePulling(v){ shopeePulling=v; },
};

// ── Sanitize data Shopee (Sheets bisa ubah tipe: angka jadi string, waktu jadi Date) ──
const shopeeTime = v => {
  if (!v) return '';
  const s = String(v);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 16);
  const d = new Date(s);
  if (isNaN(d)) return '';
  const p = n => String(n).padStart(2, '0');
  return d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate())+' '+p(d.getHours())+':'+p(d.getMinutes());
};
const toArr = v => Array.isArray(v) ? v : [];
function sanitizeShopee(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const numOr0 = v => Number(v) || 0;
  const orders = toArr(r.orders).map(o => ({
    orderSn:  String(o.orderSn || ''),
    status:   String(o.status || ''),
    buyer:    String(o.buyer || ''),
    // GAS versi lama belum kenal judul "Jasa Kirim" → field-nya masih bernama judul kolom
    shippingCarrier: String(o.shippingCarrier || o['Jasa Kirim'] || ''),
    lines: toArr(o.lines).map(l => ({
      itemId: String(l.itemId ?? ''), modelId: String(l.modelId || 0),
      itemName: String(l.itemName || ''), modelName: String(l.modelName || ''),
      qty: numOr0(l.qty), price: numOr0(l.price),
    })),
    buyerTotal: numOr0(o.buyerTotal),
    netIncome:  o.netIncome === null || o.netIncome === undefined || o.netIncome === '' ? null : numOr0(o.netIncome),
    netFinal:   o.netFinal === true || o.netFinal === 'TRUE' || o.netFinal === 'true',
    adjustment: numOr0(o.adjustment),   // penyesuaian setelah dana cair (GAS lama: tidak ada → 0)
    shopeeFees: numOr0(o.shopeeFees),
    createTime: shopeeTime(o.createTime), payTime: shopeeTime(o.payTime),
    shipTime:   shopeeTime(o.shipTime),   updateTime: shopeeTime(o.updateTime),
    pulledAt:   shopeeTime(o.pulledAt),
  })).filter(o => o.orderSn);
  const links = toArr(r.links).map(l => ({
    ...l, orderSn: String(l.orderSn || ''), netRecorded: numOr0(l.netRecorded), adjDone: numOr0(l.adjDone), lines: toArr(l.lines),
  })).filter(l => l.orderSn);
  const map = toArr(r.map).map(m => ({
    listingKey: String(m.listingKey || ''), itemName: String(m.itemName || ''), modelName: String(m.modelName || ''),
    books: toArr(m.books).map(b => ({ bookId: Number(b.bookId) || b.bookId, qty: numOr0(b.qty) })).filter(b => b.qty > 0),
    updatedAt: String(m.updatedAt || ''),
  })).filter(m => m.listingKey);
  const ok = !!raw && !r.error;
  return {
    loaded: ok,
    // GAS lama (belum kenal shopee_map) / shopeeLoad_ error → mapLoaded false → map TIDAK dikirim balik,
    // supaya array kosong gak pernah menimpa sheet shopee_map
    mapLoaded: ok && Array.isArray(r.map),
    orders, links, map, connected: r.connected === true, lastResult: r.lastResult || null,
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// LocalStorage
// ═══════════════════════════════════════════════════════════════════════════
const LS = 'perpbrian_v1';

function sanitizePreorder(po) {
  const fixDate = d => {
    if (!d || typeof d !== 'string') return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
    const parsed = new Date(d);
    if (isNaN(parsed)) return null;
    return parsed.getFullYear()+'-'+String(parsed.getMonth()+1).padStart(2,'0')+'-'+String(parsed.getDate()).padStart(2,'0');
  };
  return {
    id:          String(po.id || ''),
    publisher:   String(po.publisher || ''),
    openDate:    fixDate(po.openDate),
    closeDate:   fixDate(po.closeDate),
    readyDate:   fixDate(po.readyDate),
    dpDueDate:   fixDate(po.dpDueDate),
    dueDate:     fixDate(po.dueDate),
    paidAmount:  Number(po.paidAmount) || 0,
    bookArrived: po.bookArrived === true || po.bookArrived === 'TRUE' || po.bookArrived === 'true',
    lastPayDate: fixDate(po.lastPayDate),
    paymentLog:  (po.paymentLog || []).map(p => ({ amount: Number(p.amount)||0, date: String(p.date||''), createdAt: Number(p.createdAt) || 0 })),
    items: (po.items || []).map(i => ({
      id:          String(i.id || ''),
      title:       String(i.title || ''),
      qty:         Number(i.qty) || 0,
      pricePerPcs: Number(i.pricePerPcs) || 0,
    })),
  };
}

function sanitizeDraft(d) {
  const num = v => Number(v) || 0;
  return {
    id:          String(d.id || ''),
    title:       String(d.title || ''),
    author:      String(d.author || ''),
    publisher:   String(d.publisher || ''),
    category:    String(d.category || ''),
    barcode:     String(d.barcode || ''),
    buyPrice:    num(d.buyPrice),
    normalPrice: num(d.normalPrice),
    stock:       num(d.stock),
    updatedAt:   String(d.updatedAt || ''),
  };
}

function sanitizeRekonsiliasi(r) {
  r = r || {};
  return {
    bulan:             String(r.bulan || ''),  // 'YYYY-MM'
    shopee_in_transit: Number(r.shopee_in_transit) || 0,
    buku_in_transit:   Number(r.buku_in_transit)   || 0,
    note:              String(r.note || ''),
    created_at:        String(r.created_at || ''),
  };
}

function sanitizeLaporanSettings(s) {
  s = s || {};
  const num = v => Number(v) || 0;
  const str = v => (v == null ? '' : String(v));
  return {
    cut_off_date:        str(s.cut_off_date),         // 'YYYY-MM-DD' atau ''
    saldo_pembukaan_kas: num(s.saldo_pembukaan_kas),  // angka
    modal_awal:          num(s.modal_awal),           // angka
    nama_usaha:          str(s.nama_usaha),
    alamat_usaha:        str(s.alamat_usaha),
  };
}

function sanitizeCashflow(cf) {
  const fixDate = d => {
    if (!d || typeof d !== 'string') return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
    const parsed = new Date(d);
    if (isNaN(parsed)) return null;
    return parsed.getFullYear()+'-'+String(parsed.getMonth()+1).padStart(2,'0')+'-'+String(parsed.getDate()).padStart(2,'0');
  };
  return {
    id:        String(cf.id || ''),
    date:      fixDate(cf.date),
    type:      cf.type === 'expense' ? 'expense' : 'income',
    category:  String(cf.category || 'lainnya'),
    amount:    Number(cf.amount) || 0,
    note:      String(cf.note || ''),
    isAdvance: cf.isAdvance === true || cf.isAdvance === 'TRUE' || cf.isAdvance === 'true',
    delivered: (cf.isAdvance === true || cf.isAdvance === 'TRUE' || cf.isAdvance === 'true')
      ? (cf.delivered === true || cf.delivered === 'TRUE' || cf.delivered === 'true')
      : true,
    source:    'manual',
  };
}

export function load() {
  try {
    const d = JSON.parse(localStorage.getItem(LS));
    if (d && Array.isArray(d.books)) {
      books     = d.books;
      sales     = d.sales     || [];
      restocks  = d.restocks  || [];
      preorders = (d.preorders || []).map(sanitizePreorder);
      cashflows = (d.cashflows || []).map(sanitizeCashflow);
      drafts    = (Array.isArray(d.drafts) ? d.drafts : []).map(sanitizeDraft);
      laporanSettings = sanitizeLaporanSettings(d.laporanSettings);
      rekonsiliasi    = (Array.isArray(d.rekonsiliasi) ? d.rekonsiliasi : []).map(sanitizeRekonsiliasi);
      period    = d.period    || period;
      return true;
    }
  } catch(e) {}
  return false;
}

export function save() {
  try {
    localStorage.setItem(LS, JSON.stringify({ books, sales, restocks, preorders, cashflows, drafts, laporanSettings, rekonsiliasi, period }));
  } catch(e) { console.warn('localStorage save failed'); }
  scheduleSync();
}

// ═══════════════════════════════════════════════════════════════════════════
// Google Sheets Sync
// ═══════════════════════════════════════════════════════════════════════════
const GS_KEY = 'perpbrian_gs_url';
export let gsUrl = localStorage.getItem(GS_KEY) || '';
let syncTimer = null;
let bootFetching = false;  // Phase 2: block sync while fetching from Sheets

export function setGsUrl(url) { gsUrl = url; localStorage.setItem(GS_KEY, url); }

export function updateSyncUI(state, detail='') {
  const btn = document.getElementById('sync-btn'), dot = document.getElementById('sync-dot'), lbl = document.getElementById('sync-label');
  if (!btn) return;
  btn.className = 'sync-btn'; dot.className = 'sync-dot';
  btn.title = 'Sync ke Google Sheets';
  if (state==='syncing') { btn.classList.add('syncing'); dot.classList.add('pulse'); lbl.textContent='Syncing...'; }
  else if (state==='synced'||state==='connected') { btn.classList.add('synced'); lbl.textContent='Synced ✓'; }
  else if (state==='rejected') { btn.classList.add('error'); lbl.textContent='⛔ Ditolak: data lama, refresh app'; btn.title = detail; }
  else if (state==='error') { btn.classList.add('error'); lbl.textContent='Sync gagal'; }
  else { lbl.textContent = gsUrl ? 'Google Sheets' : 'Setup Sheets'; }
}

// Pesan dari pengaman di GAS (syncGuard_) selalu diawali "Sync ditolak"
const isGuardReject = json => !!json && !json.ok && /^Sync ditolak/.test(String(json.error || ''));

function scheduleSync() {
  if (!gsUrl) return;
  if (bootFetching) return;  // Phase 2: don't sync while boot fetch in progress
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncToSheets(), 1500);
}

// Payload sync. shopeeMap + shopeeLinks hanya ikut kalau data Shopee dari Sheets (versi GAS
// yang kenal shopee_map) sudah termuat di sesi ini — array kosong gak boleh menimpa sheet.
function syncPayload() {
  const d = { books, sales, restocks, preorders, cashflows, drafts, laporanSettings, rekonsiliasi };
  if (shopee.mapLoaded) { d.shopeeMap = shopee.map; d.shopeeLinks = shopee.links; }
  return d;
}

export async function syncToSheets(showFeedback=false) {
  if (!gsUrl) return;
  if (bootFetching) return;  // Phase 2: never sync during boot fetch
  if (location.protocol==='file:') { updateSyncUI('error'); return; }
  updateSyncUI('syncing');
  try {
    const res = await fetch(gsUrl, { method:'POST', headers:{'Content-Type':'text/plain;charset=utf-8'},
      body: JSON.stringify({ action:'sync', data: syncPayload() }), redirect:'follow' });
    const json = JSON.parse(await res.text());
    if (json.ok) { updateSyncUI('connected'); if(showFeedback) console.log('Sync OK'); return; }
    // Ditolak pengaman: Sheet aman, jangan coba ulang lewat GET
    if (isGuardReject(json)) { console.warn(json.error); updateSyncUI('rejected', json.error); return; }
    throw new Error(json.error);
  } catch(err) {
    try {
      const enc = encodeURIComponent(JSON.stringify(syncPayload()));
      const json2 = await (await fetch(`${gsUrl}?action=sync&payload=${enc}`, {redirect:'follow'})).json();
      if (json2.ok) { updateSyncUI('connected'); return; }
      if (isGuardReject(json2)) { console.warn(json2.error); updateSyncUI('rejected', json2.error); return; }
    } catch(e2) {}
    updateSyncUI('error');
  }
}

export async function loadFromSheets() {
  if (!gsUrl) return false;
  updateSyncUI('syncing');
  try {
    const json = await (await fetch(gsUrl+'?action=load&t='+Date.now())).json();
    if (json.ok && json.data) {
      const fixDate = d => {
        if (!d || typeof d !== 'string') return localDate();
        if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
        const parsed = new Date(d);
        if (isNaN(parsed)) return localDate();
        return parsed.getFullYear()+'-'+String(parsed.getMonth()+1).padStart(2,'0')+'-'+String(parsed.getDate()).padStart(2,'0');
      };
      const num = v => Number(v)||0;
      books = (json.data.books||[]).map(b => ({
        ...b, id: num(b.id)||b.id, normalPrice: num(b.normalPrice), sellPrice: num(b.sellPrice),
        batches: (b.batches||[]).map(bt => ({ ...bt, id: num(bt.id)||bt.id, qty: num(bt.qty), remaining: num(bt.remaining), buyPrice: num(bt.buyPrice), date: fixDate(bt.date) })),
      }));
      sales = (json.data.sales||[]).map(s => ({
        ...s, id: num(s.id)||s.id, bookId: s.bookId ? (num(s.bookId)||s.bookId) : null,
        qty: num(s.qty), buyPrice: num(s.buyPrice), normalPrice: num(s.normalPrice), sellPrice: num(s.sellPrice),
        finalPrice: num(s.finalPrice), finalSellPrice: num(s.finalSellPrice), cogs: num(s.cogs), profit: num(s.profit),
        priceOverride: s.priceOverride===true||s.priceOverride==='TRUE'||s.priceOverride==='true'||(!!(s.bundleId)?false:(num(s.normalPrice)>0&&num(s.finalPrice)!==num(s.normalPrice))),
        isBundle: s.isBundle===true||s.isBundle==='TRUE'||s.isBundle==='true'||!!(s.bundleId),
        date: fixDate(s.date),
        customer: String(s.customer || ''),
        bundleItems: (s.bundleItems||[]).map(i => ({ ...i, bookId: num(i.bookId)||i.bookId, qty: num(i.qty), cogs: num(i.cogs), buyPrice: num(i.buyPrice) })),
      }));
      restocks  = (json.data.restocks||[]).map(r => ({
        ...r, id: num(r.id)||r.id, bookId: num(r.bookId)||r.bookId, qty: num(r.qty), buyPrice: num(r.buyPrice), date: fixDate(r.date),
      }));
      preorders = (json.data.preorders||[]).map(sanitizePreorder);
      cashflows = (json.data.cashflows||[]).map(sanitizeCashflow);
      drafts    = (json.data.drafts||[]).map(sanitizeDraft);
      laporanSettings = sanitizeLaporanSettings(json.data.laporanSettings);
      rekonsiliasi    = (json.data.rekonsiliasi||[]).map(sanitizeRekonsiliasi);
      save(); updateSyncUI('connected'); return true;
    }
  } catch(e) {}
  updateSyncUI('error'); return false;
}

// ── Shopee "Tarik sekarang" ──────────────────────────────────────────────────
// GAS menarik pesanan terbaru ke sheet shopee_orders, lalu app mengambil ulang HANYA daftar
// pesanan Shopee. Buku, penjualan, link & mapping di app tidak diganti (mungkin ada perubahan
// yang belum terkirim), dan tidak ada save()/sync dari sini.
export async function pullShopee() {
  if (!gsUrl) throw new Error('Google Sheets belum terhubung');
  if (bootFetching || !shopee.mapLoaded) throw new Error('Data Shopee belum termuat. Refresh app dulu.');
  const get = async action => JSON.parse(await (await fetch(`${gsUrl}?action=${action}&t=${Date.now()}`, { redirect: 'follow' })).text());
  let res;
  try { res = await get('shopee_pull'); }
  catch (e) { throw new Error('Tidak ada jawaban dari Google. Cek internet, lalu coba lagi.'); }
  if (!res.ok) throw new Error(res.error || 'Tarik Shopee gagal');
  let fresh;
  try { fresh = sanitizeShopee((await get('load')).data?.shopee); } catch (e) {}
  if (!fresh?.loaded) throw new Error('Pesanan sudah masuk ke Sheet, tapi app gagal memuatnya. Refresh app.');
  shopee.orders = fresh.orders;
  shopee.lastResult = fresh.lastResult;
  return res;
}

// ── Phase 2: Sheets-first boot fetch ─────────────────────────────────────────
export async function fetchFromSheetsOnBoot() {
  if (!gsUrl) return { ok: false, reason: 'no-url' };
  if (location.protocol === 'file:') return { ok: false, reason: 'file-protocol' };
  bootFetching = true;  // Block all syncs until fetch completes
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000); // 8s timeout
    const res = await fetch(gsUrl+'?action=load&t='+Date.now(), { redirect:'follow', signal: controller.signal });
    clearTimeout(timeout);
    const json = JSON.parse(await res.text());
    if (json.ok && json.data) {
      const fixDate = d => {
        if (!d || typeof d !== 'string') return localDate();
        if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
        const parsed = new Date(d);
        if (isNaN(parsed)) return localDate();
        return parsed.getFullYear()+'-'+String(parsed.getMonth()+1).padStart(2,'0')+'-'+String(parsed.getDate()).padStart(2,'0');
      };
      const num = v => Number(v)||0;

      // Sanitize books
      const sheetBooks = (json.data.books||[]).map(b => ({
        ...b,
        id: num(b.id)||b.id,
        normalPrice: num(b.normalPrice),
        sellPrice: num(b.sellPrice),
        batches: (b.batches||[]).map(bt => ({
          ...bt,
          id: num(bt.id)||bt.id,
          qty: num(bt.qty),
          remaining: num(bt.remaining),
          buyPrice: num(bt.buyPrice),
          date: fixDate(bt.date),
        })),
      }));

      // Sanitize sales
      const sheetSales = (json.data.sales||[]).map(s => ({
        ...s,
        id: num(s.id)||s.id,
        bookId: s.bookId ? (num(s.bookId)||s.bookId) : null,
        qty: num(s.qty),
        buyPrice: num(s.buyPrice),
        normalPrice: num(s.normalPrice),
        sellPrice: num(s.sellPrice),
        finalPrice: num(s.finalPrice),
        finalSellPrice: num(s.finalSellPrice),
        cogs: num(s.cogs),
        profit: num(s.profit),
        priceOverride: s.priceOverride === true || s.priceOverride === 'TRUE' || s.priceOverride === 'true' || (!!(s.bundleId) ? false : (num(s.normalPrice) > 0 && num(s.finalPrice) !== num(s.normalPrice))),
        isBundle: s.isBundle === true || s.isBundle === 'TRUE' || s.isBundle === 'true' || !!(s.bundleId),
        date: fixDate(s.date),
        customer: String(s.customer || ''),
        bundleItems: (s.bundleItems||[]).map(i => ({
          ...i,
          bookId: num(i.bookId)||i.bookId,
          qty: num(i.qty),
          cogs: num(i.cogs),
          buyPrice: num(i.buyPrice),
        })),
      }));

      // Sanitize restocks
      const sheetRestocks = (json.data.restocks||[]).map(r => ({
        ...r,
        id: num(r.id)||r.id,
        bookId: num(r.bookId)||r.bookId,
        qty: num(r.qty),
        buyPrice: num(r.buyPrice),
        date: fixDate(r.date),
      }));

      // Sanitize preorders
      const sheetPreorders = (json.data.preorders||[]).map(sanitizePreorder);

      // Sanitize cashflows
      const sheetCashflows = (json.data.cashflows||[]).map(sanitizeCashflow);

      // Sanitize drafts
      const sheetDrafts = (json.data.drafts||[]).map(sanitizeDraft);

      // Sanitize laporanSettings (selalu dipakai — settings independen dari ada/tidaknya transaksi)
      const sheetLaporanSettings = sanitizeLaporanSettings(json.data.laporanSettings);

      // Sanitize rekonsiliasi
      const sheetRekonsiliasi = (json.data.rekonsiliasi||[]).map(sanitizeRekonsiliasi);

      // Shopee: independen dari data lain, tidak pernah ditulis balik dari sini.
      // Dibungkus try: data Shopee yang aneh TIDAK boleh menggagalkan boot (boot gagal =
      // app pakai data lokal lama, dan save berikutnya bisa menimpa Sheets).
      try { shopee = sanitizeShopee(json.data.shopee); }
      catch (e) { console.warn('[shopee] data tidak bisa dibaca, tab Shopee dikosongkan', e); shopee = { ...shopee, loaded: false, mapLoaded: false }; }

      // Only overwrite if Sheets has data (prevent empty Sheets from wiping local data)
      if (sheetBooks.length > 0 || sheetSales.length > 0) {
        books     = sheetBooks;
        sales     = sheetSales;
        restocks  = sheetRestocks;
        preorders = sheetPreorders;
        cashflows = sheetCashflows;
        drafts    = sheetDrafts;
        laporanSettings = sheetLaporanSettings;
        rekonsiliasi    = sheetRekonsiliasi;
        // Save to localStorage (but scheduleSync is blocked, so won't push back to Sheets)
        try { localStorage.setItem(LS, JSON.stringify({ books, sales, restocks, preorders, cashflows, drafts, laporanSettings, rekonsiliasi, period })); }
        catch(e) {}
      }
      bootFetching = false;
      return { ok: true };
    }
    bootFetching = false;
    return { ok: false, reason: 'bad-response' };
  } catch(e) {
    bootFetching = false;
    return { ok: false, reason: e.name === 'AbortError' ? 'timeout' : 'network' };
  }
}

updateSyncUI('idle');
