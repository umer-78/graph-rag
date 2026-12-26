"""The live page answers questions with a JavaScript port of the router and the graph walks
(docs/graph-core.js) over docs/data.json. These tests load the same data into the Python store
and expect the same answers from both."""
import json
import pathlib
import random
import shutil
import subprocess

import numpy as np
import pytest

from graphrag.graph import Graph
from graphrag.retrieve import Retriever

DOCS = pathlib.Path(__file__).resolve().parents[1] / "docs"
NODE = shutil.which("node")

pytestmark = pytest.mark.skipif(NODE is None, reason="needs Node.js")


class NoModel:
    """These tests never reach vector search, so no embedding model is loaded."""
    def cached(self, texts):
        return np.zeros((len(texts), 1))


@pytest.fixture(scope="module")
def data():
    return json.loads((DOCS / "data.json").read_text())


@pytest.fixture(scope="module")
def python(data):
    """The published names, aliases and dependency edges, back in the Python store."""
    g = Graph()
    for alias, node in data["aliases"]:
        g.node(node, "Package", data["nodes"][node]["name"], alias)
    for node, n in data["nodes"].items():
        for dep in n["deps"]:
            g.edge(node, "DEPENDS_ON", dep, f"{node}#0")
    r = Retriever(g, NoModel())
    r.aliases = [tuple(a) for a in data["aliases"]]
    return r


def port(script, payload):
    code = f"""import {{ makeRetriever }} from {json.dumps((DOCS / 'graph-core.js').as_uri())};
import fs from 'node:fs';
const input = JSON.parse(fs.readFileSync(0, 'utf8')), r = makeRetriever(JSON.parse(fs.readFileSync({json.dumps(str(DOCS / 'data.json'))}, 'utf8')));
console.log(JSON.stringify({script}));"""
    out = subprocess.run([NODE, "--input-type=module", "-e", code], input=json.dumps(payload), capture_output=True, text=True, timeout=60, check=False)
    assert out.returncode == 0, out.stderr
    return json.loads(out.stdout)


def test_the_port_routes_every_question_the_way_python_does(data, python):
    names = [n["name"] for n in data["nodes"].values()]
    rng = random.Random(4)
    questions = [q["question"] for q in data["questions"]]
    for shape in ("What breaks if {} breaks?", "Is anything affected if {} is yanked?", "Why does installing {} bring in {}?", "How did {} end up here through {}?",
                  "what do {} and {} share", "Who maintains the packages that {} needs?", "Tell me about {}", "Which packages rely on {}?", "Is {} fast?"):
        questions += [shape.format(*rng.sample(names, shape.count("{}"))) for _ in range(12)]
    questions += ["", "What is the weather?", "requests", "Does boto3 need urllib3?", "vulnerable versions of (requests)?"]
    js = port("input.map((q) => { const [path, intent, named] = r.route(q), ids = named.map(([n]) => n); return { path, intent, ids, got: r.graph(ids, intent, 1000) }; })", questions)
    kinds = set()
    for q, got in zip(questions, js, strict=True):
        path, intent = python.route(q)
        assert (got["path"], got["intent"], got["ids"]) == (path, intent, python.entities(q)), q
        assert sorted(got["got"]) == sorted(python.graph(q, intent, 1000)), q
        kinds.add(intent)
    assert kinds == {"fact", "deps", "dependents", "dep_licenses", "dep_maintainers", "shared", "chain", "impact"}


def test_the_port_measures_reach_and_finds_chains_like_python(data, python):
    ids = list(data["nodes"])
    rng = random.Random(9)
    starts = rng.sample(ids, 60) + ["package:urllib3", "package:typing-extensions"]
    pairs = [rng.sample(ids, 2) for _ in range(100)] + [[n, "package:idna"] for n, _ in python.g.reach("package:idna")]
    js = port("({ reach: input.starts.map(r.reach), chain: input.pairs.map(([a, b]) => r.chain(a, b)) })", {"starts": starts, "pairs": pairs})
    assert js["reach"] == [[list(x) for x in python.g.reach(s)] for s in starts]
    assert js["chain"] == [python.g.chain(a, b) for a, b in pairs]
    assert sum(1 for c in js["chain"] if len(c) > 2) > 50, "some pairs should be more than one step apart"


def test_the_map_places_every_published_package(data):
    layout = json.loads((DOCS / "layout.json").read_text())
    assert sorted(layout["ids"]) == sorted(data["nodes"])
    assert len(layout["pos"]) == len(layout["ids"]) and all(len(p) == 3 for p in layout["pos"])
