#!/usr/bin/env bash
# Instala el motor de rutas (Linux / WSL / shell de Claude). Python 3.12 con uv + Valhalla 3.9.
set -e
python3 -m pip install -q --user uv
export PATH=$HOME/.local/bin:$PATH
uv python install 3.12
uv venv -q -p 3.12 "$HOME/venv"
VIRTUAL_ENV="$HOME/venv" uv pip install -q pyvalhalla osmium gpxpy shapely pyproj numpy
echo "Listo: $HOME/venv/bin/python construir_mapa.py andalucia-latest.osm.pbf"
