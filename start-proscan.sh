#!/usr/bin/env bash
# ProScan Studio - start the same Wi-Fi server on Linux / macOS.
# Run:  bash start-proscan.sh
cd "$(dirname "$0")" || exit 1

PY=""
for cand in python3 python; do
  if command -v "$cand" >/dev/null 2>&1 && "$cand" -c 'import sys; sys.exit(sys.version_info < (3, 7))' 2>/dev/null; then
    PY="$cand"
    break
  fi
done

if [ -z "$PY" ]; then
  echo "Python 3.7 or newer was not found. Install it, then run this file again:"
  echo "  Debian / Ubuntu : sudo apt install python3"
  echo "  Fedora          : sudo dnf install python3"
  echo "  macOS           : brew install python"
  exit 1
fi

echo "If the phone cannot open the page, run once:  bash allow-firewall.sh"
exec "$PY" server.py
