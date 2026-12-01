# Elysium Perps Agent

Terminal web + agent paper-trading untuk perps di jaringan **Elysium** (Kinetiq L2 untuk Hyperliquid, Arbitrum Orbit, settles ke HyperEVM chain 999).

Repo: `askspecter/Project-Elysium` (public, branch `main`).

> ⚠️ **Peringatan risiko:** Perps berleverage bisa membuatmu rugi seluruh modal. Project ini **bukan saran keuangan**. Mode default adalah **Paper Mode** (uang simulasi). Jangan pernah membagikan private key atau seed phrase — agent ini tidak pernah memintanya.

## Fakta Jaringan (terverifikasi)

| Item | Nilai |
|---|---|
| Jaringan | Elysium — Kinetiq L2 untuk Hyperliquid |
| Chain ID mainnet | `99901` (`0x1863d`) |
| Chain ID testnet | `99801` |
| RPC | `https://rpc.elysium.kinetiq.xyz` |
| Explorer | `https://elysium.kinetiq.xyz/explorer` |
| Gas token | HYPE (18 desimal) |
| WHYPE | `0xba876237b0f021a6c6d852d6c26e107997cc5e81` |
| Harga live | Hyperliquid public API `https://api.hyperliquid.xyz/info` (`allMids`, `metaAndAssetCtxs`) |
| Perps | Hyperliquid perps ada di HyperCore. Market utama: BTC, ETH, HYPE, SOL |
| PerpMe | Ada perps BTC/ETH/HYPE/SOL dengan margin HYPE di Elysium. Alamat kontrak lengkap **tidak dicantumkan** di sini karena sumber hanya memberi potongan `0xaa48…7ba8` yang terpotong — jangan pakai alamat itu. |

## Cara Menjalankan Web

Tidak ada build step. Buka langsung atau lewat GitHub Pages:

```bash
# Lokal: buka file-nya di browser
open index.html
# atau serve statis, contoh:
python3 -m http.server 8000
# lalu buka http://localhost:8000
```

Setelah di-push ke GitHub, aktifkan GitHub Pages dari branch `main` (root) di Settings → Pages.

Fitur web (`index.html`):
- Tombol tambah jaringan Elysium ke MetaMask (chain 99901, RPC di atas)
- Connect wallet — hanya menampilkan alamat, tidak pernah meminta private key
- Harga live BTC/ETH/HYPE/SOL dari Hyperliquid API, refresh 5 detik, dengan fallback jika API gagal
- Tabel posisi paper-trading + panel konfigurasi agent (market, leverage maks 5x, ukuran posisi, stop-loss %, take-profit %, mode Paper/Live — Live dinonaktifkan)
- Log aktivitas agent dan peringatan risiko

## Cara Menjalankan Agent

Membutuhkan Node.js 18+ (fetch bawaan). Tanpa dependensi eksternal.

```bash
node agent/agent.mjs --market BTC --paper
# atau
npm start
npm run agent:paper
```

Bantuan semua flag:

```bash
node agent/agent.mjs --help
```

| Flag | Keterangan |
|---|---|
| `--market BTC\|ETH\|HYPE\|SOL` | Market yang dipantau (default: BTC) |
| `--paper` | Mode paper (default, simulasi) |
| `--live` | **Tidak didukung** — agent berhenti dengan penjelasan |
| `--leverage <angka>` | Leverage, maks 5 (default: 3) |
| `--poll <ms>` | Interval poll harga (default: 10000) |
| `--balance <usd>` | Saldo paper awal (default: 10000) |
| `--config <path>` | Path ke `config.json` |
| `--help` | Tampilkan bantuan |

Contoh config (`agent/config.json`): markets BTC/ETH/HYPE/SOL, leverage 3, `riskPerTrade` 0.01 (1%), `stopLossPct` 2, `takeProfitPct` 4, `pollIntervalMs` 10000, `paperBalance` 10000.

Log JSON per sinyal/trade dicetak ke stdout dan (untuk paper trade) ditambahkan ke `agent/paper-trades.jsonl`. File log itu **tidak di-commit** — sudah ada di `.gitignore`.

## Arsitektur

```
index.html            Terminal web statis (tanpa build step)
agent/
  agent.mjs           Agent Node.js tanpa dependensi (fetch bawaan Node 18+)
  config.json         Config contoh
  paper-trades.jsonl  Log paper trade lokal (git-ignored, dibuat saat agent jalan)
package.json          Scripts: start, agent:paper
README.md             Dokumen ini
.gitignore            node_modules, .env, *.log, paper-trades.jsonl, .DS_Store
```

Alur data harga: `agent.mjs` / `index.html` → `POST https://api.hyperliquid.xyz/info` (`{"type":"allMids"}`) → harga mid BTC/ETH/HYPE/SOL.

## Strategi Agent

Strategi trend sederhana, di `agent/agent.mjs`:

- **EMA 9 vs EMA 21:** EMA 9 di atas EMA 21 → sinyal LONG; di bawah → SHORT.
- **Filter volatilitas:** volatilitas (simpangan baku return) 20 poll terakhir di atas `maxVolatilityPct` (default 2%) → sinyal FLAT, jangan buka posisi baru.
- **Risk management:** leverage maks 5x, stop-loss dan take-profit per config, ukuran posisi dihitung dari `riskPerTrade` (rugi maks per trade ≈ 1% saldo jika kena stop-loss), maks 1 posisi terbuka, cooldown 60 detik setelah posisi ditutup.
- **Paper mode:** saldo paper 10.000 USDC (simulasi). PnL dihitung dari pergerakan harga terhadap notional posisi. Tidak ada uang asli yang bergerak.

## Live Trading — Belum Diaktifkan

Live trading **sengaja belum diaktifkan** di project ini. Untuk live trading butuh setup terpisah dengan API wallet Hyperliquid — dan setup itu tetap tidak boleh meminta private key utama; gunakan API wallet / kunci khusus trading sesuai dokumentasi Hyperliquid, dengan limit dan izin yang sempit.

Jangan pernah menaruh private key di file, `.env`, atau chat.

## Keamanan

- Tidak ada kode yang mengirim private key ke mana pun, dan tidak ada placeholder private key di repo ini.
- `.gitignore` mencakup `node_modules/`, `.env`, `*.log`, `paper-trades.jsonl`, `.DS_Store`.
- Harga diambil dari public API tanpa auth; tidak ada kredensial yang dikirim.

## Lisensi

Project pribadi untuk pembelajaran. Bukan saran keuangan.
