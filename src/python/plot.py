#!/usr/bin/env python3
# -*- coding: utf-8 -*-

import sys, json, base64, os
import pandas as pd
import matplotlib.pyplot as plt

def _wrap_label(s, width=12, max_len=40):
    """
    Hace las etiquetas más 'PDF-friendly':
    - recorta si son enormes
    - inserta saltos de línea cada `width` caracteres aprox (por espacios si existen)
    """
    if s is None:
        return ""
    s = str(s).strip()

    if max_len and len(s) > max_len:
        s = s[:max_len - 1] + "…"

    if not width or width <= 0:
        return s

    # Wrap simple por espacios
    parts = s.split(" ")
    lines = []
    cur = ""
    for p in parts:
        if not cur:
            cur = p
        elif len(cur) + 1 + len(p) <= width:
            cur += " " + p
        else:
            lines.append(cur)
            cur = p
    if cur:
        lines.append(cur)

    return "\n".join(lines) if lines else s

def main():
    payload = json.load(sys.stdin)

    chart_type   = payload.get("type", "bar")
    title        = payload.get("title", "Gráfico")
    series_label = payload.get("seriesLabel", "Valor")
    out_name     = payload.get("outName", "chart.png")

    # NUEVO: control de escala y 'PDF-friendly labels'
    y_min = payload.get("yMin", None)
    y_max = payload.get("yMax", None)

    x_wrap_width = payload.get("xLabelWrap", 12)   # chars por línea
    x_max_len    = payload.get("xLabelMaxLen", 40) # recorte

    # Figura más estable para export / PDF
    fig = plt.figure(figsize=(10, 5), dpi=140)
    ax = fig.add_subplot(111)

    if chart_type == "heatmap":
        import numpy as np
        x_labels = payload.get("x_labels", [])
        y_labels = payload.get("y_labels", [])
        matrix = payload.get("matrix", [])

        arr = np.array(matrix, dtype=float) if matrix else np.zeros((1, 1))
        ax.imshow(arr, aspect='auto')

        ax.set_title(title)
        ax.set_xlabel("Mes")
        ax.set_ylabel("Status")
        ax.set_xticks(range(len(x_labels)))
        ax.set_xticklabels(x_labels, rotation=30, ha="right")
        ax.set_yticks(range(len(y_labels)))
        ax.set_yticklabels(y_labels)

        # Evita tight_layout agresivo en heatmap
        fig.subplots_adjust(left=0.08, right=0.98, top=0.88, bottom=0.22)

    else:
        data = payload.get("data",[])
        df = pd.DataFrame(data)
        if df.empty or "label" not in df or "value" not in df:
            print(json.dumps({"ok":False,"error":"Datos insuficientes"})); return

        if chart_type == "line":
            plt.plot(df["label"], df["value"])
        elif chart_type == "pie":
            plt.pie(df["value"], labels=df["label"], autopct='%1.1f%%')
        else:
            plt.bar(df["label"], df["value"])

        plt.title(title)

        if chart_type != "pie":
            plt.xlabel("Etiqueta / Periodo")
            plt.ylabel(series_label)
            plt.xticks(rotation=30, ha="right")

            # ===== AQUI: límites Y (por ejemplo 0..100) =====
            y_min = payload.get("yMin", None)
            y_max = payload.get("yMax", None)
            if y_min is not None or y_max is not None:
                if y_min is None: y_min = 0
                plt.ylim(bottom=float(y_min))
                if y_max is not None:
                    plt.ylim(top=float(y_max))

        plt.tight_layout()


    abspath = os.path.abspath(out_name)

    # IMPORTANTE:
    # - Evita bbox_inches="tight" porque recorta agresivo en algunos casos
    # - Con subplots_adjust ya controlamos el layout
    fig.savefig(abspath, dpi=140)
    plt.close(fig)

    with open(abspath, "rb") as f:
        b64 = base64.b64encode(f.read()).decode("ascii")

    print(json.dumps({"ok": True, "file": abspath, "base64": b64}))

if __name__ == "__main__":
    main()
