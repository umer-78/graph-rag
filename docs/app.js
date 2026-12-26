import { $, esc, fail, int, kpis, load, legend, pct, seg, select, table } from './kit.js';
import { makeRetriever } from './graph-core.js';

const live = (globalThis.fxLive ||= {});
const both = Promise.all([load('data.json'), load('layout.json')]);
live.ready = both.then(([d, layout]) => {        // the 3D map needs the packages before it can be drawn
  const at = new Map(layout.ids.map((id, i) => [id, i]));
  live.map = {
    ids: layout.ids, pos: layout.pos, names: layout.ids.map((id) => d.nodes[id].name), weight: layout.ids.map((id) => d.nodes[id].dependents.length),
    edges: layout.ids.flatMap((id) => d.nodes[id].deps.map((x) => [at.get(id), at.get(x)])),
  };
}, () => {});

const KIND = { fact: 'One fact', deps: 'What it depends on', dependents: 'What depends on it', dep_licenses: 'Licences of its dependencies', dep_maintainers: 'Maintainers of its dependencies', shared: 'What two packages share', chain: 'Why one pulls in another', impact: 'What a break would reach' };
const EXAMPLES = ['What breaks if urllib3 breaks?', 'Why does installing fastapi bring in idna?', 'What do requests and httpx have in common?', 'What licences do the packages httpx needs use?'];

try {
  const [d] = await both, R = makeRetriever(d), Q = d.questions, S = d.summary, ids = Object.keys(d.nodes);
  const name = (n) => d.nodes[n]?.name || n.replace(/^package:/, '');
  const list = (xs, most = 5) => { const shown = xs.slice(0, most).map((n) => `<span class="hit">${esc(name(n))}</span>`), more = xs.length - shown.length; return more ? `${shown.join(', ')} and ${more} more` : shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}` : shown[0]; };
  const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

  function ask(question, scroll = false) {
    const [path, intent, found] = R.route(question), named = found.map(([n]) => n), a = named[0], b = named[1];
    const full = path === 'graph' ? R.graph(named, intent, intent === 'impact' ? 1e4 : 200) : [];
    let focus = { kind: intent, named, found: full, edges: [], back: false }, say = '', facts = '', rows = [], cols = [{ key: 'pkg', label: 'Package' }];
    const src = (n) => `${n}#0`;
    if (!named.length) say = 'No package in the map is named in that question, so it would go to vector search. Name one, like <b>pandas</b> or <b>boto3</b>.';
    else if (path === 'vector') { say = `That asks for a fact about <b>${esc(name(a))}</b>, which vector search answers well (98% on such questions). It needs a language model that this page doesn't load. The map shows its neighbours.`; focus = { ...focus, found: [...R.out(a), ...R.into(a)], edges: [...R.out(a).map((x) => [a, x]), ...R.into(a).map((x) => [x, a])] }; }
    else if (intent === 'impact') {
      const all = R.reach(a), direct = R.into(a).length, deep = new Map(all);
      say = all.length ? `<b>${all.length} of the 500</b> packages would feel it: ${direct} use ${esc(name(a))} directly and ${all.length - direct} more depend on those.` : `Nothing else in the map depends on <b>${esc(name(a))}</b>.`;
      focus.edges = all.flatMap(([n, h]) => R.out(n).filter((x) => x === a ? h === 1 : deep.get(x) === h - 1).map((x) => [n, x]));
      focus.back = true;
      cols = [...cols, { key: 'hops', label: 'Steps away', num: true }, { key: 'src', label: 'Source text' }];
      rows = all.map(([n, h]) => ({ pkg: name(n), hops: h, src: src(n) }));
    } else if (intent === 'chain') {
      say = full.length ? `${full.slice(0, -1).map((n) => `<b>${esc(name(n))}</b>`).join(' needs ')} needs <b>${esc(name(full.at(-1)))}</b>.` : `There is no chain between <b>${esc(name(a))}</b> and <b>${esc(name(b))}</b> in the map.`;
      focus.edges = full.slice(1).map((n, i) => [full[i], n]);
      focus.named = full.length ? [full[0], full.at(-1)] : named;
      cols = [{ key: 'pkg', label: 'Package' }, { key: 'needs', label: 'Needs' }, { key: 'src', label: 'Source text' }];
      rows = full.slice(0, -1).map((n, i) => ({ pkg: name(n), needs: name(full[i + 1]), src: src(n) }));
    } else if (intent === 'shared') {
      const common = full.slice(2);
      say = common.length ? `<b>${esc(name(a))}</b> and <b>${esc(name(b))}</b> both need ${list(common)}.` : `<b>${esc(name(a))}</b> and <b>${esc(name(b))}</b> share no direct dependency.`;
      focus.edges = common.flatMap((n) => [[a, n], [b, n]]);
      rows = common.map((n) => ({ pkg: name(n), src: src(n) }));
      cols.push({ key: 'src', label: 'Source text' });
    } else if (intent === 'dependents') {
      say = full.length ? `${count(full.length, 'package')} in the map ${full.length === 1 ? 'depends' : 'depend'} on <b>${named.map((n) => esc(name(n))).join(', ')}</b> directly: ${list([...full].sort((x, y) => R.into(y).length - R.into(x).length))}.` : `Nothing in the map depends on <b>${esc(name(a))}</b>.`;
      focus.edges = named.flatMap((n) => R.into(n).map((x) => [x, n]));
      focus.back = true;
      rows = full.map((n) => ({ pkg: name(n), src: src(n) }));
      cols.push({ key: 'src', label: 'Source text' });
    } else {
      focus.edges = named.flatMap((n) => R.out(n).map((x) => [n, x]));
      if (!full.length) say = `<b>${esc(name(a))}</b> has no dependencies inside the map.`;
      else if (intent === 'dep_licenses') {
        const by = {};
        full.forEach((n) => (R.licences(n).length ? R.licences(n) : ['not stated']).forEach((l) => { (by[l] ||= []).push(n); }));
        say = `${Object.entries(by).sort((x, y) => y[1].length - x[1].length).map(([l, xs]) => `<b>${esc(l)}</b> (${xs.map((n) => esc(name(n))).join(', ')})`).join(', ')}.`;
        rows = full.map((n) => ({ pkg: name(n), licence: R.licences(n).join(', ') || 'not stated', src: src(n) }));
        cols.push({ key: 'licence', label: 'Licence' }, { key: 'src', label: 'Source text' });
      } else if (intent === 'dep_maintainers') { say = `The graph knows who maintains ${list(full)}, and the Python version answers this. Their names are left out of this public page.`; rows = full.map((n) => ({ pkg: name(n), src: src(n) })); cols.push({ key: 'src', label: 'Source text' }); }
      else { say = `<b>${named.map((n) => esc(name(n))).join(' and ')}</b> ${named.length > 1 ? 'need' : 'needs'} ${list(full, 7)}.`; rows = full.map((n) => ({ pkg: name(n), src: src(n) })); cols.push({ key: 'src', label: 'Source text' }); }
    }
    live.focus = named.length ? focus : null;
    $('#short').innerHTML = say;
    const steps = [
      ['Read the question', named.length ? `It names ${named.map((n) => `<b style="display:inline">${esc(name(n))}</b>`).join(' and ')}` : 'It names no package in the map'],
      ['Pick a route', path === 'graph' ? `${KIND[intent]}, so walk the graph` : 'No relationship to follow, so use vector search'],
      ['Follow the links', path === 'graph' ? `${count(focus.edges.length, 'link')} followed, ${count(rows.length, 'result')}` : 'Not run on this page'],
      ['Cite the source', rows.length ? 'Each result names the text it came from' : 'Nothing to cite'],
    ];
    $('#trace').innerHTML = steps.map(([t, x]) => `<li><b>${t}</b><span>${x}</span></li>`).join('');
    $('#facts').innerHTML = say;
    if (rows.length) table($('#rows'), cols, rows.slice(0, 12), { label: 'Results with their source text' }); else $('#rows').innerHTML = '';
    if (rows.length > 12) $('#rows').insertAdjacentHTML('beforeend', `<details class="more"><summary>All ${rows.length} results</summary><div class="chips">${rows.map((r) => `<button type="button" class="pk" data-ask="What breaks if ${esc(r.pkg)} breaks?">${esc(r.pkg)}</button>`).join('')}</div></details>`);
    if (scroll) scrollTo({ top: 0, behavior: 'smooth' });
  }
  const put = (q, scroll) => { $('#q').value = q; ask(q, scroll); };
  $('#names').innerHTML = ids.map((n) => `<option value="What does ${esc(name(n))} depend on?">`).join('');
  $('#examples').innerHTML = EXAMPLES.map((q) => `<button type="button" class="fx-act" data-ask="${esc(q)}">${esc(q)}</button>`).join('');
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-ask]'); if (b) put(b.dataset.ask, !b.closest('header')); });
  $('#form').onsubmit = (e) => { e.preventDefault(); if ($('#q').value.trim()) ask($('#q').value); };
  live.pick = (id) => put(R.into(id).length ? `What breaks if ${name(id)} breaks?` : `What does ${name(id)} depend on?`);
  put(EXAMPLES[0]);

  // ---- why is it here ----
  const byName = [...ids].sort((x, y) => name(x).localeCompare(name(y))), roots = byName.filter((n) => R.out(n).length);
  const down = (start) => { const seen = new Set([start]), out = []; for (let lvl = [start]; lvl.length;) { const next = [...new Set(lvl.flatMap(R.out))].filter((n) => !seen.has(n)).sort(); next.forEach((n) => seen.add(n)); if (next.length) out.push(next); lvl = next; } return out; };
  const showChain = () => {
    const a = $('#from').value, b = $('#to').value, path = R.chain(a, b);
    $('#chain').innerHTML = path.map((n, i) => `${i ? '<i>needs</i>' : ''}<span class="star${i === 0 || i === path.length - 1 ? ' end' : ''}">${esc(name(n))}</span>`).join('');
  };
  const showFrom = (a) => {
    const levels = down(a), all = levels.flat(), keep = $('#to').value;
    select($('#to'), all.map((n) => [n, name(n)]).sort((x, y) => x[1].localeCompare(y[1])), all.includes(keep) ? keep : levels.at(-1)[0], showChain);
    $('#levels').innerHTML = levels.map((l, i) => `<div class="level"><span>${count(i + 1, 'step')}</span><div>${l.map((n) => `<button type="button" class="pk" data-to="${esc(n)}">${esc(name(n))}</button>`).join('')}</div></div>`).join('');
  };
  $('#levels').onclick = (e) => { const b = e.target.closest('[data-to]'); if (b) { $('#to').value = b.dataset.to; showChain(); } };
  select($('#from'), roots.map((n) => [n, name(n)]), R.out('package:langchain').length ? 'package:langchain' : roots[0], showFrom);

  // ---- what breaks ----
  const reachAll = ids.map((n) => [n, R.reach(n).length, R.into(n).length]).sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1)), top = reachAll[0][1];
  seg($('#impactN'), ['10', '25', '50'], '10', (n) => {
    $('#impactBars').innerHTML = reachAll.slice(0, +n).map(([id, all, direct]) => `<button type="button" class="reachbar" data-ask="What breaks if ${esc(name(id))} breaks?" aria-label="${esc(name(id))}: ${all} packages reached, ${direct} directly"><span>${esc(name(id))}</span><span class="t"><i style="width:${(100 * all) / top}%"></i><i style="width:${(100 * direct) / top}%"></i></span><span class="v">${direct} → ${all}</span></button>`).join('');
  });
  const key = document.createElement('div');
  $('#impactBars').after(key);
  legend(key, [{ name: 'use it directly', color: 'var(--fx-3)' }, { name: 'reached through others', color: 'color-mix(in srgb, var(--fx-2) 45%, transparent)' }]);

  // ---- the benchmark ----
  const mean = (xs, k) => xs.reduce((s, x) => s + x[k], 0) / xs.length, kinds = [...new Set(Q.map((q) => q.kind))];
  kpis($('#kpis'), [
    { label: 'Vector search, all', value: pct(mean(Q, 'vector')), note: 'of the needed packages found' },
    { label: 'With the graph', value: pct(mean(Q, 'routed')), note: 'each question sent the right way' },
    { label: 'Links recovered', value: '+70', note: `${int(S.resolution.resolved)} of ${int(S.resolution.mentions)} mentions matched` },
    { label: 'Router right', value: pct(Q.filter((q) => R.route(q.question)[1] === q.kind).length / Q.length, 0), note: 'checked on this page, just now' },
  ]);
  $('#kinds').className = 'vs';
  $('#kinds').innerHTML = kinds.map((k) => { const xs = Q.filter((q) => q.kind === k), v = mean(xs, 'vector'), r = mean(xs, 'routed'); return `<div class="vsrow"><div>${KIND[k]}</div><div class="tracks"><div><i style="--c:var(--muted);--v:${100 * v}%"></i><span>${pct(v, 0)}</span></div><div><i style="--c:var(--fx-2);--v:${100 * r}%"></i><span>${pct(r, 0)}</span></div></div></div>`; }).join('');
  const key2 = document.createElement('div');
  $('#kinds').after(key2);
  legend(key2, [{ name: 'Vector search', color: 'var(--muted)' }, { name: 'Routed to the graph', color: 'var(--fx-2)' }]);
  const showOne = (i) => {
    const q = Q[+i], need = Math.min(10, q.gold.length);
    $('#one').innerHTML = `<div class="readout"><div>Vector search found<b>${Math.round(q.vector * need)} of ${need}</b><span class="muted small">needed packages</span></div><div class="hl">The graph found<b>${Math.round(q.routed * need)} of ${need}</b><span class="muted small">${KIND[q.kind].toLowerCase()}</span></div></div><p class="small muted">Needed: ${q.gold.map((n) => esc(name(n))).join(', ')}</p><button type="button" class="fx-act" data-ask="${esc(q.question)}">Show it on the map</button>`;
  };
  select($('#kindSel'), kinds.map((k) => [k, KIND[k]]), 'dep_maintainers', (k) => select($('#qSel'), Q.map((q, i) => [q, i]).filter(([q]) => q.kind === k).map(([q, i]) => [i, q.question]), null, showOne));
} catch (err) {
  fail(err);
}
