# Spec: Integrasi Shopee (tarik pesanan + pendapatan bersih)

## Konteks

Sekarang tiap hari transaksi Shopee diinput manual: buka detail pesanan satu-satu di Seller Centre, ambil angka **pendapatan bersih** (estimasi penghasilan), lalu catat di app. Angka net saat barang dikirim cuma ada di detail pesanan — file export Shopee gak bisa dipakai (pecah-pecah, dan laporan Penghasilan Saya baru ada setelah dana cair).

Solusi: GAS tarik pesanan + estimasi pendapatan bersih via **Shopee Open Platform API v2**, sekali sehari. App menampilkan daftar "Siap dicatat"; owner pilih buku (potong stok FIFO) lalu catat.

Status: profil developer Shopee disubmit 17 Des 2026, review s/d 27 Des 2026. App Shopee belum dibuat. Sandbox baru bisa dipakai setelah onboarding selesai.

---

## Keputusan (17 Des 2026)

| Topik | Keputusan |
|---|---|
| Sumber data | Shopee API v2, dipanggil dari GAS yang sama (tanpa server baru, tanpa npm) |
| Frekuensi | Trigger harian **23:00 WIB** + tombol **"Tarik sekarang"** di app |
| Kapan dicatat | Saat pesanan **diproses / dikirim** |
| Tanggal sale | **Waktu barang dikirim** (`shipTime` = `pickup_done_time`); kalau belum dikirim, tanggal hari ini (bisa diubah) |
| Angka pendapatan | **Estimasi** pendapatan bersih (`escrow_amount`) saat ditarik |
| 1 pesanan = | 1 transaksi di app. Lebih dari 1 buku → **bundle**, `finalPrice` = net pesanan |
| Potong stok / HPP | Owner **pilih buku manual** per pesanan. App prefill dari pilihan terakhir untuk listing yang sama, tetap bisa diubah |
| Webhook / push | Tidak dipakai (GAS gak bisa baca header signature; POST ke GAS di-redirect 302) |

---

## Scope

**In scope (Fase 1):**
- GAS: hubungkan toko (OAuth Shopee), simpan token, tarik pesanan harian, tulis ke sheet `shopee_orders`
- App: tab **Shopee** — daftar Siap dicatat, modal pilih buku, catat jadi sale, tanda sudah dicatat
- Flag pesanan yang batal/retur setelah dicatat, dan selisih net estimasi vs final

**Out of scope (Fase 2+):**
- Auto-catat tanpa konfirmasi
- Sinkron stok app → Shopee
- Webhook real-time (butuh server terpisah, mis. Cloudflare Worker)
- Laporan khusus fee Shopee

**Constraint:**
- Sheet `sales` **tidak** ditulis oleh GAS Shopee. `syncData()` clear + rewrite `sales`, jadi GAS Shopee cuma nulis ke sheet sendiri.
- Tiap sheet punya **satu pemilik penulis**: `shopee_orders` = GAS trigger, `shopee_links` = app (via `syncData`).
- Pattern existing: DOM lewat `render.js`, state lewat `state.js`, FIFO lewat `fifo.js`.
- Channel detection Laporan tetap jalan: `note` sale Shopee selalu diawali `Shopee`.

---

## Arsitektur

```
Shopee API v2
   │  (23:00 WIB trigger / "Tarik sekarang")
   ▼
GAS  shopeePull()  ──► sheet shopee_orders   (pemilik: GAS)
   ▲                         │
   │ ?action=shopee_pull     │ loadData() → data.shopeeOrders
   │                         ▼
App  tab Shopee ── pilih buku ──► S.sales (sale biasa/bundle) ──► syncData ──► sheet sales
                          └─────► S.shopeeLinks ─────────────────► syncData ──► sheet shopee_links (pemilik: app)
```

---

## Data

### Sheet `shopee_orders` (ditulis GAS, 1 baris per pesanan, upsert by No. Pesanan)

Judul kolom di sheet = istilah Seller Centre; kode pakai kunci internal (`SHOPEE_ORDER_COLUMNS`).

| Judul di sheet | Kunci internal | Isi |
|---|---|---|
| No. Pesanan | orderSn | No. pesanan Shopee |
| Status | status | Kode status Shopee (READY_TO_SHIP, PROCESSED, SHIPPED, TO_CONFIRM_RECEIVE, COMPLETED, IN_CANCEL, CANCELLED, TO_RETURN, UNPAID…) |
| Pembeli | buyer | `buyer_username` (bisa tersensor, PII access off) |
| Produk (data) | lines_json | `[{itemId, modelId, itemName, modelName, itemSku, modelSku, qty, price}]` dari `item_list` |
| Total Dibayar Pembeli | buyerTotal | `total_amount` |
| Total Penghasilan | netIncome | `order_income.escrow_amount` |
| Penghasilan Final | netFinal | `TRUE` kalau status COMPLETED (angka final), selain itu `FALSE` (estimasi) |
| Total Biaya Shopee | shopeeFees | Jumlah 4 kolom biaya di bawah |
| Biaya Administrasi | commissionFee | `order_income.commission_fee` |
| Biaya Proses Pesanan | processingFee | `order_income.seller_order_processing_fee` |
| Biaya Layanan + Gratis Ongkir XTRA | serviceFee | `order_income.service_fee` — API menggabungkan Biaya Gratis Ongkir XTRA + Biaya Layanan Promo XTRA (diputuskan 21 Des 2026: dibiarkan gabung, gak dihitung pakai tarif) |
| Biaya Transaksi | transactionFee | `order_income.seller_transaction_fee` |
| Waktu Pesanan Dibuat, Waktu Pembayaran, Waktu Pengiriman, Update Terakhir | createTime, payTime, shipTime, updateTime | `yyyy-MM-dd HH:mm` WIB, disimpan sebagai teks (format kolom `@`) supaya gak di-convert Sheets |
| Ditarik Pada | pulledAt | Waktu terakhir baris ini ditulis |

Diverifikasi 21 Des 2026 dengan pesanan asli: Total Penghasilan dan Total Biaya Shopee cocok dengan Seller Centre. `credit_card_transaction_fee` / `buyer_transaction_fee` dibayar pembeli, tidak dihitung.

Kolom dicocokkan lewat **judul** (baris 1), bukan posisi: urutan kolom boleh digeser, kolom buatan sendiri dipertahankan, kolom script yang belum ada ditambah di ujung. Judul lama (kunci internal, dari versi sebelumnya) dikenali dan diganti ke judul baru di tempat. Teks judul jangan diubah manual. Kolom uang (Total Dibayar Pembeli, Total Penghasilan, Total Biaya Shopee, 4 kolom biaya) ditulis sebagai **angka** format `#,##0` supaya bisa di-SUM; dibaca ulang lewat `getValues()` (bukan tampilan, karena locale Indonesia menampilkan 37.250). Kolom lain tetap teks (`@`): kolom waktu sengaja teks karena `rowToObj` memotong jam dari nilai Date. Biaya jenis lain (mis. affiliate, kampanye) belum dihitung — cek nama field-nya dulu pakai `shopeeDebugEscrow`, baru tambah ke `SHOPEE_FEE_FIELDS`.

### Sheet `shopee_links` (ditulis app lewat `syncData`)

Penanda pesanan sudah dicatat + memori pilihan buku per listing.

| Kolom | Isi |
|---|---|
| orderSn | No. pesanan |
| saleId | `id` sale yang dibuat |
| netRecorded | Net yang dipakai saat dicatat |
| lines_json | `[{itemId, modelId, qty, books:[{bookId, qty}]}]` — buku yang dipilih per baris Shopee |
| recordedAt | Tanggal dicatat |
| flag | `''`, `batal`, `selisih` (diisi app saat render, bukan disimpan) |

Prefill: untuk tiap baris pesanan baru, cari link terakhir yang punya `itemId+modelId` sama → pakai `books` per 1 unit × qty.

### Pemetaan pesanan → sale

- 1 buku, qty 1 → sale **satuan**: `finalPrice = netIncome`, `qty = 1`
- Selain itu (qty > 1 atau > 1 buku) → sale **bundle**: `finalPrice = netIncome` (net pesanan utuh, gak dibagi → gak ada selisih pembulatan)
- `note` = `Shopee <orderSn>`
- `via` = `shopee`
- `date` = default `shipTime`, kalau kosong tanggal hari ini; bisa diubah di modal
- `customer` = `buyer`
- FIFO deduct lewat `fifo.js` seperti `saveBundleSale()` / sale manual

---

## Alur GAS (file baru `GAS-Shopee`)

Diletakkan sebagai file kedua di project Apps Script yang sama. Secrets di **Project Settings → Script Properties** (diisi owner sendiri, tidak ditulis di kode/repo):
`SHOPEE_PARTNER_ID`, `SHOPEE_PARTNER_KEY`, `SHOPEE_HOST` (sandbox / live). Token toko disimpan di Script Properties oleh kode.

1. **`shopeeConnectLink()`** — dijalankan dari editor, log URL authorize. Owner buka, login Shopee, izinkan.
2. **Callback** — Shopee redirect ke URL web app dengan `?code=…&shop_id=…`. `doGet` existing ditambah: kalau ada `code` + `shop_id` → tukar jadi token (`/api/v2/auth/token/get`), simpan, tampilkan "Toko terhubung".
3. **`shopeePull()`** — dipanggil trigger 23:00 dan `?action=shopee_pull`:
   - `LockService` supaya gak dobel jalan
   - Refresh token kalau sisa < 10 menit (`/api/v2/auth/access_token/get`)
   - Jendela waktu: dari `lastPull − 1 jam` s/d sekarang (maks 15 hari per call, dipecah kalau lebih)
   - `get_order_list` (update_time) → `get_order_detail` (per 50) → `get_escrow_detail_batch` (per 50, fallback satu-satu)
   - Upsert ke `shopee_orders` (baca sheet sekali, ubah di memory, tulis sekali)
   - `lastPull` hanya maju kalau sukses
4. **`shopeeSetupTrigger()`** — buat trigger harian jam 23 (timezone project: Asia/Jakarta).
5. **`shopeeBackfill(days)`** — tarik mundur N hari, dijalankan manual sekali di awal.
6. **`loadData()`** — tambah `shopeeOrders` dan `shopeeLinks`. **`syncData()`** — tambah tulis `shopee_links`.

Signing: `HMAC-SHA256(partner_key, partner_id + path + timestamp [+ access_token + shop_id])`, hex lowercase, via `Utilities.computeHmacSha256Signature`.

---

## Alur App (tab Shopee)

```
┌───────────────────────────────────────────────────────┐
│ Shopee   Terakhir ditarik: 17 Des 23:00  [Tarik sekarang] │
├───────────────────────────────────────────────────────┤
│ SIAP DICATAT (5)                       Net: Rp 412.300 │
│ ☐ 2412170ABC  Dikirim  Paket Bobo x1         Rp 85.400 │
│     → Bobo #12 x1, Bobo #13 x1  (prefill)    [Ubah]    │
│ ☐ 2412170ABD  Diproses Ensiklopedia Anak x2  Rp 172.900│
│     → ⚠ Pilih buku                            [Pilih]  │
│                                   [Catat yang dicentang]│
├───────────────────────────────────────────────────────┤
│ PERLU DICEK (1)                                        │
│ 2412150XYZ  Batal setelah dicatat → buka Retur         │
│ 2412100QWE  Net final Rp 84.900 ≠ dicatat Rp 85.400    │
├───────────────────────────────────────────────────────┤
│ SUDAH DICATAT (bulan ini)  …                           │
└───────────────────────────────────────────────────────┘
```

- **Siap dicatat** = status READY_TO_SHIP / PROCESSED / SHIPPED / TO_CONFIRM_RECEIVE / COMPLETED dan belum ada di `shopee_links`
- Pesanan UNPAID, atau batal sebelum dicatat → tidak tampil
- Modal pilih buku: per baris Shopee, cari buku (pakai search existing) + qty; tampil HPP FIFO & profit (= net − HPP); cek stok cukup
- "Catat yang dicentang" hanya untuk baris yang sudah lengkap pilihan bukunya
- **Perlu dicek**:
  - Sudah dicatat, sekarang status CANCELLED / IN_CANCEL / TO_RETURN → tombol ke modal Retur existing
  - `netFinal = TRUE` dan `netIncome ≠ netRecorded` → tampil selisih; owner koreksi via Edit Sale existing (atau abaikan)
- File baru `js/shopee.js` (logic + modal), render tab di `render.js` (modify minimal), tombol nav + `goTab` list di `index.html` / `app.js`, state `shopeeOrders` / `shopeeLinks` di `state.js`

---

## Edge cases

- Pesanan berubah status lagi setelah ditarik → upsert menimpa baris yang sama, gak dobel
- Trigger gagal semalam → jendela malam berikutnya mulai dari `lastPull` terakhir yang sukses
- Escrow belum tersedia (mis. baru dibayar) → `netIncome` kosong, baris tampil dengan ⚠ "net belum ada", gak bisa dicatat sampai tarikan berikutnya
- Refresh token kadaluarsa (> 30 hari gak jalan) → app tampil "Toko perlu dihubungkan ulang"
- Stok buku gak cukup → modal blok seperti sale manual
- `bootFetching` guard tetap berlaku: catat Shopee gak boleh sync sebelum boot fetch selesai
- Sale Shopee dihapus di app → link ikut dihapus supaya pesanan balik ke Siap dicatat

---

## Setup (owner, sekali)

1. Tunggu approval profil developer (≤ 27 Des 2026)
2. Console → App List → Create App: tipe *Seller In-house*, API v2, redirect domain `script.google.com`, izin **Order** + **Payment**
3. Isi Script Properties: Partner ID, Partner Key, host sandbox
4. Paste `GAS-Shopee`, update `doGet` / `loadData` / `syncData`, deploy versi baru (URL tetap sama: Manage deployments → Edit → New version)
5. Jalankan `shopeeConnectLink()` → izinkan toko sandbox → `shopeeBackfill(7)` → cek sheet
6. Go Live → ganti ke Partner Key + host live → hubungkan toko asli → `shopeeSetupTrigger()`

---

## Urutan kerja

1. `GAS-Shopee` + perubahan `doGet` / `loadData` / `syncData` → tes sandbox (isi sheet benar)
2. Tab Shopee read-only (daftar + net)
3. Modal pilih buku + catat sale + `shopee_links`
4. Seksi Perlu dicek
5. Go Live

---

## Pertanyaan terbuka

- Host sandbox Shopee yang aktif untuk akun ini (dicek setelah app dibuat)
