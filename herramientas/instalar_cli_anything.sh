#!/usr/bin/env bash
# Instala las herramientas CLI-Anything (HKUDS/CLI-Anything) que sirven para los reels.
#   cli-anything-shotcut  -> edición/render de video por línea de comandos (motor MLT "melt" + ffmpeg)
#   cli-anything-audacity -> edición de audio (voz Kore, música, normalizar, cortar) con sox
# Fijado a un commit revisado para que una actualización del repo externo no cambie nada sin querer.
# Uso: bash herramientas/instalar_cli_anything.sh
set -euo pipefail
COMMIT="34f519533bc175d2fe287ab8316b0dd99bb9cc43"
SUDO=""; [ "$(id -u)" != "0" ] && SUDO="sudo"
if ! command -v melt >/dev/null || ! command -v sox >/dev/null || ! command -v ffmpeg >/dev/null; then
  $SUDO apt-get update -qq && $SUDO apt-get install -y -qq melt sox ffmpeg
fi
PIP="pip install -q"; pip install --help | grep -q break-system-packages && PIP="$PIP --break-system-packages" || true
for h in shotcut audacity; do
  $PIP "git+https://github.com/HKUDS/CLI-Anything.git@${COMMIT}#subdirectory=${h}/agent-harness"
done
cli-anything-shotcut --help >/dev/null && cli-anything-audacity --help >/dev/null && echo "CLI-Anything listo: cli-anything-shotcut, cli-anything-audacity"
