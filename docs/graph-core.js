// The router and the graph walks of graphrag/retrieve.py and graph.py, in the browser. The page asks this
// module; tests/test_browser_port.py asks it and the Python code the same questions and expects the same answers.
const VERB = /\b(depend(?:s|ed)? on|rel(?:y|ies) on|requires?|needs?|pulls? in|built on|dependenc(?:y|ies))\b/;
const WHY = /\b(why|how)\b.*\b(installed|install(?:ing)?|bring[s]? in|come[s]? with|end[s]? up|get[s]?|need[s]?|depend[s]?|use[s]?|reach(?:es)?|connected)\b/;
const IMPACT = /\b(break[s]?|broken?|affected|affects?|impact|vulnerable|vulnerability|removed|yanked|goes away|disappears)\b/;
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function makeRetriever(d) {
  const out = (n) => d.nodes[n]?.deps || [], into = (n) => d.nodes[n]?.dependents || [], licences = (n) => d.nodes[n]?.licences || [];
  // the packages a question names, longest alias first so `google-auth` wins over `google`
  const entities = (question) => {
    const found = [];
    let text = question.toLowerCase();
    for (const [alias, node] of d.aliases) {
      if (alias.length <= 2 || !text.includes(alias)) continue;
      const m = new RegExp(`(?<![\\w-])${escRe(alias)}(?![\\w-])`).exec(text);
      if (m && !found.some(([n]) => n === node)) { found.push([node, m.index]); text = text.slice(0, m.index) + ' '.repeat(alias.length) + text.slice(m.index + alias.length); }
    }
    return found.sort((a, b) => a[1] - b[1]);
  };
  // [path, intent, named]
  const route = (question) => {
    const named = entities(question), q = question.toLowerCase(), verb = VERB.exec(q);
    if (!named.length) return ['vector', 'fact', named];
    if (named.length >= 2 && /\b(in common|share[sd]?|both)\b/.test(q)) return ['graph', 'shared', named];
    if (named.length >= 2 && WHY.test(q)) return ['graph', 'chain', named];
    if (IMPACT.test(q)) return ['graph', 'impact', named];
    if (verb && /licen[cs]e/.test(q)) return ['graph', 'dep_licenses', named];
    if (verb && /\b(maintain\w*|authors?|wrote)\b/.test(q)) return ['graph', 'dep_maintainers', named];
    if (verb) return ['graph', named[0][1] > verb.index && !verb[1].startsWith('dependenc') ? 'dependents' : 'deps', named];
    return ['vector', 'fact', named];
  };
  // everything that leads to `start` through any number of hops: [[node, hops]], nearest first
  const reach = (start) => {
    const seen = new Set([start]), all = [];
    for (let level = [start], hops = 1; level.length; hops++) {
      const next = [...new Set(level.flatMap(into))].filter((n) => !seen.has(n)).sort(byCode);
      next.forEach((n) => { seen.add(n); all.push([n, hops]); });
      level = next;
    }
    return all;
  };
  // the shortest run of dependencies from a to b, or []
  const chain = (a, b) => {
    const came = new Map([[a, null]]);
    for (let level = [a]; level.length && !came.has(b);) {
      const next = [];
      for (const x of level) for (const n of [...out(x)].sort(byCode)) if (!came.has(n)) { came.set(n, x); next.push(n); }
      level = next;
    }
    if (!came.has(b)) return [];
    const path = [b];
    while (came.get(path[0]) !== null) path.unshift(came.get(path[0]));
    return path;
  };
  const graph = (names, intent, k = 10) => {
    if (intent === 'shared' && names.length >= 2) { const b = new Set(out(names[1])); return [...names.slice(0, 2), ...[...new Set(out(names[0]))].filter((x) => b.has(x)).sort(byCode)].slice(0, k); }
    if (intent === 'chain' && names.length >= 2) { const c = chain(names[0], names[1]); return (c.length ? c : chain(names[1], names[0])).slice(0, k); }
    if (intent === 'impact' && names.length) return reach(names[0]).map(([n]) => n).slice(0, k);
    if (intent === 'dependents') return names.flatMap(into).slice(0, k);
    const deps = names.flatMap(out);
    return (['deps', 'dep_licenses', 'dep_maintainers'].includes(intent) ? deps : names).slice(0, k);
  };
  return { entities, route, graph, reach, chain, out, into, licences };
}
const byCode = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
