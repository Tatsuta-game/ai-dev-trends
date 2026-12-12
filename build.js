#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT_DIR = __dirname;
const DOCS_DIR = path.join(ROOT_DIR, 'docs');
const REPORTS_DIR = path.join(DOCS_DIR, 'reports');
const OUTPUT_FILE = path.join(DOCS_DIR, 'index.html');

const REQUIRED_METAS = [
  'report-date',
  'report-title',
  'report-tags',
  'report-summary',
];

function decodeHtmlEntities(str) {
  return String(str)
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeJsonForScript(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Extract <meta name="..." content="..."> tags from HTML <head>.
 * Handles arbitrary attribute order and single/double quotes.
 */
function extractMetaTags(html) {
  const metas = Object.create(null);
  const headMatch = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i);
  const scope = headMatch ? headMatch[1] : html;
  const metaTagRegex = /<meta\b[^>]*>/gi;
  const attrRegex = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;

  let tagMatch;
  while ((tagMatch = metaTagRegex.exec(scope)) !== null) {
    const tag = tagMatch[0];
    const attrs = Object.create(null);
    let attrMatch;
    while ((attrMatch = attrRegex.exec(tag)) !== null) {
      const key = attrMatch[1].toLowerCase();
      const val = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? '';
      attrs[key] = decodeHtmlEntities(val.trim());
    }
    if (attrs.name && typeof attrs.content === 'string') {
      metas[attrs.name.toLowerCase()] = attrs.content;
    }
  }
  return metas;
}

function loadReports() {
  if (!fs.existsSync(REPORTS_DIR)) {
    fs.mkdirSync(REPORTS_DIR, { recursive: true });
  }

  const files = fs
    .readdirSync(REPORTS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.html'))
    .map((entry) => entry.name);

  const reports = [];
  const errors = [];

  for (const filename of files) {
    const filePath = path.join(REPORTS_DIR, filename);
    const html = fs.readFileSync(filePath, 'utf8');
    const metas = extractMetaTags(html);

    const missing = REQUIRED_METAS.filter((key) => !metas[key]);
    if (missing.length > 0) {
      errors.push(`${filename}: missing required meta tags (${missing.join(', ')})`);
      continue;
    }

    const tags = metas['report-tags']
      .split(/[,、]/)
      .map((t) => t.trim())
      .filter(Boolean);

    reports.push({
      filename,
      href: `reports/${encodeURIComponent(filename)}`,
      date: metas['report-date'],
      title: metas['report-title'],
      tags: Array.from(new Set(tags)),
      summary: metas['report-summary'],
    });
  }

  if (errors.length > 0) {
    console.error('[build.js] Error: invalid report metadata found:');
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  // Sort by report-date descending, then filename descending
  reports.sort((a, b) => {
    const dateDiff = b.date.localeCompare(a.date);
    if (dateDiff !== 0) return dateDiff;
    return b.filename.localeCompare(a.filename);
  });

  return reports;
}

function collectTagStats(reports) {
  const counts = new Map();
  for (const report of reports) {
    for (const tag of report.tags) {
      counts.set(tag, (counts.get(tag) || 0) + 1);
    }
  }

  // Keep core axis tags first, then sort by frequency descending and name ascending
  const priority = new Map([
    ['Webアプリ', 0],
    ['業務アプリ', 1],
  ]);

  return Array.from(counts.entries())
    .sort((a, b) => {
      const pa = priority.has(a[0]) ? priority.get(a[0]) : 99;
      const pb = priority.has(b[0]) ? priority.get(b[0]) : 99;
      if (pa !== pb) return pa - pb;
      if (b[1] !== a[1]) return b[1] - a[1];
      return a[0].localeCompare(b[0], 'ja');
    })
    .map(([name, count]) => ({ name, count }));
}

function renderIndexHtml(reports, tagStats) {
  const latestDate = reports.length > 0 ? reports[0].date : '-';
  const totalCount = reports.length;

  const tagButtonsHtml = [
    `<button type="button" class="tag-btn is-active" data-tag="" aria-pressed="true">すべて <span class="tag-count">${totalCount}</span></button>`,
    ...tagStats.map(
      ({ name, count }) =>
        `<button type="button" class="tag-btn" data-tag="${escapeHtml(name)}" aria-pressed="false">${escapeHtml(name)} <span class="tag-count">${count}</span></button>`
    ),
  ].join('\n          ');

  const cardsHtml =
    reports.length === 0
      ? `<div class="empty-state">まだレポートがありません。<code>docs/reports/YYYY-MM-DD.html</code> を追加して <code>node build.js</code> を実行してください。</div>`
      : reports
          .map((report) => {
            const tagsHtml = report.tags
              .map(
                (tag) =>
                  `<button type="button" class="card-tag" data-filter-tag="${escapeHtml(tag)}" title="タグ「${escapeHtml(tag)}」で絞り込む">${escapeHtml(tag)}</button>`
              )
              .join('');

            const searchBlob = escapeHtml(
              `${report.date} ${report.title} ${report.summary} ${report.tags.join(' ')}`.toLowerCase()
            );

            return `<article class="report-card" data-tags="${escapeHtml(report.tags.join('|'))}" data-search="${searchBlob}">
          <div class="card-meta-col">
            <time class="card-date" datetime="${escapeHtml(report.date)}">${escapeHtml(report.date)}</time>
          </div>
          <div class="card-body-col">
            <h2 class="card-title"><a href="${escapeHtml(report.href)}">${escapeHtml(report.title)}</a></h2>
            <p class="card-summary">${escapeHtml(report.summary)}</p>
            <div class="card-tags">${tagsHtml}</div>
          </div>
          <div class="card-action-col">
            <a class="card-open-link" href="${escapeHtml(report.href)}" aria-label="${escapeHtml(report.title)} を開く">読む →</a>
          </div>
        </article>`;
          })
          .join('\n        ');

  const reportsJson = escapeJsonForScript(
    reports.map((r) => ({
      date: r.date,
      title: r.title,
      tags: r.tags,
      summary: r.summary,
      href: r.href,
    }))
  );

  return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta id="viewport-meta" name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="description" content="Webアプリ開発・業務アプリ開発におけるAI活用動向の隔週定点観測レポートアーカイブ。">
  <title>AI開発トレンド隔週定点観測レポート</title>
  <script>
    (function () {
      try {
        var savedTheme = localStorage.getItem('ai-dev-trends-theme');
        var prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
        var theme = savedTheme === 'dark' || savedTheme === 'light' ? savedTheme : (prefersDark ? 'dark' : 'light');
        document.documentElement.setAttribute('data-theme', theme);
        var savedView = localStorage.getItem('ai-dev-trends-view');
        if (savedView === 'desktop') {
          var vp = document.getElementById('viewport-meta');
          if (vp) vp.setAttribute('content', 'width=860');
          document.documentElement.setAttribute('data-view', 'desktop');
        }
      } catch (e) {}
    })();
  </script>
  <style>
    /* ==========================================================================
       Design Tokens (Light / Dark) — 後日のデザイン調整はここの変数を編集
       ========================================================================== */
    :root {
      --bg: #f6f7f9;
      --surface: #ffffff;
      --surface-subtle: #f1f4f8;
      --surface-hover: #f8fafc;
      --border: #dde3ec;
      --border-strong: #c5cfdd;
      --text: #17202e;
      --text-secondary: #425166;
      --text-muted: #64748b;
      --accent: #1d4ed8;
      --accent-hover: #1e40af;
      --accent-soft: #e8f0fe;
      --accent-border: #bfd4fa;
      --tag-bg: #eef2f7;
      --tag-text: #334155;
      --tag-hover: #e2e8f0;
      --shadow-sm: 0 1px 2px rgba(15, 23, 42, 0.05);
      --radius: 8px;
      --radius-sm: 5px;
      --font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic UI", "Meiryo", sans-serif;
      --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
    }

    [data-theme="dark"] {
      --bg: #0e131a;
      --surface: #151c26;
      --surface-subtle: #1b2431;
      --surface-hover: #1e2836;
      --border: #283446;
      --border-strong: #39485f;
      --text: #e6edf6;
      --text-secondary: #b6c3d4;
      --text-muted: #8496ad;
      --accent: #60a5fa;
      --accent-hover: #93c5fd;
      --accent-soft: #17283f;
      --accent-border: #264770;
      --tag-bg: #1e2938;
      --tag-text: #cbd5e1;
      --tag-hover: #273548;
      --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.35);
    }

    * {
      box-sizing: border-box;
    }

    html {
      -webkit-text-size-adjust: 100%;
      text-size-adjust: 100%;
      background-color: var(--bg);
      color: var(--text);
    }

    body {
      margin: 0;
      font-family: var(--font-sans);
      font-size: 13px;
      line-height: 1.65;
      background-color: var(--bg);
      color: var(--text);
      transition: background-color 0.18s ease, color 0.18s ease;
    }

    a {
      color: var(--accent);
      text-decoration: none;
    }

    a:hover {
      color: var(--accent-hover);
      text-decoration: underline;
    }

    .container {
      max-width: 860px;
      margin: 0 auto;
      padding: 18px 16px 40px;
    }

    /* Top utility bar — PCライクな横並びを維持 */
    .topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding-bottom: 12px;
      margin-bottom: 16px;
      border-bottom: 1px solid var(--border);
    }

    .brand {
      display: flex;
      align-items: baseline;
      gap: 8px;
      min-width: 0;
    }

    .brand-label {
      font-family: var(--font-mono);
      font-size: 10.5px;
      font-weight: 600;
      letter-spacing: 0.04em;
      color: var(--accent);
      background: var(--accent-soft);
      border: 1px solid var(--accent-border);
      border-radius: 4px;
      padding: 1px 6px;
      white-space: nowrap;
    }

    .brand-sub {
      font-size: 11.5px;
      color: var(--text-muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .controls {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }

    .ctrl-btn {
      appearance: none;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--text-secondary);
      font-family: var(--font-sans);
      font-size: 11px;
      font-weight: 600;
      padding: 4px 8px;
      border-radius: var(--radius-sm);
      cursor: pointer;
      white-space: nowrap;
      transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
    }

    .ctrl-btn:hover {
      background: var(--surface-subtle);
      border-color: var(--border-strong);
      color: var(--text);
    }

    .ctrl-btn[aria-pressed="true"] {
      background: var(--accent-soft);
      border-color: var(--accent-border);
      color: var(--accent);
    }

    /* Header block */
    .hero {
      display: flex;
      align-items: flex-end;
      justify-content: space-between;
      gap: 14px;
      margin-bottom: 14px;
    }

    .hero-main {
      min-width: 0;
    }

    h1 {
      margin: 0 0 4px;
      font-size: 19px;
      line-height: 1.3;
      letter-spacing: -0.01em;
      font-weight: 700;
      color: var(--text);
    }

    .hero-desc {
      margin: 0;
      font-size: 12px;
      color: var(--text-secondary);
    }

    .hero-stats {
      display: flex;
      gap: 10px;
      flex-shrink: 0;
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--text-muted);
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius-sm);
      padding: 5px 10px;
      box-shadow: var(--shadow-sm);
      white-space: nowrap;
    }

    .hero-stats strong {
      color: var(--text);
      font-weight: 700;
    }

    /* Filter panel */
    .filter-panel {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 12px 14px;
      margin-bottom: 14px;
      box-shadow: var(--shadow-sm);
    }

    .search-row {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-bottom: 10px;
    }

    .search-input-wrap {
      position: relative;
      flex: 1;
      min-width: 0;
    }

    .search-input {
      width: 100%;
      padding: 6px 28px 6px 10px;
      font-family: var(--font-sans);
      font-size: 12.5px;
      color: var(--text);
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: var(--radius-sm);
      outline: none;
      transition: border-color 0.15s ease, box-shadow 0.15s ease;
    }

    .search-input:focus {
      border-color: var(--accent);
      box-shadow: 0 0 0 2px var(--accent-soft);
    }

    .search-input::placeholder {
      color: var(--text-muted);
    }

    .clear-search-btn {
      position: absolute;
      right: 6px;
      top: 50%;
      transform: translateY(-50%);
      border: none;
      background: transparent;
      color: var(--text-muted);
      font-size: 13px;
      line-height: 1;
      padding: 2px 4px;
      cursor: pointer;
      display: none;
    }

    .clear-search-btn.is-visible {
      display: inline-block;
    }

    .clear-search-btn:hover {
      color: var(--text);
    }

    .result-status {
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--text-muted);
      white-space: nowrap;
      flex-shrink: 0;
    }

    .tag-bar {
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
      align-items: center;
    }

    .tag-btn {
      appearance: none;
      border: 1px solid var(--border);
      background: var(--surface-subtle);
      color: var(--text-secondary);
      font-family: var(--font-sans);
      font-size: 11px;
      padding: 3px 8px;
      border-radius: 4px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
    }

    .tag-btn:hover {
      background: var(--tag-hover);
      color: var(--text);
    }

    .tag-btn.is-active {
      background: var(--accent);
      border-color: var(--accent);
      color: #ffffff;
    }

    [data-theme="dark"] .tag-btn.is-active {
      color: #0b1220;
      font-weight: 600;
    }

    .tag-count {
      font-family: var(--font-mono);
      font-size: 10px;
      opacity: 0.78;
    }

    /* Report list (compact desktop-like rows) */
    .report-list {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .report-card {
      display: grid;
      grid-template-columns: 92px minmax(0, 1fr) 56px;
      align-items: start;
      gap: 12px;
      padding: 12px 14px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      box-shadow: var(--shadow-sm);
      transition: border-color 0.15s ease, background-color 0.15s ease, transform 0.12s ease;
    }

    .report-card:hover {
      border-color: var(--border-strong);
      background: var(--surface-hover);
    }

    .report-card.is-hidden {
      display: none;
    }

    .card-meta-col {
      padding-top: 2px;
    }

    .card-date {
      display: inline-block;
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 600;
      color: var(--text-secondary);
      background: var(--surface-subtle);
      border: 1px solid var(--border);
      border-radius: 4px;
      padding: 2px 6px;
      white-space: nowrap;
    }

    .card-title {
      margin: 0 0 4px;
      font-size: 14px;
      line-height: 1.4;
      font-weight: 700;
    }

    .card-title a {
      color: var(--text);
    }

    .card-title a:hover {
      color: var(--accent);
      text-decoration: none;
    }

    .card-summary {
      margin: 0 0 8px;
      font-size: 12.2px;
      line-height: 1.55;
      color: var(--text-secondary);
    }

    .card-tags {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
    }

    .card-tag {
      appearance: none;
      border: none;
      background: var(--tag-bg);
      color: var(--tag-text);
      font-family: var(--font-sans);
      font-size: 10.5px;
      padding: 2px 6px;
      border-radius: 3px;
      cursor: pointer;
      transition: background-color 0.12s ease, color 0.12s ease;
    }

    .card-tag:hover {
      background: var(--accent-soft);
      color: var(--accent);
    }

    .card-action-col {
      text-align: right;
      padding-top: 2px;
    }

    .card-open-link {
      font-size: 11.5px;
      font-weight: 600;
      white-space: nowrap;
    }

    .empty-state {
      text-align: center;
      padding: 28px 16px;
      background: var(--surface);
      border: 1px dashed var(--border-strong);
      border-radius: var(--radius);
      color: var(--text-muted);
      font-size: 12.5px;
    }

    .empty-reset-btn {
      margin-top: 10px;
      padding: 4px 10px;
      font-size: 11.5px;
      border: 1px solid var(--border-strong);
      background: var(--surface-subtle);
      color: var(--text);
      border-radius: var(--radius-sm);
      cursor: pointer;
    }

    .site-footer {
      margin-top: 24px;
      padding-top: 12px;
      border-top: 1px solid var(--border);
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      font-size: 11px;
      color: var(--text-muted);
    }

    /* スマホでもPCライクな横並び・高密度構造を維持（最小限の調整のみ） */
    @media (max-width: 600px) {
      .container {
        padding: 12px 10px 28px;
      }
      .hero {
        flex-direction: column;
        align-items: flex-start;
        gap: 8px;
      }
      .report-card {
        grid-template-columns: 82px minmax(0, 1fr);
        gap: 8px 10px;
        padding: 10px 11px;
      }
      .card-action-col {
        display: none;
      }
      .site-footer {
        flex-direction: column;
        align-items: flex-start;
        gap: 4px;
      }
    }
  </style>
</head>
<body>
  <div class="container">
    <nav class="topbar" aria-label="サイトユーティリティ">
      <div class="brand">
        <span class="brand-label">AI-DEV-TRENDS</span>
        <span class="brand-sub">Webアプリ開発 × 業務アプリ開発 隔週定点観測</span>
      </div>
      <div class="controls">
        <button type="button" id="view-toggle" class="ctrl-btn" aria-pressed="false" title="スマホでもPC幅（860px）で全体表示する切替">PC幅</button>
        <button type="button" id="theme-toggle" class="ctrl-btn" aria-label="ライト・ダークテーマ切替">Theme</button>
      </div>
    </nav>

    <header class="hero">
      <div class="hero-main">
        <h1>AI活用 隔週定点観測レポート</h1>
        <p class="hero-desc">公開情報をもとに、Webアプリ開発（軸A）と業務アプリ開発（軸B）におけるAI活用の最新動向・ワークフロー変化・課題を継続記録します。</p>
      </div>
      <div class="hero-stats" aria-label="レポート統計">
        <span>件数 <strong>${totalCount}</strong></span>
        <span>最新 <strong>${escapeHtml(latestDate)}</strong></span>
      </div>
    </header>

    <section class="filter-panel" aria-label="レポート検索とタグ絞り込み">
      <div class="search-row">
        <div class="search-input-wrap">
          <input
            type="search"
            id="search-input"
            class="search-input"
            placeholder="キーワード検索（タイトル・要約・タグ / ショートカット: /）"
            autocomplete="off"
            aria-label="キーワード検索"
          >
          <button type="button" id="clear-search" class="clear-search-btn" aria-label="検索語をクリア">×</button>
        </div>
        <div id="result-status" class="result-status">${totalCount} / ${totalCount} 件表示</div>
      </div>
      <div id="tag-bar" class="tag-bar" role="group" aria-label="タグ絞り込み">
          ${tagButtonsHtml}
      </div>
    </section>

    <main>
      <div id="report-list" class="report-list">
        ${cardsHtml}
      </div>
      <div id="no-results" class="empty-state" hidden>
        <div>条件に一致するレポートがありません。</div>
        <button type="button" id="reset-filters" class="empty-reset-btn">検索とタグ絞り込みをリセット</button>
      </div>
    </main>

    <footer class="site-footer">
      <span>すべて外部公開情報のみで構成 / Generated by <code>build.js</code></span>
      <span>2軸固定：Webアプリ開発 ・ 業務アプリ開発</span>
    </footer>
  </div>

  <script id="reports-data" type="application/json">${reportsJson}</script>
  <script>
    (function () {
      var THEME_KEY = 'ai-dev-trends-theme';
      var VIEW_KEY = 'ai-dev-trends-view';

      var root = document.documentElement;
      var themeBtn = document.getElementById('theme-toggle');
      var viewBtn = document.getElementById('view-toggle');
      var viewportMeta = document.getElementById('viewport-meta');

      function applyTheme(theme) {
        root.setAttribute('data-theme', theme);
        if (themeBtn) {
          themeBtn.textContent = theme === 'dark' ? '☀ ライト' : '☾ ダーク';
          themeBtn.setAttribute('aria-pressed', String(theme === 'dark'));
        }
      }

      function applyView(mode) {
        var isDesktop = mode === 'desktop';
        if (viewportMeta) {
          viewportMeta.setAttribute('content', isDesktop ? 'width=860' : 'width=device-width, initial-scale=1.0');
        }
        root.setAttribute('data-view', isDesktop ? 'desktop' : 'auto');
        if (viewBtn) {
          viewBtn.setAttribute('aria-pressed', String(isDesktop));
          viewBtn.textContent = isDesktop ? 'PC幅: ON' : 'PC幅';
        }
      }

      applyTheme(root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');
      applyView(root.getAttribute('data-view') === 'desktop' ? 'desktop' : 'auto');

      if (themeBtn) {
        themeBtn.addEventListener('click', function () {
          var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
          applyTheme(next);
          try { localStorage.setItem(THEME_KEY, next); } catch (e) {}
        });
      }

      if (viewBtn) {
        viewBtn.addEventListener('click', function () {
          var next = root.getAttribute('data-view') === 'desktop' ? 'auto' : 'desktop';
          applyView(next);
          try { localStorage.setItem(VIEW_KEY, next); } catch (e) {}
        });
      }

      // Search & Tag filtering
      var searchInput = document.getElementById('search-input');
      var clearBtn = document.getElementById('clear-search');
      var tagBar = document.getElementById('tag-bar');
      var cards = Array.prototype.slice.call(document.querySelectorAll('.report-card'));
      var statusEl = document.getElementById('result-status');
      var noResultsEl = document.getElementById('no-results');
      var resetBtn = document.getElementById('reset-filters');

      var activeTag = '';
      var total = cards.length;

      function updateTagButtons() {
        var buttons = tagBar ? tagBar.querySelectorAll('.tag-btn') : [];
        for (var i = 0; i < buttons.length; i++) {
          var btn = buttons[i];
          var isMatch = (btn.getAttribute('data-tag') || '') === activeTag;
          btn.classList.toggle('is-active', isMatch);
          btn.setAttribute('aria-pressed', String(isMatch));
        }
      }

      function filterReports() {
        var rawQuery = searchInput ? searchInput.value.trim().toLowerCase() : '';
        var terms = rawQuery ? rawQuery.split(/\\s+/) : [];
        if (clearBtn) {
          clearBtn.classList.toggle('is-visible', rawQuery.length > 0);
        }

        var visibleCount = 0;
        for (var i = 0; i < cards.length; i++) {
          var card = cards[i];
          var cardTags = (card.getAttribute('data-tags') || '').split('|');
          var searchBlob = card.getAttribute('data-search') || '';

          var matchesTag = !activeTag || cardTags.indexOf(activeTag) !== -1;
          var matchesQuery = true;
          for (var j = 0; j < terms.length; j++) {
            if (searchBlob.indexOf(terms[j]) === -1) {
              matchesQuery = false;
              break;
            }
          }

          var show = matchesTag && matchesQuery;
          card.classList.toggle('is-hidden', !show);
          if (show) visibleCount++;
        }

        if (statusEl) {
          statusEl.textContent = visibleCount + ' / ' + total + ' 件表示';
        }
        if (noResultsEl) {
          noResultsEl.hidden = total === 0 || visibleCount > 0;
        }
      }

      if (searchInput) {
        searchInput.addEventListener('input', filterReports);
      }

      if (clearBtn) {
        clearBtn.addEventListener('click', function () {
          if (searchInput) {
            searchInput.value = '';
            searchInput.focus();
          }
          filterReports();
        });
      }

      if (tagBar) {
        tagBar.addEventListener('click', function (e) {
          var btn = e.target.closest('.tag-btn');
          if (!btn) return;
          var nextTag = btn.getAttribute('data-tag') || '';
          activeTag = activeTag === nextTag ? '' : nextTag;
          updateTagButtons();
          filterReports();
        });
      }

      document.addEventListener('click', function (e) {
        var chip = e.target.closest('.card-tag');
        if (!chip) return;
        var tag = chip.getAttribute('data-filter-tag') || '';
        activeTag = activeTag === tag ? '' : tag;
        updateTagButtons();
        filterReports();
      });

      if (resetBtn) {
        resetBtn.addEventListener('click', function () {
          activeTag = '';
          if (searchInput) searchInput.value = '';
          updateTagButtons();
          filterReports();
        });
      }

      document.addEventListener('keydown', function (e) {
        if (e.key === '/' && document.activeElement !== searchInput && !e.ctrlKey && !e.metaKey && !e.altKey) {
          var tag = document.activeElement && document.activeElement.tagName;
          if (tag !== 'INPUT' && tag !== 'TEXTAREA') {
            e.preventDefault();
            if (searchInput) searchInput.focus();
          }
        }
      });
    })();
  </script>
</body>
</html>
`;
}

function main() {
  const reports = loadReports();
  const tagStats = collectTagStats(reports);
  const html = renderIndexHtml(reports, tagStats);

  fs.mkdirSync(DOCS_DIR, { recursive: true });
  fs.writeFileSync(OUTPUT_FILE, html, 'utf8');

  console.log(`[build.js] Generated ${path.relative(ROOT_DIR, OUTPUT_FILE)} (${reports.length} report(s), ${tagStats.length} tag(s))`);
}

main();
