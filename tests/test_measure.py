"""The measurement end to end on 30 made-up packages, and every download against a fake server. No network."""
import hashlib
import io
import json
import sys
import types

import numpy as np
import pytest
from test_graphrag import FakeEmbedder

from graphrag import __main__ as cli
from graphrag import bench, data, demo, embed, layout
from graphrag.graph import Graph, chunks, maintainer_of
from graphrag.retrieve import Retriever


def package(i):
    """Package i needs the next two in line and pack-0, which everybody needs."""
    needs = [f"pack_{j}" for j in {(i + 1) % 30, (i + 2) % 30, 0} - {i}]
    return {"name": f"pack-{i}", "summary": f"does thing {i}", "description": f"About {i}.\n\nMore about {i}.", "license": "MIT", "author": f"Author {i % 5}", "requires_dist": needs}


@pytest.fixture()
def corpus(monkeypatch, tmp_path):
    monkeypatch.setenv("GRAPHRAG_DATA", str(tmp_path / "cache"))
    monkeypatch.setattr(bench, "RESULTS", tmp_path / "results")
    monkeypatch.setattr(data, "records", lambda latest=False: [package(i) for i in range(30)])
    monkeypatch.setattr(bench, "Embedder", FakeEmbedder)
    return tmp_path


def test_the_bench_measures_the_three_paths_and_the_page_is_built_from_it(corpus, monkeypatch, capsys):
    assert cli.main(["bench"]) == 0
    text = capsys.readouterr().out
    assert "30 packages" in text and "leaves the graph unchanged: True" in text
    assert "87 of 87 runtime-dependency mentions" in text
    summary = json.loads((bench.RESULTS / "summary.json").read_text())
    assert {q["kind"] for q in summary["questions"]} == set(bench.TEMPLATES)
    hops = [q for q in summary["questions"] if q["kind"] != "fact"]
    assert all(q["routed_intent"] == q["kind"] and q["routed"] == 1 for q in hops)
    assert np.mean([q["vector"] for q in hops]) < 0.9 and all(q["both"] >= q["routed"] for q in hops)

    monkeypatch.setattr(demo, "ROOT", corpus)
    monkeypatch.setattr(layout, "DOCS", corpus / "docs")
    assert cli.main(["demo"]) == 0 and cli.main(["layout"]) == 0
    page, places = (json.loads((corpus / "docs" / f"{n}.json").read_text()) for n in ("data", "layout"))
    assert len(page["nodes"]) == len(places["ids"]) == 30 and places["alone"] == 0
    assert set(page["nodes"]["package:pack-1"]["deps"]) == {"package:pack-0", "package:pack-2", "package:pack-3"}
    assert cli.main(["nonsense"]) == 2


def test_the_bench_fails_when_the_published_numbers_stop_coming_out(corpus, monkeypatch, capsys):
    assert cli.main(["bench"]) == 0
    saved = json.loads((bench.RESULTS / "summary.json").read_text())
    worse = json.loads(json.dumps(saved))
    worse["counts"]["Package"] = 29
    for q in worse["questions"]:
        q["routed"] = 0
    assert [c.split(":")[0] for c in bench.drift(worse, saved)] == ["counts", "recall on the routed path"]
    monkeypatch.setattr(data, "records", lambda latest=False: [package(i) for i in range(29)])
    assert cli.main(["bench", "--latest"]) == 0          # today's packages are printed, never compared or saved
    assert json.loads((bench.RESULTS / "summary.json").read_text()) == saved
    assert cli.main(["bench"]) == 1 and "CHANGED counts" in capsys.readouterr().out


def test_vector_search_merging_and_answers_with_sources():
    g = Graph()
    g.ingest([package(i) for i in range(30)])
    r = Retriever(g, FakeEmbedder())
    assert r.route("What is a good web framework?") == ("vector", "fact") and r.route("What is pack-3 used for?") == ("vector", "fact")
    assert len(r.retrieve("What is pack-3 used for?", k=4)) == 4
    both = r.retrieve("What does pack-3 depend on?", path="both")
    assert set(both[:3]) == set(r.retrieve("What does pack-3 depend on?")) and len(both) == 10 == len(set(both))
    assert r.retrieve("What do pack-3 and pack-4 have in common?")[:2] == ["package:pack-3", "package:pack-4"]
    assert ("pack-4", "MIT", "package:pack-4#0") in r.answer("Which licences do the packages pack-3 needs use?")
    assert ("pack-4", "Author 4", "package:pack-4#0") in r.answer("Who maintains the packages that pack-3 depends on?")
    assert ("pack-0", "package:pack-0#0") in r.answer("What does pack-3 depend on?")


def test_long_descriptions_are_cut_and_authors_come_from_the_address_line():
    parts = chunks({"name": "a", "summary": "s", "description": "\n\n".join("word " * 100 for _ in range(12))})
    assert [cid for cid, _ in parts] == ["package:a#0", "package:a#1", "package:a#2", "package:a#3"]
    assert maintainer_of({"author_email": '"Ada  Lovelace" <ada@example.com>'}) == "Ada Lovelace" and maintainer_of({}) == ""


def server(monkeypatch, pages, fail=0):
    asked = []

    def urlopen(url, timeout):
        asked.append(url)
        if len(asked) <= fail:
            raise OSError("reset")
        if url not in pages:
            raise OSError("404")
        return io.BytesIO(pages[url])

    monkeypatch.setattr(data.urllib.request, "urlopen", urlopen)
    monkeypatch.setattr(data.time, "sleep", lambda s: None)
    return asked


def test_the_published_corpus_is_pinned_and_downloaded_once(monkeypatch, tmp_path):
    monkeypatch.setenv("GRAPHRAG_DATA", str(tmp_path))
    pinned = json.loads(data.CORPUS.read_text())["packages"]
    assert len(pinned) == 500 == len({name for name, _ in pinned}) and all(version for _, version in pinned)
    listing = tmp_path / "corpus.json"
    listing.write_text(json.dumps({"packages": [["a", "1.0"], ["b", "2.0"]]}))
    monkeypatch.setattr(data, "CORPUS", listing)
    page = lambda n: json.dumps({"info": {"name": n}}).encode()
    asked = server(monkeypatch, {data.PYPI.format("a/1.0"): page("a"), data.PYPI.format("b/2.0"): page("b")}, fail=1)
    assert [r["name"] for r in data.records()] == ["a", "b"]
    count = len(asked)
    assert [r["name"] for r in data.records()] == ["a", "b"] and len(asked) == count
    listing.write_text(json.dumps({"packages": [["gone", "1.0"]]}))
    with pytest.raises(OSError, match="404"):
        data.records()


def test_todays_packages_skip_a_record_that_does_not_load(monkeypatch, tmp_path):
    monkeypatch.setenv("GRAPHRAG_DATA", str(tmp_path))
    server(monkeypatch, {data.TOP: json.dumps({"rows": [{"project": "a"}, {"project": "gone"}]}).encode(), data.PYPI.format("a"): b'{"info": {"name": "a"}}'})
    assert [r["name"] for r in data.records(latest=True)] == ["a"]


def test_the_model_file_is_checked_against_its_hash(monkeypatch, tmp_path):
    monkeypatch.setenv("GRAPHRAG_DATA", str(tmp_path))
    spec = {"repo": "r", "rev": "1", "folder": "m", "files": {"weights": hashlib.sha256(b"good").hexdigest()}}
    monkeypatch.setattr(data, "EMBEDDER", spec)
    asked = server(monkeypatch, {data.HF_FILE.format(repo="r", rev="1", name="weights"): b"good"})
    assert (data.embedder_dir() / "weights").read_bytes() == b"good" and data.embedder_dir() and len(asked) == 1
    (tmp_path / "m" / "weights").write_bytes(b"tampered")
    server(monkeypatch, {data.HF_FILE.format(repo="r", rev="1", name="weights"): b"evil"})
    with pytest.raises(RuntimeError, match="pinned SHA-256"):
        data.embedder_dir()


def test_the_embedder_pads_batches_and_keeps_the_order(monkeypatch, tmp_path):
    """The plumbing around the model, with a stand-in whose vector is the text's length and first letter."""
    monkeypatch.setenv("GRAPHRAG_DATA", str(tmp_path))
    monkeypatch.setattr(data, "embedder_dir", lambda: tmp_path)

    class Tokenizer:
        from_file = staticmethod(lambda path: Tokenizer())
        enable_truncation = enable_padding = lambda self, **kw: None

        def encode_batch(self, texts):
            width = max(map(len, texts))
            return [types.SimpleNamespace(ids=[ord(c) for c in t.ljust(width)], attention_mask=[1] * width) for t in texts]

    class Session:
        def __init__(self, *_, **__):
            pass

        def get_inputs(self):
            return [types.SimpleNamespace(name=n) for n in ("input_ids", "attention_mask", "token_type_ids")]

        def run(self, _, feeds):
            assert feeds["token_type_ids"].shape == feeds["input_ids"].shape
            first = feeds["input_ids"][:, 0].astype(float)
            return [np.stack([first, np.full_like(first, 100.0)], axis=1)[:, None]]

    monkeypatch.setitem(sys.modules, "onnxruntime", types.SimpleNamespace(SessionOptions=types.SimpleNamespace, InferenceSession=Session))
    monkeypatch.setitem(sys.modules, "tokenizers", types.SimpleNamespace(Tokenizer=Tokenizer))
    texts = ["bbbb", "a", "ccc", "dd"]
    model = embed.Embedder()
    vectors = model.cached(texts)
    want = np.array([[ord(t[0]), 100.0] for t in texts])
    assert np.allclose(vectors, want / np.linalg.norm(want, axis=1, keepdims=True), atol=1e-6)
    model.session = None                                  # the second time they come from the cache
    assert np.array_equal(model.cached(texts), vectors)
