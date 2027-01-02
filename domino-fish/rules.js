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
    other: 'choice',  // after your lines, another player lays a random domino from the stack. For each line it earns:
                      // 'choice' = you draw it, or remove a dot from that slice | 'yes' = you have to draw it (v5.3 to v7)
                      // 'quiet' = nothing, the domino earns no lines (v5 to v5.2) | 'no' = you play alone (v1 to v4)
    extra: 'yes'      // 'yes' = once the Yahtzee box is filled, every later box filled with five of a kind adds EXTRA points | 'no' = no such bonus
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
    { name: 'Pike', value: 5, count: 6, school: 3, len: 76, fat: 12 },
    { name: 'Salmon', value: 6, count: 5, school: 3, len: 82, fat: 15 },
    { name: 'Puffer', value: -2, count: 13, school: 0, len: 46, fat: 14 }   // costs points when caught
  ];
  const LONERS = .1, VISITORS = .2;
  // How far fish drift from the middle of their school. Higher is looser, with less empty water between schools.
  const SPREAD = .7;
  // The gap fish in a school like to keep from each other, in board units. 5 is packed, 26 loses the schools.
  const ROOM = 14;
  // The score sheet. A box takes up to CATCH fish, as Yahtzee takes five dice. Delete a line here to cull a box.
  // need: 'value' = only fish worth `value` | 'same' = at least `n` of one kind | 'full' = 3 of one kind and 2 of another
  //       'run' = exactly `n` values in a row, one fish each | 'any' = anything. points: fixed, or the sum of the fish if left out.
  const CATCH = 5;
  const BOXES = [
    { id: 'ones', name: 'Ones', upper: true, need: 'value', value: 1, hint: 'minnows only' },
    { id: 'twos', name: 'Twos', upper: true, need: 'value', value: 2, hint: 'perch only' },
    { id: 'threes', name: 'Threes', upper: true, need: 'value', value: 3, hint: 'trout only' },
    { id: 'fours', name: 'Fours', upper: true, need: 'value', value: 4, hint: 'koi only' },
    { id: 'fives', name: 'Fives', upper: true, need: 'value', value: 5, hint: 'pike only' },
    { id: 'sixes', name: 'Sixes', upper: true, need: 'value', value: 6, hint: 'salmon only' },
    { id: 'three', name: '3 of a kind', need: 'same', n: 3, hint: 'at least 3 of one kind' },
    { id: 'four', name: '4 of a kind', need: 'same', n: 4, hint: 'at least 4 of one kind' },
    { id: 'full', name: 'Full house', need: 'full', points: 25, hint: '3 of one kind and 2 of another' },
    { id: 'small', name: 'Small straight', need: 'run', n: 4, points: 30, hint: '4 values in a row, one fish each' },
    { id: 'large', name: 'Large straight', need: 'run', n: 5, points: 40, hint: '5 values in a row, one fish each' },
    { id: 'yahtzee', name: 'Yahtzee', need: 'same', n: 5, points: 50, hint: '5 of one kind' },
    { id: 'chance', name: 'Chance', need: 'any', hint: 'any fish' }
  ];
  const BONUS = { from: 63, points: 35 };   // for the upper boxes together
  const EXTRA = 100;                        // see rules.extra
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

  // ---- Turn flow: start -> place -> cast (yours) -> cast (other player's) -> score -> place ... -> over ------------------
  function newGame(seed, rules) {
    rules = { ...DEFAULT_RULES, ...rules };
    const stack = [];
    for (let a = rules.blanks === 'removed' ? 1 : 0; a <= 6; a++) for (let b = a; b <= 6; b++) stack.push([a, b]);
    shuffle(stack, rng(seed));
    const [a, b] = stack.pop();
    const s = { seed, rules, stack, hand: [], table: [{ a, b, x: 0, y: 0, dir: 0 }], path: [], pending: [], phase: 'start', swaps: 0, other: null, gone: [], used: [], sheet: {}, extras: 0 };
    while (s.hand.length < HAND) s.hand.push(s.stack.pop());
    return s;
  }
  const canPlay = (s, tiles) => tiles.some(t => t && placements(t, s.table, s.rules).length);
  // Dots that may be tapped now, to draw to or to remove. s.gone holds the removed ones.
  function legalDots(s) {
    const cur = s.path[s.path.length - 1];
    let nums;
    if (s.phase === 'start') nums = [s.table[0].a, s.table[0].b];
    else if (s.phase === 'cast') nums = s.pending.flat();
    else return [];
    const any = s.phase === 'start' ? nums.every(n => n === 0) || (nums.includes(0) && wild(s.rules)) : nums.includes(0);
    let ds = DOTS.filter(d => d.id !== cur && !s.gone.includes(d.id) && (any || nums.includes(d.n)));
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
    return s.phase === 'start' ? endTurn(s) : spend(s, id, fish);
  }
  // Lines earned by the other player's domino can be used to remove a dot instead. Lines already drawn to that dot stay.
  const canRemove = s => s.phase === 'cast' && s.other !== null && s.rules.other === 'choice';
  function removeDot(s, id, fish) {
    if (!canRemove(s) || !legalDots(s).includes(id)) return s;
    s.gone.push(id);
    return spend(s, id, fish);
  }
  // Spend the line with the fewest choices. If either of two lines could have gone here, keep the choices of both.
  function spend(s, id, fish) {
    const size = m => m[0] === 0 ? 9 : m.length, hits = s.pending.filter(m => m[0] === 0 || m.includes(DOTS[id].n)).sort((a, b) => size(a) - size(b));
    if (s.pending.length === 2 && hits.length === 2) s.pending = [merge(s.pending.flat())];
    else s.pending.splice(s.pending.indexOf(hits[0]), 1);
    return linesDone(s, fish);
  }
  // A line with no dot left to go to is skipped, so removing dots can never lock up the game.
  const dropDeadLines = s => { s.pending = s.pending.filter(m => legalDots({ ...s, pending: [m] }).length); };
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
      if (s.rules.other !== 'quiet') s.pending = earned(p, s.rules);
      return;
    }
  }
  // Your own lines come first, then the other player's domino and its lines, then you fill a box if you can, then the turn ends.
  // s.other is null until that domino is down, so it also tells whose lines are being drawn.
  function linesDone(s, fish) {
    dropDeadLines(s);
    if (!s.pending.length && s.other === null) { otherPlays(s); dropDeadLines(s); }
    if (s.pending.length) return s;
    if (!options(s, fish).size) return endTurn(s);
    s.phase = 'score';
    return s;
  }
  function placeTile(s, slot, p, fish) {
    s.table.push({ a: p.a, b: p.b, x: p.x, y: p.y, dir: p.dir });
    s.hand[slot] = null;
    s.pending = earned(p, s.rules);
    s.phase = 'cast';
    s.other = null;
    return linesDone(s, fish);
  }
  function swapHand(s) {
    s.swaps++;
    const pool = s.stack.concat(s.hand.filter(Boolean));
    s.stack = shuffle(pool, rng(s.seed * 31 + s.swaps * 977 + s.table.length));
    s.hand = s.hand.map(() => null);
    return endTurn(s);
  }

  // ---- Regions --------------------------------------------------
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
  // What the lines enclose. faces[i].fish is every whole fish in a region that is not crossed off yet.
  // status: 'free', 'cut', 'caught' (enclosed, can be scored) or 'used' (crossed off).
  function enclosed(path, fish, rules, used = []) {
    const { faces, segs } = regions(path), status = fish.map(() => 'free');
    for (const f of faces) { f.fish = []; f.spent = 0; }
    for (const f of fish) {
      const gone = used.includes(f.id);
      if (gone) status[f.id] = 'used';
      else if (rules.cut === 'lost' && isCut(f, segs)) { status[f.id] = 'cut'; continue; }
      const face = faces.find(r => inside(f.x, f.y, r.pts));
      if (!face) continue;
      if (gone) face.spent++; else { face.fish.push(f); status[f.id] = 'caught'; }
    }
    return { faces, status };
  }

  // ---- The score sheet ------------------------------------------------------
  const isPuffer = f => FISH[f.type].value < 0;
  const sum = list => list.reduce((a, b) => a + b, 0);
  // What a box gives for these fish values, or null if they don't fit it. Puffers are never part of the values.
  function boxPoints(box, values) {
    if (!values.length || values.length > CATCH) return null;
    const tally = new Map();
    for (const v of values) tally.set(v, (tally.get(v) || 0) + 1);
    const counts = [...tally.values()].sort((a, b) => b - a), kinds = [...tally.keys()].sort((a, b) => a - b);
    const ok = box.need === 'value' ? values.every(v => v === box.value)
      : box.need === 'same' ? counts[0] >= box.n
      : box.need === 'full' ? counts.join() === '3,2'
      : box.need === 'run' ? values.length === box.n && kinds.length === box.n && kinds[box.n - 1] - kinds[0] === box.n - 1
      : true;
    return ok ? box.points || sum(values) : null;
  }
  // Scoring these fish (ids) in a box: every puffer in the regions they come from is crossed off with them, and costs its value.
  // Returns null if it isn't allowed.
  function judge(s, fish, box, ids, view = enclosed(s.path, fish, s.rules, s.used)) {
    if (s.sheet[box.id] || new Set(ids).size !== ids.length || ids.some(i => view.status[i] !== 'caught' || isPuffer(fish[i]))) return null;
    const values = ids.map(i => FISH[fish[i].type].value), points = boxPoints(box, values);
    if (points === null) return null;
    const puffers = view.faces.filter(f => f.fish.some(q => ids.includes(q.id))).flatMap(f => f.fish.filter(isPuffer));
    const extra = s.rules.extra === 'yes' && s.sheet.yahtzee && values.length === 5 && values.every(v => v === values[0]) ? EXTRA : 0;
    const cost = sum(puffers.map(f => FISH[f.type].value));
    return { ids, points, extra, cost, puffers: puffers.map(f => f.id), net: points + extra + cost };
  }
  // The sets of values worth trying for a box, given how many of each value there are (have[v]).
  function hauls(box, have) {
    const vals = FISH.map(f => f.value).filter(v => v > 0), times = (v, n) => Array(n).fill(v), out = [];
    // The most valuable fish left after taking n of value v.
    const rest = (v, n, room) => vals.slice().sort((a, b) => b - a).flatMap(w => times(w, (have[w] || 0) - (w === v ? n : 0))).slice(0, room);
    if (box.need === 'value') out.push(times(box.value, Math.min(CATCH, have[box.value] || 0)));
    if (box.need === 'any') out.push(rest(0, 0, CATCH));
    if (box.need === 'any' || box.need === 'same') for (const v of vals) for (const n of [box.n, CATCH]) if (n && have[v] >= n) out.push([...times(v, n), ...rest(v, n, CATCH - n)]);
    if (box.need === 'full') for (const v of vals) for (const w of vals) if (v !== w && have[v] >= 3 && have[w] >= 2) out.push([...times(v, 3), ...times(w, 2)]);
    if (box.need === 'run') for (const v of vals) { const run = Array.from({ length: box.n }, (_, i) => v + i); if (run.every(w => have[w])) out.push(run); }
    return out;
  }
  // The best way to fill each open box now: a Map from box id to what judge() returns. Empty if there is nothing to score.
  // Ties go to the cheaper fish, which leaves the valuable ones in the pond.
  function options(s, fish) {
    const view = enclosed(s.path, fish, s.rules, s.used), out = new Map();
    const faces = view.faces.filter(f => f.fish.some(q => !isPuffer(q)));
    const clean = faces.filter(f => !f.fish.some(isPuffer));
    // Regions with puffers are only worth opening if they pay for it, so try every mix of them.
    // Past 8 such regions, only the 8 with the most fish are mixed.
    const risky = faces.filter(f => !clean.includes(f)).sort((a, b) => b.fish.length - a.fish.length).slice(0, 8);
    const worth = ids => sum(ids.map(i => FISH[fish[i].type].value));
    for (let mix = 0; mix < 1 << risky.length; mix++) {
      const pool = [...clean, ...risky.filter((f, i) => mix >> i & 1)].flatMap(f => f.fish).filter(f => !isPuffer(f)), by = {}, have = {};
      for (const f of pool) { const v = FISH[f.type].value; (by[v] = by[v] || []).push(f.id); have[v] = by[v].length; }
      for (const box of BOXES) if (!s.sheet[box.id]) for (const values of hauls(box, have)) {
        const at = {}, j = judge(s, fish, box, values.map(v => by[v][at[v] = (at[v] ?? -1) + 1]), view), best = out.get(box.id);
        if (j && (!best || j.net > best.net || (j.net === best.net && worth(j.ids) < worth(best.ids)))) out.set(box.id, j);
      }
    }
    return out;
  }
  function fillBox(s, id, ids, fish) {
    const box = BOXES.find(b => b.id === id), j = s.phase === 'score' && box && judge(s, fish, box, ids);
    if (!j) return s;
    s.sheet[id] = { points: j.points, ids: j.ids };
    s.used.push(...j.ids, ...j.puffers);
    if (j.extra) s.extras++;
    if (BOXES.every(b => s.sheet[b.id])) { s.phase = 'over'; return s; }
    return endTurn(s);
  }
  // The sheet added up. Boxes still empty at the end count as 0.
  function totals(s, fish) {
    const add = part => sum(BOXES.filter(b => !!b.upper === part && s.sheet[b.id]).map(b => s.sheet[b.id].points));
    const upper = add(true), lower = add(false), bonus = upper >= BONUS.from ? BONUS.points : 0, extra = s.extras * EXTRA;
    const caught = s.used.filter(i => isPuffer(fish[i])), puffers = sum(caught.map(i => FISH[fish[i].type].value));
    return { upper, lower, bonus, extra, puffers, caught: caught.length, filled: Object.keys(s.sheet).length, total: upper + lower + bonus + extra + puffers };
  }

  const api = { earned, DEFAULT_RULES, FISH, POND, DOTS, DIRS, wild, polar, sliceAngle, makeFish, halves, placements, newGame, legalDots, tapDot, canRemove, removeDot, placeTile, swapHand, regions, enclosed, CATCH, BOXES, BONUS, EXTRA, boxPoints, judge, options, fillBox, totals, isPuffer, HAND };
  if (typeof module !== 'undefined') module.exports = api; else root.Rules = api;
})(this);
