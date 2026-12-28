/**
 * US travel map.
 *
 * A Leaflet map that frames the lower 48, dims everything that is not a visited
 * state, drops a pin on every US national park, and shows a photo collage when
 * a visited state is hovered. Clicking a place keeps the collage open, with a
 * Close button and a button that opens a gallery of every photo and caption.
 * Taiwan is drawn county by county in the same way, with its own view button.
 *
 * Design notes:
 *  - Tiles are requested with detectRetina, so HiDPI screens get the next zoom
 *    level's imagery rather than an upscaled blur.
 *  - Place names from the tile provider are off by default. They bury the
 *    imagery in text; visited states carry their own label instead.
 *  - Everything outside the country is covered by a single mask polygon built
 *    from the state outlines, which keeps the eye on the US.
 *
 * Config and data are injected by _includes/us_visited_states_map.html into a
 * <script type="application/json" id="travel-map-data"> block. Colours come from
 * CSS custom properties in _sass/_travel_map.scss, so the palette stays in the
 * stylesheet and this file stays generic.
 */
(function () {
  "use strict";

  var root = document.getElementById("travel-map");
  var canvas = document.getElementById("travel-map-canvas");
  var loadingEl = document.getElementById("travel-map-loading");
  var dataEl = document.getElementById("travel-map-data");
  if (!root || !canvas || !dataEl) return;

  function fail(message) {
    if (loadingEl) {
      loadingEl.textContent = message;
      loadingEl.classList.add("is-error");
    }
  }

  var CFG;
  try {
    CFG = JSON.parse(dataEl.textContent);
  } catch (err) {
    fail("Map data could not be read.");
    return;
  }

  if (typeof window.L === "undefined") {
    fail("Map library did not load.");
    return;
  }

  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var canHover = window.matchMedia("(hover: hover) and (pointer: fine)").matches;

  var VIEWS = {
    world: L.latLngBounds(CFG.view.worldSouthwest, CFG.view.worldNortheast),
    usa: L.latLngBounds(CFG.view.usaSouthwest, CFG.view.usaNortheast)
  };
  var VIEW_ORDER = ["world", "usa"];
  var VIEW_LABELS = { world: "World", usa: "USA" };
  var currentView = VIEWS[CFG.view.defaultView] ? CFG.view.defaultView : "world";
  // Below this zoom the city labels collide with each other, so they stay off.
  var PLACE_LABEL_ZOOM = 4;

  /* ---------------------------------------------------------------- basemaps */

  var ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services/";
  var ESRI_ATTR = 'Tiles &copy; <a href="https://www.esri.com/">Esri</a>';

  var BASEMAPS = {
    satellite: {
      label: "Satellite",
      base: function () {
        return L.tileLayer(ESRI + "World_Imagery/MapServer/tile/{z}/{y}/{x}", {
          detectRetina: true,
          maxZoom: 19,
          attribution: ESRI_ATTR + ", Maxar, Earthstar Geographics"
        });
      },
      labels: function () {
        return L.tileLayer(
          ESRI + "Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
          { detectRetina: true, maxZoom: 19, pane: "travel-labels" }
        );
      }
    },
    terrain: {
      label: "Terrain",
      base: function () {
        // World_Physical_Map is natural-colour relief with no baked-in text,
        // which is what lets the Labels toggle mean anything here.
        return L.tileLayer(ESRI + "World_Physical_Map/MapServer/tile/{z}/{y}/{x}", {
          detectRetina: true,
          maxZoom: 19,
          maxNativeZoom: 8,
          attribution: ESRI_ATTR + ", USGS, NOAA"
        });
      },
      labels: function () {
        return L.tileLayer(
          ESRI + "Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
          { detectRetina: true, maxZoom: 19, pane: "travel-labels" }
        );
      }
    },
    minimal: {
      label: "Minimal",
      base: function () {
        // Esri's Light Gray Canvas rather than CARTO Positron: CARTO now stamps
        // "API KEY REQUIRED" across its keyless tiles.
        return L.tileLayer(ESRI + "Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}", {
          detectRetina: true,
          maxZoom: 16,
          attribution: ESRI_ATTR + ", HERE, Garmin, &copy; OpenStreetMap contributors"
        });
      },
      labels: function () {
        return L.tileLayer(
          ESRI + "Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
          { detectRetina: true, maxZoom: 16, pane: "travel-labels" }
        );
      }
    }
  };

  var BASEMAP_ORDER = ["satellite", "terrain", "minimal"];
  var currentBasemap = BASEMAPS[CFG.view.basemap] ? CFG.view.basemap : "satellite";
  var showLabels = !!CFG.view.showLabels;
  var showParks = CFG.view.showParks !== false;
  var showCities = !!CFG.view.showCities;

  var baseLayer = null;
  var labelLayer = null;

  /* ------------------------------------------------------------------ palette */

  var PAL = {};

  function readPalette() {
    var cs = getComputedStyle(root);
    function v(name, fallback) {
      var value = cs.getPropertyValue(name).trim();
      return value || fallback;
    }
    PAL = {
      accent: v("--travel-accent", "#ffd24a"),
      accentFill: v("--travel-accent-fill", "#ffd24a"),
      visitedFill: parseFloat(v("--travel-visited-fill-opacity", "0")),
      visitedHoverFill: parseFloat(v("--travel-visited-hover-fill-opacity", "0.18")),
      visitedWeight: parseFloat(v("--travel-visited-weight", "2.2")),
      countyBorder: v("--travel-county-border", "#ffd24a"),
      countyWeight: parseFloat(v("--travel-county-weight", "1.5")),
      scrim: v("--travel-scrim", "#070c16"),
      scrimFill: parseFloat(v("--travel-scrim-opacity", "0.62")),
      mask: v("--travel-mask", "#070c16"),
      maskFill: parseFloat(v("--travel-mask-opacity", "0.78")),
      border: v("--travel-border", "#9aa4b4"),
      borderOpacity: parseFloat(v("--travel-border-opacity", "0.3")),
      pinVisited: v("--travel-pin-visited", "#3ae37f"),
      pinPending: v("--travel-pin-pending", "#e8eef7"),
      pinPendingRing: v("--travel-pin-pending-ring", "#e8eef7"),
      pinRing: v("--travel-pin-ring", "#ffffff"),
      city: v("--travel-city", "#ffd24a"),
      cityRing: v("--travel-city-ring", "#ffffff")
    };
  }

  /* --------------------------------------------------------------- index data */

  function fileName(photo) {
    return String(photo.src || "").split("/").pop();
  }

  function byFileName(a, b) {
    var x = fileName(a);
    var y = fileName(b);
    return x < y ? -1 : x > y ? 1 : 0;
  }

  var statesByCode = {};
  // Cities by "<card code>|<name>", the key a photo's city button carries.
  // The card code is the state code for a US city ("TX|Austin"), and
  // "<country>/<county>" for a city in a Taiwan county.
  var citiesByKey = {};
  (CFG.states || []).forEach(function (s) {
    statesByCode[s.code] = s;
    (s.cities || []).forEach(function (c) {
      citiesByKey[s.code + "|" + c.name] = {
        key: s.code + "|" + c.name,
        name: c.name,
        lat: c.lat,
        lng: c.lng,
        view: "usa"
      };
    });
    // A state's photos come from its own folder and from its city folders.
    // Sorting them by file name as one list keeps the rule every place follows:
    // the preview shows the first photos by file name.
    s.photos = (s.photos || []).sort(byFileName);
    // Photos of state symbols (_data/state_symbols.yml) go first, in the order
    // listed there, each carrying its symbol for the label.
    var front = [];
    (s.symbols || []).forEach(function (sym) {
      for (var i = 0; i < s.photos.length; i++) {
        var photo = s.photos[i];
        if (!photo.symbol && fileName(photo) === sym.photo) {
          photo.symbol = { type: sym.type, name: sym.name };
          front.push(photo);
          return;
        }
      }
      console.warn("[travel-map] " + s.code + ": no photo named " + sym.photo + " for the " + sym.type);
    });
    if (front.length) {
      s.photos = front.concat(s.photos.filter(function (photo) { return !photo.symbol; }));
    }
  });

  /** "State flower" above "Bluebonnet", for a photo of a state symbol. */
  function symbolHTML(photo) {
    return (
      '<span class="travel-symbol__type">' + esc(photo.symbol.type) + "</span>" +
      '<span class="travel-symbol__name">' + esc(photo.symbol.name) + "</span>"
    );
  }

  function photoAlt(photo, card) {
    if (photo.caption) return photo.caption;
    if (photo.symbol) return photo.symbol.type + ": " + photo.symbol.name;
    return card.name;
  }

  var parksByState = {};
  (CFG.parks || []).forEach(function (p) {
    (parksByState[p.state] = parksByState[p.state] || []).push(p);
  });

  function isVisited(code) {
    return Object.prototype.hasOwnProperty.call(statesByCode, code);
  }

  var usName = CFG.usCountry || "United States";

  // Countries drawn as one outline (`shape:` in travel.yml), by Natural Earth name.
  var countriesByName = {};
  // Countries drawn county by county (`counties:` in travel.yml): Taiwan. Each
  // gets its own view button, keyed by its name in lower case.
  var countyCountries = [];
  (CFG.countries || []).forEach(function (c) {
    if (!c.counties || !c.counties.length) {
      countriesByName[c.name] = c;
      return;
    }
    countyCountries.push(c);
    c.view = c.label.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    VIEW_ORDER.push(c.view);
    VIEW_LABELS[c.view] = c.label;
    c.countyByName = {};
    // The country's own card (its ring on the world map) shows every photo
    // in the country: its own folder's and every county's.
    var all = (c.photos || []).slice();
    c.counties.forEach(function (county) {
      c.countyByName[county.name] = county;
      county.photos = (county.photos || []).sort(byFileName);
      all = all.concat(county.photos);
      var code = c.label + "/" + county.name;
      (county.cities || []).forEach(function (city) {
        citiesByKey[code + "|" + city.name] = {
          key: code + "|" + city.name,
          name: city.name,
          lat: city.lat,
          lng: city.lng,
          view: c.view,
          hasPin: true // a city abroad always has its own pin and name
        };
      });
    });
    c.allPhotos = all.sort(byFileName);
  });

  function plural(n, one, many) {
    return n + " " + (n === 1 ? one : many);
  }

  function esc(str) {
    return String(str == null ? "" : str).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* ----------------------------------------------------------------- the map */

  var map = L.map(canvas, {
    minZoom: CFG.view.minZoom,
    maxZoom: CFG.view.maxZoom,
    zoomControl: false,
    // Half-steps let fitBounds frame the world snugly on a phone instead of
    // jumping to the next whole zoom and cropping Japan or Colorado off.
    zoomSnap: 0.5,
    scrollWheelZoom: false, // enabled once the user clicks into the map
    zoomAnimation: !reduceMotion,
    fadeAnimation: !reduceMotion,
    attributionControl: true
  });

  map.createPane("travel-mask").style.zIndex = 390;
  map.getPane("travel-mask").style.pointerEvents = "none";
  map.createPane("travel-labels").style.zIndex = 450;
  map.getPane("travel-labels").style.pointerEvents = "none";
  map.createPane("travel-rings").style.zIndex = 610;
  map.createPane("travel-pins").style.zIndex = 620;
  // US city pins sit above the park pins, so a city with a park in it (St. Louis
  // and Gateway Arch) still shows its dot. They take no mouse events, so the
  // park pin underneath stays clickable.
  map.createPane("travel-cities").style.zIndex = 630;
  map.getPane("travel-cities").style.pointerEvents = "none";

  map.fitBounds(VIEWS[currentView]);
  map.addControl(L.control.zoom({ position: "bottomright" }));
  map.attributionControl.setPrefix("");

  readPalette();
  applyBasemap(true);

  // Scrolling the page over the map should scroll the page, not zoom. One click
  // into the map opts into wheel zoom; leaving the map opts back out.
  function activateWheel() {
    map.scrollWheelZoom.enable();
    root.classList.add("is-active");
  }
  function deactivateWheel() {
    map.scrollWheelZoom.disable();
    root.classList.remove("is-active");
  }
  canvas.addEventListener("click", activateWheel);
  canvas.addEventListener("focusin", activateWheel);
  canvas.addEventListener("mouseleave", deactivateWheel);
  canvas.addEventListener("focusout", deactivateWheel);

  /* ------------------------------------------------------------ basemap swap */

  function applyBasemap(skipRestyle) {
    if (baseLayer) map.removeLayer(baseLayer);
    if (labelLayer) map.removeLayer(labelLayer);

    baseLayer = BASEMAPS[currentBasemap].base();
    baseLayer.addTo(map);

    labelLayer = null;
    if (showLabels && BASEMAPS[currentBasemap].labels) {
      labelLayer = BASEMAPS[currentBasemap].labels();
      labelLayer.addTo(map);
    }

    BASEMAP_ORDER.forEach(function (k) {
      root.classList.toggle("travel-map--" + k, k === currentBasemap);
    });

    readPalette();
    if (!skipRestyle) restyleAll();
    syncControls();
  }

  function syncControls() {
    Array.prototype.forEach.call(root.querySelectorAll("[data-basemap]"), function (b) {
      var on = b.getAttribute("data-basemap") === currentBasemap;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    Array.prototype.forEach.call(root.querySelectorAll("[data-view-btn]"), function (b) {
      var on = b.getAttribute("data-view-btn") === currentView;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    var toggles = { labels: showLabels, parks: showParks, cities: showCities };
    Array.prototype.forEach.call(root.querySelectorAll("[data-toggle-layer]"), function (b) {
      var on = !!toggles[b.getAttribute("data-toggle-layer")];
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  /* ------------------------------------------------------- layers and styles */

  var statesLayer = null;
  var maskLayer = null;
  var countriesLayer = null;
  var parksLayer = L.layerGroup();
  var placesLayer = L.layerGroup();
  // Dots for the cities under `visited_states`, shown with the Cities button.
  var usCitiesLayer = L.layerGroup();
  var parkMarkers = [];
  var placeMarkers = [];
  var usCityMarkers = [];
  var countryRings = [];

  function styleState(feature) {
    var code = feature.properties.abbr;
    if (isVisited(code)) {
      return {
        className: "travel-state travel-state--visited",
        color: PAL.accent,
        weight: PAL.visitedWeight,
        opacity: 1,
        fillColor: PAL.accentFill,
        // Zoomed out to the world an outline alone is a hairline, so visited
        // shapes take a fill there even when the US framing leaves them clear.
        fillOpacity: currentView === "usa" ? PAL.visitedFill : Math.max(PAL.visitedFill, 0.22)
      };
    }
    // The scrim belongs to the USA framing. Zoomed out to the whole world it
    // would dim North America for no reason while Taiwan and Brazil sit lit.
    return {
      className: "travel-state",
      color: PAL.border,
      weight: currentView === "usa" ? 0.6 : 0,
      opacity: currentView === "usa" ? PAL.borderOpacity : 0,
      fillColor: PAL.scrim,
      fillOpacity: currentView === "usa" ? PAL.scrimFill : 0
    };
  }

  function styleCountry() {
    return {
      className: "travel-state travel-state--visited",
      color: PAL.accent,
      weight: PAL.visitedWeight,
      opacity: 1,
      fillColor: PAL.accentFill,
      // Countries are drawn at world scale where an outline alone disappears,
      // so they always carry some fill even when states do not.
      fillOpacity: Math.max(PAL.visitedFill, 0.22)
    };
  }

  /** A county of Taiwan: styled like a visited state, with a thinner line. */
  function styleCounty() {
    return {
      className: "travel-state travel-state--visited travel-county",
      color: PAL.countyBorder,
      weight: PAL.countyWeight,
      opacity: 1,
      fillColor: PAL.accentFill,
      fillOpacity: currentView === "world" ? Math.max(PAL.visitedFill, 0.22) : PAL.visitedFill
    };
  }

  function placeStyle(place) {
    return {
      radius: place.home ? 7 : 5,
      color: PAL.cityRing,
      weight: place.home ? 2.5 : 1.6,
      opacity: 1,
      fillColor: PAL.city,
      fillOpacity: 1,
      className: "travel-city" + (place.home ? " travel-city--home" : "")
    };
  }

  function maskStyle() {
    return {
      className: "travel-mask",
      stroke: false,
      fillColor: PAL.mask,
      fillOpacity: PAL.maskFill,
      fillRule: "evenodd",
      interactive: false
    };
  }

  function parkStyle(park) {
    return {
      radius: park.visited ? 6.5 : 3,
      color: park.visited ? PAL.pinRing : PAL.pinPendingRing,
      weight: park.visited ? 2 : 1,
      opacity: park.visited ? 1 : 0.55,
      fillColor: park.visited ? PAL.pinVisited : PAL.pinPending,
      fillOpacity: park.visited ? 1 : 0.3,
      className: "travel-pin" + (park.visited ? " travel-pin--visited" : "")
    };
  }

  function restyleAll() {
    if (statesLayer) statesLayer.setStyle(styleState);
    if (countriesLayer) countriesLayer.setStyle(styleCountry);
    countyCountries.forEach(function (c) {
      if (c.layer) c.layer.setStyle(styleCounty);
    });
    if (maskLayer) maskLayer.setStyle(maskStyle());
    parkMarkers.forEach(function (entry) {
      entry.marker.setStyle(parkStyle(entry.park));
    });
    placeMarkers.forEach(function (entry) {
      entry.marker.setStyle(placeStyle(entry.place));
    });
    countryRings.forEach(function (entry) {
      entry.ring.setStyle({ color: PAL.accent });
    });
    syncCountryRings();
  }

  /**
   * Switch between the world framing and the US framing. `keepFrame` changes
   * the styling and layers only, for a caller that moves the map itself.
   */
  function setView(next, keepFrame) {
    if (!VIEWS[next]) return;
    currentView = next;

    VIEW_ORDER.forEach(function (v) {
      root.classList.toggle("travel-map--view-" + v, v === next);
    });

    if (maskLayer) {
      if (next === "usa") maskLayer.addTo(map);
      else map.removeLayer(maskLayer);
    }
    if (next === "usa" && showParks) parksLayer.addTo(map);
    else map.removeLayer(parksLayer);

    restyleAll();
    syncCities();
    if (!keepFrame) map.fitBounds(VIEWS[next], framePadding(next));
    syncControls();
  }

  /**
   * The map buttons sit in the top-right corner. Taiwan is tall and narrow, so
   * its view keeps the island to the left of them, not under them, when that
   * keeps the same zoom. On a narrow phone screen, moving it aside would
   * shrink it, so there the island may go under the buttons.
   */
  function framePadding(view) {
    if (view === "world" || view === "usa") return {};
    var controls = root.querySelector(".travel-controls");
    if (!controls) return {};
    var pad = L.point(controls.offsetWidth + 20, 0);
    if (map.getBoundsZoom(VIEWS[view], false, pad) < map.getBoundsZoom(VIEWS[view])) return {};
    return { paddingBottomRight: pad };
  }

  /** US city dots go with the USA framing, like the park pins. */
  function syncCities() {
    if (showCities && currentView === "usa") usCitiesLayer.addTo(map);
    else map.removeLayer(usCitiesLayer);
    root.classList.toggle("travel-map--cities", showCities);
    layoutCityLabels();
  }

  /**
   * Put each US city name beside its dot without covering another name. A
   * name tries the right of its dot, then the left, below and above, then the
   * four corners: first for a spot that also keeps clear of the other city
   * dots, then for any spot clear of names. The corners help a city wedged
   * between state names, such as St. Louis between Missouri and Illinois.
   * When every spot is taken, the name is hidden and only the
   * dot shows; zooming in spreads the dots apart and brings the name back.
   * Names are placed in the order of travel.yml, so a city listed earlier
   * keeps its name. State names count as taken space.
   *
   * Panning moves everything together, so this runs only after a zoom, or when
   * the cities or the highlighted city change. Everything is measured in map
   * pixels, from the name's size and its dot's position.
   */
  var LABEL_SIDES = [
    { direction: "right", offset: [9, 0] },
    { direction: "left", offset: [-9, 0] },
    { direction: "bottom", offset: [0, 9] },
    { direction: "top", offset: [0, -9] },
    // Corners: the name sits beside the dot, moved down or up by 9 pixels.
    { direction: "right", offset: [9, 9] },
    { direction: "right", offset: [9, -9] },
    { direction: "left", offset: [-9, 9] },
    { direction: "left", offset: [-9, -9] }
  ];
  var LABEL_GAP = 2; // pixels of clear space a name keeps from its neighbours

  function boxOf(el) {
    if (!el) return null;
    var r = el.getBoundingClientRect();
    if (!r.width || !r.height) return null; // hidden, or not on the page
    var frame = canvas.getBoundingClientRect();
    return {
      left: r.left - frame.left,
      right: r.right - frame.left,
      top: r.top - frame.top,
      bottom: r.bottom - frame.top
    };
  }

  function overlaps(a, b) {
    return a.left < b.right + LABEL_GAP && b.left < a.right + LABEL_GAP &&
      a.top < b.bottom + LABEL_GAP && b.top < a.bottom + LABEL_GAP;
  }

  function overlapsAny(box, list) {
    for (var i = 0; i < list.length; i++) {
      if (overlaps(box, list[i])) return true;
    }
    return false;
  }

  /** Where Leaflet draws a w x h name on `side` of point p (see Tooltip._setPosition). */
  function sideBox(p, w, h, side) {
    var x = p.x + side.offset[0];
    var y = p.y + side.offset[1];
    var left = side.direction === "right" ? x : side.direction === "left" ? x - w : x - w / 2;
    var top = side.direction === "bottom" ? y : side.direction === "top" ? y - h : y - h / 2;
    return { left: left, right: left + w, top: top, bottom: top + h };
  }

  function pickSide(p, w, h, avoid, sides) {
    sides = sides || LABEL_SIDES;
    for (var i = 0; i < sides.length; i++) {
      var box = sideBox(p, w, h, sides[i]);
      var clear = true;
      for (var k = 0; k < avoid.length && clear; k++) clear = !overlapsAny(box, avoid[k]);
      if (clear) return { side: sides[i], box: box };
    }
    return null;
  }

  function layoutCityLabels() {
    if (!map.hasLayer(usCitiesLayer) || !root.classList.contains("is-zoomed")) return;

    var dots = [];
    var points = usCityMarkers.map(function (entry) {
      var p = map.latLngToContainerPoint(entry.marker.getLatLng());
      var r = entry.marker.getRadius() + 1;
      dots.push({ left: p.x - r, right: p.x + r, top: p.y - r, bottom: p.y + r });
      return p;
    });
    var names = [];
    if (statesLayer) {
      statesLayer.eachLayer(function (layer) {
        var tip = layer.getTooltip();
        var box = tip && tip.options.permanent && boxOf(tip.getElement());
        if (box) names.push(box);
      });
    }
    var focusBox = focusLabel ? boxOf(focusLabel.getElement()) : null;
    if (focusBox) names.push(focusBox);

    usCityMarkers.forEach(function (entry, i) {
      var tip = entry.marker.getTooltip();
      var el = tip && tip.getElement();
      if (!el) return;
      var w = el.offsetWidth;
      var h = el.offsetHeight;
      var pick = null;
      // The highlighted city already shows its name; a second copy would clash.
      if (entry.key !== focusedKey && w && h) {
        pick = pickSide(points[i], w, h, [names, dots]) || pickSide(points[i], w, h, [names]);
      }
      if (pick) {
        names.push(pick.box);
        if (entry.side !== pick.side) {
          entry.side = pick.side;
          tip.options.direction = pick.side.direction;
          tip.options.offset = pick.side.offset;
          tip.update();
        }
      }
      el.classList.toggle("travel-place-label--hidden", !pick);
    });
  }

  /* --------------------------------------------------------- city highlight */

  /**
   * Clicking the city name on a photo moves the map to that city. Its dot
   * pulses and shows its name, whether or not the Cities button is on, and
   * stays until the next click on the map (see the "preclick" handler).
   */
  var FOCUS_ZOOM = 7;
  // Taiwan is far smaller than the US, so its cities need a closer zoom.
  var COUNTY_FOCUS_ZOOM = 9;
  var focusLayer = null;
  var focusLabel = null;
  var focusedKey = null;

  function clearFocus() {
    if (!focusLayer) return;
    map.removeLayer(focusLayer);
    focusLayer = null;
    focusLabel = null;
    focusedKey = null;
    layoutCityLabels();
  }

  function focusCity(city) {
    if (!city) return;
    if (focusLayer) map.removeLayer(focusLayer);
    if (currentView !== city.view) setView(city.view, true);

    var at = L.latLng(city.lat, city.lng);
    var ring = L.circleMarker(at, {
      pane: "travel-cities",
      interactive: false,
      radius: 16,
      color: PAL.city,
      weight: 2.5,
      opacity: 1,
      fill: false,
      className: "travel-city-pulse"
    });
    var layers = [ring];
    var dot = null;
    // A city abroad already shows its own pin and name; only the ring is added.
    if (!city.hasPin) {
      dot = L.circleMarker(at, L.extend(placeStyle({ home: false }), {
        pane: "travel-cities",
        interactive: false
      }));
      dot.bindTooltip(city.name, {
        permanent: true,
        className: "travel-place-label travel-place-label--focus",
        direction: "right",
        offset: [9, 0],
        interactive: false
      });
      layers.push(dot);
    }
    focusLayer = L.layerGroup(layers).addTo(map);
    focusLabel = dot ? dot.getTooltip() : null;
    focusedKey = city.key;

    // The map may have scrolled out of sight behind the photos.
    var r = canvas.getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight) {
      canvas.scrollIntoView({ block: "center", behavior: reduceMotion ? "auto" : "smooth" });
    }

    var zoom = Math.max(map.getZoom(), city.view === "usa" ? FOCUS_ZOOM : COUNTY_FOCUS_ZOOM);
    if (reduceMotion) map.setView(at, zoom, { animate: false });
    else map.flyTo(at, zoom, { duration: 1.1 });
    layoutCityLabels();
  }

  /** Button with a pin and the city name, for a photo taken in a city. */
  var PIN_ICON =
    '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
      '<path d="M12 2a7 7 0 0 0-7 7c0 5.25 7 13 7 13s7-7.75 7-13a7 7 0 0 0-7-7zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z"/>' +
    "</svg>";

  function cityTagHTML(card, photo, modifier) {
    var city = card.code && photo.city ? citiesByKey[card.code + "|" + photo.city] : null;
    if (!city) return "";
    return (
      '<button type="button" class="travel-photo-city travel-photo-city--' + modifier + '"' +
        ' data-travel-city="' + esc(city.key) + '"' +
        ' title="' + esc("Show " + city.name + " on the map") + '">' +
        PIN_ICON + "<span>" + esc(city.name) + "</span>" +
      "</button>"
    );
  }

  function cityFromEvent(e) {
    var btn = e.target.closest && e.target.closest("[data-travel-city]");
    return btn ? citiesByKey[btn.getAttribute("data-travel-city")] || null : null;
  }

  function syncZoomClass() {
    root.classList.toggle("is-zoomed", map.getZoom() >= PLACE_LABEL_ZOOM);
  }

  /**
   * Show a country's locator ring only while the country itself is too small to
   * pick out. Brazil never needs one; Taiwan needs one until you zoom right in.
   */
  var RING_MIN_PX = 26;

  /** How many pixels the bounds cover on screen, on their longer side. */
  function pixelSpan(bounds) {
    var nw = map.latLngToLayerPoint(bounds.getNorthWest());
    var se = map.latLngToLayerPoint(bounds.getSouthEast());
    return Math.max(Math.abs(se.x - nw.x), Math.abs(se.y - nw.y));
  }

  function syncCountryRings() {
    countryRings.forEach(function (entry) {
      var small = pixelSpan(entry.layer.getBounds()) < RING_MIN_PX;
      entry.ring.setStyle({ opacity: small ? 0.9 : 0 });
      if (entry.ring._path) {
        entry.ring._path.style.pointerEvents = small ? "all" : "none";
      }
    });
  }

  /**
   * One polygon covering the world, with every state outline punched out of it
   * as a hole. With the even-odd fill rule the country reads as a window onto
   * the imagery and everything else sits under a scrim.
   */
  function buildMask(geo) {
    var world = [
      [-200, -85], [-200, 85], [200, 85], [200, -85], [-200, -85]
    ];
    var rings = [world];
    geo.features.forEach(function (f) {
      var g = f.geometry;
      var polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
      polys.forEach(function (poly) {
        rings.push(poly[0]); // exterior ring only
      });
    });
    return L.geoJSON(
      { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: rings } },
      { style: maskStyle, pane: "travel-mask", interactive: false }
    );
  }

  function onEachState(feature, layer) {
    var code = feature.properties.abbr;
    var name = feature.properties.name;

    if (!isVisited(code)) {
      layer.bindTooltip(name, { direction: "top", sticky: true, className: "travel-tip" });
      return;
    }

    layer.bindTooltip(name, {
      permanent: true,
      direction: "center",
      className: "travel-label",
      interactive: false
    });

    layer.on("mouseover", function (e) {
      layer.setStyle({ fillOpacity: PAL.visitedHoverFill, weight: PAL.visitedWeight + 1.2 });
      if (layer.bringToFront) layer.bringToFront();
      if (canHover) openPlace(stateCard(code, name), e.containerPoint);
    });


    layer.on("mouseout", function () {
      layer.setStyle({ fillOpacity: PAL.visitedFill, weight: PAL.visitedWeight });
      if (canHover && !pinned) closePlace();
    });

    layer.on("click", function (e) {
      if (e.originalEvent) L.DomEvent.stopPropagation(e.originalEvent);
      pinned = true;
      openPlace(stateCard(code, name), e.containerPoint);
    });
  }

  function buildParks() {
    (CFG.parks || []).forEach(function (park) {
      var opts = parkStyle(park);
      opts.pane = "travel-pins";
      opts.bubblingMouseEvents = false;
      var marker = L.circleMarker([park.lat, park.lng], opts);
      marker.bindTooltip(park.name, { direction: "top", className: "travel-tip", offset: [0, -4] });
      marker.bindPopup(
        '<div class="travel-popup">' +
          '<div class="travel-popup__title">' + esc(park.name) + "</div>" +
          '<div class="travel-popup__meta">' + esc(park.gateway) + "</div>" +
          '<div class="travel-popup__badge' + (park.visited ? " is-visited" : "") + '">' +
            (park.visited ? "Visited" : "Not yet") +
          "</div>" +
        "</div>",
        { className: "travel-popup-wrap", closeButton: true }
      );
      parksLayer.addLayer(marker);
      parkMarkers.push({ marker: marker, park: park });
    });
  }

  /** Attach hover, tap and label behaviour shared by countries and cities. */
  function wireCard(layer, card, labelClass, labelOpts) {
    layer.bindTooltip(card.name, L.extend({
      permanent: true,
      className: labelClass,
      interactive: false
    }, labelOpts || {}));

    layer.on("mouseover", function (e) {
      if (canHover) openPlace(card, e.containerPoint);
    });
    layer.on("mouseout", function () {
      if (canHover && !pinned) closePlace();
    });
    layer.on("click", function (e) {
      if (e.originalEvent) L.DomEvent.stopPropagation(e.originalEvent);
      pinned = true;
      openPlace(card, e.containerPoint);
    });
  }

  /**
   * Taiwan is about three pixels across on a world map, so the outline alone is
   * not findable. Each visited country also gets a ring at its centre that
   * fades out once you zoom in far enough to see the real shape.
   */
  function addCountryRing(layer, card, center) {
    var ring = L.circleMarker(center || layer.getBounds().getCenter(), {
      radius: 11,
      color: PAL.accent,
      weight: 2,
      opacity: 0.9,
      fill: true,
      fillOpacity: 0,
      className: "travel-country-ring",
      pane: "travel-rings",
      bubblingMouseEvents: false
    });
    ring.on("mouseover", function (e) {
      if (canHover) openPlace(card, e.containerPoint);
    });
    ring.on("mouseout", function () {
      if (canHover && !pinned) closePlace();
    });
    ring.on("click", function (e) {
      if (e.originalEvent) L.DomEvent.stopPropagation(e.originalEvent);
      pinned = true;
      openPlace(card, e.containerPoint);
    });
    countryRings.push({ ring: ring, layer: layer });
    ring.addTo(map);
  }

  function buildCountries(geo) {
    return L.geoJSON(geo, {
      style: styleCountry,
      bubblingMouseEvents: false,
      filter: function (feature) {
        return Object.prototype.hasOwnProperty.call(countriesByName, feature.properties.name);
      },
      onEachFeature: function (feature, layer) {
        var c = countriesByName[feature.properties.name];
        if (!c) return;
        var card = { name: c.label || c.name, note: c.note, photos: c.photos };
        wireCard(layer, card, "travel-country-label", { direction: "center" });
        addCountryRing(layer, card);
      }
    });
  }

  /* ---------------------------------------------------- Taiwan's counties */

  /**
   * A country with `counties:` (Taiwan) is drawn county by county, and each
   * county works like a visited US state: hover for its photos, click to keep
   * them open. The outlines come from visited-countries.geojson, built by
   * bin/build_country_shapes.py, where each county carries its country, a
   * point for its name, and its area.
   */
  function countyCard(country, county) {
    var cities = (county.cities || []).map(function (c) { return c.name; });
    return {
      name: county.name,
      where: country.label,
      code: country.label + "/" + county.name, // lets a photo's city name find its city
      note: county.note,
      photos: county.photos,
      meta: cities.length ? [cities.join(", ")] : []
    };
  }

  /** The whole country, for its ring and name on the world map. */
  function countryCard(country) {
    return {
      name: country.label,
      note: country.note,
      photos: country.allPhotos,
      meta: [plural(country.counties.length, "county or city", "counties and cities")]
    };
  }

  function wireCounty(layer, card) {
    layer.on("mouseover", function (e) {
      layer.setStyle({
        fillOpacity: Math.max(PAL.visitedHoverFill, styleCounty().fillOpacity + 0.12),
        weight: PAL.countyWeight + 1
      });
      if (layer.bringToFront) layer.bringToFront();
      if (canHover) openPlace(card, e.containerPoint);
    });
    layer.on("mouseout", function () {
      layer.setStyle(styleCounty());
      if (canHover && !pinned) closePlace();
    });
    layer.on("click", function (e) {
      if (e.originalEvent) L.DomEvent.stopPropagation(e.originalEvent);
      pinned = true;
      openPlace(card, e.containerPoint);
    });
  }

  function nameTip(className, at, text) {
    return L.tooltip({ permanent: true, direction: "center", className: className, interactive: false })
      .setLatLng(at)
      .setContent(esc(text))
      .addTo(map);
  }

  function buildCounties(geo) {
    countyCountries.forEach(function (country) {
      var props = {};
      var layer = L.geoJSON(geo, {
        style: styleCounty,
        bubblingMouseEvents: false,
        filter: function (f) {
          return f.properties.country === country.label &&
            Object.prototype.hasOwnProperty.call(country.countyByName, f.properties.name);
        },
        onEachFeature: function (f, l) {
          props[f.properties.name] = f.properties;
          wireCounty(l, countyCard(country, country.countyByName[f.properties.name]));
        }
      }).addTo(map);

      // The middle of the country, weighted by area: the middle of the main
      // island, not of the sea between it and the small outlying islands.
      var area = 0;
      var lat = 0;
      var lng = 0;
      country.countyTips = [];
      country.counties.forEach(function (county) {
        var p = props[county.name];
        if (!p) {
          console.warn(
            '[travel-map] "' + county.name + '" is not in visited-countries.geojson. ' +
            "Run: python3 bin/build_country_shapes.py"
          );
          return;
        }
        area += p.area;
        lat += p.label[1] * p.area;
        lng += p.label[0] * p.area;
        // In the order of travel.yml, which layoutCountyLabels() follows.
        country.countyTips.push(nameTip("travel-county-label", [p.label[1], p.label[0]], county.name));
      });
      if (!area) {
        map.removeLayer(layer);
        return;
      }

      var center = L.latLng(lat / area, lng / area);
      country.layer = layer;
      country.nameTip = nameTip("travel-country-label", center, country.label);
      addCountryRing(layer, countryCard(country), center);
      VIEWS[country.view] = layer.getBounds().pad(0.04);
    });
  }

  /**
   * While a country drawn by county is small on screen, it shows one name
   * ("Taiwan"). Once it covers COUNTY_NAMES_PX, the county names show instead.
   * Names go in the order of travel.yml. Each sits on its county's name point,
   * or a little above or below it when that spot would cover an earlier name
   * or a city's dot or name. With no free spot, it stays hidden until you zoom
   * in. Panning moves everything together, so this runs only after a zoom.
   */
  var COUNTY_NAMES_PX = 160;
  var COUNTY_SIDES = [
    { direction: "center", offset: [0, 0] },
    { direction: "center", offset: [0, -11] },
    { direction: "center", offset: [0, 11] }
  ];

  function layoutCountyLabels() {
    if (!countyCountries.length) return;

    // City pins abroad, and their names while they show, count as taken space.
    var taken = [];
    placeMarkers.forEach(function (entry) {
      if (!placesLayer.hasLayer(entry.marker)) return;
      var p = map.latLngToContainerPoint(entry.marker.getLatLng());
      var r = entry.marker.getRadius() + 1;
      taken.push({ left: p.x - r, right: p.x + r, top: p.y - r, bottom: p.y + r });
      var tip = entry.marker.getTooltip();
      var box = tip && boxOf(tip.getElement());
      if (box) taken.push(box);
    });

    countyCountries.forEach(function (country) {
      if (!country.layer) return;
      var detailed = pixelSpan(country.layer.getBounds()) >= COUNTY_NAMES_PX;
      var nameEl = country.nameTip.getElement();
      if (nameEl) nameEl.classList.toggle("travel-country-label--hidden", detailed);
      country.countyTips.forEach(function (tip) {
        var el = tip.getElement();
        if (!el) return;
        var pick = null;
        if (detailed && el.offsetWidth) {
          var p = map.latLngToContainerPoint(tip.getLatLng());
          pick = pickSide(p, el.offsetWidth, el.offsetHeight, [taken], COUNTY_SIDES);
        }
        if (pick) {
          taken.push(pick.box);
          if (tip.options.offset !== pick.side.offset) {
            tip.options.offset = pick.side.offset;
            tip.update();
          }
        }
        el.classList.toggle("travel-county-label--hidden", !pick);
      });
    });
  }

  function buildPlaces() {
    (CFG.places || []).forEach(function (place) {
      var opts = placeStyle(place);
      opts.pane = "travel-pins";
      opts.bubblingMouseEvents = false;
      var marker = L.circleMarker([place.lat, place.lng], opts);
      var where = place.region
        ? place.region + ", " + place.country
        : (place.name === place.country ? "" : place.country);
      wireCard(
        marker,
        {
          name: place.name,
          where: where,
          note: place.note,
          photos: place.photos,
          home: place.home
        },
        "travel-place-label" + (place.home ? " travel-place-label--home" : ""),
        { direction: "right", offset: [9, 0] }
      );
      placesLayer.addLayer(marker);
      placeMarkers.push({ marker: marker, place: place });
    });
  }

  /**
   * Cities inside visited US states (`cities:` under a state in travel.yml),
   * shown with the Cities button. They look like the city pins abroad but take
   * no mouse events: photos are kept per state, so a hover or tap passes
   * through to the state underneath and opens the state's photos. That also
   * avoids the flicker of the photos closing and reopening as the cursor
   * crosses from the state onto a pin. layoutCityLabels() places the names.
   */
  function buildUsCities() {
    (CFG.states || []).forEach(function (state) {
      (state.cities || []).forEach(function (city) {
        var place = { name: city.name, home: false };
        var opts = placeStyle(place);
        opts.pane = "travel-cities";
        opts.interactive = false;
        var marker = L.circleMarker([city.lat, city.lng], opts);
        marker.bindTooltip(city.name, {
          permanent: true,
          className: "travel-place-label",
          direction: LABEL_SIDES[0].direction,
          offset: LABEL_SIDES[0].offset,
          interactive: false
        });
        usCitiesLayer.addLayer(marker);
        placeMarkers.push({ marker: marker, place: place });
        usCityMarkers.push({ marker: marker, key: state.code + "|" + city.name, side: LABEL_SIDES[0] });
      });
    });
  }

  /* ---------------------------------------------------------- photo spread */

  /**
   * Hovering a place throws its photos out across the whole viewport, and
   * leaving it pulls them back into the place they came from.
   *
   * The overlay lives on <body> rather than inside the map, because the map
   * shell clips its own overflow, and it keeps `pointer-events: none` so that
   * covering the screen never steals the hover that is keeping it open. That
   * would otherwise flicker: overlay appears, cursor is no longer on the state,
   * mouseout fires, overlay closes, cursor is on the state again.
   */

  // How many photos the hover/pinned preview shows (map.hover_photo_limit in
  // _data/travel.yml). The rest are in the "See all N photos" gallery.
  var SPREAD_MAX = Math.max(1, parseInt(CFG.view.photoLimit, 10) || 9);
  var SPREAD_STAGGER = 38;

  var spreadEl = null;
  var spreadTimer = null;
  var spreadToken = 0;
  // The place on show, so a click that pins it can swap in the pinned title
  // without throwing the photos out a second time.
  var spreadKey = null;
  var spreadCard = null;

  function ensureSpread() {
    if (!spreadEl) {
      spreadEl = document.createElement("div");
      spreadEl.className = "travel-spread";
      spreadEl.setAttribute("aria-hidden", "true");
      // Only reachable while pinned, since the overlay is otherwise
      // pointer-events: none. A click anywhere closes it, the Close button
      // included; the gallery button also opens the gallery for that place.
      // A city name on a photo moves the map to that city.
      spreadEl.addEventListener("click", function (e) {
        if (!pinned) return;
        var wantsGallery = !!(e.target.closest && e.target.closest("[data-travel-gallery]"));
        var city = cityFromEvent(e);
        var card = spreadCard;
        unpin();
        if (city) focusCity(city);
        else if (wantsGallery && card) openGallery(card);
      });
      document.body.appendChild(spreadEl);
    }
    return spreadEl;
  }

  /** Small deterministic PRNG so a place scatters the same way every time. */
  function seeded(str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return function () {
      h += 0x6d2b79f5;
      var t = h;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /**
   * Scatter the photos at random across the viewport without letting any two
   * touch, and without letting any of them reach the name block at the foot.
   *
   * A grid, however jittered, still reads as a grid. This throws darts instead:
   * for each photo it samples a number of random positions, discards the ones
   * that collide with something already placed, and takes the most isolated of
   * what is left. That keeps the arrangement irregular while the collision test
   * does the work of keeping them apart.
   *
   * Size comes from a binary search. The largest scale at which every photo can
   * still find a free spot wins, so the photos are as big as the room allows
   * rather than as big as some fixed fraction of the screen.
   *
   * `ratios` are height / width, one per photo, measured from the real files.
   */
  var SPREAD_PAD = 10; // clear air against the edge of the screen
  var SPREAD_TITLE_GAP = 16; // clear air between the lowest photo and the name
  var SPREAD_GUTTER = 10; // minimum air between two neighbouring photos
  var SPREAD_ROT = 14; // total rotation swing in degrees
  var SPREAD_TRIES = 160; // candidate positions considered per photo
  var SPREAD_FIT_STEPS = 18; // binary search steps when sizing

  /** Half-width and half-height of a w x h rectangle turned by `rot` degrees. */
  function rotatedHalfExtents(w, h, rot) {
    var rad = Math.abs(rot) * Math.PI / 180;
    var c = Math.cos(rad);
    var sn = Math.sin(rad);
    return { hw: (w * c + h * sn) / 2, hh: (w * sn + h * c) / 2 };
  }

  /** One packing attempt at a given size. Returns null if anything cannot fit. */
  function attemptScatter(ratios, scale, seedKey, vw, usableH) {
    var rnd = seeded(seedKey); // re-seeded per attempt, so a place always scatters the same way
    var placed = [];

    for (var i = 0; i < ratios.length; i++) {
      var r = ratios[i] > 0 ? ratios[i] : 1;
      // Equal-area sizing, so a landscape and a portrait shot read as the same
      // weight rather than the wide one dominating.
      var vary = 0.88 + rnd() * 0.24;
      var w = (scale * vary) / Math.sqrt(r);
      var h = w * r;
      var rot = (rnd() - 0.5) * SPREAD_ROT;
      var ext = rotatedHalfExtents(w, h, rot);

      var minX = ext.hw + SPREAD_PAD;
      var maxX = vw - ext.hw - SPREAD_PAD;
      var minY = ext.hh + SPREAD_PAD;
      var maxY = usableH - ext.hh - SPREAD_PAD;
      if (maxX <= minX || maxY <= minY) return null;

      var best = null;
      var bestClearance = Infinity;

      for (var t = 0; t < SPREAD_TRIES; t++) {
        var x = minX + rnd() * (maxX - minX);
        var y = minY + rnd() * (maxY - minY);
        var clear = Infinity;
        var ok = true;

        for (var j = 0; j < placed.length; j++) {
          var q = placed[j];
          var gapX = Math.abs(x - q.x) - (ext.hw + q.hw) - SPREAD_GUTTER;
          var gapY = Math.abs(y - q.y) - (ext.hh + q.hh) - SPREAD_GUTTER;
          // Boxes only clear each other if they are apart on at least one axis.
          var gap = Math.max(gapX, gapY);
          if (gap < 0) { ok = false; break; }
          if (gap < clear) clear = gap;
        }

        // Take the *snuggest* legal spot rather than the roomiest. Preferring
        // roomy positions pushes everything to the edges and leaves a hole in
        // the middle, which caps how large the photos can be; preferring snug
        // ones packs the screen, so the size search lands higher.
        // `best === null` matters for the first photo, whose clearance is
        // Infinity because there is nothing placed yet to measure against.
        if (ok && (best === null || clear < bestClearance)) {
          bestClearance = clear;
          best = { x: x, y: y };
        }
      }

      if (!best) return null;
      placed.push({
        x: best.x, y: best.y, hw: ext.hw, hh: ext.hh,
        w: w, h: h, rot: rot
      });
    }
    return placed;
  }

  function spreadLayout(ratios, seedKey, reservedBottom) {
    var n = ratios.length;
    if (!n) return [];

    var vw = window.innerWidth;
    var usableH = Math.max(200, window.innerHeight - reservedBottom);

    // Start from the size every photo would be if they tiled the area perfectly.
    var hi = Math.sqrt((vw * usableH) / n) * 1.3;
    var lo = 20;
    var best = null;

    for (var k = 0; k < SPREAD_FIT_STEPS; k++) {
      var mid = (lo + hi) / 2;
      var got = attemptScatter(ratios, mid, seedKey, vw, usableH);
      if (got) { best = got; lo = mid; } else { hi = mid; }
    }

    // Nothing fit even at the smallest step: shrink until something does, so a
    // crowded place still renders rather than rendering nothing at all.
    var floor = lo;
    while (!best && floor > 12) {
      floor *= 0.75;
      best = attemptScatter(ratios, floor, seedKey, vw, usableH);
    }

    return (best || []).map(function (t) {
      return { x: t.x, y: t.y, rot: t.rot, size: t.w, height: t.h };
    });
  }

  /**
   * Read the real shape of each thumbnail. These are 480px WebP files, and the
   * browser has them cached after the first hover, so this resolves within a
   * frame on every hover after that.
   */
  function loadRatios(photos) {
    return Promise.all(photos.map(function (photo) {
      return new Promise(function (resolve) {
        var img = new Image();
        img.onload = function () {
          resolve(img.naturalWidth ? img.naturalHeight / img.naturalWidth : 1);
        };
        img.onerror = function () { resolve(1); };
        img.src = photo.thumb;
      });
    }));
  }

  var NO_PHOTOS_YET = "Recorded by my eyes, need a decoder to show!";

  /**
   * How much of the bottom of the screen the name block occupies, from its own
   * height plus whatever `bottom` the stylesheet gives it. offsetHeight is used
   * rather than a bounding rect because the block is mid-transform at this
   * point and a rect would include the offset it is about to animate away.
   */
  function measureTitleBand(el) {
    var title = el.querySelector(".travel-spread__title");
    if (!title) return SPREAD_TITLE_GAP;
    var bottom = parseFloat(window.getComputedStyle(title).bottom);
    if (!isFinite(bottom)) bottom = 0;
    return bottom + title.offsetHeight + SPREAD_TITLE_GAP;
  }

  /**
   * The name block at the foot of the spread. While it only follows the hover
   * it carries a hint, because the overlay cannot take clicks then. Once pinned
   * it carries real buttons instead. Both rows get the same min-height in the
   * stylesheet, so pinning never makes the block taller than the space the
   * photo layout already left for it.
   */
  function spreadTitleHTML(card) {
    var all = card.photos || [];
    var extra = all.length - Math.min(all.length, SPREAD_MAX);

    var detail = (card.meta || []).slice();
    if (card.note) detail.unshift(card.note);

    var actions = "";
    if (pinned) {
      if (all.length) {
        actions +=
          '<button type="button" class="travel-spread__btn travel-spread__btn--primary" data-travel-gallery>' +
            esc(all.length === 1 ? "See the photo" : "See all " + all.length + " photos") +
          "</button>";
      }
      actions +=
        '<button type="button" class="travel-spread__btn" data-travel-close>' +
          '<span aria-hidden="true">\u00d7</span> Close' +
        "</button>";
    } else if (canHover) {
      actions =
        '<span class="travel-spread__hint">' +
          (all.length ? "Click to keep this open and see all photos" : "Click to keep this open") +
        "</span>";
    }

    return (
      '<div class="travel-spread__title">' +
        '<span class="travel-spread__name">' + esc(card.name) + "</span>" +
        (card.where ? '<span class="travel-spread__where">' + esc(card.where) + "</span>" : "") +
        (detail.length
          ? '<span class="travel-spread__detail">' + esc(detail.join("  \u00b7  ")) + "</span>"
          : "") +
        (extra > 0 && !pinned ? '<span class="travel-spread__more">+' + extra + " more</span>" : "") +
        (actions ? '<div class="travel-spread__actions">' + actions + "</div>" : "") +
      "</div>"
    );
  }

  function showSpread(card, origin) {
    var photos = (card.photos || []).slice(0, SPREAD_MAX);
    var el = ensureSpread();
    window.clearTimeout(spreadTimer);

    // Same place, still on show: only the pinned state changed. Swap the name
    // block and leave the photos where they landed.
    var key = (card.where || "") + "|" + card.name;
    var shownTitle = spreadKey === key && el.querySelector(".travel-spread__title");
    spreadCard = card;
    if (shownTitle) {
      shownTitle.outerHTML = spreadTitleHTML(card);
      el.classList.toggle("is-pinned", pinned);
      return true;
    }
    spreadKey = key;

    var html = '<div class="travel-spread__scrim"></div>' + spreadTitleHTML(card);

    if (!photos.length) {
      html += '<p class="travel-spread__empty">' + esc(NO_PHOTOS_YET) + "</p>";
    }

    // The name block goes in on its own first so its real height can be read
    // back. Reserving a guessed number of pixels used to leave the bottom row
    // of photos sitting on top of the text.
    el.innerHTML = html;
    el.classList.toggle("is-empty", photos.length === 0);
    el.classList.toggle("is-pinned", pinned);
    el.setAttribute("aria-hidden", "false");

    if (!photos.length) {
      void el.offsetWidth;
      el.classList.add("is-open");
      return true;
    }

    // Each call gets a token, so a hover that ends while the thumbnails are
    // still being measured does not open the spread after the fact.
    var token = ++spreadToken;

    loadRatios(photos).then(function (ratios) {
      if (token !== spreadToken) return;

      var pos = spreadLayout(ratios, card.name, measureTitleBand(el));
      var tiles = "";

      photos.forEach(function (photo, i) {
        var p = pos[i];
        tiles +=
          '<figure class="travel-spread__tile' + (photo.symbol ? " travel-spread__tile--symbol" : "") + '" style="' +
            "width:" + Math.round(p.size) + "px;" +
            "--tx:" + Math.round(p.x) + "px;" +
            "--ty:" + Math.round(p.y) + "px;" +
            "--rot:" + p.rot.toFixed(1) + "deg;" +
            "--ox:" + Math.round(origin.x) + "px;" +
            "--oy:" + Math.round(origin.y) + "px;" +
            "transition-delay:" + (i * SPREAD_STAGGER) + "ms" +
          '">' +
            '<img src="' + esc(photo.thumb) + '" data-fallback="' + esc(photo.src) +
              '" alt="' + esc(photoAlt(photo, card)) + '" decoding="async" />' +
            cityTagHTML(card, photo, "tile") +
            // A symbol photo names its symbol here; its caption, if it has
            // one, is in the gallery.
            (photo.symbol
              ? '<figcaption class="travel-spread__caption travel-spread__caption--symbol">' + symbolHTML(photo) + "</figcaption>"
              : photo.caption
                ? '<figcaption class="travel-spread__caption"><span>' + esc(photo.caption) + "</span></figcaption>"
                : "") +
          "</figure>";
      });

      el.insertAdjacentHTML("beforeend", tiles);
      Array.prototype.forEach.call(el.querySelectorAll("img[data-fallback]"), function (img) {
        img.addEventListener("error", function onError() {
          img.removeEventListener("error", onError);
          img.src = img.getAttribute("data-fallback");
        });
      });

      void el.offsetWidth; // commit the closed state before flipping it open
      el.classList.add("is-open");
    });

    return true;
  }

  function hideSpread() {
    spreadToken++; // cancel any open that is still measuring thumbnails
    spreadKey = null;
    if (!spreadEl || !spreadEl.classList.contains("is-open")) {
      if (spreadEl) {
        spreadEl.classList.remove("is-pinned", "is-empty");
        spreadEl.setAttribute("aria-hidden", "true");
      }
      return;
    }

    // Condense back last-out-first, so the scatter collapses rather than
    // collapsing in the same order it opened.
    var tiles = spreadEl.querySelectorAll(".travel-spread__tile");
    var n = tiles.length;
    Array.prototype.forEach.call(tiles, function (tile, i) {
      tile.style.transitionDelay = (n - 1 - i) * 20 + "ms";
    });

    spreadEl.classList.remove("is-open", "is-pinned", "is-empty");
    spreadEl.setAttribute("aria-hidden", "true");
    window.clearTimeout(spreadTimer);
    spreadTimer = window.setTimeout(function () {
      if (spreadEl && !spreadEl.classList.contains("is-open")) spreadEl.innerHTML = "";
    }, 900);
  }

  /** Map container point -> viewport point, for the spread's origin. */
  function toViewport(containerPoint) {
    var rect = canvas.getBoundingClientRect();
    return { x: rect.left + containerPoint.x, y: rect.top + containerPoint.y };
  }

  /** Every place opens the spread, photos or not. */
  function openPlace(card, containerPoint) {
    if (pinned) track("pin", card.name);
    showSpread(card, toViewport(containerPoint));
  }

  // Count a map action in GoatCounter as an event such as "map-pin: Texas".
  // window.goatcounter exists only when the deployed site loads GoatCounter
  // (_includes/scripts/analytics.html), so this does nothing locally.
  function track(action, name) {
    var gc = window.goatcounter;
    if (!gc || typeof gc.count !== "function") return;
    var label = "map-" + action + (name ? ": " + name : "");
    gc.count({ path: label, title: label, event: true });
  }

  function closePlace() {
    hideSpread();
  }

  window.addEventListener("resize", hideSpread);

  /* ------------------------------------------------------------- hover card */

  var pinned = false;

  /** Build the descriptor the card renders from, for a US state. */
  function stateCard(code, name) {
    var info = statesByCode[code] || { photos: [], note: "" };
    var parks = parksByState[code] || [];
    var parksDone = parks.filter(function (p) { return p.visited; }).length;
    var meta = [];
    var cities = (info.cities || []).map(function (c) { return c.name; });
    if (cities.length) meta.push(cities.join(", "));
    if (parks.length) {
      meta.push(parksDone + "/" + plural(parks.length, "park", "parks"));
    }
    return {
      name: name,
      where: usName,
      code: code, // lets a photo's city name find its city
      note: info.note,
      photos: info.photos,
      meta: meta
    };
  }

  function unpin() {
    pinned = false;
    hideSpread();
  }

  map.on("click", function () {
    if (pinned) unpin();
  });
  // "preclick" reaches the map even from a state, whose own clicks stop at the
  // state. Leaflet skips it after a drag, so dragging keeps the highlight.
  map.on("preclick", clearFocus);

  /* --------------------------------------------------------------- gallery */

  /**
   * Every photo of one place in a scrolling sheet, each with its caption
   * underneath. Opened from the "See all photos" button on a pinned spread.
   * Captions come from `photo_captions` in _data/travel.yml; a photo without
   * one simply has no line under it.
   *
   * Images use the 480/800/1400 WebP files jekyll-imagemagick writes next to
   * each photo. A build without ImageMagick has none of them, so a failed
   * load falls back to the original file.
   */
  var galleryEl = null;
  var galleryTimer = null;

  function galleryIsOpen() {
    return !!(galleryEl && galleryEl.classList.contains("is-open"));
  }

  function variant(photo, width) {
    return photo.thumb.replace(/-480\.webp$/, "-" + width + ".webp");
  }

  function ensureGallery() {
    if (!galleryEl) {
      galleryEl = document.createElement("div");
      galleryEl.className = "travel-gallery";
      galleryEl.setAttribute("role", "dialog");
      galleryEl.setAttribute("aria-modal", "true");
      galleryEl.setAttribute("aria-labelledby", "travel-gallery-title");
      galleryEl.setAttribute("aria-hidden", "true");
      // The empty margin around the sheet and the close button both close it;
      // a click on a photo or a caption does not. A city name under a photo
      // closes it and moves the map to that city.
      galleryEl.addEventListener("click", function (e) {
        var city = cityFromEvent(e);
        if (city) {
          closeGallery();
          focusCity(city);
          return;
        }
        var onClose = e.target.closest && e.target.closest("[data-travel-close]");
        if (e.target === galleryEl || onClose) closeGallery();
      });
      document.body.appendChild(galleryEl);
    }
    return galleryEl;
  }

  function openGallery(card) {
    var photos = card.photos || [];
    if (!photos.length) return;
    track("gallery", card.name);
    var el = ensureGallery();
    window.clearTimeout(galleryTimer);

    var detail = (card.meta || []).slice();
    if (card.note) detail.unshift(card.note);

    var items = photos.map(function (photo) {
      var srcset =
        variant(photo, 480) + " 480w, " +
        variant(photo, 800) + " 800w, " +
        variant(photo, 1400) + " 1400w";
      return (
        '<figure class="travel-gallery__item">' +
          '<img src="' + esc(variant(photo, 800)) + '" srcset="' + esc(srcset) + '"' +
            ' sizes="(max-width: 640px) 92vw, (max-width: 1000px) 46vw, 340px"' +
            ' data-fallback="' + esc(photo.src) + '"' +
            ' alt="' + esc(photoAlt(photo, card)) + '" loading="lazy" decoding="async" />' +
          (photo.symbol ? '<p class="travel-gallery__symbol">' + symbolHTML(photo) + "</p>" : "") +
          cityTagHTML(card, photo, "gallery") +
          (photo.caption
            ? '<figcaption class="travel-gallery__caption">' + esc(photo.caption) + "</figcaption>"
            : "") +
        "</figure>"
      );
    }).join("");

    el.innerHTML =
      '<button type="button" class="travel-gallery__close" data-travel-close aria-label="Close gallery">' +
        '<span aria-hidden="true">×</span>' +
      "</button>" +
      '<div class="travel-gallery__sheet">' +
        '<header class="travel-gallery__head">' +
          (card.where ? '<p class="travel-gallery__where">' + esc(card.where) + "</p>" : "") +
          '<h2 class="travel-gallery__name" id="travel-gallery-title">' + esc(card.name) + "</h2>" +
          (detail.length
            ? '<p class="travel-gallery__detail">' + esc(detail.join("  ·  ")) + "</p>"
            : "") +
          '<p class="travel-gallery__count">' +
            esc(plural(photos.length, "photograph", "photographs")) +
          "</p>" +
        "</header>" +
        '<div class="travel-gallery__grid">' + items + "</div>" +
      "</div>";

    Array.prototype.forEach.call(el.querySelectorAll("img[data-fallback]"), function (img) {
      img.addEventListener("error", function onError() {
        img.removeEventListener("error", onError);
        img.removeAttribute("srcset");
        img.src = img.getAttribute("data-fallback");
      });
    });

    el.scrollTop = 0;
    el.setAttribute("aria-hidden", "false");
    document.documentElement.classList.add("travel-gallery-open");
    void el.offsetWidth; // commit the closed state so the fade-in runs
    el.classList.add("is-open");
    el.querySelector(".travel-gallery__close").focus({ preventScroll: true });
  }

  function closeGallery() {
    if (!galleryIsOpen()) return;
    galleryEl.classList.remove("is-open");
    galleryEl.setAttribute("aria-hidden", "true");
    document.documentElement.classList.remove("travel-gallery-open");
    window.clearTimeout(galleryTimer);
    galleryTimer = window.setTimeout(function () {
      if (!galleryIsOpen()) galleryEl.innerHTML = "";
    }, 400);
  }

  document.addEventListener("keydown", function (e) {
    if (galleryIsOpen()) {
      if (e.key === "Escape") {
        closeGallery();
      } else if (e.key === "Tab") {
        // Keep focus on the dialog's buttons (Close and the city names) rather
        // than letting Tab wander into the page underneath.
        var stops = galleryEl.querySelectorAll("button");
        var at = Array.prototype.indexOf.call(stops, document.activeElement);
        var last = stops.length - 1;
        if (e.shiftKey && at <= 0) {
          e.preventDefault();
          stops[last].focus();
        } else if (!e.shiftKey && (at === -1 || at === last)) {
          e.preventDefault();
          stops[0].focus();
        }
      }
      return;
    }
    if (e.key === "Escape" && pinned) unpin();
  });

  /* -------------------------------------------------------------- controls */

  var MapControls = L.Control.extend({
    options: { position: "topright" },
    onAdd: function () {
      var wrap = L.DomUtil.create("div", "travel-controls");

      var styles = L.DomUtil.create("div", "travel-controls__group", wrap);
      styles.setAttribute("role", "group");
      styles.setAttribute("aria-label", "Basemap style");
      BASEMAP_ORDER.forEach(function (key) {
        var btn = L.DomUtil.create("button", "travel-controls__btn", styles);
        btn.type = "button";
        btn.textContent = BASEMAPS[key].label;
        btn.setAttribute("data-basemap", key);
        L.DomEvent.on(btn, "click", function (e) {
          L.DomEvent.stop(e);
          currentBasemap = key;
          applyBasemap();
        });
      });

      var opts = L.DomUtil.create("div", "travel-controls__group travel-controls__group--sub", wrap);
      opts.setAttribute("role", "group");
      opts.setAttribute("aria-label", "Map detail");

      VIEW_ORDER.forEach(function (key) {
        var btn = L.DomUtil.create("button", "travel-controls__btn", opts);
        btn.type = "button";
        btn.textContent = VIEW_LABELS[key];
        btn.setAttribute("data-view-btn", key);
        L.DomEvent.on(btn, "click", function (e) {
          L.DomEvent.stop(e);
          setView(key);
          track("view", VIEW_LABELS[key]);
        });
      });

      var parksBtn = L.DomUtil.create("button", "travel-controls__btn", opts);
      parksBtn.type = "button";
      parksBtn.textContent = "Parks";
      parksBtn.setAttribute("data-toggle-layer", "parks");
      parksBtn.setAttribute("title", "Show or hide the national park pins");
      L.DomEvent.on(parksBtn, "click", function (e) {
        L.DomEvent.stop(e);
        showParks = !showParks;
        if (showParks && currentView === "usa") parksLayer.addTo(map);
        else map.removeLayer(parksLayer);
        syncControls();
      });

      var citiesBtn = L.DomUtil.create("button", "travel-controls__btn", opts);
      citiesBtn.type = "button";
      citiesBtn.textContent = "Cities";
      citiesBtn.setAttribute("data-toggle-layer", "cities");
      citiesBtn.setAttribute("title", "Show or hide the cities I visited in the US");
      L.DomEvent.on(citiesBtn, "click", function (e) {
        L.DomEvent.stop(e);
        showCities = !showCities;
        syncCities();
        syncControls();
      });

      var labelsBtn = L.DomUtil.create("button", "travel-controls__btn", opts);
      labelsBtn.type = "button";
      labelsBtn.textContent = "Labels";
      labelsBtn.setAttribute("data-toggle-layer", "labels");
      labelsBtn.setAttribute("title", "Show or hide place names from the tile provider");
      L.DomEvent.on(labelsBtn, "click", function (e) {
        L.DomEvent.stop(e);
        showLabels = !showLabels;
        applyBasemap();
      });


      L.DomEvent.disableClickPropagation(wrap);
      L.DomEvent.disableScrollPropagation(wrap);
      return wrap;
    }
  });

  map.addControl(new MapControls());
  syncControls();

  /* ------------------------------------------------------------ boundaries */

  function getJSON(url) {
    return fetch(url).then(function (res) {
      if (!res.ok) throw new Error("HTTP " + res.status + " for " + url);
      return res.json();
    });
  }

  Promise.all([
    getJSON(CFG.geojson),
    // A missing or empty country file should not take the whole map down.
    (CFG.countries || []).length
      ? getJSON(CFG.countriesGeojson).catch(function (err) {
          console.warn("[travel-map] country outlines unavailable:", err.message);
          return null;
        })
      : Promise.resolve(null)
  ])
    .then(function (results) {
      var geo = results[0];
      var world = results[1];

      maskLayer = buildMask(geo);
      statesLayer = L.geoJSON(geo, {
        style: styleState,
        onEachFeature: onEachState,
        bubblingMouseEvents: false
      }).addTo(map);

      if (world) {
        countriesLayer = buildCountries(world).addTo(map);
        var drawn = {};
        countriesLayer.eachLayer(function (l) {
          drawn[l.feature.properties.name] = true;
        });
        Object.keys(countriesByName).forEach(function (name) {
          if (!drawn[name]) {
            console.warn(
              '[travel-map] "' + name + '" is not in visited-countries.geojson. ' +
              "Run: python3 bin/build_country_shapes.py"
            );
          }
        });
        buildCounties(world);
      }

      buildParks();
      buildPlaces();
      buildUsCities();
      placesLayer.addTo(map);

      function layoutLabels() {
        layoutCityLabels();
        layoutCountyLabels();
      }
      map.on("zoomend", function () {
        syncZoomClass();
        syncCountryRings();
        layoutLabels();
      });
      syncZoomClass();
      // Names change width once the web font arrives.
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(layoutLabels);

      setView(currentView);
      layoutCountyLabels();

      if (loadingEl) loadingEl.remove();
      root.classList.add("is-ready");
    })
    .catch(function (err) {
      console.error("[travel-map]", err);
      fail("Map outlines could not be loaded.");
    });
})();
