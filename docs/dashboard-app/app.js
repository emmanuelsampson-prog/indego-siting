import { loadPyodide } from "https://cdn.jsdelivr.net/pyodide/v314.0.7/full/pyodide.mjs";

function sendPatch(patch, buffers, msg_id) {
  self.postMessage({
    type: 'patch',
    patch: patch,
    buffers: buffers
  })
}

async function startApplication() {
  console.log("Loading pyodide...");
  self.postMessage({type: 'status', msg: 'Loading pyodide'})
  self.pyodide = await loadPyodide();
  self.pyodide.globals.set("sendPatch", sendPatch);
  console.log("Loaded pyodide!");
  const data_archives = [];
  for (const archive of data_archives) {
    let zipResponse = await fetch(archive);
    let zipBinary = await zipResponse.arrayBuffer();
    self.postMessage({type: 'status', msg: `Unpacking ${archive}`})
    self.pyodide.unpackArchive(zipBinary, "zip");
  }
  await self.pyodide.loadPackage("micropip");
  self.postMessage({type: 'status', msg: `Installing environment`})
  try {
    await self.pyodide.runPythonAsync(`
      import micropip
      try:
          await micropip.install(['https://cdn.holoviz.org/panel/wheels/bokeh-3.10.2-py3-none-any.whl', 'https://cdn.holoviz.org/panel/1.11.0/dist/wheels/panel-1.11.0-py3-none-any.whl', 'altair', 'folium', 'numpy', 'pandas'])
      except Exception as e:
          print(f'Retrying with Bokeh from PyPI, since installing from the CDN failed: {e}')
          await micropip.install(['bokeh==3.10.2', 'https://cdn.holoviz.org/panel/1.11.0/dist/wheels/panel-1.11.0-py3-none-any.whl', 'altair', 'folium', 'numpy', 'pandas'])
    `);
  } catch(e) {
    console.log(e)
    self.postMessage({
      type: 'status',
      msg: `Error while installing packages`
    });
  }
  console.log("Environment loaded!");
  self.postMessage({type: 'status', msg: 'Executing code'})
  try {
    const [docs_json, render_items, root_ids] = await self.pyodide.runPythonAsync(`\nimport asyncio\n\nfrom panel.io.pyodide import init_doc, write_doc\n\ninit_doc()\n\n"""\nIndego expansion dashboard (Panel).\n\nRun locally:      panel serve dashboard/app.py --show\nDeploy (static):  panel convert dashboard/app.py --to pyodide-worker --out site/dashboard-app\n                  then copy dashboard/data/ to site/dashboard-app/data/ (see README)\n\nReads two small CSVs written by notebook 05:\n  data/candidate_cells.csv  unserved grid cells with predicted demand and need indicators\n  data/stations.csv         existing stations with ridership and usage type\n"""\nimport sys\nfrom pathlib import Path\n\nimport numpy as np\nimport pandas as pd\nimport folium\nimport altair as alt\nimport panel as pn\n\npn.extension("vega", sizing_mode="stretch_width")\n\n\ndef load_csv(name):\n    if sys.platform == "emscripten":            # running in the browser (pyodide build)\n        from pyodide.http import open_url\n        return pd.read_csv(open_url(f"data/{name}"))\n    return pd.read_csv(Path(__file__).parent / "data" / name)\n\n\ncells = load_csv("candidate_cells.csv")\ncells["neighborhood"] = cells["neighborhood"].fillna("(unnamed)")\nstations = load_csv("stations.csv")\npct = lambda s: s.rank(pct=True)\ncells["demand_pct"] = pct(cells["pred_daily_trips"])\ncells["car_need_pct"] = pct(cells["pct_no_vehicle"].fillna(cells["pct_no_vehicle"].median()))\ncells["income_need_pct"] = pct(-cells["median_hh_income"].fillna(cells["median_hh_income"].median()))\n\n# ---------------- widgets ----------------\nw_demand = pn.widgets.FloatSlider(name="Weight on predicted demand (rest goes to need)", start=0, end=1, step=0.05, value=0.6)\nneed_metric = pn.widgets.RadioButtonGroup(name="Need measure", options=["No-car households", "Low income", "Both"], value="Both")\nn_sites = pn.widgets.IntSlider(name="Number of new stations", start=5, end=40, value=20)\nspacing = pn.widgets.IntSlider(name="Minimum spacing between new stations (m)", start=300, end=1500, step=100, value=600)\ntypes = sorted(stations["cluster_label"].unique())\nshow_types = pn.widgets.MultiChoice(name="Existing station types to show", options=types, value=types)\n\n\ndef haversine_m(lat1, lon1, lat2, lon2):\n    lat1, lon1, lat2, lon2 = map(np.radians, (lat1, lon1, lat2, lon2))\n    a = np.sin((lat2 - lat1) / 2) ** 2 + np.cos(lat1) * np.cos(lat2) * np.sin((lon2 - lon1) / 2) ** 2\n    return 6371000 * 2 * np.arcsin(np.sqrt(a))\n\n\ndef rank_sites(w, metric, n, min_m):\n    df = cells.copy()\n    need = {"No-car households": df["car_need_pct"], "Low income": df["income_need_pct"],\n            "Both": (df["car_need_pct"] + df["income_need_pct"]) / 2}[metric]\n    df["priority"] = w * df["demand_pct"] + (1 - w) * need\n    df = df.sort_values("priority", ascending=False)\n    chosen = []\n    for r in df.itertuples():\n        if all(haversine_m(r.lat, r.lon, c.lat, c.lon) >= min_m for c in chosen):\n            chosen.append(r)\n        if len(chosen) == n:\n            break\n    out = pd.DataFrame(chosen).drop(columns="Index", errors="ignore")\n    out.insert(0, "rank", np.arange(1, len(out) + 1))\n    return out\n\n\nPALETTE = ["#2a6f97", "#e07a5f", "#81b29a", "#f2cc8f", "#8d6a9f", "#3d405b", "#c44536", "#6c757d"]\ncolor_of = dict(zip(types, PALETTE))\n\n\ndef make_map(top, shown):\n    m = folium.Map(location=[39.965, -75.16], zoom_start=12, tiles="OpenStreetMap")\n    for r in stations[stations["cluster_label"].isin(shown)].itertuples():\n        folium.CircleMarker([r.lat, r.lon], radius=float(2 + np.sqrt(max(r.avg_daily_starts, 0))), weight=0,\n                            color=color_of.get(r.cluster_label, "#888"), fill=True, fill_opacity=0.7,\n                            tooltip=f"{r.station_name}: {r.avg_daily_starts:.1f} trips/day ({r.cluster_label})").add_to(m)\n    for r in top.itertuples():\n        folium.Marker([r.lat, r.lon], tooltip=f"#{r.rank} {r.neighborhood}: {r.pred_daily_trips:.1f} predicted trips/day",\n                      icon=folium.DivIcon(html=f'<div style="background:#d62828;color:#fff;border-radius:50%;width:22px;height:22px;'\n                                               f'text-align:center;font:600 11px/22px sans-serif">{r.rank}</div>')).add_to(m)\n    return pn.pane.HTML(m._repr_html_(), height=620, sizing_mode="stretch_width")\n\n\ndef make_chart(top):\n    d = top.assign(no_car=top["pct_no_vehicle"] * 100)\n    return pn.pane.Vega(alt.Chart(d).mark_bar(color="#2a6f97").encode(\n        x=alt.X("pred_daily_trips:Q", title="Predicted trips per day"),\n        y=alt.Y("rank:O", title="Priority rank"),\n        tooltip=[alt.Tooltip("pred_daily_trips:Q", format=".1f"), alt.Tooltip("no_car:Q", format=".0f", title="% no car"),\n                 alt.Tooltip("median_hh_income:Q", format="$,.0f")],\n    ).properties(height=max(200, 18 * len(d)), width="container"))\n\n\ndef make_table(top):\n    t = top[["rank", "neighborhood", "pred_daily_trips", "pct_no_vehicle", "median_hh_income", "priority", "GEOID"]].copy()\n    t.columns = ["Rank", "Neighborhood", "Predicted trips/day", "No-car share", "Median income", "Priority score", "Tract"]\n    return pn.widgets.Tabulator(t.round(3), show_index=False, height=360, disabled=True)\n\n\ndef summary(top):\n    return pn.pane.Markdown(\n        f"**{len(top)} sites** \xb7 median predicted demand **{top.pred_daily_trips.median():.1f} trips/day** \xb7 "\n        f"median household income **&#36;{top.median_hh_income.median():,.0f}** \xb7 "\n        f"median no-car share **{top.pct_no_vehicle.median() * 100:.0f}%**")\n\n\ntop_sites = pn.bind(rank_sites, w_demand, need_metric, n_sites, spacing)\nmain = pn.Column(\n    pn.bind(summary, top_sites),\n    pn.Row(pn.bind(make_map, top_sites, show_types), pn.Column(pn.bind(make_chart, top_sites), width=380)),\n    pn.bind(make_table, top_sites),\n)\n\ntemplate = pn.template.FastListTemplate(\n    title="Where should Indego grow?",\n    sidebar=[pn.pane.Markdown("Rank unserved parts of Philadelphia by predicted bike-share demand and need. "\n                              "Move the sliders to change how much equity counts."),\n             w_demand, need_metric, n_sites, spacing, show_types,\n             pn.pane.Markdown("Data: Indego, SEPTA, City of Philadelphia, U.S. Census Bureau, \xa9 OpenStreetMap contributors.",\n                              styles={"font-size": "11px"})],\n    main=[main],\n    accent_base_color="#2a6f97", header_background="#2a6f97",\n)\ntemplate.servable()\n\n\nawait write_doc()`)
    self.postMessage({
      type: 'render',
      docs_json: docs_json,
      render_items: render_items,
      root_ids: root_ids
    })
  } catch(e) {
    const traceback = `${e}`
    const tblines = traceback.split('\n')
    self.postMessage({
      type: 'error',
      msg: tblines[tblines.length-2]
    });
    throw e
  }
}

self.onmessage = async (event) => {
  const msg = event.data
  if (msg.type === 'rendered') {
    self.pyodide.runPythonAsync(`
    from panel.io.state import state
    from panel.io.pyodide import _link_docs_worker

    _link_docs_worker(state.curdoc, sendPatch, setter='js')
    `)
  } else if (msg.type === 'patch') {
    // Patches can arrive back to back; passing each one in its own locals keeps a
    // later message from overwriting a shared global before Python has read it.
    const locals = self.pyodide.toPy({patch: msg.patch}, {depth: 1})
    try {
      await self.pyodide.runPythonAsync(`
    from panel.io.pyodide import _convert_json_patch
    from panel.io.state import state
    state.curdoc.apply_json_patch(_convert_json_patch(patch), setter='js')
    `, {locals})
    } finally {
      locals.destroy()
    }
    self.postMessage({type: 'idle'})
  } else if (msg.type === 'location') {
    self.pyodide.globals.set('location', msg.location)
    self.pyodide.runPythonAsync(`
    import json
    from panel.io.state import state
    from panel.util import edit_readonly
    if state.location:
        loc_data = json.loads(location)
        with edit_readonly(state.location):
            state.location.param.update({
                k: v for k, v in loc_data.items() if k in state.location.param
            })
    `)
  }
}

startApplication()