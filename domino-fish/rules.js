// Domino fishing: all game rules, no drawing. Runs in the browser and in Node.
(function (root) {
  // ---- Things to tune -------------------------------------------------------
  const DEFAULT_RULES = {
    blanks: 'any',    // 'any' = a blank matches every number. An unconnected blank draws to any dot, a connected one to the slice it touches (two blanks: any dot)
                      // 'wild' = blanks match only blanks, drawing to any dot (v1 to v3) | 'none' = the same, but no line | 'removed' = 21 tiles, no blanks
    fit: 'all',       // 'all' = every number a domino touches must match, so spots can get blocked off | 'one' = one matching half is enough (v1 to v6)
    reach: 'free',    // 'free' = the line goes to the number on the half left unconnected; if both halves connect, one line each | 'matched' = to the numbers that matched (v1 to v6)
    lines: 'half',    // 'half' = one line per connected half (max 2) | 'edge' = one line per matching edge
    cut: 'lost',      // 'lost' = a line through a fish ruins it | 'count' = only the fish's centre matters
    reuse: 'yes',     // 'yes' = dots can be revisited | 'no' = each dot once, unless none are left in the slice
    score: 'top',     // which fish score in a region (negative fish always do): 'top' = only the most common type, ties go to the more valuable | 'ties' = every type tied for most common | 'all' = every type (v1, v2)
    other: 'yes',     // 'yes' = after your lines, another player lays a random domino from the stack and you draw the lines it earns too
                      // 'quiet' = the same, but no lines for that domino (v5 to v5.2) | 'no' = you play alone (v1 to v4)
    goal: '5',        // the game ends once this many groupings stand in the pond | '0' = play until the dominoes run out (v1 to v4)
    group: 'flat'     // same-type fish in one region: 'flat' = value x count | 'half' = value x 1.5^(count-1), rounded | 'square' = value x count^2 | 'double' = value x 2^(count-1) (v2)
  };
  const HAND = 4;
  // school is about how many of a type lead a school together. 0 = never its own school, nor alone: it only joins others.
  // Of the types with schools, LONERS is the share that swims alone and VISITORS the share that joins another type's school.
  // len and fat are the fish's size on the board (the board is 940 x 1350); a line inside that shape cuts it.
  const FISH = [
    { name: 'Minnow', value: 1, count: 40, school: 10, len: 36, fat: 6 },
    { name: 'Perch', value: 2, count: 20, school: 6, len: 46, fat: 9 },
    { name: 'Trout', value: 3, count: 13, school: 5, len: 56, fat: 11 },
    { name: 'Koi', value: 4, count: 7, school: 3, len: 68, fat: 14 },
    { name: 'Puffer', value: -2, count: 13, school: 0, len: 46, fat: 14 }   // costs points when caught
  ];
  const LONERS = .1, VISITORS = .2;
  // How far fish drift from the middle of their school. Higher is looser, with less empty water between schools.
  const SPREAD = .7;
  // The gap fish in a school like to keep from each other, in board units. 5 is packed, 26 loses the schools.
  const ROOM = 14;
  // An upright oval with twice the water of the 860 x 610 one in v1 to v3.1, with room for twice the fish.
  const POND = { w: 940, h: 1350, cx: 470, cy: 675, rx: 440, ry: 600 };
  // Rows of dots in a slice, the same in all six: [distance from centre, dots in the row]. 10 dots per slice, evenly spread.
  const SLICE_ROWS = [[.9, 4], [.65, 3], [.41, 2], [.18, 1]];
  // ---------------------------------------------------------------------------

  const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  const polar = (r, deg) => ({ x: POND.cx + POND.rx * r * Math.cos(deg * Math.PI / 180), y: POND.cy + POND.ry * r * Math.sin(deg * Math.PI / 180) });
  const sliceAngle = n => -90 + 60 * (n - 1);
  const DOTS = [];
  for (let n = 1; n <= 6; n++) for (const [r, k] of SLICE_ROWS) for (let i = 0; i < k; i++)
    DOTS.push({ id: DOTS.length, n, ...polar(r, sliceAngle(n) - 30 + 60 * (i + .5) / k) });

  function rng(seed) {
    let s = seed >>> 0;
    return () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  }
  function shuffle(list, rand) {
    for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
    return list;
  }

  // Who swims together. Each school has a main type, joined by visitors of other types and by puffers.
  // Returns the schools, each a list of types in the order they are placed, and the types of the fish that swim alone.
  function makeSchools(rand) {
    const schools = [], visitors = [], loners = [];
    FISH.forEach(({ count, school }, type) => {
      if (!school) return;
      const alone = Math.round(count * LONERS), away = Math.round(count * VISITORS), home = count - alone - away;
      for (let i = 0; i < alone; i++) loners.push(type);
      for (let i = 0; i < away; i++) visitors.push(type);
      // Uneven sizes, but never fewer than two of the main type.
      const own = Array.from({ length: Math.max(1, Math.round(home / school)) }, () => ({ type, size: 2, visitors: [], puffers: [] }));
      for (let left = home - own.length * 2; left > 0; left--) own[Math.floor(rand() ** 1.4 * own.length)].size++;
      schools.push(...own);
    });
    // Each joins the school with the fewest for its size, so the mix is spread out and the main type stays the most common.
    const join = (type, list, options) => options.map(s => [(s[list].length + rand()) / s.size, s]).sort((a, b) => a[0] - b[0])[0][1][list].push(type);
    for (const type of shuffle(visitors, rand)) join(type, 'visitors', schools.filter(s => s.type !== type));
    FISH.forEach(({ count, school }, type) => { if (!school) for (let i = 0; i < count; i++) join(type, 'puffers', schools); });
    // Puffers go in early, because the first fish placed end up nearest the middle.
    for (const s of schools) s.fish = [s.type, ...s.puffers, ...shuffle([...Array(s.size - 1).fill(s.type), ...s.visitors], rand)];
    return { schools, loners };
  }
  // Mixed schools, each facing roughly the same way, thinning out towards the edges so neighbouring schools blend, and a few loners.
  // No fish touches a dot or another fish.
  function makeFish(seed) {
    const rand = rng(seed * 7 + 1), out = [], centres = [], { schools, loners } = makeSchools(rand);
    const fits = (p, room = 5) => {
      const [a, b] = spine(p), fat = FISH[p.type].fat;
      return DOTS.every(d => pointSeg(d.x, d.y, a, b) >= fat + 8) && out.every(f => {
        if (Math.hypot(f.x - p.x, f.y - p.y) > 120) return true;
        const [c, d] = spine(f);
        return spineGap(a, b, c, d) >= fat + FISH[f.type].fat + room;
      });
    };
    const inPond = p => Math.hypot((p.x - POND.cx) / POND.rx, (p.y - POND.cy) / POND.ry) <= .86;
    const add = (p, flip) => out.push({ id: out.length, type: p.type, x: p.x, y: p.y, angle: p.angle, flip });
    // The roomiest of a few random spots, so schools spread over the pond without lining up.
    const spot = (r, tries) => {
      let best = null, room = -1e9;
      for (let k = 0; k < tries; k++) {
        const c = { ...polar(Math.sqrt(rand()) * .78, rand() * 360), r };
        const gap = Math.min(1e9, ...centres.map(o => Math.hypot(o.x - c.x, o.y - c.y) - o.r - r));
        if (gap > room) { room = gap; best = c; }
      }
      return best;
    };
    for (const s of schools) s.r = Math.sqrt(s.fish.reduce((sum, t) => sum + (FISH[t].len + 14) * (2 * FISH[t].fat + 24), 0) / Math.PI);
    for (const s of schools.sort((a, b) => b.r - a.r)) {
      const c = spot(s.r, 40), heading = rand() * 60 - 30, flip = rand() < .5 ? -1 : 1;
      centres.push(c);
      // Most fish land near the middle and a few drift far out. Each wants room around it, and settles for less if it can't find any.
      // Puffers stay closer in, so they sit inside their school.
      for (const type of s.fish) for (let k = 0; ; k++) {
        const r = s.r * SPREAD * (FISH[type].school ? 1 : .4) * (1 + k / 150) * Math.sqrt(-2 * Math.log(1 - rand())), a = rand() * 2 * Math.PI;
        const p = { type, x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a), angle: Math.round(heading + rand() * 20 - 10) };
        if (inPond(p) && fits(p, Math.max(5, ROOM - k * .2))) { add(p, flip); break; }
      }
    }
    for (const type of loners) for (;;) {
      const p = { ...polar(Math.sqrt(rand()) * .86, rand() * 360), type, angle: Math.round(rand() * 70 - 35) };
      if (fits(p)) { add(p, rand() < .5 ? -1 : 1); break; }
    }
    return out;
  }

  // ---- Dominoes -------------------------------------------------------------
  const halves = t => [{ x: t.x, y: t.y, n: t.a }, { x: t.x + DIRS[t.dir][0], y: t.y + DIRS[t.dir][1], n: t.b }];
  function cellMap(table) {
    const m = new Map();
    for (const t of table) for (const h of halves(t)) m.set(h.x + ',' + h.y, h.n);
    return m;
  }
  const wild = rules => rules.blanks === 'any' || rules.blanks === 'wild';
  // The slice earned where two halves touch: a number, 0 for any dot, or null if they don't match.
  function edgeMatch(a, b, rules) {
    if (a === b) return a;
    return rules.blanks === 'any' && (a === 0 || b === 0) ? a || b : null;
  }
  // Several choices for one line: 0 (any dot) covers the rest.
  const merge = nums => nums.includes(0) ? [0] : [...new Set(nums)].sort();
  // The lines a placement gives: blanks give none under some rules.
  const earned = (p, rules) => p.matches.filter(m => m[0] > 0 || wild(rules));
  // Every legal way to lay a tile: at least one half must touch a number, and every number touched must match (see rules.fit).
  // anchors holds the halves that connect, and ends the halves whose numbers the lines go to.
  // matches holds one entry per line, each a list of the slices it may go to: [3], [3, 5], or [0] for any dot.
  function placements(tile, table, rules) {
    const cells = cellMap(table), open = new Map(), out = [], seen = new Set();
    for (const k of cells.keys()) {
      const [x, y] = k.split(',').map(Number);
      for (const [dx, dy] of DIRS) { const q = (x + dx) + ',' + (y + dy); if (!cells.has(q)) open.set(q, [x + dx, y + dy]); }
    }
    for (const [cx, cy] of open.values()) for (let dir = 0; dir < 4; dir++) for (const end of [0, 1]) {
      const p = { a: tile[0], b: tile[1], dir, x: cx - end * DIRS[dir][0], y: cy - end * DIRS[dir][1] };
      const hs = halves(p), ks = hs.map(h => h.x + ',' + h.y);
      if (ks.some(k => cells.has(k))) continue;
      const key = tile[0] === tile[1] ? [...ks].sort().join('|') : ks.join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      p.matches = []; p.anchors = [];
      let blocked = false, edges = 0;
      hs.forEach((h, i) => {
        const hits = DIRS.map(([dx, dy]) => cells.get((h.x + dx) + ',' + (h.y + dy))).filter(n => n !== undefined)
          .map(n => edgeMatch(h.n, n, rules)).filter(n => n !== null || (blocked = true, false));
        if (!hits.length) return;
        p.anchors.push(ks[i]);
        edges += hits.length;
        p.matches.push(...(rules.lines === 'edge' ? hits.map(n => [n]) : [merge(hits)]));
      });
      if (!p.anchors.length || (blocked && rules.fit === 'all')) continue;
      p.ends = p.anchors;
      // Only one half connects, so the line goes to the number on the other one.
      if (rules.reach === 'free' && p.anchors.length === 1) {
        const i = ks[0] === p.anchors[0] ? 1 : 0;
        p.ends = [ks[i]];
        p.matches = Array.from({ length: rules.lines === 'edge' ? edges : 1 }, () => [hs[i].n]);
      }
      out.push(p);
    }
    return out.sort((p, q) => q.matches.length - p.matches.length);
  }

  // ---- Turn flow: start -> place -> cast (yours) -> cast (other player's) -> place ... -> over ------------------
  function newGame(seed, rules) {
    rules = { ...DEFAULT_RULES, ...rules };
    const stack = [];
    for (let a = rules.blanks === 'removed' ? 1 : 0; a <= 6; a++) for (let b = a; b <= 6; b++) stack.push([a, b]);
    shuffle(stack, rng(seed));
    const [a, b] = stack.pop();
    const s = { seed, rules, stack, hand: [], table: [{ a, b, x: 0, y: 0, dir: 0 }], path: [], pending: [], phase: 'start', swaps: 0, other: null };
    while (s.hand.length < HAND) s.hand.push(s.stack.pop());
    return s;
  }
  const canPlay = (s, tiles) => tiles.some(t => t && placements(t, s.table, s.rules).length);
  // Dots that may be tapped now.
  function legalDots(s) {
    const cur = s.path[s.path.length - 1];
    let nums;
    if (s.phase === 'start') nums = [s.table[0].a, s.table[0].b];
    else if (s.phase === 'cast') nums = s.pending.flat();
    else return [];
    const any = s.phase === 'start' ? nums.every(n => n === 0) || (nums.includes(0) && wild(s.rules)) : nums.includes(0);
    let ds = DOTS.filter(d => d.id !== cur && (any || nums.includes(d.n)));
    if (s.rules.reuse === 'no') {
      const fresh = ds.filter(d => !s.path.includes(d.id));
      // Keep a used-up slice playable so a turn can never lock up.
      ds = ds.filter(d => fresh.includes(d) || !fresh.some(f => f.n === d.n));
    }
    return ds.map(d => d.id);
  }
  function endTurn(s) {
    s.hand = s.hand.map(t => t || s.stack.pop() || null);
    s.phase = canPlay(s, s.hand) ? 'place' : canPlay(s, s.stack) ? 'stuck' : 'over';
    return s;
  }
  function tapDot(s, id, fish) {
    if (!legalDots(s).includes(id)) return s;
    s.path.push(id);
    if (s.phase === 'start') return endTurn(s);
    // The last grouping ends the game at once, even with a line still to draw.
    if (+s.rules.goal && score(s.path, fish, s.rules).groupings >= +s.rules.goal) { s.pending = []; s.phase = 'over'; return s; }
    // Spend the line with the fewest choices. If either of two lines could have gone here, keep the choices of both.
    const size = m => m[0] === 0 ? 9 : m.length, hits = s.pending.filter(m => m[0] === 0 || m.includes(DOTS[id].n)).sort((a, b) => size(a) - size(b));
    if (s.pending.length === 2 && hits.length === 2) s.pending = [merge(s.pending.flat())];
    else s.pending.splice(s.pending.indexOf(hits[0]), 1);
    return s.pending.length ? s : linesDone(s);
  }
  // The other player lays the first domino in the stack that fits, in a random legal place. The lines it earns are yours to draw.
  // Seeded, so undoing and repeating a move gives the same reply. If nothing in the stack fits, the turn is skipped.
  function otherPlays(s) {
    s.other = null;
    if (s.rules.other === 'no') return;
    for (let i = s.stack.length - 1; i >= 0; i--) {
      const ps = placements(s.stack[i], s.table, s.rules);
      if (!ps.length) continue;
      const p = ps[Math.floor(rng(s.seed * 53 + s.table.length * 401)() * ps.length)];
      s.stack.splice(i, 1);
      s.table.push({ a: p.a, b: p.b, x: p.x, y: p.y, dir: p.dir, other: true });
      s.other = s.table.length - 1;
      if (s.rules.other === 'yes') s.pending = earned(p, s.rules);
      return;
    }
  }
  // Your own lines come first, then the other player's domino and its lines, then the turn ends.
  // s.other is null until that domino is down, so it also tells whose lines are being drawn.
  function linesDone(s) {
    if (s.other === null) otherPlays(s);
    return s.pending.length ? s : endTurn(s);
  }
  function placeTile(s, slot, p) {
    s.table.push({ a: p.a, b: p.b, x: p.x, y: p.y, dir: p.dir });
    s.hand[slot] = null;
    s.pending = earned(p, s.rules);
    s.phase = 'cast';
    s.other = null;
    return s.pending.length ? s : linesDone(s);
  }
  function swapHand(s) {
    s.swaps++;
    const pool = s.stack.concat(s.hand.filter(Boolean));
    s.stack = shuffle(pool, rng(s.seed * 31 + s.swaps * 977 + s.table.length));
    s.hand = s.hand.map(() => null);
    return endTurn(s);
  }

  // ---- Regions and scoring --------------------------------------------------
  // Split the drawn lines at every crossing and walk round each closed face.
  function regions(path) {
    const segs = [], have = new Set();
    for (let i = 1; i < path.length; i++) {
      const [a, b] = [path[i - 1], path[i]].sort((x, y) => x - y), k = a + '-' + b;
      if (!have.has(k)) { have.add(k); segs.push([DOTS[a], DOTS[b]]); }
    }
    const verts = [], grid = new Map(), E = .02;
    const vert = (x, y) => {
      const gx = Math.floor(x), gy = Math.floor(y);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++)
        for (const v of grid.get((gx + i) + ',' + (gy + j)) || []) if (Math.hypot(verts[v].x - x, verts[v].y - y) < E) return v;
      verts.push({ x, y, to: new Set() });
      const k = gx + ',' + gy;
      grid.has(k) ? grid.get(k).push(verts.length - 1) : grid.set(k, [verts.length - 1]);
      return verts.length - 1;
    };
    const cuts = segs.map(() => [0, 1]);
    const along = (p, [a, b]) => {
      const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy, t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2;
      return t > 0 && t < 1 && Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y) < E ? t : null;
    };
    for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
      const [a, b] = segs[i], [c, d] = segs[j];
      for (const p of [c, d]) { const t = along(p, segs[i]); if (t !== null) cuts[i].push(t); }
      for (const p of [a, b]) { const t = along(p, segs[j]); if (t !== null) cuts[j].push(t); }
      const rx = b.x - a.x, ry = b.y - a.y, sx = d.x - c.x, sy = d.y - c.y, den = rx * sy - ry * sx;
      if (Math.abs(den) < 1e-6) continue;
      const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / den, u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / den;
      if (t > 0 && t < 1 && u > 0 && u < 1) { cuts[i].push(t); cuts[j].push(u); }
    }
    segs.forEach(([a, b], i) => {
      let prev = null;
      for (const t of cuts[i].sort((x, y) => x - y)) {
        const v = vert(a.x + t * (b.x - a.x), a.y + t * (b.y - a.y));
        if (prev !== null && prev !== v) { verts[prev].to.add(v); verts[v].to.add(prev); }
        prev = v;
      }
    });
    verts.forEach(v => { v.ring = [...v.to].sort((p, q) => Math.atan2(verts[p].y - v.y, verts[p].x - v.x) - Math.atan2(verts[q].y - v.y, verts[q].x - v.x)); });
    const done = new Set(), faces = [];
    verts.forEach((v, i) => v.ring.forEach(j => {
      if (done.has(i + '>' + j)) return;
      const pts = [];
      let a = i, b = j, area = 0;
      while (!done.has(a + '>' + b)) {
        done.add(a + '>' + b);
        pts.push(verts[a]);
        area += verts[a].x * verts[b].y - verts[b].x * verts[a].y;
        const ring = verts[b].ring, next = ring[(ring.indexOf(a) - 1 + ring.length) % ring.length];
        a = b; b = next;
      }
      // The one long path is always connected, so only the outside face runs the other way.
      if (area > 1) faces.push({ pts: pts.map(p => [p.x, p.y]), area: area / 2 });
    }));
    return { faces, segs };
  }
  function inside(x, y, pts) {
    let hit = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[j];
      if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) hit = !hit;
    }
    return hit;
  }
  function pointSeg(px, py, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(a.x + t * dx - px, a.y + t * dy - py);
  }
  // Shortest distance between two lines, 0 if they cross.
  function spineGap(a, b, c, d) {
    const side = (p, q, r) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
    if (side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b)) return 0;
    return Math.min(pointSeg(a.x, a.y, c, d), pointSeg(b.x, b.y, c, d), pointSeg(c.x, c.y, a, b), pointSeg(d.x, d.y, a, b));
  }
  // A fish's body is everything within `fat` of this line.
  function spine(f) {
    const k = FISH[f.type], h = k.len / 2 - k.fat, r = f.angle * Math.PI / 180;
    return [{ x: f.x - h * Math.cos(r), y: f.y - h * Math.sin(r) }, { x: f.x + h * Math.cos(r), y: f.y + h * Math.sin(r) }];
  }
  function isCut(f, segs) {
    const k = FISH[f.type], [p, q] = spine(f);
    const side = (a, b, c) => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
    return segs.some(([a, b]) =>
      (side(a, b, p) !== side(a, b, q) && side(p, q, a) !== side(p, q, b)) ||
      Math.min(pointSeg(p.x, p.y, a, b), pointSeg(q.x, q.y, a, b), pointSeg(a.x, a.y, p, q), pointSeg(b.x, b.y, p, q)) < k.fat);
  }
  // What a group of `count` fish of one type is worth inside one region. Negative types grow the same way.
  function groupScore(type, count, rules) {
    if (!count) return 0;
    const n = rules.group === 'double' ? 2 ** (count - 1) : rules.group === 'half' ? 1.5 ** (count - 1) : rules.group === 'square' ? count * count : count;
    return Math.sign(FISH[type].value) * Math.round(Math.abs(FISH[type].value) * n);
  }
  // Which types score in a region holding these counts. Negative types always do and never count as the most common.
  function scoringTypes(counts, rules) {
    const types = FISH.map((f, t) => t).filter(t => counts[t]), good = types.filter(t => FISH[t].value > 0);
    if (rules.score === 'all') return types;
    const most = Math.max(...good.map(t => counts[t]));
    let top = good.filter(t => counts[t] === most);
    if (rules.score === 'top') top = top.sort((a, b) => FISH[b].value - FISH[a].value).slice(0, 1);
    return types.filter(t => FISH[t].value < 0 || top.includes(t));
  }
  // counts[t] is every fish of a type caught, scored[t] those that score, points[t] what they are worth.
  // groupings is how many closed regions hold at least one whole fish of any type.
  // status: 'free', 'cut', 'scores', or 'outnumbered' (caught, but not its region's most common type).
  function score(path, fish, rules) {
    const { faces, segs } = regions(path);
    const status = fish.map(() => 'free'), counts = FISH.map(() => 0), scored = FISH.map(() => 0), points = FISH.map(() => 0);
    for (const f of faces) { f.counts = FISH.map(() => 0); f.fish = []; f.score = 0; }
    for (const f of fish) {
      if (rules.cut === 'lost' && isCut(f, segs)) { status[f.id] = 'cut'; continue; }
      const face = faces.find(r => inside(f.x, f.y, r.pts));
      if (face) { face.fish.push(f); face.counts[f.type]++; counts[f.type]++; }
    }
    let total = 0;
    for (const f of faces) {
      f.types = scoringTypes(f.counts, rules);
      for (const q of f.fish) status[q.id] = f.types.includes(q.type) ? 'scores' : 'outnumbered';
      for (const t of f.types) { const n = groupScore(t, f.counts[t], rules); f.score += n; scored[t] += f.counts[t]; points[t] += n; total += n; }
    }
    return { total, counts, scored, points, status, faces, groupings: faces.filter(f => f.fish.length).length };
  }

  const api = { earned, DEFAULT_RULES, FISH, POND, DOTS, DIRS, wild, polar, sliceAngle, makeFish, halves, placements, newGame, legalDots, tapDot, placeTile, swapHand, groupScore, scoringTypes, score, regions, HAND };
  if (typeof module !== 'undefined') module.exports = api; else root.Rules = api;
})(this);
