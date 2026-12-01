# Changelog

All notable changes to **FundedSquad 10K Instant Flex** are documented in this file.

## [v2.6.0] — 2026-12-01
### Added
- **Firebase Cloud Backup**: Private per-user Cloud Firestore sync authenticated with Google Sign-In inside **Settings & Backup**.
- **One-Tap Cloud Save & Restore**: Sync all XAUUSD trades, compressed chart screenshots, Daily Analysis entries, and Day/Night theme preference across Windows PC and Android devices.
- **Auto-Backup on Save**: Optional debounced background sync that automatically saves updates to Cloud Firestore whenever trades or daily analysis charts are saved.
- **Full Changelogs Viewer**: Dedicated filterable release history modal (`All`, `Added`, `Improved`, `Fixed`) accessible from **Settings & Backup**.
- **Hardened Firestore Security Rules**: Zero-trust per-user ownership isolation, schema validation blueprints, path ID hardening, and strict document size caps.

### Improved
- **Smart Cloud Image Re-Compression**: Automatically downscales and compresses large chart screenshots before cloud upload to stay safely below Firestore's 1 MB document ceiling.
- **Service Worker Network Bypass**: Updated `sw.js` (`v2-6-0`) to exclude Firebase Auth, Firestore, and Google Identity endpoints from offline cache interception.

---

## [v2.5.0] — 2026-11-30
### Added
- **Monochromatic Glassmorphic Night Theme**: Full dark obsidian glass aesthetic with animated monochrome gradient, floating silver ambient orbs, and zero-FOUC startup persistence.
- **Quick Theme Switcher**: Added Moon/Sun toggle button in the top header alongside a Day/Night selector inside **Settings & Backup**.

### Improved
- **Adaptive Financial Telemetry**: Updated Chart.js Equity Curve gridlines, tooltips, gradients, and all 5-Step A+ Checklist Bullish/Bearish inline SVG diagrams to adapt seamlessly between Day and Night modes.
- **High-Contrast Controls**: Refined solid CTA text contrast (`text-zinc-950` on bright white buttons in dark mode) for instant readability.

---

## [v2.4.2] — 2026-11-29
### Added
- **Daily Analysis Tab**: Dedicated visual journaling workspace comparing pre-session **Starting Forecast** vs. post-session **Ending Actual** charts day-by-day.
- **Monthly Day-Wise Chart Timeline**: Horizontal scroller with calendar days, chart thumbnails, Days Mapped counter, and glowing `● Forecast | ● Actual` indicators.
- **Dual-Chart Uploader & TradingView Snapshot Resolver**: Supports local JPEG upload with automatic browser compression or direct TradingView `tradingview.com/x/...` snapshot links, plus fullscreen lightbox zoom.

---

## [v2.4.1] — 2026-11-28
### Fixed
- **Mobile & Desktop Scrolling**: Resolved vertical scroll lock by refining `html`/`body` overflow rules, adding `pointer-events: none` on ambient layers, and guarding single-finger scroll gestures in the APK zoom lock.
- **Vercel Build Dependency Resolution**: Removed conflicting unused `esbuild` devDependency in `package.json` to eliminate `npm install` `ERESOLVE` errors on Vercel deployments.

---

## [v2.4.0] — 2026-11-27
### Added
- **iOS Liquid Glass Navigation Dock**: Floating frosted glass dock (top center on Desktop, fixed bottom dock on Android/Mobile) with spring-animated sliding pill indicator and periodic specular shimmer sweep.
- **Hidden Settings Gesture**: Double-clicking (PC) or double-tapping (Android) the **Journal** tab opens **Settings & Backup** while keeping the navigation dock uncluttered.
- **PWA & Native Android APK Readiness**: Added Web App Manifest, offline Service Worker shell caching, custom monochrome icons, in-app PWA install prompt, and multi-touch/keyboard zoom lock.

---

## [v2.0.0] — 2026-11-26
### Added
- **5-Step A+ Setup Checklist with Interactive SVGs**: Toggleable Bullish and Bearish inline monochrome SVG diagrams covering HTF Bias, Liquidity Sweep, CISD, Breaker/FVG, and Volume Imbalance with live 0/5–5/5 readiness lock.
- **Locked XAUUSD 0.5% Lot Calculator**: Fixed `$10,000` balance / `0.5%` (`$50`) risk engine with 20p/30p/40p presets, custom SL pips, quick cheatsheet table, and one-tap lot copy.
- **Two-Step Trade Journal**: Separate pre-trade Setup Entry and post-trade Outcome Review workflow with compressed JPEG chart attachments and fullscreen lightbox inspection.

---

## [v1.0.0] — 2026-11-25
### Added
- **FundedSquad 10K Instant Flex Core Dashboard**: Live KPI tracking for Account Balance, `$1,430` Monthly Gross Target (70/30 split `$1,001` trader / `$429` firm), 4 Qualifying Trading Days (`≥0.5%` / `+$50`), and `$209` Total Fees ROI recovery.
- **Instant Flex Guardrails & Equity Curve**: Real-time 3% (`$300`) Daily Loss Limit tracker, 5% (`$500` / `$9,500` static floor) Max Drawdown buffer, ±5 min No News Trading reminder, and Chart.js Equity Curve with Edge Analytics.
- **Local JSON Export & Restore**: Offline `.json` backup transfer between Windows PC and Android devices with two-step wipe confirmation.
