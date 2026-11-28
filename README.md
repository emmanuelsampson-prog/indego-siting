# Where Should Indego Grow?

MUSA 5500 Geospatial Data Science in Python · Final project · Emmanuel Amissah Sampson

An equity-aware siting tool for Indego, Philadelphia's bike-share system. The project models what drives station ridership, groups stations into usage types, and ranks unserved parts of the city by predicted demand and need.

**Website:** https://emmanuelsampson-prog.github.io/indego-siting/

## Repository layout

```
notebooks/
  01_data_collection.ipynb    scrape Indego; GBFS, Census (Census Reporter), SEPTA and City bike-lane APIs; OSM network
  02_cleaning_eda.ipynb       clean trips, station metrics, usage profiles, EDA figures
  03_network_features.ipynb   400 m grid; network distances, 800 m walk reach, centrality
  04_clustering.ipynb         k-means station types
  05_ridership_model.ipynb    random forest with spatial CV; priority sites
  06_visualizations.ipynb     interactive maps and linked charts for the website
dashboard/app.py              Panel dashboard (reads dashboard/data/, written by notebook 05)
site/                         Quarto website source (renders to docs/)
reports/                      submission report, full report and slides
docs/                         rendered website (served by GitHub Pages)
data/                         created by the notebooks (raw/ and the trips file are git-ignored)
```

## How to run

1. Create an environment and install the packages:
   ```
   python -m venv .venv && source .venv/bin/activate      # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   ```
   (Conda users: `conda create -n indego -c conda-forge python=3.12 geopandas osmnx scikit-learn panel folium altair jupyterlab beautifulsoup4 pyarrow`)
2. Start JupyterLab from the repository folder (`jupyter lab`) and run the notebooks **in order, 01 to 06** (Kernel > Restart Kernel and Run All Cells). Notebook 01 takes 10 to 20 minutes on the first run; notebook 03 about 5 to 10 minutes on the full city network.
3. Look for the settings cell at the top of each notebook if you want to change parameters (number of quarters, grid size, number of clusters, equity weight, and so on).

## Map images for the report and slides

Notebook 06 saves the interactive Folium maps as HTML and also photographs simplified versions of them as PNG files (`site/figures/folium_*.png`) with `scripts/export_map_images.py`, which needs Playwright (`pip install playwright` and `python -m playwright install chromium`). The basemap is Esri's World Light Gray Canvas (CARTO's basemaps now require an API key).

## Dashboard

Run it locally:
```
panel serve dashboard/app.py --show
```

Publish it on GitHub Pages as a static app that runs in the browser (no server needed):
```
panel convert dashboard/app.py --to pyodide-worker --out site/dashboard-app
cp -r dashboard/data site/dashboard-app/data
```
The Dashboard page of the website embeds `site/dashboard-app/app.html`. If the browser build does not load, deploy `dashboard/` to a free Hugging Face Space (Panel template) and replace the iframe link in `site/dashboard.qmd` with the Space URL.

## Website

Install [Quarto](https://quarto.org/docs/get-started/), then:
```
cd site
quarto render          # writes the site to ../docs
cd ..
touch docs/.nojekyll
git add . && git commit -m "Render site" && git push
```
On GitHub: Settings > Pages > Deploy from a branch > `main`, folder `/docs`.

## Results in brief (run of 24 November 2026)

- 2,877,769 cleaned trips (October 2024 to September 2026) at 339 stations; 304 stations with at least 180 days of history train the model.
- Random forest, spatial cross-validation (35 blocks of 2 km): R² 0.70 on log daily trips, mean absolute error 5.2 trips/day (ridge baseline: 0.62 and 6.3).
- Stations opened in 2026 (26, never seen by the model): Spearman 0.91 between predicted and season-adjusted observed trips.
- Five station types (k-means, silhouette 0.19): Residential 128, Mixed use 109, Workplace & transit hub 51, Leisure & trails 32, Event venue 6.
- 40.6% of residents live within 600 m (network) of a station. The equity-weighted top 20 sites share only 4 sites with the demand-only list.

## Notes on the data sources (November 2026)

- Indego's data page now links only the 2015–2017 files; notebook 01 finds newer quarterly ZIPs in the site's upload folders by their file-name pattern.
- The Census Data API now requires a key. Set `CENSUS_API_KEY` to use it; otherwise notebook 01 uses the Census Reporter API (same ACS 2024 5-year tables).
- The OSM bike network is fetched from the Overpass API with OSMnx's own bike filter (with mirror servers as fall-backs) and built with OSMnx.
- Every download is saved under `data/raw/` and reused, so the notebooks re-run offline once the data is there.

## Data sources

Indego trip data and GBFS feed (rideindego.com); SEPTA ridership statistics and City of Philadelphia Bike Network (OpenDataPhilly); U.S. Census Bureau ACS 2024 5-year (via Census Reporter) and TIGER boundaries; Philadelphia neighbourhoods (Azavea / OpenDataPhilly); © OpenStreetMap contributors (ODbL).
