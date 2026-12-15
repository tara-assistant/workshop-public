"""Run every scenario of the humanoid walk/turn task and write the logs to evidence/.

  nominal, var1, var2, var3   : full scenario, actuation on throughout
  nominal_cut                 : nominal, actuation removed at t_cut (mid-stride of step 5)
Each run is its own process so they run side by side. Output: evidence/<label>.csv, <label>.frames.json, summary.json
"""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EVID = ROOT / "evidence"
T_CUT = 0.9 + 5 * 0.55 + 0.275     # init 0.9 s, five steps of 0.55 s, then the middle of the sixth swing

RUNS = [("nominal", None), ("var1", None), ("var2", None), ("var3", None), ("nominal", T_CUT)]


def one(name: str, cut: float | None) -> None:
    sys.path.insert(0, str(ROOT / "src"))
    from humanoid import sim
    from humanoid.controller import Feedback
    var = next(v for v in sim.VARIATIONS if v.name == name)
    label = name + ("_cut" if cut else "")
    r = sim.run(var, EVID, disable_at=cut, fb=Feedback(), label=label)
    (EVID / f"{label}.run.json").write_text(json.dumps(r, indent=1), encoding="utf-8")
    print(label, "done", r["sim_s"], "s sim,", r["wall_s"], "s wall, fell_at", r["fell_at"])


def main() -> None:
    EVID.mkdir(exist_ok=True)
    if len(sys.argv) >= 3 and sys.argv[1] == "--one":
        one(sys.argv[2], float(sys.argv[3]) if len(sys.argv) > 3 and sys.argv[3] != "-" else None)
        return
    procs = []
    for name, cut in RUNS:
        cmd = [sys.executable, "-u", str(Path(__file__).resolve()), "--one", name, "-" if cut is None else repr(cut)]
        procs.append(subprocess.Popen(cmd))
    codes = [p.wait() for p in procs]
    summary = {}
    for name, cut in RUNS:
        label = name + ("_cut" if cut else "")
        summary[label] = json.loads((EVID / f"{label}.run.json").read_text(encoding="utf-8"))
    (EVID / "summary.json").write_text(json.dumps(summary, indent=1), encoding="utf-8")
    sys.exit(max(codes))


if __name__ == "__main__":
    main()
