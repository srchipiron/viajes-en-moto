#!/usr/bin/env python3
"""Construye el mapa de rutas a partir de un .osm.pbf (p. ej. andalucia-latest.osm.pbf de Geofabrik).

  python construir_mapa.py andalucia-latest.osm.pbf

Deja en datos/: valhalla.json (configuración), tiles/ (grafo de carreteras para Valhalla)
y lugares.json (ciudades, pueblos y aldeas para buscar por nombre). Se puede repetir con un
mapa más grande (España + Portugal) cuando haga falta; sustituye lo anterior.
"""
import json, os, subprocess, sys, unicodedata

AQUI = os.path.dirname(os.path.abspath(__file__))
DATOS = os.environ.get("RUTAS_DATOS") or os.path.join(AQUI, "datos")


def sin_acentos(s):
    return "".join(c for c in unicodedata.normalize("NFD", s.lower()) if unicodedata.category(c) != "Mn").strip()


def lugares(pbf):
    import osmium
    rango = {"city": 4, "town": 3, "village": 2, "hamlet": 1, "locality": 0}
    out = {}
    for o in osmium.FileProcessor(pbf).with_filter(osmium.filter.KeyFilter("place")):
        if not o.is_node() or o.tags.get("place") not in rango or "name" not in o.tags:
            continue
        nombre = o.tags["name"]
        k, r = sin_acentos(nombre), rango[o.tags["place"]]
        if k not in out or r > out[k][3]:
            out[k] = (round(o.location.lat, 6), round(o.location.lon, 6), nombre, r)
    return {k: v[:3] for k, v in out.items()}


def main():
    if len(sys.argv) != 2 or not os.path.exists(sys.argv[1]):
        sys.exit(__doc__)
    pbf = os.path.abspath(sys.argv[1])
    import valhalla
    tiles = os.path.join(DATOS, "tiles")
    os.makedirs(tiles, exist_ok=True)
    cfg = valhalla.get_config(tile_extract="", tile_dir=tiles)
    cfg["mjolnir"]["admin"] = ""
    cfg["mjolnir"]["timezone"] = ""
    elev = os.path.join(DATOS, "elevacion")  # teselas skadi NxxWyyy.hgt.gz en subcarpetas Nxx
    if os.path.isdir(elev):
        cfg.setdefault("additional_data", {})["elevation"] = elev
    cfg["mjolnir"]["concurrency"] = max(1, (os.cpu_count() or 2))
    conf = os.path.join(DATOS, "valhalla.json")
    json.dump(cfg, open(conf, "w"), indent=1)

    print("1/2 Lugares…", flush=True)
    l = lugares(pbf)
    json.dump(l, open(os.path.join(DATOS, "lugares.json"), "w", encoding="utf-8"), ensure_ascii=False)
    print(f"    {len(l)} lugares")

    print("2/2 Grafo de carreteras (Valhalla)… puede tardar un buen rato", flush=True)
    binario = os.path.join(os.path.dirname(valhalla.__file__), "bin", "valhalla_build_tiles")
    log = open(os.path.join(DATOS, "construccion.log"), "w")
    # Por etapas: cada una tarda segundos o pocos minutos y se puede retomar con --desde <etapa>
    etapas = ["initialize", "parseways", "parserelations", "parseareaways", "parsenodes", "buildareas",
              "constructedges", "build", "enhance", "filter", "transit", "bss", "hierarchy", "shortcuts",
              "restrictions", "elevation", "validate", "cleanup"]
    desde = os.environ.get("DESDE", "initialize")
    for e in etapas[etapas.index(desde):]:
        print(f"    {e}", flush=True)
        r = subprocess.run([binario, "-c", conf, "-s", e, "-e", e, pbf], stdout=log, stderr=subprocess.STDOUT)
        if r.returncode:
            sys.exit(f"Falló la etapa {e} (mira {log.name}); retomar con DESDE={e}")
    print("Listo. Prueba: python crear_ruta.py Almería Velefique Almería")


if __name__ == "__main__":
    main()
