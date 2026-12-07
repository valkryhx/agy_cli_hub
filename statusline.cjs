#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

// --- ANSI & TrueColor palette (refined low-glare HUD aesthetic) ---
const RESET = '\x1b[0m';
const BOLD = '\x1b[1m';
const SEP = '\x1b[38;2;68;74;90m│\x1b[0m';
const DOT = '\x1b[38;2;84;92;110m·\x1b[0m';
const C_CHROME = '\x1b[38;2;92;100;118m';

const C_DIR_PARENT = '\x1b[38;2;120;134;160m';         // quiet slate blue for parent path
const C_DIR = '\x1b[1m\x1b[38;2;196;214;245m';        // crisp soft ice-white for leaf dir
const C_BRANCH = '\x1b[1m\x1b[38;2;126;216;200m';     // calm bold teal
const C_CLEAN = '\x1b[38;2;98;124;122m';              // muted teal-grey for 'clean' / 'no git'
const C_DIRTY = '\x1b[38;2;236;194;102m';             // soft amber '*'/ '?untracked'
const C_ADD = '\x1b[38;2;110;214;152m';               // soft mint '+added'
const C_DEL = '\x1b[38;2;236;118;128m';               // soft coral '-deleted'
const C_MODEL = '\x1b[1m\x1b[38;2;138;208;248m';      // clear sky cyan
const C_EFFORT = '\x1b[38;2;186;162;234m';            // soft lavender
const C_PLAN = '\x1b[1m\x1b[38;2;196;167;231m';       // bold lavender
const C_CREDITS_L = '\x1b[38;2;176;146;86m';          // warm muted gold icon
const C_CREDITS_V = '\x1b[1m\x1b[38;2;248;206;108m';  // bold soft gold value
const C_LABEL = '\x1b[38;2;134;142;158m';             // quiet neutral label
const C_HIT_LABEL = '\x1b[38;2;116;124;138m';         // dim neutral caption for 'hit'
const C_UNIT = '\x1b[38;2;122;130;148m';              // dim unit/countdown
const C_MUTED = '\x1b[38;2;100;108;124m';             // fallback slate grey

// Per-call token trio (cache / in / out) with three-weight hues
const C_CACHE_V = '\x1b[1m\x1b[38;2;176;226;240m';   // aqua bold value
const C_CACHE_L = '\x1b[38;2;82;126;142m';            // aqua label & unit
const C_IN_V = '\x1b[1m\x1b[38;2;198;204;255m';      // periwinkle bold value
const C_IN_L = '\x1b[38;2;96;106;158m';               // periwinkle label & unit
const C_OUT_V = '\x1b[1m\x1b[38;2;250;212;172m';     // amber bold value
const C_OUT_L = '\x1b[38;2;148;114;80m';             // amber label & unit

// Threshold-aware multi-stop TrueColor ramps (used percentage 0..100):
// <60%: serene sky-ice ramp (selectable via AGY_BAR_THEME); 60~80%: warm amber; >=80%: soft coral-crimson
const SKY_RAMPS = {
  sky: [
    [148, 198, 226], // muted ice
    [118, 178, 218], // soft azure
    [92, 158, 206],  // calm slate-blue
  ],
  emerald: [
    [134, 239, 198], // mint
    [92, 222, 152],  // soft emerald
    [146, 226, 108], // fresh lime
  ],
  aurora: [
    [110, 231, 183], // mint
    [104, 196, 248], // sky
    [164, 142, 246], // indigo-orchid
  ],
};
const RAMP_YELLOW = [
  [250, 218, 114], // warm yellow
  [246, 186, 84],  // amber
  [238, 152, 62],  // deep amber
];
const RAMP_RED = [
  [248, 148, 112], // coral orange
  [242, 112, 114], // soft coral
  [228, 78, 92],   // crimson
];

// Quota bar low-glare sage-jade -> sand-amber -> terracotta ramps (distinct from context bar)
const QUOTA_RAMP_LOW = [
  [98, 168, 146],  // muted jade
  [122, 186, 144], // sage green
  [164, 192, 118], // soft olive-lime
];
const QUOTA_RAMP_MID = [
  [214, 182, 102], // warm sand
  [212, 154, 86],  // muted amber
  [206, 128, 76],  // burnt sienna
];
const QUOTA_RAMP_HIGH = [
  [216, 124, 98],  // terracotta
  [210, 96, 98],   // muted coral
  [196, 74, 86],   // brick red
];

// Translucent metallic unfilled tracks (neutral slate so empty cells stay quiet)
const TRACK_HI = [136, 146, 162];
const QUOTA_TRACK_HI = [108, 114, 124];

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

function pickThresholdRamp(pct, variant = 'context') {
  if (variant === 'quota') {
    if (pct >= 80) return QUOTA_RAMP_HIGH;
    if (pct >= 60) return QUOTA_RAMP_MID;
    return QUOTA_RAMP_LOW;
  }
  if (pct >= 80) return RAMP_RED;
  if (pct >= 60) return RAMP_YELLOW;
  const theme = String(process.env.AGY_BAR_THEME || process.env.CLAUDE_BAR || 'sky').toLowerCase();
  return SKY_RAMPS[theme] || SKY_RAMPS.sky;
}

function liftForLegibility(rgb, maxLift = 56) {
  const minCh = Math.min(rgb[0], rgb[1], rgb[2]);
  const lift = clamp(210 - minCh, 14, maxLift) / 100;
  return [
    Math.round(rgb[0] + (255 - rgb[0]) * lift),
    Math.round(rgb[1] + (255 - rgb[1]) * lift),
    Math.round(rgb[2] + (255 - rgb[2]) * lift),
  ];
}

/**
 * Render a bracketless, per-cell TrueColor gradient bar with a translucent metallic track.
 */
function renderGradientBar(pct, width, options = {}) {
  const variant = options.variant || 'context';
  const trackHi = variant === 'quota' ? QUOTA_TRACK_HI : TRACK_HI;
  const clamped = clamp(pct, 0, 100);
  const filled = clamp(Math.round((clamped / 100) * width), 0, width);
  const empty = width - filled;
  const ramp = pickThresholdRamp(clamped, variant);

  let out = '';
  for (let i = 0; i < filled; i++) {
    // Position along the full bar width so lower fill stays cooler in the ramp.
    const cellPos = ((i + 1) / width) * 100;
    const [r, g, b] = interpolateRamp(ramp, cellPos);
    out += `${fgRgb(r, g, b)}█`;
  }
  if (empty > 0) {
    const span = empty > 1 ? empty - 1 : 1;
    for (let i = 0; i < empty; i++) {
      const fade = 1 - (i * 0.36) / span;
      const r = Math.round(trackHi[0] * fade);
      const g = Math.round(trackHi[1] * fade);
      const b = Math.round(trackHi[2] * fade);
      out += `${fgRgb(r, g, b)}░`;
    }
  }
  out += RESET;

  const pctRgb = liftForLegibility(interpolateRamp(ramp, clamped), variant === 'quota' ? 30 : 56);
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

function joinGroups(groups, separator = SEP, gap = '  ') {
  const valid = groups.filter((g) => g && g.length > 0);
  return valid.join(`${gap}${separator}${gap}`);
}

function padRightVisual(str, targetWidth) {
  const w = visualWidth(str);
  if (w >= targetWidth) return str;
  return str + ' '.repeat(targetWidth - w);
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
    const slashIdx = display.lastIndexOf('/');
    const parentPart = display.slice(0, slashIdx + 1);
    const leafPart = display.slice(slashIdx + 1);
    return {
      text: display,
      render: `${C_DIR_PARENT}${parentPart}${RESET}${C_DIR}${leafPart}${RESET}`,
    };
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

function parseNumstatTotals(numstatOut) {
  let added = 0;
  let deleted = 0;
  if (!numstatOut) return { added, deleted };
  const lines = numstatOut.split(/\r?\n/);
  for (const line of lines) {
    if (!line) continue;
    const parts = line.split('\t');
    if (parts.length < 2) continue;
    const a = Number(parts[0]);
    const d = Number(parts[1]);
    if (Number.isFinite(a) && a >= 0) added += a;
    if (Number.isFinite(d) && d >= 0) deleted += d;
  }
  return { added, deleted };
}

function checkGitStatusCached(cwd) {
  const hash = crypto.createHash('sha1').update(cwd).digest('hex').slice(0, 12);
  const cachePath = path.join(os.tmpdir(), `agy-statusline-git-v2-${hash}.cache`);
  const now = Date.now();
  const ttlMs = 5000;

  let prev = { added: 0, deleted: 0, untracked: 0, ok: false };
  try {
    const raw = fs.readFileSync(cachePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      prev = {
        added: Number(parsed.added || 0),
        deleted: Number(parsed.deleted || 0),
        untracked: Number(parsed.untracked || 0),
        ok: Boolean(parsed.ok),
      };
      if (typeof parsed.ts === 'number' && now - parsed.ts < ttlMs) {
        return prev;
      }
    }
  } catch {
    // cache miss or invalid
  }

  let next = { ...prev };
  try {
    let numstat = '';
    try {
      numstat = execFileSync(
        'git',
        ['--no-optional-locks', '-C', cwd, 'diff', '--numstat', 'HEAD'],
        { timeout: 250, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
      );
    } catch {
      // Unborn HEAD (fresh `git init` before first commit): combine staged + unstaged numstat
      const staged = execFileSync(
        'git',
        ['--no-optional-locks', '-C', cwd, 'diff', '--cached', '--numstat'],
        { timeout: 250, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
      );
      const unstaged = execFileSync(
        'git',
        ['--no-optional-locks', '-C', cwd, 'diff', '--numstat'],
        { timeout: 250, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
      );
      numstat = `${staged}\n${unstaged}`;
    }
    const { added, deleted } = parseNumstatTotals(numstat);

    const untrackedOut = execFileSync(
      'git',
      ['--no-optional-locks', '-C', cwd, 'ls-files', '--others', '--exclude-standard'],
      { timeout: 250, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    );
    const untracked = untrackedOut
      .split(/\r?\n/)
      .filter((l) => l.length > 0).length;

    next = { added, deleted, untracked, ok: true };
  } catch {
    // On timeout or error, keep prev stats and refresh timestamp
  }

  try {
    fs.writeFileSync(cachePath, JSON.stringify({ ts: now, ...next }), 'utf8');
  } catch {
    // ignore cache write failure
  }
  return next;
}

function renderBranchWithStats(branch, stats, fallbackDirty) {
  const branchStr = `${C_BRANCH}${branch}${RESET}`;
  if (!stats || !stats.ok) {
    if (fallbackDirty === true) return `${branchStr}${C_DIRTY}*${RESET}`;
    if (fallbackDirty === false) return `${branchStr} ${C_CLEAN}clean${RESET}`;
    return branchStr;
  }

  const { added, deleted, untracked } = stats;
  if (untracked > 0) {
    return `${branchStr} ${C_ADD}+${added}${RESET}${C_CHROME}/${RESET}${C_DEL}-${deleted}${RESET} ${C_DIRTY}?${untracked}${RESET}`;
  }
  if (added === 0 && deleted === 0) {
    return `${branchStr} ${C_CLEAN}clean${RESET}`;
  }
  return `${branchStr} ${C_ADD}+${added}${RESET}${C_CHROME}/${RESET}${C_DEL}-${deleted}${RESET}`;
}

function getGitInfo(data) {
  const cwd = toPlatformPath((data.workspace && data.workspace.current_dir) || data.cwd || '');
  const vcs = data.vcs;
  if (vcs && typeof vcs === 'object' && vcs.branch) {
    const hasInlineStats =
      vcs.added !== undefined || vcs.deleted !== undefined || vcs.untracked !== undefined;
    if (hasInlineStats) {
      return renderBranchWithStats(
        vcs.branch,
        {
          added: Number(vcs.added || 0),
          deleted: Number(vcs.deleted || 0),
          untracked: Number(vcs.untracked || 0),
          ok: true,
        },
        vcs.dirty
      );
    }
    const localStats = cwd ? checkGitStatusCached(cwd) : null;
    return renderBranchWithStats(vcs.branch, localStats, vcs.dirty);
  }

  if (!cwd) return `${C_CLEAN}no git${RESET}`;
  const branch = readGitBranchFast(cwd);
  if (!branch) return `${C_CLEAN}no git${RESET}`;
  const stats = checkGitStatusCached(cwd);
  return renderBranchWithStats(branch, stats, undefined);
}

// --- Model & Reasoning Effort ---
function formatModel(data) {
  const modelObj = data.model && typeof data.model === 'object' ? data.model : {};
  let name = modelObj.display_name || modelObj.id || (typeof data.model === 'string' ? data.model : '');
  let effort =
    modelObj.effort ||
    modelObj.thinking_level ||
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
    full: `${baseRender} ${C_CHROME}·${RESET} ${C_EFFORT}${effort}${RESET}`,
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
    const str = val.toFixed(1).replace(/\.0$/, '');
    if (str === '1000') return { num: '1', unit: 'M' };
    return { num: str, unit: 'k' };
  }
  return { num: String(Math.round(n)), unit: '' };
}

function renderTokenWeighted(n, valColor, unitColor) {
  const { num, unit } = formatTokenCount(n);
  if (!unit) return `${valColor}${num}${RESET}`;
  return `${valColor}${num}${RESET}${unitColor}${unit}${RESET}`;
}

function renderTokenPair(usedTokens, totalTokens) {
  const usedStr = renderTokenWeighted(usedTokens, '\x1b[1m\x1b[38;2;226;232;244m', C_UNIT);
  const totalStr = renderTokenWeighted(totalTokens, C_UNIT, C_UNIT);
  return `${usedStr}${C_CHROME}/${RESET}${totalStr}`;
}

function resolveContextBudget(catalogSize) {
  const envVal = Number(
    process.env.AGY_AUTO_COMPACT_WINDOW ||
      process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW ||
      0
  );
  if (Number.isFinite(envVal) && envVal > 0 && (!catalogSize || envVal < catalogSize)) {
    return envVal;
  }
  return catalogSize;
}

function formatContext(data) {
  const cw = data.context_window;
  if (!cw || typeof cw !== 'object') {
    return `${C_MUTED}ctx --${RESET}`;
  }

  const catalogSize = Number(cw.context_window_size || cw.size || 0);
  const size = resolveContextBudget(catalogSize);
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

  if (usedTokens !== null && size > 0 && (usedPct === null || size !== catalogSize)) {
    usedPct = (usedTokens / size) * 100;
  }
  if (usedTokens === null && usedPct !== null && size > 0) {
    usedTokens = (usedPct / 100) * size;
  }

  if (usedPct === null || !Number.isFinite(usedPct)) {
    return `${C_MUTED}ctx --${RESET}`;
  }

  const pctInt = clamp(Math.round(usedPct), 0, 100);
  const { bar, pctColor } = renderGradientBar(pctInt, 12);

  let suffix = '';
  if (usedTokens !== null && Number.isFinite(usedTokens) && size > 0) {
    suffix = `  ${renderTokenPair(usedTokens, size)}`;
  } else if (usedTokens !== null && Number.isFinite(usedTokens)) {
    suffix = `  ${renderTokenWeighted(usedTokens, '\x1b[1m\x1b[38;2;226;232;244m', C_UNIT)}`;
  }

  return `${bar} ${pctColor}${pctInt}${RESET}${C_UNIT}%${RESET}${suffix}`;
}

// --- Per-call I/O tokens (cache / in / out) & Cache Hit Ratio ---
function firstFinite(...vals) {
  for (const v of vals) {
    if (v !== undefined && v !== null && v !== '') {
      const n = Number(v);
      if (Number.isFinite(n)) return n;
    }
  }
  return null;
}

function extractIoStats(data) {
  const cw = data.context_window && typeof data.context_window === 'object' ? data.context_window : {};
  const cu =
    (cw.current_usage && typeof cw.current_usage === 'object' && cw.current_usage) ||
    (data.current_usage && typeof data.current_usage === 'object' && data.current_usage) ||
    (data.usage && typeof data.usage === 'object' && data.usage) ||
    {};

  const cacheRead = firstFinite(
    cu.cache_read_input_tokens,
    cu.cache_read_tokens,
    cu.cached_tokens,
    cw.cache_read_input_tokens,
    data.cache_read_input_tokens
  );

  const rawInput = firstFinite(
    cu.input_tokens,
    cu.uncached_input_tokens,
    cw.last_input_tokens,
    data.input_tokens
  );
  const cacheCreation = firstFinite(
    cu.cache_creation_input_tokens,
    cu.cache_creation_tokens,
    cw.cache_creation_input_tokens,
    data.cache_creation_input_tokens
  );

  let inTokens = null;
  if (rawInput !== null || cacheCreation !== null) {
    inTokens = (rawInput || 0) + (cacheCreation || 0);
  }

  const outTokens = firstFinite(
    cu.output_tokens,
    cw.total_output_tokens,
    cw.output_tokens,
    data.output_tokens
  );

  const parts = [];
  if (cacheRead !== null && cacheRead > 0) {
    parts.push(`${C_CACHE_L}cache${RESET} ${renderTokenWeighted(cacheRead, C_CACHE_V, C_CACHE_L)}`);
  }
  if (inTokens !== null) {
    parts.push(`${C_IN_L}in${RESET} ${renderTokenWeighted(inTokens, C_IN_V, C_IN_L)}`);
  }
  if (outTokens !== null) {
    parts.push(`${C_OUT_L}out${RESET} ${renderTokenWeighted(outTokens, C_OUT_V, C_OUT_L)}`);
  }

  return {
    render: parts.join('  '),
    cacheRead,
    inTokens,
    outTokens,
  };
}

function formatCacheHit(data, ioStats) {
  const pc = data.prompt_cache && typeof data.prompt_cache === 'object' ? data.prompt_cache : null;
  const rawRatio = firstFinite(
    pc && pc.hit_ratio,
    pc && pc.hit_rate,
    data.cache_hit_ratio,
    data.cache_hit_rate
  );
  const rawPct = firstFinite(
    pc && pc.hit_percentage,
    data.cache_hit_percentage
  );

  let hitPct = null;
  if (rawRatio !== null) {
    hitPct = rawRatio <= 1 ? rawRatio * 100 : rawRatio;
  } else if (rawPct !== null) {
    hitPct = rawPct;
  } else if (ioStats && ioStats.cacheRead !== null && ioStats.inTokens !== null) {
    const denom = ioStats.cacheRead + ioStats.inTokens;
    if (denom > 0) {
      hitPct = (ioStats.cacheRead / denom) * 100;
    }
  }

  if (hitPct === null || !Number.isFinite(hitPct)) return '';

  const hitInt = clamp(Math.round(hitPct), 0, 100);
  let valColor;
  let unitColor;
  if (hitInt >= 95) {
    valColor = '\x1b[1m\x1b[38;2;106;218;148m';
    unitColor = '\x1b[38;2;78;140;102m';
  } else if (hitInt >= 80) {
    valColor = '\x1b[1m\x1b[38;2;236;190;96m';
    unitColor = '\x1b[38;2;148;120;62m';
  } else {
    valColor = '\x1b[1m\x1b[38;2;236;118;122m';
    unitColor = '\x1b[38;2;148;78;82m';
  }

  let out = `${C_HIT_LABEL}hit${RESET} ${valColor}${hitInt}${RESET}${unitColor}%${RESET}`;
  const isCold = (pc && pc.warm === false) || data.cache_warm === false;
  if (isCold) {
    out += ` ${unitColor}cold${RESET}`;
  }
  return out;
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
    const { bar, pctColor } = renderGradientBar(pctInt, 5, { variant: 'quota' });
    const label = simplifyQuotaLabel(rawName);
    const countdown = formatResetDuration(obj);
    const resetSuffix = countdown ? ` ${C_UNIT}${countdown}${RESET}` : '';
    const omitLabelInFull = Boolean(countdown) && /^(5h|7d)$/i.test(label);
    const labelPrefix = omitLabelInFull ? '' : `${C_LABEL}${label}${RESET} `;

    rendered.push({
      rawName,
      full: `${labelPrefix}${bar} ${pctColor}${pctInt}${RESET}${C_UNIT}%${RESET}${resetSuffix}`,
      compact: `${C_LABEL}${label}${RESET} ${pctColor}${pctInt}${RESET}${C_UNIT}%${RESET}`,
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
  return `${C_CREDITS_L}Credits${RESET} ${C_CREDITS_V}${valStr}${RESET}`;
}

// --- Responsive two-row Swiss-grid assembly ---
function alignGridRows(cols1, cols2, termCols) {
  const active1 = cols1.filter(Boolean);
  const active2 = cols2.filter(Boolean);

  // Try vertical column alignment when both rows have at least 2 active columns
  if (active1.length >= 2 && active2.length >= 2) {
    const alignCount = Math.min(active1.length, active2.length) - 1; // align separator boundaries
    const widths = [];
    for (let i = 0; i < alignCount; i++) {
      widths.push(Math.max(visualWidth(active1[i]), visualWidth(active2[i])));
    }
    const padded1 = active1.map((c, i) => (i < alignCount ? padRightVisual(c, widths[i]) : c));
    const padded2 = active2.map((c, i) => (i < alignCount ? padRightVisual(c, widths[i]) : c));
    const alignedL1 = joinGroups(padded1, SEP, '  ');
    const alignedL2 = joinGroups(padded2, SEP, '  ');

    if (termCols === 0 || (visualWidth(alignedL1) <= termCols && visualWidth(alignedL2) <= termCols)) {
      return { line1: alignedL1, line2: alignedL2 };
    }
  }

  return {
    line1: joinGroups(active1, SEP, '  '),
    line2: joinGroups(active2, SEP, '  '),
  };
}

function buildOutput(data) {
  const termCols = Number(process.stdout.columns || process.env.COLUMNS || 0) || 0;

  // Line 1 logical columns: [workspace + git] | [model · effort] | [context bar]
  const dirObj = formatDirectory(data);
  const dirFull = dirObj.render;
  const dirShortText = path.basename(dirObj.text) || dirObj.text;
  const dirShort = `${C_DIR_PARENT}../${RESET}${C_DIR}${dirShortText}${RESET}`;

  const gitStr = getGitInfo(data);
  const modelObj = formatModel(data);
  const ctxStr = formatContext(data);

  const wsFull = [dirFull, gitStr].filter(Boolean).join('  ');
  const wsShort = [dirShort, gitStr].filter(Boolean).join('  ');

  let r1Cols = [wsFull, modelObj.full, ctxStr];
  const line1Width = (cols) => visualWidth(joinGroups(cols.filter(Boolean), SEP, '  '));

  if (termCols > 0 && line1Width(r1Cols) > termCols && dirObj.text.includes('/')) {
    r1Cols = [wsShort, modelObj.full, ctxStr];
  }
  if (termCols > 0 && line1Width(r1Cols) > termCols) {
    r1Cols = [gitStr, modelObj.full, ctxStr];
  }
  if (termCols > 0 && line1Width(r1Cols) > termCols) {
    r1Cols = [gitStr, modelObj.short, ctxStr];
  }
  if (termCols > 0 && line1Width(r1Cols) > termCols) {
    r1Cols = [modelObj.short, ctxStr];
  }

  // Line 2 logical columns
  const planStr = formatPlanTier(data);
  const ioStats = extractIoStats(data);
  const ioStr = ioStats.render;
  const hitStr = formatCacheHit(data, ioStats);
  const quotaItems = extractQuotaItems(data);
  const creditsStr = formatCredits(data);

  function buildLine2Cols({ includeIo = true, includeHit = true, quotaMode = 'full', includeCredits = true } = {}) {
    const accountItems = [planStr, includeCredits ? creditsStr : ''].filter(Boolean);
    const accountCol = accountItems.join(` ${DOT} `);

    const telemetryItems = [includeIo ? ioStr : '', includeHit ? hitStr : ''].filter(Boolean);

    const quotaRendered =
      quotaMode === 'full'
        ? quotaItems.map((q) => q.full)
        : quotaMode === 'compact'
          ? quotaItems.map((q) => q.compact)
          : quotaMode === 'primary'
            ? quotaItems.slice(0, 2).map((q) => q.compact)
            : [];
    const quotaCol = quotaRendered.join(` ${DOT} `);

    if (!accountCol && !quotaCol) {
      if (telemetryItems.length === 0) {
        return [`${C_MUTED}quota /usage${RESET}`];
      }
      // When no account/quota info exists, align [cache/in/out] | [hit] with row 1's first separator
      return telemetryItems;
    }

    const telemetryCol = telemetryItems.join(` ${DOT} `);
    return [accountCol, telemetryCol, quotaCol];
  }

  let r2Cols = buildLine2Cols({ includeIo: true, includeHit: true, quotaMode: 'full', includeCredits: true });
  const line2Width = (cols) => visualWidth(joinGroups(cols.filter(Boolean), SEP, '  '));

  if (termCols > 0 && line2Width(r2Cols) > termCols && creditsStr) {
    r2Cols = buildLine2Cols({ includeIo: true, includeHit: true, quotaMode: 'full', includeCredits: false });
  }
  if (termCols > 0 && line2Width(r2Cols) > termCols && quotaItems.length > 0) {
    r2Cols = buildLine2Cols({ includeIo: true, includeHit: true, quotaMode: 'compact', includeCredits: false });
  }
  if (termCols > 0 && line2Width(r2Cols) > termCols && quotaItems.length > 2) {
    r2Cols = buildLine2Cols({ includeIo: true, includeHit: true, quotaMode: 'primary', includeCredits: false });
  }
  if (termCols > 0 && line2Width(r2Cols) > termCols && ioStr) {
    r2Cols = buildLine2Cols({
      includeIo: false,
      includeHit: true,
      quotaMode: quotaItems.length > 2 ? 'primary' : 'compact',
      includeCredits: false,
    });
  }
  if (termCols > 0 && line2Width(r2Cols) > termCols && hitStr) {
    r2Cols = buildLine2Cols({
      includeIo: false,
      includeHit: false,
      quotaMode: quotaItems.length > 2 ? 'primary' : 'compact',
      includeCredits: false,
    });
  }

  const { line1, line2 } = alignGridRows(r1Cols, r2Cols, termCols);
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
  const cleanRaw = raw ? raw.replace(/^\uFEFF/, '').trim() : '';
  if (cleanRaw) {
    try {
      const parsed = JSON.parse(cleanRaw);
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
    process.stdout.write(`${C_DIR}~${RESET}  ${SEP}  ${C_MUTED}ctx --${RESET}\n${C_MUTED}quota /usage${RESET}\n`);
  }
  process.exit(0);
}

main();
