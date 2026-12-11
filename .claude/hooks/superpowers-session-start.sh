#!/usr/bin/env bash
# Loads obra/superpowers' using-superpowers skill into every session as the main working frame,
# the way the superpowers plugin does. Skills live in .claude/skills (installed via skills.sh, see skills-lock.json).
set -euo pipefail
skill="${CLAUDE_PROJECT_DIR:-.}/.claude/skills/using-superpowers/SKILL.md"
[ -f "$skill" ] || exit 0
echo "<EXTREMELY_IMPORTANT>"
echo "You have superpowers. Below is the full content of the 'using-superpowers' skill. For every other skill, use the Skill tool."
echo
cat "$skill"
echo "</EXTREMELY_IMPORTANT>"
