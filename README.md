# graph-rag

[![CI](https://github.com/umer-78/graph-rag/actions/workflows/ci.yml/badge.svg)](https://github.com/umer-78/graph-rag/actions/workflows/ci.yml)

[![Graph RAG: the live demo](.github/preview.jpg)](https://umer-78.github.io/graph-rag/)

**Live demo:** https://umer-78.github.io/graph-rag/. Ask what breaks if a package breaks, or why one is on your machine, and watch the answer light up on a 3D map of 500 packages. The router and the graph walk run in your browser.

Some questions need two or three steps to answer, and text search misses them. "Who maintains the packages that `cyclopts` depends on?" has its answer in the pages of `rich` and `attrs`, and nothing in the question says so. This project answers such questions by following links in a graph, and measures how often plain text search fails at them.

The documents are the PyPI pages of 500 of the most-downloaded Python packages. The same text goes into two indexes:

- **A graph** of facts: packages, who maintains them, their licences, and which package needs which.
  - Only those four kinds of fact are stored (a "constrained ontology"), so every question has a known shape.
  - Spellings are matched first: one page says `charset_normalizer`, the project is `charset-normalizer`. PyPI's own naming rule (PEP 503) settles packages, and a small table settles licences.
  - Loading the same data twice changes nothing, and every link keeps the text that proves it.
- **A text index**: each piece of text as a list of numbers (an "embedding", from the small open model bge-small), so that texts with similar meaning sit close together.

A router then reads the question. It sends relationship questions (dependencies, what depends on a package, their licences or maintainers, what two packages share, why one package pulls in another, what a broken package would reach) to the graph, and single-fact questions to the text index, which also takes any question that names no package.

## Results

`python -m graphrag bench`, about 90 seconds. The published run is from 26 September 2026. [`graphrag/corpus.json`](graphrag/corpus.json) lists its 500 packages and their versions, so you get the same graph and the same numbers, and the command fails if you don't.

- **Graph built:** 500 packages, 311 maintainers and 46 licences; 1,051 dependency edges, 495 licence edges and 479 maintainer edges.
- **Entity resolution:** 1,112 of 1,231 runtime-dependency mentions resolve to a package in the corpus with PEP 503 names, against 1,042 with names as written. `requires_dist` says `charset_normalizer` where the project is `charset-normalizer`.
- **Idempotent:** ingesting twice leaves the graph unchanged.

The table shows recall@10: the share of the packages a question needs that were retrieved, out of at most 10. There are 360 questions generated from the graph, 60 per kind, in several phrasings.

| Question kind | Router correct | Vector | Routed | Both merged |
|---|---|---|---|---|
| a fact about a named package ("What is urllib3 used for?") | 100% | 98.3% | 98.3% | 100.0% |
| its dependencies ("What does requests depend on?") | 100% | 22.3% | 100.0% | 100.0% |
| what depends on it ("Which libraries are built on urllib3?") | 100% | 15.3% | 100.0% | 100.0% |
| its dependencies' licences | 100% | 13.7% | 100.0% | 100.0% |
| its dependencies' maintainers | 100% | 18.0% | 100.0% | 100.0% |
| what two packages share | 100% | 62.0% | 100.0% | 100.0% |
| **all** | 100% | **38.3%** | **99.7%** | 100.0% |

- **Vector search is fine on single facts (98%) and fails on four of the five relationship kinds (14 to 22%).** On what two packages share it reaches 62%, because the question names two of the answers itself. "Who maintains the packages that cyclopts depends on?" shares nothing with the text of `rich` or `attrs`.
- **For relationship questions the graph gives the answer itself, with a citation for each edge.** For "What licences do the packages cyclopts needs use?": attrs: MIT, docstring-parser: MIT, rich: MIT, rich-rst: MIT (each from `package:<name>#0`).

**What these numbers don't show.** The questions are generated from the graph, so the graph path is near-perfect by construction. The router is a rule set, and 100% on templated phrasings says little about free-form questions; a router built on a language model would go here. What the benchmark does measure is the vector path's blind spot on hops, and how much entity resolution recovers.

## Questions with no fixed number of hops

Two kinds of question were added after the benchmark, and are not in its table: both walk as far as the links go.

| Ask | The walk | On this corpus |
|---|---|---|
| "What breaks if urllib3 breaks?" | everything that depends on it, through any number of steps | 80 of 500 packages, 12 of them directly |
| "Why does installing fastapi bring in idna?" | the shortest chain between the two | fastapi, starlette, anyio, idna |

`typing-extensions` reaches furthest (182 packages); `pycparser` has one direct user and reaches 65. The benchmark's 360 questions route exactly as they did before.

## The live page

[`docs/graph-core.js`](docs/graph-core.js) is a port of the router and the graph walks. [`tests/test_browser_port.py`](tests/test_browser_port.py) puts the benchmark's 360 questions and 113 others through the Python code and the port, and expects the same route, the same packages and the same answer. Vector search is not run on the page, because it needs the embedding model; the page says so when a question would go there.

| Why is this package here? | On a phone |
|---|---|
| ![langchain needs langchain-core needs langsmith needs requests needs charset-normalizer](docs/screens/why.jpg) | <img src="docs/screens/phone.jpg" width="250" alt="The chain from fastapi to idna lit up on the 3D map, on a phone"> |

Each star's place comes from `python -m graphrag layout`, which pulls packages that depend on each other together. The page is plain HTML and ES modules with no build step. Animation is [Motion](https://motion.dev) and the map is [three.js](https://threejs.org), both served from [`docs/vendor`](docs/vendor).

## Decisions and limits

- **No language model writes an answer here.** The name "Graph RAG" may suggest one. For a relationship question the graph's links are the answer, each with its source, and there is nothing left to write. For a single fact you get the matching packages.
- **SQLite, not a graph database.** The longest walk reaches 182 packages and takes about 2 ms. A graph database would add a server and nothing you could notice.
- **Rules, not a model, choose the path.** They cost nothing, give the same answer every time, and a test can list what they do. The price is wording: a question phrased in a way the rules don't know goes to the text index, which may miss.
- **What did not work: names as written.** Matching dependency names letter for letter lost 70 of 1,112 links. Those were silent gaps, since a missing link looks the same as "nothing depends on this".
- Dependencies behind an extra (`pip install requests[socks]`) are left out, and 119 mentions point to packages outside the 500, so "what breaks" is a lower bound.
- Maintainers are the names PyPI shows. Two people with one name count as one.

## How it works

```python
from graphrag import data
from graphrag.embed import Embedder
from graphrag.graph import Graph
from graphrag.retrieve import Retriever

g = Graph("graph.db")
g.ingest(data.records())                           # upserts: safe to rerun
r = Retriever(g, Embedder())
r.route("Which libraries are built on urllib3?")   # ('graph', 'dependents')
r.retrieve("Which libraries are built on urllib3?")
r.answer("Who maintains the packages that requests depends on?")
```

- `graphrag/graph.py`: the ontology, entity resolution, the SQLite store (nodes, aliases, edges with source chunks, chunks).
- `graphrag/retrieve.py`: the vector and graph paths, the router (with the named package's position deciding "depends on X" from "X depends on"), and graph answers.
- `graphrag/layout.py`: places the packages for the live page's map.
- `graphrag/bench.py`: the question generator and the measurements.

```bash
pip install -e '.[dev]'
pytest -q --cov=graphrag          # 15 tests, no download needed
python -m graphrag bench          # the results above; fails if they stop coming out
python -m graphrag bench --latest # the same questions on today's 500 most-downloaded packages
python -m graphrag demo           # rebuild the live page's data in docs/
python -m graphrag layout         # and its map
npm install --no-save puppeteer-core@24 axe-core@4 && node tests/page.mjs   # the live page in a real browser
```

The PyPI records and bge-small (pinned by SHA-256) are downloaded on first use into `~/.cache/graphrag`. Only the list of names and versions is in the repository.
