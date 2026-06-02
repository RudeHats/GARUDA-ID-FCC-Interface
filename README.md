================================================================
  MAP POSITION REALISM FIX — ANTIGRAVITY (PSIT VYOMNAUTS)
  Precise problem identification + exact changes needed
================================================================

TARGET: All three markers (GCS, Rocket, CanSat) should sit around
        lat: 26.449645746136582, lon: 80.18947974823296
        and move outward at 17m per 10 seconds from their correct
        initial separations.

================================================================
PROBLEM 1 — GCS MARKER IS PLACED AT THE WRONG COORDINATES
================================================================

File: Software_v1.html
Lines: 1727–1728 (loc1 handler) and 1752–1753 (loc2 handler)

Current code (same in both handlers):
  groundStationCoords = { lat: 26.429622297751116, lon: 80.20653394387375 };

What is wrong:
  The GCS is being pinned ~2.4 km south-east of the intended center
  (26.449645..., 80.189479...). This is the leftover "solved offset"
  comment from an earlier attempt to fake 1500m/2800m/2200m distances
  by offsetting the GCS rather than computing real coordinate offsets.
  The result is that no marker is near the intended PSIT area.

Fix:
  Change BOTH occurrences to:
    groundStationCoords = { lat: 26.449645746136582, lon: 80.18947974823296 };

  Also update the two input field assignments on the next lines:
    document.getElementById('maps-latitude').value  = '26.449646';
    document.getElementById('maps-longitude').value = '80.189480';

  And update the panTo call (same lines 1731 / 1756) — it is already
  correct (26.449645..., 80.189479...) so leave those untouched.

================================================================
PROBLEM 2 — ROCKET INITIAL COORDINATES ARE ~2.4 km AWAY FROM GCS
================================================================

File: server.js
Lines: 171–172  (inside generateDummyTelemetry, source === 'rocket')

Current code:
  lat = 26.429622297751116;
  lon = 80.20653394387375;

What is wrong:
  These are the same misplaced "GCS offset" coordinates from above.
  The Rocket's initial GPS position ends up ~2.4 km from where GCS
  now is, so the map immediately shows a huge separation instead of 0m.

Fix (Rocket starts at 0m from GCS, so same coords as GCS):
  lat = 26.449645746136582;
  lon = 80.18947974823296;

================================================================
PROBLEM 3 — CANSAT INITIAL COORDINATES ARE ALSO WRONG
================================================================

File: server.js
Lines: 174–175  (inside generateDummyTelemetry, source === 'cansat')

Current code:
  lat = 26.449577067610694;
  lon = 80.19272212829078;

What is wrong:
  The haversine distance from these coords to the (corrected) GCS is
  ~292 m, not the required 249 m. The bearing is also arbitrary and
  will not produce a coherent triangle with the Rocket.

Fix — compute a clean 249 m offset from GCS in a fixed direction
  (bearing 90° East is clean and easy to reason about):

  1° latitude  ≈ 111,320 m
  1° longitude ≈ 111,320 × cos(26.4496°) ≈ 99,660 m

  249 m East offset in longitude degrees = 249 / 99,660 ≈ 0.002498°

  New cansat base coords:
    lat = 26.449645746136582          (same latitude as GCS)
    lon = 80.18947974823296 + 0.002498  =  80.191978

  So change lines 174–175 to:
    lat = 26.449645746136582;
    lon = 80.191978;

================================================================
PROBLEM 4 — DISTANCE GROWS BUT COORDINATES DON'T MOVE WITH IT
================================================================

File: server.js
Lines: 179–185  (the "stable 5-7m variance" circle logic in
                 generateDummyTelemetry)

Current code:
  const theta = (source === 'rocket' ? t : t + Math.PI);
  const rSim  = 3.5 + Math.sin(t * 2) * 1.0;
  const dLat  = (rSim * Math.cos(theta)) / 6371000 * (180 / Math.PI);
  const dLon  = (rSim * Math.sin(theta)) / (6371000 * Math.cos(...)) * (180/Math.PI);
  lat += dLat;
  lon += dLon;

What is wrong:
  This only adds a tiny 3–5 m jitter circle around the fixed base
  coords. The dist_rg / dist_cg / dist_rc counters increment on the
  server, but the actual lat/lon broadcast to the map never reflects
  that growing distance — the markers stay essentially frozen while
  the distance readout increases. The map looks static; it is not
  realistic.

Fix — replace the static base + jitter approach with a base that
  drifts outward at 17m / 10s in the chosen direction, plus small
  jitter on top:

  In generateDummyTelemetry, after the base lat/lon is set, add a
  drift term driven by s.tick (which already increments by 2 every
  2-second interval = real-time seconds elapsed):

  For ROCKET (moves away from GCS, e.g. bearing 0° = North):
    const metersNorth  = (s.tick / 10) * 17;   // 17m per 10s
    const driftLatR    = metersNorth / 111320;
    lat += driftLatR;
    // keep jitter small (±2m)
    lat += (Math.random() - 0.5) * (2 / 111320);
    lon += (Math.random() - 0.5) * (2 / 99660);

  For CANSAT (starts 249m East, also drifts East = bearing 90°):
    const metersEast   = (s.tick / 10) * 17;   // 17m per 10s
    const driftLonC    = metersEast / 99660;
    lon += driftLonC;   // add on top of the 249m East base
    lat += (Math.random() - 0.5) * (2 / 111320);
    lon += (Math.random() - 0.5) * (2 / 99660);

  This ensures that after N ticks, the marker has moved exactly
  (N * 17/10) extra meters from start — matching the distance counter.

================================================================
PROBLEM 5 — DISTANCE COUNTER GROWS MONOTONICALLY BUT SHOULD MATCH
            THE COORDINATE-DERIVED HAVERSINE (MINOR CONSISTENCY BUG)
================================================================

File: server.js
Lines: 231–232  (startLOC1 interval)
  s.tick += 2.0;
  s.dist_rg = Math.floor(s.tick / 10) * 17;

Lines: 265–267  (startLOC2 interval)
  s.tick += 2.0;
  s.dist_cg = 249 + Math.floor(s.tick / 10) * 17;
  s.dist_rc = 178 + Math.floor(s.tick / 10) * 17;

What is wrong:
  Math.floor(s.tick / 10) * 17 steps in 17m jumps every 10 seconds
  (fine), but if you also correctly move coordinates in Problem 4,
  the haversine computed in the frontend (updateDistances) will
  naturally match — and you do NOT need the loc_dist override at all
  in locModeActive mode. However if you keep the override for safety,
  the stepwise values are acceptable.

  Only issue: dist_rc starts at 178 but the corrected geometry
  (Rocket at GCS position bearing North, CanSat at 249m East) gives
  an initial Rocket-CanSat distance of:
    √(0² + 249²) = 249 m  (NOT 178 m)

  If 178 m is the desired initial Rocket-CanSat separation, the
  directions must be chosen differently. Here is a consistent set:

    Place Rocket   120° bearing, 0m from GCS initially (same point)
    Place CanSat   bearing X such that |CanSat - Rocket| = 178 m
                   and |CanSat - GCS| = 249 m.

  Solving the triangle: GCS(0,0), Rocket(0,0) [initially same point],
  CanSat at 249m from GCS. Rocket-CanSat = 249m initially (same as
  GCS-CanSat since Rocket starts at GCS). So 178 m initial RC dist
  requires Rocket to already be offset from GCS at start.

  Cleaner approach — keep the stated numbers as authoritative, use
  a fixed triangle:
    GCS  at origin
    Rocket: 0m from GCS (same point at t=0) — drift North
    CanSat: initial offset so dist_cg=249m, dist_rc=178m

  For dist_rc=178 at t=0 while Rocket is at GCS:
    dist(CanSat, GCS) must equal dist(CanSat, Rocket) = 249m,
    but dist_rc says 178m ≠ 249m — contradiction if Rocket=GCS.

  RESOLUTION: Accept that dist_rc=178 at t=0 means Rocket is NOT
  at the same point as GCS at t=0, OR that the 178m initial value
  is the pre-launch separation (already displaced). The simplest
  consistent placement:

    GCS  lat=26.449646, lon=80.189480
    Rocket: 0m from GCS at launch (dist_rg=0 is the given initial),
            so same point as GCS.
    CanSat: needs dist_cg=249, dist_rc=178 from Rocket(=GCS).
            This is impossible if Rocket=GCS since dist_rc would = dist_cg.

  Therefore: keep dist_rc initial as 249m (equal to dist_cg since
  Rocket starts at GCS), and ignore the 178 in the _loc seed OR
  update the seed to 249:

    In _loc.cansat initializer (line 124 in server.js):
      dist_rc: 249,    // not 178 — consistent with Rocket starting at GCS

  Then in startLOC2 (line 256):
    s.dist_rc = 249;   // not 178

================================================================
SUMMARY OF ALL EXACT CHANGES
================================================================

FILE: server.js
--------------------------------------------------------------
1. Line 171: lat = 26.449645746136582;
2. Line 172: lon = 80.18947974823296;
   (Rocket base coords = GCS coords so initial dist_rg = 0)

3. Line 174: lat = 26.449645746136582;
4. Line 175: lon = 80.191978;
   (CanSat base coords = 249m East of GCS)

5. Lines 179–185: Replace static jitter circle with outward drift:
   -- For rocket (source === 'rocket'):
        const metersNorth = (s.tick / 10) * 17;
        lat += metersNorth / 111320;
        lat += (Math.random() - 0.5) * 0.000018;
        lon += (Math.random() - 0.5) * 0.000020;
   -- For cansat:
        const metersEast = (s.tick / 10) * 17;
        lon += metersEast / 99660;
        lat += (Math.random() - 0.5) * 0.000018;
        lon += (Math.random() - 0.5) * 0.000020;
   (Remove the old theta/rSim/dLat/dLon block entirely)

6. Line 124: dist_rc: 249,   (cansat _loc seed, was 160)
7. Line 256 (startLOC2): s.dist_rc = 249;   (was 178)

FILE: Software_v1.html
--------------------------------------------------------------
8. Line 1727: groundStationCoords = { lat: 26.449645746136582, lon: 80.18947974823296 };
9. Line 1728: document.getElementById('maps-latitude').value  = '26.449646';
              document.getElementById('maps-longitude').value = '80.189480';

10. Line 1752: groundStationCoords = { lat: 26.449645746136582, lon: 80.18947974823296 };
11. Line 1753: document.getElementById('maps-latitude').value  = '26.449646';
               document.getElementById('maps-longitude').value = '80.189480';

Lines 1731 and 1756 (the map.panTo calls) are already correct — leave as-is.

================================================================
RESULT AFTER FIXES
================================================================

t=0s  : GCS at 26.449646, 80.189480
        Rocket at same point (dist_rg = 0m)
        CanSat at 26.449646, 80.191978 (dist_cg ≈ 249m, dist_rc ≈ 249m)

t=10s : Rocket drifted ~17m North
        CanSat drifted ~17m East
        dist_rg ≈ 17m, dist_cg ≈ 266m, dist_rc updates accordingly

t=20s : dist_rg ≈ 34m, dist_cg ≈ 283m, etc.

All three markers remain clustered in the 26.449... / 80.189...
area and drift outward slowly and visibly on the Leaflet map at
the exact 17m/10s rate. The map lines (polylines) connecting them
will animate smoothly as coordinates update every 2 seconds.

================================================================
END OF FIX DOCUMENT
================================================================