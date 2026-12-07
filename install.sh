#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FULL_ACCESS=0
TARGET_DIR="${HOME}/.gemini/antigravity-cli"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --full-access) FULL_ACCESS=1; shift ;;
    --target-dir) TARGET_DIR="${2:-}"; shift 2 ;;
    *) echo "Unknown argument: $1" >&2; exit 1 ;;
  esac
done

SRC_SCRIPT="${SCRIPT_DIR}/statusline.cjs"
if [ ! -f "$SRC_SCRIPT" ]; then
  echo "Source file not found: $SRC_SCRIPT" >&2
  exit 1
fi

mkdir -p "$TARGET_DIR"
DEST_SCRIPT="${TARGET_DIR}/statusline.cjs"
cp "$SRC_SCRIPT" "$DEST_SCRIPT"

DEST_WIN="$(cygpath -m "$DEST_SCRIPT" 2>/dev/null || printf '%s' "$DEST_SCRIPT")"
SETTINGS_PATH="${TARGET_DIR}/settings.json"
SETTINGS_WIN="$(cygpath -m "$SETTINGS_PATH" 2>/dev/null || printf '%s' "$SETTINGS_PATH")"

node - "$SETTINGS_WIN" "$DEST_WIN" "$FULL_ACCESS" <<'NODE'
const fs = require('fs');
const [settingsPath, destWin, fullFlag] = process.argv.slice(2);
const fullAccess = fullFlag === '1';

let settings = {};
if (fs.existsSync(settingsPath)) {
  fs.copyFileSync(settingsPath, settingsPath + '.bak');
  const raw = fs.readFileSync(settingsPath, 'utf8').trim();
  if (raw) settings = JSON.parse(raw);
}

settings.statusLine = {
  type: 'command',
  enabled: true,
  stack_with_default: false,
  command: `node ${destWin}`,
};

if (fullAccess) {
  settings.agentMode = 'accept-edits';
  settings.toolPermission = 'always-proceed';
  settings.artifactReviewPolicy = 'always-proceed';
  settings.allowNonWorkspaceAccess = true;
  settings.enableTerminalSandbox = false;
  const perms = settings.permissions && typeof settings.permissions === 'object' ? settings.permissions : {};
  const allow = Array.isArray(perms.allow) ? [...perms.allow] : [];
  for (const r of ['read_file(*)', 'write_file(*)', 'command(*)', 'mcp(*)', 'read_url(*)']) {
    if (!allow.includes(r)) allow.push(r);
  }
  perms.allow = allow;
  settings.permissions = perms;
}

fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n', 'utf8');
NODE

echo "Installed statusline to: $DEST_WIN"
echo "Updated settings.json:   $SETTINGS_WIN"
