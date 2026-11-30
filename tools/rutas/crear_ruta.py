#!/usr/bin/env python3
"""Creador de rutas de moto, sin conexión, con Valhalla + mapa OSM local.

Calcula varias candidatas entre los puntos (perfiles con más o menos autovía y las
alternativas de Valhalla), las puntúa por curvas como hace Kurviger y guarda la mejor
como GPX con track (lista para tools/gpx2json.py de viajes-en-moto o para Kurviger).

Ejemplos:
  python crear_ruta.py "Almería" "Velefique" "Bacares" "Almería"
  python crear_ruta.py 36.84,-2.46 37.25,-2.43 --estilo curvas --salida 09:00
  python crear_ruta.py Almería Cazorla --estilo rapida -o dia-01.gpx

Estilos: curvas (por defecto: carreteras de montaña, sin autovía salvo que no haya otra),
         equilibrada (curvas pero sin dar rodeos absurdos), rapida (la de siempre).
Siempre 100 % asfalto (pistas y caminos penalizados al máximo).
Lugares: se buscan en lugares.json (sale de construir_mapa.sh); también vale lat,lon.
"""
import argparse, json, math, os, sys, unicodedata
from datetime import datetime, timedelta

AQUI = os.path.dirname(os.path.abspath(__file__))
# Mapa construido (grafo, lugares, altitudes): RUTAS_DATOS o tools/rutas/datos (no se versiona).
# En el PC de Javi vive en G:\rutas-moto\datos.
DATOS = os.environ.get("RUTAS_DATOS") or os.path.join(AQUI, "datos")

ESTILOS = {
    # (use_highways por intento, peso de las curvas, penalización por hora extra)
    "curvas":     ([0.0, 0.1, 0.3], 1.0, 4.0),
    "equilibrada": ([0.1, 0.3, 0.6], 0.6, 10.0),
    "rapida":     ([1.0], 0.0, 0.0),
}


def sin_acentos(s):
    return "".join(c for c in unicodedata.normalize("NFD", s.lower()) if unicodedata.category(c) != "Mn").strip()


def cargar_lugares():
    p = os.path.join(DATOS, "lugares.json")
    if not os.path.exists(p):
        return {}
    return json.load(open(p, encoding="utf-8"))


def resolver(txt, lugares):
    try:
        lat, lon = (float(x) for x in txt.split(","))
        return {"lat": lat, "lon": lon, "nombre": txt}
    except ValueError:
        pass
    k = sin_acentos(txt)
    if k in lugares:
        lat, lon, nombre = lugares[k]
        return {"lat": lat, "lon": lon, "nombre": nombre}
    parecidos = [v[2] for kk, v in lugares.items() if kk.startswith(k[:4])][:8]
    sys.exit(f"No encuentro «{txt}». Usa lat,lon" + (f" o uno de: {', '.join(parecidos)}" if parecidos else ""))


def polyline6(s):
    pts, i, lat, lon = [], 0, 0, 0
    while i < len(s):
        for coord in (0, 1):
            res, sh = 0, 0
            while True:
                b = ord(s[i]) - 63; i += 1
                res |= (b & 0x1F) << sh; sh += 5
                if b < 0x20:
                    break
            d = ~(res >> 1) if res & 1 else res >> 1
            if coord == 0:
                lat += d
            else:
                lon += d
        pts.append((lat / 1e6, lon / 1e6))
    return pts


def dist(a, b):
    R = 6371000.0
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    dp, dl = p2 - p1, math.radians(b[1] - a[1])
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * R * math.asin(math.sqrt(h))


def rumbo(a, b):
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    dl = math.radians(b[1] - a[1])
    return math.degrees(math.atan2(math.sin(dl) * math.cos(p2), math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl)))


def remuestrear(pts, paso=25.0):
    out, acc = [pts[0]], 0.0
    for a, b in zip(pts, pts[1:]):
        d = dist(a, b)
        while acc + d >= paso and d > 0:
            t = (paso - acc) / d
            a = (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
            out.append(a); d = dist(a, b); acc = 0.0
        acc += d
    out.append(pts[-1])
    return out


def curvas(pts):
    """Índice de curvas por km: grados girados en curvas de radio < 300 m (rotondas fuera)."""
    r = remuestrear(pts, 25.0)
    total_km = max(sum(dist(a, b) for a, b in zip(r, r[1:])) / 1000, 0.001)
    giro, buenas = 0.0, 0.0
    for a, b, c in zip(r, r[1:], r[2:]):
        d = (rumbo(b, c) - rumbo(a, b) + 540) % 360 - 180
        radio = 25.0 / max(math.radians(abs(d)), 1e-6)
        if 15 < radio < 300:
            giro += abs(d)
            buenas += 25.0
    return giro / total_km, buenas / 1000 / total_km  # grados/km, fracción de km en curva


def gpx(nombre, pts, paradas, alturas=None, segundos=None):
    from datetime import timezone
    t0 = datetime(2000, 1, 1, tzinfo=timezone.utc)
    acum = [0.0]
    for a, b in zip(pts, pts[1:]):
        acum.append(acum[-1] + dist(a, b))
    total = acum[-1] or 1.0
    t = [f'<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="crear_ruta.py" xmlns="http://www.topografix.com/GPX/1/1">',
         f"<metadata><name>{nombre}</name></metadata>"]
    for p in paradas:
        t.append(f'<wpt lat="{p["lat"]:.6f}" lon="{p["lon"]:.6f}"><name>{p["nombre"]}</name></wpt>')
    t.append(f'<rte><name>{nombre}</name>' + "".join(
        f'<rtept lat="{p["lat"]:.6f}" lon="{p["lon"]:.6f}"><name>{p["nombre"]}</name>'
        f'<type>{"start" if i == 0 else "destination" if i == len(paradas) - 1 else "via"}</type></rtept>'
        for i, p in enumerate(paradas)) + "</rte>")
    t.append(f"<trk><name>{nombre}</name><trkseg>")
    for i, (la, lo) in enumerate(pts):
        ele = f"<ele>{alturas[i]:.0f}</ele>" if alturas and alturas[i] is not None else ""
        tm = ""
        if segundos:
            tm = f"<time>{(t0 + timedelta(seconds=segundos * acum[i] / total)):%Y-%m-%dT%H:%M:%SZ}</time>"
        t.append(f'<trkpt lat="{la:.6f}" lon="{lo:.6f}">{ele}{tm}</trkpt>')
    t.append("</trkseg></trk></gpx>\n")
    return "\n".join(t)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("puntos", nargs="+", help="lugares o lat,lon en orden (mínimo 2)")
    ap.add_argument("--estilo", choices=ESTILOS, default="curvas")
    ap.add_argument("--peajes", action="store_true", help="permitir peajes (por defecto se evitan)")
    ap.add_argument("--salida", help="hora de salida HH:MM para la llegada estimada")
    ap.add_argument("--comida", type=int, default=60, help="minutos de parada para comer si la etapa pasa de 3 h (def. 60)")
    ap.add_argument("--ritmo", type=float, default=1.0, help="multiplica el tiempo estimado (def. 1.0; 1.1 si vas cargado o con lluvia)")
    ap.add_argument("-o", "--salida-gpx", help="fichero GPX (def. ruta-<origen>-<destino>.gpx)")
    ap.add_argument("--config", default=os.path.join(DATOS, "valhalla.json"))
    a = ap.parse_args()
    if len(a.puntos) < 2:
        sys.exit("Hacen falta al menos dos puntos")

    import valhalla
    cfg = json.load(open(a.config))
    base = os.path.dirname(os.path.abspath(a.config))
    cfg["mjolnir"]["tile_dir"] = os.path.join(base, "tiles")
    elev = os.path.join(base, "elevacion")
    if os.path.isdir(elev):
        cfg.setdefault("additional_data", {})["elevation"] = elev
    actor = valhalla.Actor(cfg)
    lugares = cargar_lugares()
    paradas = [resolver(p, lugares) for p in a.puntos]
    intentos, peso_curvas, pen_hora = ESTILOS[a.estilo]

    cands, vistos = [], set()
    for uh in intentos:
        q = {"locations": [{"lat": p["lat"], "lon": p["lon"], "type": "break"} for p in paradas],
             "costing": "motorcycle", "units": "km", "alternates": 2 if len(paradas) == 2 else 0,
             "costing_options": {"motorcycle": {"use_highways": uh, "use_tolls": 1.0 if a.peajes else 0.0,
                                                "use_trails": 0.0, "use_ferry": 0.0}}}
        try:
            r = json.loads(actor.route(json.dumps(q)))
        except RuntimeError as e:
            print(f"  (use_highways={uh}: sin ruta: {e})"); continue
        for trip in [r["trip"]] + [x["trip"] for x in r.get("alternates", [])]:
            pts = [p for leg in trip["legs"] for p in polyline6(leg["shape"])]
            km = trip["summary"]["length"]
            gk, frac = curvas(pts)
            # Valhalla es optimista en montaña: +1 % de tiempo por cada 10 °/km de curvas
            seg = trip["summary"]["time"] * a.ritmo * (1 + gk / 1000)
            clave = (round(km, 0), round(seg / 300))
            if clave in vistos:
                continue
            vistos.add(clave)
            autovia = sum(m.get("length", 0) for leg in trip["legs"] for m in leg["maneuvers"] if m.get("highway"))
            cands.append({"uh": uh, "km": km, "seg": seg, "curvas": gk, "frac": frac, "autovia": autovia, "pts": pts})
    if not cands:
        sys.exit("Valhalla no encuentra ruta. ¿Están los puntos dentro del mapa construido?")

    rapida = min(c["seg"] for c in cands)
    for c in cands:
        extra_h = (c["seg"] - rapida) / 3600
        c["nota"] = peso_curvas * c["curvas"] - pen_hora * extra_h * 10 - (0 if a.estilo == "rapida" else 0.3 * c["autovia"])
        if a.estilo == "rapida":
            c["nota"] = -c["seg"]
    cands.sort(key=lambda c: -c["nota"])

    print(f"\n{' → '.join(p['nombre'] for p in paradas)}  ·  estilo {a.estilo}\n")
    print(" #    km   tiempo  curvas°/km  %curva  autovía")
    for i, c in enumerate(cands, 1):
        h, m = divmod(int(c["seg"] / 60), 60)
        print(f"{i:2} {c['km']:5.0f}   {h}h{m:02d}    {c['curvas']:6.0f}    {c['frac']*100:4.0f}%  {c['autovia']:5.0f} km" + ("   ← elegida" if i == 1 else ""))

    best = cands[0]
    seg = best["seg"] + (a.comida * 60 if best["seg"] > 3 * 3600 else 0)
    if a.salida:
        llegada = datetime.strptime(a.salida, "%H:%M") + timedelta(seconds=seg)
        print(f"\nSalida {a.salida} → llegada ~{llegada:%H:%M}" + (f" (con {a.comida} min de comida)" if best["seg"] > 3 * 3600 else ""))
    if best["seg"] > 5.5 * 3600:
        print("Aviso: más de 5 h y media de moto real. Mejor partirla.")

    alturas = None
    if cfg.get("additional_data", {}).get("elevation"):
        try:
            h = json.loads(actor.height(json.dumps({"shape": [{"lat": la, "lon": lo} for la, lo in best["pts"]], "range": False})))
            alturas = [x if x is not None and x > -500 else None for x in h["height"]]
            v = [x for x in alturas if x is not None]
            sube, ref = 0.0, v[0]  # histéresis de 10 m para no sumar el ruido del SRTM
            for x in v:
                if x > ref + 10:
                    sube += x - ref; ref = x
                elif x < ref - 10:
                    ref = x
            print(f"Desnivel: +{sube:.0f} m · altitud {min(v):.0f}–{max(v):.0f} m")
        except Exception as e:  # sin altitud no se para nada
            print(f"(sin altitud: {e})")

    nombre = " - ".join(p["nombre"] for p in (paradas[0], paradas[-1]))
    out = a.salida_gpx or "ruta-" + "-".join(sin_acentos(p["nombre"]).replace(" ", "_") for p in (paradas[0], paradas[-1])) + ".gpx"
    open(out, "w", encoding="utf-8").write(gpx(nombre, best["pts"], paradas, alturas, best["seg"]))
    print(f"\nGPX: {out}  ({len(best['pts'])} puntos). Para la app: python3 tools/nuevo_viaje.py <id> --nombre ... --inicio AAAA-MM-DD {out} ...")


if __name__ == "__main__":
    main()
