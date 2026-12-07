#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

// --- ANSI & TrueColor palette (inspired by claude-code-statusline) ---
const RESET = '\x1b[0m';
const BOLD = '\x1b[1m';
const DIM = '\x1b[2m';
const SEP = '\x1b[90m│\x1b[0m';
const DOT = '\x1b[90m·\x1b[0m';

const C_DIR = '\x1b[1m\x1b[38;2;130;170;255m';      // soft bold blue
const C_BRANCH = '\x1b[1m\x1b[38;2;148;226;213m';   // bold teal
const C_DIRTY = '\x1b[38;2;250;204;21m';            // warm yellow '*'
const C_MODEL = '\x1b[1m\x1b[38;2;125;211;252m';    // bold sky cyan
const C_EFFORT = '\x1b[38;2;196;167;231m';          // soft lavender
const C_PLAN = '\x1b[1m\x1b[38;2;196;167;231m';     // bold lavender
const C_CREDITS_L = '\x1b[38;2;156;132;82m';        // muted amber label
const C_CREDITS_V = '\x1b[1m\x1b[38;2;250;204;21m'; // bold yellow value
const C_LABEL = '\x1b[38;2;134;142;156m';           // quiet neutral label
const C_UNIT = '\x1b[38;2;128;136;148m';            // dim unit/countdown
const C_MUTED = '\x1b[90m';                         // fallback grey

// Threshold-aware multi-stop TrueColor ramps (used percentage 0..100):
// <60%: mint -> emerald -> lime-teal; 60~80%: amber -> gold; >=80%: coral -> crimson
const RAMP_GREEN = [
  [110, 231, 183], // mint
  [74, 222, 128],  // soft green
  [163, 230, 53],  // fresh lime
];
const RAMP_YELLOW = [
  [253, 224, 71],  // warm yellow
  [251, 191, 36],  // amber
  [245, 158, 11],  // deep amber
];
const RAMP_RED = [
  [251, 146, 60],  // coral orange
  [248, 113, 113], // soft red
  [239, 68, 68],   // crimson
];

// Translucent metallic unfilled track (light-shade glyph with subtle sheen)
const TRACK_HI = [176, 196, 218];

function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

function fgRgb(r, g, b, bold = false) {
  return `${bold ? BOLD : ''}\x1b[38;2;${r};${g};${b}m`;
}

function interpolateRamp(stops, pos) {
  const p = clamp(pos, 0, 100);
  if (stops.length === 1) return stops[0];
  const segCount = stops.length - 1;
  const scaled = (p / 100) * segCount;
  const idx = Math.min(Math.floor(scaled), segCount - 1);
  const frac = scaled - idx;
  const a = stops[idx];
  const b = stops[idx + 1];
  return [
    Math.round(a[0] + (b[0] - a[0]) * frac),
    Math.round(a[1] + (b[1] - a[1]) * frac),
    Math.round(a[2] + (b[2] - a[2]) * frac),
  ];
}

function pickThresholdRamp(pct) {
  if (pct >= 80) return RAMP_RED;
  if (pct >= 60) return RAMP_YELLOW;
  return RAMP_GREEN;
}

function liftForLegibility(rgb) {
  const minCh = Math.min(rgb[0], rgb[1], rgb[2]);
  const lift = clamp(210 - minCh, 18, 56) / 100;
  return [
    Math.round(rgb[0] + (255 - rgb[0]) * lift),
    Math.round(rgb[1] + (255 - rgb[1]) * lift),
    Math.round(rgb[2] + (255 - rgb[2]) * lift),
  ];
}

/**
 * Render a per-cell TrueColor gradient bar with a metallic unfilled track.
 * Color zone follows the overall percentage threshold (<60 green, 60-80 yellow, >=80 red).
 */
function renderGradientBar(pct, width) {
  const clamped = clamp(pct, 0, 100);
  const filled = clamp(Math.round((clamped / 100) * width), 0, width);
  const empty = width - filled;
  const ramp = pickThresholdRamp(clamped);

  let out = '[';
  for (let i = 0; i < filled; i++) {
    // Position along the full bar width so lower fill stays cooler in the ramp.
    const cellPos = ((i + 1) / width) * 100;
    const [r, g, b] = interpolateRamp(ramp, cellPos);
    out += `${fgRgb(r, g, b)}█`;
  }
  if (empty > 0) {
    const span = empty > 1 ? empty - 1 : 1;
    for (let i = 0; i < empty; i++) {
      const fade = 1 - (i * 0.38) / span;
      const r = Math.round(TRACK_HI[0] * fade);
      const g = Math.round(TRACK_HI[1] * fade);
      const b = Math.round(TRACK_HI[2] * fade);
      out += `${fgRgb(r, g, b)}░`;
    }
  }
  out += `${RESET}]`;

  const pctRgb = liftForLegibility(interpolateRamp(ramp, clamped));
  const pctColor = fgRgb(pctRgb[0], pctRgb[1], pctRgb[2], true);
  return { bar: out, pctColor };
}

function stripAnsi(s) {
  return s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
}

function charVisualWidth(cp) {
  if (cp <= 0x7f) return 1;
  // CJK, Hangul, Fullwidth forms, and wide Emoji ranges occupy 2 terminal columns
  if (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    cp >= 0x1f300
  ) {
    return 2;
  }
  return 1;
}

function visualWidth(s) {
  const plain = stripAnsi(s);
  let w = 0;
  for (const ch of plain) {
    w += charVisualWidth(ch.codePointAt(0));
  }
  return w;
}

function joinGroups(groups, separator = SEP) {
  const valid = groups.filter((g) => g && g.length > 0);
  return valid.join(` ${separator} `);
}

function toPlatformPath(p) {
  if (!p) return '';
  let s = String(p).trim();
  // Convert Git Bash / MSYS2 POSIX paths like /d/git_codes/... on Windows
  if (process.platform === 'win32') {
    const m = /^\/([a-zA-Z])(\/.*)?$/.exec(s);
    if (m) {
      s = `${m[1]}:${m[2] || '/'}`;
    }
  }
  return s;
}

// --- Path & Directory formatting ---
function normalizePathForCompare(p) {
  const plat = toPlatformPath(p);
  if (!plat) return '';
  let norm = path.resolve(plat).replace(/\\/g, '/');
  if (/^[A-Za-z]:/.test(norm)) {
    norm = norm[0].toLowerCase() + norm.slice(1);
  }
  return norm.replace(/\/+$/, '');
}

function formatDirectory(data) {
  const rawCurrent = toPlatformPath((data.workspace && data.workspace.current_dir) || data.cwd || '');
  if (!rawCurrent) return { text: '~', render: `${C_DIR}~${RESET}` };

  const rawProject = toPlatformPath((data.workspace && data.workspace.project_dir) || '');
  const curNorm = normalizePathForCompare(rawCurrent);
  const projNorm = rawProject ? normalizePathForCompare(rawProject) : '';

  if (projNorm && (curNorm === projNorm || curNorm.startsWith(`${projNorm}/`))) {
    const projName = path.basename(projNorm) || projNorm;
    if (curNorm === projNorm) {
      return { text: projName, render: `${C_DIR}${projName}${RESET}` };
    }
    const rel = curNorm.slice(projNorm.length + 1);
    const display = `${projName}/${rel}`;
    return { text: display, render: `${C_DIR}${display}${RESET}` };
  }

  const base = path.basename(rawCurrent.replace(/[\\/]+$/, '')) || '~';
  return { text: base, render: `${C_DIR}${base}${RESET}` };
}

// --- Zero-subprocess Git HEAD reader + 5s TTL dirty cache ---
function resolveGitDir(startDir) {
  let dir = startDir;
  for (let depth = 0; depth < 32; depth++) {
    const candidate = path.join(dir, '.git');
    try {
      const stat = fs.statSync(candidate);
      if (stat.isDirectory()) return candidate;
      if (stat.isFile()) {
        const content = fs.readFileSync(candidate, 'utf8').trim();
        const m = /^gitdir:\s*(.+)$/i.exec(content);
        if (m) {
          const target = m[1].trim();
          return path.isAbsolute(target) ? target : path.resolve(dir, target);
        }
      }
    } catch {
      // keep walking up
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return '';
}

function readGitBranchFast(cwd) {
  const gitDir = resolveGitDir(cwd);
  if (!gitDir) return '';
  try {
    const head = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
    if (head.startsWith('ref:')) {
      const refPath = head.slice(4).trim();
      if (refPath.startsWith('refs/heads/')) {
        return refPath.slice('refs/heads/'.length);
      }
      return path.basename(refPath);
    }
    if (/^[0-9a-fA-F]{7,64}$/.test(head)) {
      return head.slice(0, 7);
    }
  } catch {
    return '';
  }
  return '';
}

function checkGitDirtyCached(cwd) {
  const hash = crypto.createHash('sha1').update(cwd).digest('hex').slice(0, 12);
  const cachePath = path.join(os.tmpdir(), `agy-statusline-git-${hash}.cache`);
  const now = Date.now();
  const ttlMs = 5000;

  let prevDirty = false;
  try {
    const raw = fs.readFileSync(cachePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (typeof parsed.dirty === 'boolean') prevDirty = parsed.dirty;
    if (typeof parsed.ts === 'number' && now - parsed.ts < ttlMs) {
      return prevDirty;
    }
  } catch {
    // cache miss or invalid
  }

  let dirty = prevDirty;
  try {
    const out = execFileSync(
      'git',
      ['--no-optional-locks', '-C', cwd, 'status', '--porcelain', '--untracked-files=no'],
      { timeout: 250, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    );
    dirty = out.trim().length > 0;
  } catch {
    // On timeout or error, keep prevDirty and refresh timestamp
  }

  try {
    fs.writeFileSync(cachePath, JSON.stringify({ ts: now, dirty }), 'utf8');
  } catch {
    // ignore cache write failure
  }
  return dirty;
}

function getGitInfo(data) {
  const vcs = data.vcs;
  if (vcs && typeof vcs === 'object' && vcs.branch) {
    const dirtyStar = vcs.dirty ? `${C_DIRTY}*${RESET}` : '';
    return `${C_BRANCH}⎇ ${vcs.branch}${RESET}${dirtyStar}`;
  }

  const cwd = toPlatformPath((data.workspace && data.workspace.current_dir) || data.cwd || '');
  if (!cwd) return '';
  const branch = readGitBranchFast(cwd);
  if (!branch) return '';
  const dirty = checkGitDirtyCached(cwd);
  const dirtyStar = dirty ? `${C_DIRTY}*${RESET}` : '';
  return `${C_BRANCH}⎇ ${branch}${RESET}${dirtyStar}`;
}

// --- Model & Reasoning Effort ---
function formatModel(data) {
  const modelObj = data.model && typeof data.model === 'object' ? data.model : {};
  let name = modelObj.display_name || modelObj.id || (typeof data.model === 'string' ? data.model : '');
  let effort =
    modelObj.effort ||
    data.thinking_level ||
    (data.effort && data.effort.level) ||
    '';

  name = String(name || '').trim();
  effort = String(effort || '').trim();

  if (!name) return { full: '', short: '' };

  // Deduplicate trailing parenthesized effort like "Gemini 4 Neon (Medium)"
  const parenMatch = /\s*\(([^()]+)\)\s*$/.exec(name);
  if (parenMatch) {
    const extracted = parenMatch[1].trim();
    if (/^(minimal|low|medium|high|max|xhigh|none|off)$/i.test(extracted) || !effort) {
      name = name.slice(0, parenMatch.index).trim();
      if (!effort) effort = extracted;
    }
  }

  // Normalize effort capitalization cleanly if all lowercase/uppercase
  if (effort && (effort === effort.toLowerCase() || effort === effort.toUpperCase())) {
    effort = effort.charAt(0).toUpperCase() + effort.slice(1).toLowerCase();
  }

  const baseRender = `${C_MODEL}${name}${RESET}`;
  if (!effort) return { full: baseRender, short: baseRender };

  return {
    full: `${baseRender} ${C_MUTED}-${RESET} ${C_EFFORT}${effort}${RESET}`,
    short: baseRender,
  };
}

// --- Token & Context Window formatting ---
function formatTokenCount(n) {
  if (!Number.isFinite(n) || n < 0) return { num: '0', unit: '' };
  if (n >= 1_000_000) {
    const val = n / 1_000_000;
    const str = Number.isInteger(val) || Math.abs(val - Math.round(val)) < 0.05
      ? String(Math.round(val))
      : val.toFixed(1).replace(/\.0$/, '');
    return { num: str, unit: 'M' };
  }
  if (n >= 1_000) {
    const val = n / 1_000;
    const str = val >= 100
      ? String(Math.round(val))
      : val.toFixed(1).replace(/\.0$/, '');
    return { num: str, unit: 'k' };
  }
  return { num: String(Math.round(n)), unit: '' };
}

function renderTokenPair(usedTokens, totalTokens) {
  const u = formatTokenCount(usedTokens);
  const t = formatTokenCount(totalTokens);
  const usedStr = `${BOLD}${u.num}${RESET}${C_UNIT}${u.unit}${RESET}`;
  const totalStr = `${C_UNIT}${t.num}${t.unit}${RESET}`;
  return `${usedStr}${DIM}/${RESET}${totalStr}`;
}

function formatContext(data) {
  const cw = data.context_window;
  if (!cw || typeof cw !== 'object') {
    return `${C_MUTED}ctx: --${RESET}`;
  }

  const size = Number(cw.context_window_size || cw.size || 0);
  let usedPct = null;

  if (cw.used_percentage !== undefined && cw.used_percentage !== null) {
    usedPct = Number(cw.used_percentage);
  } else if (cw.remaining_percentage !== undefined && cw.remaining_percentage !== null) {
    usedPct = 100 - Number(cw.remaining_percentage);
  }

  let usedTokens = null;
  if (cw.total_input_tokens !== undefined && cw.total_input_tokens !== null) {
    usedTokens = Number(cw.total_input_tokens);
  } else if (cw.used_tokens !== undefined && cw.used_tokens !== null) {
    usedTokens = Number(cw.used_tokens);
  } else if (cw.current_usage && typeof cw.current_usage === 'object') {
    const cu = cw.current_usage;
    if (cu.total_tokens !== undefined && cu.total_tokens !== null) {
      usedTokens = Number(cu.total_tokens);
    } else {
      const sum =
        Number(cu.input_tokens || 0) +
        Number(cu.cache_creation_input_tokens || 0) +
        Number(cu.cache_read_input_tokens || 0);
      if (sum > 0 || cu.input_tokens !== undefined) usedTokens = sum;
    }
  }

  if (usedPct === null && usedTokens !== null && size > 0) {
    usedPct = (usedTokens / size) * 100;
  }
  if (usedTokens === null && usedPct !== null && size > 0) {
    usedTokens = (usedPct / 100) * size;
  }

  if (usedPct === null || !Number.isFinite(usedPct)) {
    return `${C_MUTED}ctx: --${RESET}`;
  }

  const pctInt = clamp(Math.round(usedPct), 0, 100);
  const { bar, pctColor } = renderGradientBar(pctInt, 10);

  let suffix = '';
  if (usedTokens !== null && Number.isFinite(usedTokens) && size > 0) {
    suffix = ` ${C_UNIT}(${RESET}${renderTokenPair(usedTokens, size)}${C_UNIT})${RESET}`;
  } else if (usedTokens !== null && Number.isFinite(usedTokens)) {
    const u = formatTokenCount(usedTokens);
    suffix = ` ${C_UNIT}(${RESET}${BOLD}${u.num}${RESET}${C_UNIT}${u.unit})${RESET}`;
  }

  return `${bar} ${pctColor}${pctInt}${RESET}${C_UNIT}%${RESET}${suffix}`;
}

// --- Plan Tier, Quota Pools & Credits ---
function formatPlanTier(data) {
  const raw =
    (data.account && data.account.plan_tier) ||
    (data.user && data.user.plan_tier) ||
    data.plan_tier ||
    '';

  const s = String(raw || '').trim();
  if (!s || s.includes('@')) return ''; // strictly hide emails

  const lower = s.toLowerCase();
  let short = '';
  if (lower.includes('ultra')) short = 'Ultra';
  else if (lower.includes('enterprise')) short = 'Enterprise';
  else if (lower.includes('plus')) short = 'Plus';
  else if (lower.includes('pro')) short = 'Pro';
  else if (lower.includes('free')) short = 'Free';
  else short = s;

  return `${C_PLAN}${short}${RESET}`;
}

function formatResetDuration(item) {
  if (!item || typeof item !== 'object') return '';
  const direct = item.reset_in || item.reset_after || item.resets_in || item.countdown;
  if (typeof direct === 'string' && direct.trim()) return direct.trim();

  let sec = null;
  if (typeof item.reset_seconds === 'number') sec = item.reset_seconds;
  else if (typeof item.resets_in_seconds === 'number') sec = item.resets_in_seconds;
  else if (typeof direct === 'number') sec = direct;
  else {
    const ts = item.resets_at || item.reset_at || item.reset_time;
    if (typeof ts === 'number') {
      sec = ts > 1e12 ? (ts - Date.now()) / 1000 : ts - Date.now() / 1000;
    } else if (typeof ts === 'string' && ts.trim()) {
      const parsed = Date.parse(ts);
      if (!Number.isNaN(parsed)) sec = (parsed - Date.now()) / 1000;
    }
  }

  if (sec === null || !Number.isFinite(sec)) return '';
  sec = Math.max(0, Math.floor(sec));
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  const mins = Math.floor((sec % 3600) / 60);

  if (days > 0) return `${days}d${hours}h`;
  if (hours > 0) return `${hours}h${mins}m`;
  return `${mins}m`;
}

function quotaSortRank(rawName) {
  const n = rawName.toLowerCase();
  if (n === 'gemini-5h' || n === '5h') return [0, n];
  if (n === 'gemini-weekly' || n === 'gemini-7d' || n === 'weekly' || n === '7d') return [1, n];
  if (n.startsWith('gemini-')) return [2, n];
  if (n === '3p-5h') return [3, n];
  if (n === '3p-weekly' || n === '3p-7d') return [4, n];
  return [5, n];
}

function simplifyQuotaLabel(rawName) {
  return rawName
    .replace(/^gemini-/i, '')
    .replace(/weekly/gi, '7d');
}

function extractQuotaItems(data) {
  const src = data.quota || data.rate_limits;
  if (!src) return [];

  const list = [];
  if (Array.isArray(src)) {
    for (const entry of src) {
      if (!entry || typeof entry !== 'object') continue;
      const rawName = String(entry.name || entry.id || entry.pool || entry.window || '').trim();
      if (!rawName) continue;
      list.push({ rawName, obj: entry });
    }
  } else if (typeof src === 'object') {
    for (const [k, v] of Object.entries(src)) {
      if (!v || typeof v !== 'object') continue;
      const rawName = String(v.name || k).trim();
      if (!rawName) continue;
      list.push({ rawName, obj: v });
    }
  }

  list.sort((a, b) => {
    const [ra, na] = quotaSortRank(a.rawName);
    const [rb, nb] = quotaSortRank(b.rawName);
    if (ra !== rb) return ra - rb;
    return na.localeCompare(nb);
  });

  const rendered = [];
  for (const { rawName, obj } of list) {
    let usedPct = null;
    if (obj.used_percentage !== undefined && obj.used_percentage !== null) {
      usedPct = Number(obj.used_percentage);
    } else if (obj.remaining_percentage !== undefined && obj.remaining_percentage !== null) {
      usedPct = 100 - Number(obj.remaining_percentage);
    } else if (obj.remaining_fraction !== undefined && obj.remaining_fraction !== null) {
      usedPct = (1 - Number(obj.remaining_fraction)) * 100;
    } else if (obj.used_fraction !== undefined && obj.used_fraction !== null) {
      usedPct = Number(obj.used_fraction) * 100;
    }

    if (usedPct === null || !Number.isFinite(usedPct)) continue;
    const pctInt = clamp(Math.round(usedPct), 0, 100);
    const { bar, pctColor } = renderGradientBar(pctInt, 8);
    const label = simplifyQuotaLabel(rawName);
    const countdown = formatResetDuration(obj);
    const resetSuffix = countdown ? ` ${C_UNIT}(${countdown})${RESET}` : '';

    rendered.push({
      rawName,
      full: `${C_LABEL}${label}${RESET} ${bar} ${pctColor}${pctInt}${RESET}${C_UNIT}%${RESET}${resetSuffix}`,
      compact: `${C_LABEL}${label}${RESET} ${pctColor}${pctInt}%${RESET}`,
    });
  }
  return rendered;
}

function formatCredits(data) {
  const c = data.ai_credits !== undefined ? data.ai_credits : data.credits;
  if (c === undefined || c === null) return '';

  let remaining = null;
  if (typeof c === 'number' || typeof c === 'string') {
    remaining = Number(c);
  } else if (typeof c === 'object' && c.remaining !== undefined && c.remaining !== null) {
    remaining = Number(c.remaining);
  }

  if (remaining === null || !Number.isFinite(remaining)) return '';
  const valStr = Number.isInteger(remaining) ? String(remaining) : remaining.toFixed(1).replace(/\.0$/, '');
  return `${C_CREDITS_L}Credits:${RESET} ${C_CREDITS_V}${valStr}${RESET}`;
}

// --- Responsive assembly ---
function buildOutput(data) {
  const termCols = Number(process.stdout.columns || process.env.COLUMNS || 0) || 0;

  // Line 1 components
  const dirObj = formatDirectory(data);
  const dirFull = dirObj.render;
  const dirShortText = path.basename(dirObj.text) || dirObj.text;
  const dirShort = `${C_DIR}…/${dirShortText}${RESET}`;

  const gitStr = getGitInfo(data);
  const modelObj = formatModel(data);
  const ctxStr = formatContext(data);

  let line1 = joinGroups([dirFull, gitStr, modelObj.full, ctxStr]);
  if (termCols > 0 && visualWidth(line1) > termCols && dirObj.text.includes('/')) {
    line1 = joinGroups([dirShort, gitStr, modelObj.full, ctxStr]);
  }
  if (termCols > 0 && visualWidth(line1) > termCols) {
    line1 = joinGroups([gitStr, modelObj.full, ctxStr]);
  }
  if (termCols > 0 && visualWidth(line1) > termCols) {
    line1 = joinGroups([gitStr, modelObj.short, ctxStr]);
  }
  if (termCols > 0 && visualWidth(line1) > termCols) {
    line1 = joinGroups([modelObj.short, ctxStr]);
  }

  // Line 2 components
  const planStr = formatPlanTier(data);
  const quotaItems = extractQuotaItems(data);
  const creditsStr = formatCredits(data);

  let line2 = '';
  if (!planStr && quotaItems.length === 0 && !creditsStr) {
    line2 = `${C_MUTED}quota: /usage${RESET}`;
  } else {
    const detailItems = quotaItems.map((q) => q.full);
    if (creditsStr) detailItems.push(creditsStr);
    const detailStr = detailItems.join(` ${DOT} `);
    line2 = joinGroups([planStr, detailStr]);

    // Graceful degradation on narrow terminals
    if (termCols > 0 && visualWidth(line2) > termCols && creditsStr) {
      line2 = joinGroups([planStr, quotaItems.map((q) => q.full).join(` ${DOT} `)]);
    }
    if (termCols > 0 && visualWidth(line2) > termCols && quotaItems.length > 0) {
      line2 = joinGroups([planStr, quotaItems.map((q) => q.compact).join(` ${DOT} `)]);
    }
    if (termCols > 0 && visualWidth(line2) > termCols && quotaItems.length > 2) {
      const primary = quotaItems.slice(0, 2).map((q) => q.compact).join(` ${DOT} `);
      line2 = joinGroups([planStr, primary]);
    }
  }

  return `${line1}\n${line2}\n`;
}

function main() {
  let raw = '';
  try {
    raw = fs.readFileSync(0, 'utf8');
  } catch {
    raw = '';
  }

  if (process.env.AGY_STATUSLINE_DEBUG === '1') {
    try {
      fs.writeFileSync(path.join(os.tmpdir(), 'agy-statusline-last.json'), raw, 'utf8');
    } catch {
      // ignore debug write errors
    }
  }

  let data = {};
  if (raw && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        data = parsed;
      }
    } catch {
      data = {};
    }
  }

  try {
    process.stdout.write(buildOutput(data));
  } catch {
    process.stdout.write(`${C_DIR}~${RESET} ${SEP} ${C_MUTED}ctx: --${RESET}\n${C_MUTED}quota: /usage${RESET}\n`);
  }
  process.exit(0);
}

main();
