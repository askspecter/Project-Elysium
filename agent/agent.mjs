#!/usr/bin/env node
/**
 * Elysium Perps Agent — paper-trading agent (default).
 *
 * Jaringan: Elysium = Kinetiq L2 untuk Hyperliquid (Arbitrum Orbit,
 * settles ke HyperEVM chain 999). Perps Hyperliquid ada di HyperCore;
 * harga live diambil dari public API Hyperliquid (tanpa auth).
 *
 * Harga: POST https://api.hyperliquid.xyz/info {"type":"allMids"}
 *
 * KEAMANAN:
 * - Default PAPER_MODE=true. Tidak ada live trading di file ini.
 * - Tidak ada kode yang meminta, membaca, atau mengirim private key.
 * - Jangan pernah menaruh private key / seed phrase di file, .env, atau chat.
 * - Mode live sengaja tidak diimplementasikan: butuh setup terpisah
 *   dengan API wallet Hyperliquid (lihat README.md).
 *
 * Strategi: EMA 9 vs EMA 21 + filter volatilitas.
 *   EMA9 > EMA21  -> LONG
 *   EMA9 < EMA21  -> SHORT
 *   Volatilitas 20 poll terakhir > maxVolatilityPct -> FLAT (tahan, jangan buka posisi baru)
 *
 * Risk management: max leverage 5x, stop-loss, take-profit,
 * max 1 posisi terbuka, cooldown 60 detik setelah posisi ditutup.
 *
 * Penggunaan:
 *   node agent/agent.mjs --market BTC --paper
 *   node agent/agent.mjs --help
 *
 * Membutuhkan Node.js 18+ (fetch bawaan). Tanpa dependensi eksternal.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HYPERLIQUID_INFO_URL = "https://api.hyperliquid.xyz/info";
const LOG_FILE = join(dirname(fileURLToPath(import.meta.url)), "paper-trades.jsonl");

const HELP = `
Elysium Perps Agent — paper-trading agent

Penggunaan:
  node agent/agent.mjs [opsi]

Opsi:
  --market <BTC|ETH|HYPE|SOL>   Market yang dipantau (default: dari config.json, BTC)
  --paper                        Mode paper (default, simulasi dengan saldo paper)
  --live                         TIDAK DIDUKUNG — agent akan berhenti dengan penjelasan.
                                 Live trading butuh setup terpisah dengan API wallet
                                 Hyperliquid dan tidak pernah meminta private key di sini.
  --leverage <angka>             Leverage, maks 5 (default: dari config.json, 3)
  --poll <ms>                    Interval poll harga dalam milidetik (default: 10000)
  --balance <usd>                Saldo paper awal dalam USD (default: 10000)
  --config <path>                Path ke config.json (default: agent/config.json)
  --help                         Tampilkan bantuan ini

Contoh:
  node agent/agent.mjs --market BTC --paper
  node agent/agent.mjs --market HYPE --paper --leverage 2
  npm run agent:paper

Catatan risiko: perps berleverage bisa membuatmu rugi seluruh modal.
Ini bukan saran keuangan. Default selalu paper mode.
`.trim();

function parseArgs(argv) {
  const args = { market: null, paper: false, live: false, leverage: null, poll: null, balance: null, config: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") args.help = true;
    else if (a === "--paper") args.paper = true;
    else if (a === "--live") args.live = true;
    else if (a === "--market") args.market = (argv[++i] || "").toUpperCase();
    else if (a === "--leverage") args.leverage = Number(argv[++i]);
    else if (a === "--poll") args.poll = Number(argv[++i]);
    else if (a === "--balance") args.balance = Number(argv[++i]);
    else if (a === "--config") args.config = argv[++i];
    else if (a.startsWith("--market=")) args.market = a.slice(9).toUpperCase();
    else if (a.startsWith("--leverage=")) args.leverage = Number(a.slice(11));
    else {
      console.error(JSON.stringify({ ts: new Date().toISOString(), type: "error", message: `Flag tidak dikenal: ${a}. Gunakan --help.` }));
      process.exit(2);
    }
  }
  return args;
}

function loadConfig(configPath) {
  const fallback = {
    markets: ["BTC", "ETH", "HYPE", "SOL"], defaultMarket: "BTC", leverage: 3,
    maxLeverage: 5, riskPerTrade: 0.01, stopLossPct: 2, takeProfitPct: 4,
    pollIntervalMs: 10000, paperBalance: 10000, paperMode: true,
    emaFast: 9, emaSlow: 21, volatilityWindow: 20, maxVolatilityPct: 2.0,
    cooldownMs: 60000, maxPositions: 1,
  };
  if (!configPath || !existsSync(configPath)) {
    if (configPath) console.error(JSON.stringify({ ts: new Date().toISOString(), type: "warning", message: `Config tidak ditemukan: ${configPath}. Memakai default.` }));
    return fallback;
  }
  try {
    return { ...fallback, ...JSON.parse(readFileSync(configPath, "utf8")) };
  } catch (err) {
    console.error(JSON.stringify({ ts: new Date().toISOString(), type: "warning", message: `Gagal membaca config, memakai default: ${err.message}` }));
    return fallback;
  }
}

function logJson(obj) {
  const line = JSON.stringify({ ts: new Date().toISOString(), ...obj });
  console.log(line);
  // Log trade/signal juga ke file lokal (sudah masuk .gitignore, jangan di-commit).
  if (obj.type === "signal" || obj.type === "trade" || obj.type === "paper_trade") {
    try { appendFileSync(LOG_FILE, line + "\n"); } catch { /* file log opsional */ }
  }
  return line;
}

function ema(prices, period) {
  if (prices.length < period) return null;
  const k = 2 / (period + 1);
  let value = prices.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < prices.length; i++) value = prices[i] * k + value * (1 - k);
  return value;
}

function volatilityPct(prices, window) {
  const slice = prices.slice(-window);
  if (slice.length < 2) return 0;
  const returns = [];
  for (let i = 1; i < slice.length; i++) returns.push((slice[i] - slice[i - 1]) / slice[i - 1]);
  const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
  const variance = returns.reduce((a, r) => a + (r - mean) ** 2, 0) / returns.length;
  return Math.sqrt(variance) * 100; // dalam persen per poll
}

async function fetchMid(market) {
  const res = await fetch(HYPERLIQUID_INFO_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "allMids" }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Hyperliquid API HTTP ${res.status}`);
  const mids = await res.json();
  const price = Number(mids[market]);
  if (!Number.isFinite(price) || price <= 0) throw new Error(`Harga ${market} tidak ditemukan di respons API`);
  return price;
}

const args = parseArgs(process.argv.slice(2));
if (args.help) { console.log(HELP); process.exit(0); }

if (args.live) {
  console.error(JSON.stringify({
    ts: new Date().toISOString(), type: "error",
    message: "Mode live TIDAK diaktifkan di agent ini. Live trading butuh setup terpisah dengan API wallet Hyperliquid. Agent ini tidak pernah meminta private key — jangan pernah membagikannya. Jalankan dengan --paper.",
  }));
  process.exit(1);
}

const configPath = args.config || join(dirname(fileURLToPath(import.meta.url)), "config.json");
const config = loadConfig(configPath);
const market = (args.market || config.defaultMarket || "BTC").toUpperCase();
if (!config.markets.includes(market)) {
  console.error(JSON.stringify({ ts: new Date().toISOString(), type: "error", message: `Market tidak didukung: ${market}. Pilih: ${config.markets.join(", ")}` }));
  process.exit(2);
}
const leverage = args.leverage ?? config.leverage ?? 3;
if (!Number.isFinite(leverage) || leverage < 1 || leverage > (config.maxLeverage ?? 5)) {
  console.error(JSON.stringify({ ts: new Date().toISOString(), type: "error", message: `Leverage harus 1–${config.maxLeverage ?? 5}x. Diberikan: ${args.leverage}` }));
  process.exit(2);
}
const pollIntervalMs = args.poll ?? config.pollIntervalMs ?? 10000;
const paperBalanceStart = args.balance ?? config.paperBalance ?? 10000;

let paperBalance = paperBalanceStart;
let prices = [];
let position = null; // { side: "LONG"|"SHORT", entry, notional, margin, openedAt }
let lastCloseAt = 0;
let polls = 0;

logJson({
  type: "startup", mode: "PAPER", market, leverage,
  paperBalance: paperBalanceStart, pollIntervalMs,
  stopLossPct: config.stopLossPct, takeProfitPct: config.takeProfitPct,
  riskPerTrade: config.riskPerTrade,
  message: "Elysium Perps Agent berjalan dalam PAPER MODE. Bukan saran keuangan. Perps berleverage bisa rugi seluruh modal.",
});

function openPosition(side, price) {
  const riskAmount = paperBalance * config.riskPerTrade; // mis. 1% saldo
  const stopDistance = config.stopLossPct / 100;
  let notional = riskAmount / stopDistance; // ukuran agar rugi maks = riskAmount jika kena SL
  notional = Math.min(notional, paperBalance * leverage); // dibatasi leverage
  const margin = notional / leverage;
  if (margin > paperBalance) {
    logJson({ type: "trade", action: "open_skipped", market, side, price, reason: "Margin melebihi saldo paper" });
    return;
  }
  position = { side, entry: price, notional, margin, openedAt: Date.now() };
  logJson({ type: "paper_trade", action: "open", market, side, entry: price, notional: +notional.toFixed(2), margin: +margin.toFixed(2), leverage, paperBalance: +paperBalance.toFixed(2) });
}

function closePosition(price, reason) {
  if (!position) return;
  const movePct = (price - position.entry) / position.entry;
  const signed = position.side === "LONG" ? movePct : -movePct;
  const pnl = position.notional * signed;
  paperBalance += pnl;
  logJson({ type: "paper_trade", action: "close", market, side: position.side, entry: position.entry, exit: price, reason, pnl: +pnl.toFixed(2), paperBalance: +paperBalance.toFixed(2) });
  position = null;
  lastCloseAt = Date.now();
}

async function tick() {
  polls++;
  let price;
  try {
    price = await fetchMid(market);
  } catch (err) {
    logJson({ type: "error", market, message: `Gagal mengambil harga dari Hyperliquid API: ${err.message}. Cek koneksi internet, lalu agent akan mencoba lagi.` });
    return;
  }
  prices.push(price);
  if (prices.length > 100) prices = prices.slice(-100);

  const emaFast = ema(prices, config.emaFast);
  const emaSlow = ema(prices, config.emaSlow);
  const vol = volatilityPct(prices, config.volatilityWindow);

  // 1) Cek stop-loss / take-profit untuk posisi yang sedang terbuka.
  if (position) {
    const movePct = ((price - position.entry) / position.entry) * (position.side === "LONG" ? 1 : -1) * 100;
    if (movePct <= -config.stopLossPct) closePosition(price, "stop_loss");
    else if (movePct >= config.takeProfitPct) closePosition(price, "take_profit");
  }

  // 2) Sinyal — butuh data cukup untuk EMA 21.
  let signal = "FLAT";
  if (emaFast !== null && emaSlow !== null) {
    if (vol > config.maxVolatilityPct) {
      signal = "FLAT"; // filter volatilitas: pasar terlalu liar, jangan buka posisi baru
    } else if (emaFast > emaSlow) signal = "LONG";
    else if (emaFast < emaSlow) signal = "SHORT";
  }
  logJson({
    type: "signal", market, price, ema9: emaFast === null ? null : +emaFast.toFixed(2),
    ema21: emaSlow === null ? null : +emaSlow.toFixed(2),
    volatilityPct: +vol.toFixed(3), signal,
    position: position ? position.side : "NONE", paperBalance: +paperBalance.toFixed(2), polls,
  });

  // 3) Eksekusi paper: buka posisi hanya jika belum ada posisi, sinyal bukan FLAT,
  //    dan cooldown setelah penutupan terakhir sudah lewat.
  if (!position && signal !== "FLAT" && Date.now() - lastCloseAt >= config.cooldownMs) {
    openPosition(signal, price);
  }
}

await tick();
setInterval(tick, pollIntervalMs);
