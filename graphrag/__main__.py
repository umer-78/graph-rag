"""python -m graphrag bench            graph and vector retrieval on questions that need hops, written to results/.
                                    Fails when the published numbers no longer come out.
python -m graphrag bench --latest   the same on today's 500 most-downloaded packages, printed only
python -m graphrag demo             the live page's data, from the graph and results/
python -m graphrag layout           the live page's map, from that data"""
import sys

from . import bench, demo, layout


def main(argv):
    if argv[:1] == ["bench"] and argv[1:] in ([], ["--latest"]):
        text, changes = bench.bench(latest=bool(argv[1:]))
        print(text)
        print(*(f"CHANGED {c}" for c in changes), sep="\n")
        return 1 if changes else 0
    if argv == ["demo"]:
        demo.build()
    elif argv == ["layout"]:
        layout.build()
    else:
        print(__doc__)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
