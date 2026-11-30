#!/bin/sh
# Abre o EUQ Revisão no navegador do PC (o leitor de manuscrito precisa de um servidor local).
cd "$(dirname "$0")"
( sleep 1; xdg-open http://localhost:8642 2>/dev/null || open http://localhost:8642 ) &
python3 -m http.server 8642
