"""
Save PNG images of Folium (Leaflet) maps, exactly as they look in the notebook, for the report and slides.

    python scripts/export_map_images.py <map.html> <out.png> <width> <height> [<map.html> <out.png> <width> <height> ...]

Needs Playwright with Chromium (pip install playwright && python -m playwright install chromium).
On a normal internet connection the map loads its basemap tiles and JavaScript as usual.

Offline use (optional): set INDEGO_TILE_CACHE to a JSON file {"base": {"z/x/y": [mime, base64]}, "ref": {...}}
of Esri World Light Gray Canvas tiles (base and reference layers) and
INDEGO_VENDOR_DIR to a node_modules folder holding leaflet, d3, jquery and bootstrap; requests are then
answered from those files instead of the network.
"""
import base64, json, os, re, sys
from pathlib import Path
from playwright.sync_api import sync_playwright

TILES = json.loads(Path(os.environ["INDEGO_TILE_CACHE"]).read_text()) if os.environ.get("INDEGO_TILE_CACHE") else None
VENDOR = Path(os.environ["INDEGO_VENDOR_DIR"]) if os.environ.get("INDEGO_VENDOR_DIR") else None
LIBS = {  # CDN path fragment -> file inside node_modules
    "leaflet@1.9.4/dist/leaflet.js": "leaflet/dist/leaflet.js",
    "leaflet@1.9.4/dist/leaflet.css": "leaflet/dist/leaflet.css",
    "d3/3.5.5/d3.min.js": "d3/d3.min.js",
    "jquery-3.7.1.min.js": "jquery/dist/jquery.min.js",
    "bootstrap@5.2.2/dist/js/bootstrap.bundle.min.js": "bootstrap/dist/js/bootstrap.bundle.min.js",
    "bootstrap@5.2.2/dist/css/bootstrap.min.css": "bootstrap/dist/css/bootstrap.min.css",
    "leaflet.awesome-markers.js": "leaflet.awesome-markers/dist/leaflet.awesome-markers.js",
    "leaflet.awesome-markers.css": "leaflet.awesome-markers/dist/leaflet.awesome-markers.css",
    "fontawesome-free@6.2.0/css/all.min.css": "@fortawesome/fontawesome-free/css/all.min.css",
}

def offline_route(route):
    url = route.request.url
    m = re.search(r"World_Light_Gray_(Base|Reference)/MapServer/tile/(\d+)/(\d+)/(\d+)", url)
    if m and TILES is not None:
        layer, z, y, x = m.groups()
        hit = TILES["base" if layer == "Base" else "ref"].get(f"{z}/{x}/{y}")
        if hit:
            return route.fulfill(status=200, content_type=hit[0], body=base64.b64decode(hit[1]))
        return route.fulfill(status=404, body=b"")
    if VENDOR is not None:
        for frag, rel in LIBS.items():
            if frag in url:
                ctype = "text/css" if rel.endswith(".css") else "application/javascript"
                return route.fulfill(status=200, content_type=ctype, body=(VENDOR / rel).read_bytes())
    if url.startswith("file:"):
        return route.continue_()
    return route.fulfill(status=204, body=b"")      # fonts and anything else not needed for the picture

def main(args):
    jobs = [args[i:i + 4] for i in range(0, len(args), 4)]
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for html, png, w, h in jobs:
            page = browser.new_page(viewport={"width": int(w), "height": int(h)}, device_scale_factor=2)
            if TILES is not None or VENDOR is not None:
                page.route("**/*", offline_route)
            page.goto(Path(html).resolve().as_uri(), wait_until="networkidle")
            page.wait_for_timeout(1500)
            page.screenshot(path=png)
            page.close()
            print("saved", png)
        browser.close()

if __name__ == "__main__":
    main(sys.argv[1:])
