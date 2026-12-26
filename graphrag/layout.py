"""python -m graphrag layout   place the packages of docs/data.json in space for the live demo (docs/layout.json).

A force layout: every pair pushes apart, every dependency pulls together, and a weak pull keeps the whole
thing in one piece. Packages with no dependency either way have nothing to hold them, so they form a
shell around the rest. Seeded, so the same data gives the same map."""
import json
from pathlib import Path

import numpy as np

DOCS = Path(__file__).resolve().parent.parent / "docs"


def place(n, edges, steps=500, seed=4):
    rng = np.random.default_rng(seed)
    pos = rng.normal(size=(n, 3))
    if not len(edges):
        return pos
    a, b = np.array(edges).T
    degree = np.bincount(np.concatenate([a, b]), minlength=n)
    for step in range(steps):
        gap = pos[:, None] - pos[None]                                   # n x n x 3
        far = (gap ** 2).sum(-1) + 0.02
        push = (gap / far[..., None] ** 1.35).sum(1) * 0.055
        pull = np.zeros_like(pos)
        spring = (pos[b] - pos[a]) * 0.55 / np.sqrt(np.minimum(degree[a], degree[b]))[:, None]
        np.add.at(pull, a, spring)
        np.add.at(pull, b, -spring)
        move = push + pull - pos * 0.045
        size = np.linalg.norm(move, axis=1, keepdims=True)
        pos += move * np.minimum(1, 0.35 * (1 - step / steps) / (size + 1e-9))
    return pos


def layout(data):
    ids = sorted(data["nodes"])
    index = {p: i for i, p in enumerate(ids)}
    edges = [(index[p], index[d]) for p in ids for d in data["nodes"][p]["deps"] if d in index]
    linked = sorted({i for e in edges for i in e})
    where = {old: new for new, old in enumerate(linked)}
    inner = place(len(linked), [(where[a], where[b]) for a, b in edges])
    inner -= inner.mean(0)
    inner /= np.percentile(np.linalg.norm(inner, axis=1), 97)
    pos = np.zeros((len(ids), 3))
    pos[linked] = inner
    alone = [i for i in range(len(ids)) if i not in where]
    for k, i in enumerate(alone):                                        # an even shell: a Fibonacci sphere
        z = 1 - 2 * (k + 0.5) / len(alone)
        t = np.pi * (1 + 5 ** 0.5) * k
        r = np.sqrt(1 - z * z)
        pos[i] = np.array([r * np.cos(t), z, r * np.sin(t)]) * 1.42
    return {"ids": ids, "pos": [[round(float(v), 3) for v in p] for p in pos], "alone": len(alone)}


def build(docs=None):
    docs = docs or DOCS
    result = layout(json.loads((docs / "data.json").read_text()))
    (docs / "layout.json").write_text(json.dumps(result, separators=(",", ":")))
    print(f"placed {len(result['ids'])} packages, {result['alone']} of them without a dependency either way")
