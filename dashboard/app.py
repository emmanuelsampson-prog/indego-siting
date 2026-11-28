"""
Indego expansion dashboard (Panel).

Run locally:      panel serve dashboard/app.py --show
Deploy (static):  panel convert dashboard/app.py --to pyodide-worker --out site/dashboard-app
                  then copy dashboard/data/ to site/dashboard-app/data/ (see README)

Reads two small CSVs written by notebook 05:
  data/candidate_cells.csv  unserved grid cells with predicted demand and need indicators
  data/stations.csv         existing stations with ridership and usage type
"""
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import folium
import altair as alt
import panel as pn

pn.extension("vega", sizing_mode="stretch_width")


def load_csv(name):
    if sys.platform == "emscripten":            # running in the browser (pyodide build)
        from pyodide.http import open_url
        return pd.read_csv(open_url(f"data/{name}"))
    return pd.read_csv(Path(__file__).parent / "data" / name)


cells = load_csv("candidate_cells.csv")
cells["neighborhood"] = cells["neighborhood"].fillna("(unnamed)")
stations = load_csv("stations.csv")
pct = lambda s: s.rank(pct=True)
cells["demand_pct"] = pct(cells["pred_daily_trips"])
cells["car_need_pct"] = pct(cells["pct_no_vehicle"].fillna(cells["pct_no_vehicle"].median()))
cells["income_need_pct"] = pct(-cells["median_hh_income"].fillna(cells["median_hh_income"].median()))

# ---------------- widgets ----------------
w_demand = pn.widgets.FloatSlider(name="Weight on predicted demand (rest goes to need)", start=0, end=1, step=0.05, value=0.6)
need_metric = pn.widgets.RadioButtonGroup(name="Need measure", options=["No-car households", "Low income", "Both"], value="Both")
n_sites = pn.widgets.IntSlider(name="Number of new stations", start=5, end=40, value=20)
spacing = pn.widgets.IntSlider(name="Minimum spacing between new stations (m)", start=300, end=1500, step=100, value=600)
types = sorted(stations["cluster_label"].unique())
show_types = pn.widgets.MultiChoice(name="Existing station types to show", options=types, value=types)


def haversine_m(lat1, lon1, lat2, lon2):
    lat1, lon1, lat2, lon2 = map(np.radians, (lat1, lon1, lat2, lon2))
    a = np.sin((lat2 - lat1) / 2) ** 2 + np.cos(lat1) * np.cos(lat2) * np.sin((lon2 - lon1) / 2) ** 2
    return 6371000 * 2 * np.arcsin(np.sqrt(a))


def rank_sites(w, metric, n, min_m):
    df = cells.copy()
    need = {"No-car households": df["car_need_pct"], "Low income": df["income_need_pct"],
            "Both": (df["car_need_pct"] + df["income_need_pct"]) / 2}[metric]
    df["priority"] = w * df["demand_pct"] + (1 - w) * need
    df = df.sort_values("priority", ascending=False)
    chosen = []
    for r in df.itertuples():
        if all(haversine_m(r.lat, r.lon, c.lat, c.lon) >= min_m for c in chosen):
            chosen.append(r)
        if len(chosen) == n:
            break
    out = pd.DataFrame(chosen).drop(columns="Index", errors="ignore")
    out.insert(0, "rank", np.arange(1, len(out) + 1))
    return out


PALETTE = ["#2a6f97", "#e07a5f", "#81b29a", "#f2cc8f", "#8d6a9f", "#3d405b", "#c44536", "#6c757d"]
color_of = dict(zip(types, PALETTE))


def make_map(top, shown):
    m = folium.Map(location=[39.965, -75.16], zoom_start=12, tiles="OpenStreetMap")
    for r in stations[stations["cluster_label"].isin(shown)].itertuples():
        folium.CircleMarker([r.lat, r.lon], radius=float(2 + np.sqrt(max(r.avg_daily_starts, 0))), weight=0,
                            color=color_of.get(r.cluster_label, "#888"), fill=True, fill_opacity=0.7,
                            tooltip=f"{r.station_name}: {r.avg_daily_starts:.1f} trips/day ({r.cluster_label})").add_to(m)
    for r in top.itertuples():
        folium.Marker([r.lat, r.lon], tooltip=f"#{r.rank} {r.neighborhood}: {r.pred_daily_trips:.1f} predicted trips/day",
                      icon=folium.DivIcon(html=f'<div style="background:#d62828;color:#fff;border-radius:50%;width:22px;height:22px;'
                                               f'text-align:center;font:600 11px/22px sans-serif">{r.rank}</div>')).add_to(m)
    return pn.pane.HTML(m._repr_html_(), height=620, sizing_mode="stretch_width")


def make_chart(top):
    d = top.assign(no_car=top["pct_no_vehicle"] * 100)
    return pn.pane.Vega(alt.Chart(d).mark_bar(color="#2a6f97").encode(
        x=alt.X("pred_daily_trips:Q", title="Predicted trips per day"),
        y=alt.Y("rank:O", title="Priority rank"),
        tooltip=[alt.Tooltip("pred_daily_trips:Q", format=".1f"), alt.Tooltip("no_car:Q", format=".0f", title="% no car"),
                 alt.Tooltip("median_hh_income:Q", format="$,.0f")],
    ).properties(height=max(200, 18 * len(d)), width="container"))


def make_table(top):
    t = top[["rank", "neighborhood", "pred_daily_trips", "pct_no_vehicle", "median_hh_income", "priority", "GEOID"]].copy()
    t.columns = ["Rank", "Neighborhood", "Predicted trips/day", "No-car share", "Median income", "Priority score", "Tract"]
    return pn.widgets.Tabulator(t.round(3), show_index=False, height=360, disabled=True)


def summary(top):
    return pn.pane.Markdown(
        f"**{len(top)} sites** · median predicted demand **{top.pred_daily_trips.median():.1f} trips/day** · "
        f"median household income **${top.median_hh_income.median():,.0f}** · "
        f"median no-car share **{top.pct_no_vehicle.median() * 100:.0f}%**")


top_sites = pn.bind(rank_sites, w_demand, need_metric, n_sites, spacing)
main = pn.Column(
    pn.bind(summary, top_sites),
    pn.Row(pn.bind(make_map, top_sites, show_types), pn.Column(pn.bind(make_chart, top_sites), width=380)),
    pn.bind(make_table, top_sites),
)

template = pn.template.FastListTemplate(
    title="Where should Indego grow?",
    sidebar=[pn.pane.Markdown("Rank unserved parts of Philadelphia by predicted bike-share demand and need. "
                              "Move the sliders to change how much equity counts."),
             w_demand, need_metric, n_sites, spacing, show_types,
             pn.pane.Markdown("Data: Indego, SEPTA, City of Philadelphia, U.S. Census Bureau, © OpenStreetMap contributors.",
                              styles={"font-size": "11px"})],
    main=[main],
    accent_base_color="#2a6f97", header_background="#2a6f97",
)
template.servable()
