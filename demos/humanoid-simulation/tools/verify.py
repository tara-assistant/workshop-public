"""Independent checks of the humanoid walk/turn evidence.

It does not trust the controller's own summary. It re-reads the MJCF the simulation actually uses, scans the
source for forbidden state writes, and recomputes every acceptance number from the logged CSV files.

  python tools/verify.py            checks the logs in evidence/
  python tools/verify.py --resim    also re-simulates the nominal run in this process and compares it with the log

Writes evidence/verification.md and evidence/verification.json. Exit code 1 if any check fails.
"""
from __future__ import annotations

import csv
import json
import re
import sys
from pathlib import Path

import mujoco
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
EVID = ROOT / "evidence"
sys.path.insert(0, str(ROOT / "src"))
from humanoid import model as M  # noqa: E402

BODY_LENGTH = 1.73            # standing stature, the unit the brief's distances are measured in
RUNS = ["nominal", "var1", "var2", "var3"]
CHECKS: list[tuple[str, bool, str]] = []


def check(name: str, ok: bool, detail: str = "") -> bool:
    CHECKS.append((name, bool(ok), detail))
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail else ""))
    return bool(ok)


def load(label: str):
    rows = list(csv.DictReader(open(EVID / f"{label}.csv", encoding="utf-8")))
    cols = {k: np.array([float(r[k]) if k != "phase" else 0.0 for r in rows]) for k in rows[0]}
    cols["phase"] = np.array([r["phase"] for r in rows])
    return rows, cols


def wrap(a):
    return (a + 180.0) % 360.0 - 180.0


# ----------------------------------------------------------------------------------------------- model
def verify_model():
    xml = M.build_xml()
    m = mujoco.MjModel.from_xml_string(xml)
    check("model: free-floating root joint", m.njnt > 0 and int(m.jnt_type[0]) == int(mujoco.mjtJoint.mjJNT_FREE) and int(m.jnt_bodyid[0]) == 1,
          f"joint 0 type={int(m.jnt_type[0])} body={m.body(int(m.jnt_bodyid[0])).name}")
    check("model: no equality constraints (no weld, connect, joint coupling)", m.neq == 0 and "<equality" not in xml, f"neq={m.neq}")
    check("model: no mocap bodies", m.nmocap == 0 and "mocap" not in xml, f"nmocap={m.nmocap}")
    check("model: no tendons, flexcomps, or user plugins that could carry the body", m.ntendon == 0 and "<plugin" not in xml and "<flexcomp" not in xml)
    check("model: gravity is Earth gravity", np.allclose(m.opt.gravity, [0, 0, -9.81]), str(m.opt.gravity))
    acts_ok = all(int(m.actuator_trntype[i]) == int(mujoco.mjtTrn.mjTRN_JOINT) for i in range(m.nu))
    check("model: every actuator is a joint torque actuator with a force limit", acts_ok and bool(np.all(m.actuator_forcelimited == 1)),
          f"nu={m.nu}, limits {float(np.min(m.actuator_forcerange[:, 1])):.0f} to {float(np.max(m.actuator_forcerange[:, 1])):.0f} N*m")
    check("model: no actuator acts on the root (6-DoF free joint has none)", all(int(m.actuator_trnid[i, 0]) != 0 for i in range(m.nu)))
    mass = float(np.sum(m.body_mass))
    check("model: humanoid mass is plausible", 40 <= mass <= 100, f"{mass:.1f} kg")
    # stature: straight legs, feet flat
    d = mujoco.MjData(m)
    d.qpos[:] = 0
    d.qpos[3] = 1.0
    d.qpos[2] = 1.0
    mujoco.mj_forward(m, d)
    foot = m.geom("foot_L").id
    sole = d.geom_xpos[foot][2] - m.geom_size[foot][2]
    head = m.geom("head").id
    top = d.geom_xpos[head][2] + m.geom_size[head][0]
    stature = float(top - sole)
    check("model: stature (body length unit) is 1.73 m", abs(stature - BODY_LENGTH) < 0.03, f"{stature:.3f} m")
    check("model: timestep 2 ms", abs(m.opt.timestep - 0.002) < 1e-9)
    return m


# ----------------------------------------------------------------------------------------------- source
def verify_source():
    sim = (ROOT / "src/humanoid/sim.py").read_text(encoding="utf-8")
    ctl = (ROOT / "src/humanoid/controller.py").read_text(encoding="utf-8")
    ik = (ROOT / "src/humanoid/ik.py").read_text(encoding="utf-8")
    gait = (ROOT / "src/humanoid/gait.py").read_text(encoding="utf-8")
    check("source: simulation never writes xfrc_applied / qfrc_applied on the real data",
          not re.search(r"\bdata\.(xfrc_applied|qfrc_applied)\b\s*(\[[^\]]*\])?\s*(=|\+=)", sim + ctl),
          "controller's only qfrc_applied is on its private kinematics copy (self.ik.d)")
    check("source: controller writes no qpos/qvel/mocap on the real data",
          not re.search(r"\bdata\.(qpos|qvel|mocap_pos|mocap_quat|qacc)\b\s*(\[[^\]]*\])?\s*(=|\+=)", ctl),
          "controller returns ctrl only")
    # in sim.py the only qpos write on the real data is the one-time initial condition before the stepping loop
    writes = [m_.start() for m_ in re.finditer(r"data\.qpos\[[^\]]*\]\s*=", sim)]
    loop = sim.index("for i in range(n_steps)")
    check("source: the real state is written once, before the stepping loop (initial condition)", len(writes) == 1 and writes[0] < loop,
          f"{len(writes)} qpos write(s), at offsets {writes}, loop at {loop}")
    check("source: only mj_step advances the real state", len(re.findall(r"mujoco\.mj_step\(", sim)) == 1 and "mj_forward(model, data)" in sim)
    check("source: no reset or teleport call (mj_resetData / keyframe) anywhere", not re.search(r"mj_resetData|mj_resetDataKeyframe|resetData", sim + ctl + ik + gait))
    check("source: the scenario has no scripted body motion (kinematic animation of the base)", "qpos[0:3] =" not in sim.split("for i in range(n_steps)")[1])


# ----------------------------------------------------------------------------------------------- one actuated run
def verify_run(label: str, nominal_qpos0=None):
    rows, c = load(label)
    t = c["t"]
    n = len(t)
    dt = float(np.median(np.diff(t)))
    check(f"{label}: log is 100 Hz and complete", abs(dt - 0.01) < 1e-6 and n > 1500, f"{n} rows, dt={dt:.4f}")
    # continuity: position change must match logged velocity (a teleport or reset would break this)
    dx = np.hypot(np.diff(c["base_x"]), np.hypot(np.diff(c["base_y"]), np.diff(c["base_z"])))
    vm = np.hypot(0.5 * (c["vx"][1:] + c["vx"][:-1]), np.hypot(0.5 * (c["vy"][1:] + c["vy"][:-1]), 0.5 * (c["vz"][1:] + c["vz"][:-1])))
    resid = np.abs(dx - vm * np.diff(t))
    check(f"{label}: base pose is continuous and consistent with its velocity (no teleport)", float(dx.max()) < 0.03 and float(resid.max()) < 0.01,
          f"max step {dx.max()*1000:.1f} mm/10 ms, max |dx - v dt| {resid.max()*1000:.2f} mm")
    q = np.stack([c["qw"], c["qx"], c["qy"], c["qz"]], 1)
    dots = np.abs(np.sum(q[1:] * q[:-1], 1))
    ang = 2 * np.degrees(np.arccos(np.clip(dots, 0, 1)))
    check(f"{label}: base orientation is continuous", float(ang.max()) < 8.0, f"max change {ang.max():.2f} deg / 10 ms")
    check(f"{label}: resets column is zero, no mocap bodies, no external force applied",
          float(c["resets"].max()) == 0 and float(c["mocap_bodies"].max()) == 0 and float(c["max_xfrc_applied"].max()) == 0,
          f"resets={c['resets'].max():.0f} mocap={c['mocap_bodies'].max():.0f} xfrc={c['max_xfrc_applied'].max():.1f}")
    check(f"{label}: actuation stays on for the whole run", float(c["actuation_on"].min()) == 1.0)
    # never fell
    tilt = np.maximum(np.abs(c["pitch_deg"]), np.abs(c["roll_deg"]))
    check(f"{label}: no fall (pelvis height, tilt)", float(c["base_z"].min()) > 0.75 and float(tilt.max()) < 25.0,
          f"min pelvis z {c['base_z'].min():.3f} m, max tilt {tilt.max():.1f} deg")
    check(f"{label}: only the feet touch the floor", float(c["nonfoot_floor_contact"].max()) == 0)
    # support: always at least one foot loaded; both phases occur; feet alternate
    loaded = (c["N_left"] > 20) | (c["N_right"] > 20)
    # no flight phase: walking, not running. A single-sample (10 ms) loss of load at a support exchange is tolerated;
    # the first 0.1 s is excluded because the initial-state variations start the feet a few mm above the floor.
    after0 = t >= 0.1
    gap = 0
    max_gap = 0
    for flag in loaded[after0]:
        gap = 0 if flag else gap + 1
        max_gap = max(max_gap, gap)
    check(f"{label}: no flight phase (never more than 30 ms without a loaded foot)", max_gap <= 3, f"longest unloaded stretch {max_gap} sample(s) = {max_gap*10} ms")
    nl = c["N_left"] > 20
    nr = c["N_right"] > 20

    def stances(flag):
        """loaded intervals, gaps under 40 ms merged, shorter than 0.25 s dropped: one entry per real stance."""
        segs, start = [], None
        for i, f_ in enumerate(flag):
            if f_ and start is None:
                start = i
            elif not f_ and start is not None:
                segs.append([start, i])
                start = None
        if start is not None:
            segs.append([start, len(flag)])
        merged = []
        for sg in segs:
            if merged and sg[0] - merged[-1][1] <= 4:
                merged[-1][1] = sg[1]
            else:
                merged.append(sg)
        return [m_ for m_ in merged if (m_[1] - m_[0]) * dt >= 0.25]
    sl, sr = stances(nl), stances(nr)
    single = float(np.mean(nl ^ nr))
    check(f"{label}: foot contacts alternate: about 16 stances per foot (30 steps + start and end)", 14 <= len(sl) <= 18 and 14 <= len(sr) <= 18 and abs(len(sl) - len(sr)) <= 1 and single > 0.35,
          f"stances L={len(sl)} R={len(sr)}, single-support share {single:.2f}")
    td_l, td_r = len(sl), len(sr)
    mg = 9.81 * float(np.sum(M.load().body_mass))
    mean_load = float(np.mean((c["N_left"] + c["N_right"])[(t > 1.0) & (t < t[-1] - 1.5)]))
    check(f"{label}: ground reaction carries the body weight (mean sum of foot normal forces vs mg)", abs(mean_load / mg - 1) < 0.15,
          f"{mean_load:.0f} N vs mg {mg:.0f} N")
    # scenario phases measured on the log
    ph = c["phase"]
    def first(p):
        return int(np.argmax(ph == p))
    def last(p):
        return n - 1 - int(np.argmax(ph[::-1] == p))
    i0, i1, i2, i3 = first("walk1"), first("turn"), first("walk2"), last("walk2")
    x, y = c["base_x"], c["base_y"]
    d1 = float(np.hypot(x[i1] - x[i0], y[i1] - y[i0]))
    d2 = float(np.hypot(x[i3] - x[i2], y[i3] - y[i2]))
    # total path travelled in the walks (path length is not used; straight-line pelvis displacement is the stricter number)
    check(f"{label}: first walk covers at least 2 body lengths ({2*BODY_LENGTH:.2f} m)", d1 >= 2 * BODY_LENGTH,
          f"pelvis displacement {d1:.2f} m = {d1/BODY_LENGTH:.2f} body lengths, t {t[i0]:.1f} to {t[i1]:.1f} s")
    k = int(0.5 / dt)
    yaw_pre = float(np.mean(wrap(c["yaw_deg"][i1 - k:i1] - c["yaw_deg"][i1 - k])) + c["yaw_deg"][i1 - k])
    yaw_post = float(np.mean(wrap(c["yaw_deg"][i3 - k:i3] - c["yaw_deg"][i3 - k])) + c["yaw_deg"][i3 - k])
    turn = float(wrap(yaw_post - yaw_pre))
    check(f"{label}: heading changes by 90 deg within 15 deg", abs(turn - 90.0) <= 15.0, f"pelvis yaw {yaw_pre:.1f} -> {yaw_post:.1f} = {turn:.1f} deg")
    # travel direction (independent of pelvis yaw): bearing of the displacement in each walk
    b1 = float(np.degrees(np.arctan2(y[i1] - y[i0], x[i1] - x[i0])))
    b2 = float(np.degrees(np.arctan2(y[i3] - y[i2], x[i3] - x[i2])))
    check(f"{label}: direction of travel turns by 90 deg within 15 deg", abs(wrap(b2 - b1) - 90.0) <= 15.0, f"bearing {b1:.1f} -> {b2:.1f} deg")
    check(f"{label}: second walk covers at least 1 body length ({BODY_LENGTH:.2f} m) after the turn", d2 >= BODY_LENGTH,
          f"pelvis displacement {d2:.2f} m = {d2/BODY_LENGTH:.2f} body lengths, t {t[i2]:.1f} to {t[i3]:.1f} s")
    # effort logged and non-trivial
    taus = np.stack([c[k_] for k_ in c if k_.startswith("tau_")], 1)
    check(f"{label}: actuator effort logged for every actuator and non-zero", taus.shape[1] == 18 and float(np.abs(taus).max()) > 50.0,
          f"{taus.shape[1]} actuators, peak {np.abs(taus).max():.0f} N*m, mean sum |tau| {np.mean(c['sum_abs_effort']):.0f} N*m")
    fr = np.array([M.LEG_GAINS[n_][2] for n_ in M.LEG_JOINTS])
    check(f"{label}: torque stays inside the actuator limits", float(np.abs(taus).max()) <= 300.5)
    # initial state
    x0 = (c["base_x"][0], c["base_y"][0], c["base_z"][0], c["yaw_deg"][0])
    if nominal_qpos0 is not None:
        dd = np.array(x0) - np.array(nominal_qpos0)
        check(f"{label}: initial state differs from nominal", float(np.max(np.abs(dd[:3]))) > 0.003 or abs(dd[3]) > 1.0,
              f"d(x,y,z)=({dd[0]*1000:.1f},{dd[1]*1000:.1f},{dd[2]*1000:.1f}) mm, d(yaw)={dd[3]:.1f} deg")
    return dict(label=label, walk1_m=d1, walk2_m=d2, turn_deg=turn, bearing=(b1, b2), peak_tau=float(np.abs(taus).max()),
                touchdowns=(td_l, td_r), min_z=float(c["base_z"].min()), max_tilt=float(tilt.max()), start=x0)


# ----------------------------------------------------------------------------------------------- cut run
def verify_cut():
    rows, c = load("nominal_cut")
    t = c["t"]
    off = c["actuation_on"] == 0
    check("cut: the run contains an actuation-off interval", bool(off.any()))
    t_cut = float(t[off][0])
    j = int(np.argmax(off)) - 1
    check("cut: actuation is cut mid-stride (a swing foot in the air, walking phase)", 3.0 < t_cut < 6.0 and abs(c["N_left"][j] - c["N_right"][j]) > 400,
          f"t_cut = {t_cut:.2f} s; last loaded sample before the cut: N_left={c['N_left'][j]:.0f} N, N_right={c['N_right'][j]:.0f} N")
    taus = np.stack([c[k_][off] for k_ in c if k_.startswith("tau_")], 1)
    check("cut: every actuator force is exactly zero after the cut", float(np.abs(taus).max()) < 1e-6, f"max |tau| after cut = {np.abs(taus).max():.2e} N*m")
    check("cut: actuation never comes back on", bool(np.all(c["actuation_on"][np.argmax(off):] == 0)))
    after = (t > t_cut)
    fell = c["base_z"][after].min() < 0.5
    t_fall = float(t[after][np.argmax(c["base_z"][after] < 0.5)]) if fell else None
    check("cut: the body collapses once actuation is removed (gait was driven, not passive)", bool(fell), f"pelvis below 0.5 m at t = {t_fall}" if fell else "never fell")
    # in the actuated nominal run it did not fall (cross-check against the same time window)
    _, cn = load("nominal")
    win = (cn["t"] > t_cut) & (cn["t"] < t_cut + 3.0)
    check("cut: the same time window of the actuated run stays upright", float(cn["base_z"][win].min()) > 0.75, f"min pelvis z {cn['base_z'][win].min():.3f} m")
    # before the cut, the two runs are the same physics
    pre = t < t_cut - 0.02
    dev = float(np.max(np.abs(c["base_x"][pre] - cn["base_x"][: len(c["t"])][pre])))
    check("cut: before the cut the run is identical to the nominal run (deterministic physics)", dev < 1e-6, f"max deviation {dev:.2e} m")
    return dict(t_cut=t_cut, t_fall=t_fall)


def resim():
    from humanoid import sim
    from humanoid.controller import Feedback
    out = EVID / "_resim"
    r = sim.run(sim.VARIATIONS[0], out, fb=Feedback(), label="nominal", frames=False)
    a = list(csv.DictReader(open(out / "nominal.csv")))
    b = list(csv.DictReader(open(EVID / "nominal.csv")))
    dm = max(abs(float(x["base_x"]) - float(y["base_x"])) + abs(float(x["base_y"]) - float(y["base_y"])) for x, y in zip(a, b))
    check("resim: re-running the nominal scenario from scratch reproduces the logged trajectory", len(a) == len(b) and dm < 1e-4, f"max position difference {dm:.2e} m over {len(a)} samples")
    import shutil
    shutil.rmtree(out, ignore_errors=True)


def main():
    m = verify_model()
    verify_source()
    summ = {}
    nom0 = None
    for lab in RUNS:
        if not (EVID / f"{lab}.csv").exists():
            check(f"{lab}: log exists", False)
            continue
        r = verify_run(lab, nom0)
        if lab == "nominal":
            nom0 = r["start"]
        summ[lab] = r
    if (EVID / "nominal_cut.csv").exists():
        summ["cut"] = verify_cut()
    else:
        check("cut: log exists", False)
    if "--resim" in sys.argv:
        resim()
    ok = all(c_[1] for c_ in CHECKS)
    (EVID / "verification.json").write_text(json.dumps({"all_pass": ok, "n_checks": len(CHECKS), "n_pass": sum(c_[1] for c_ in CHECKS),
                                                       "checks": [{"name": a, "pass": b, "detail": d} for a, b, d in CHECKS], "runs": summ}, indent=1, default=float), encoding="utf-8")
    lines = [f"# Humanoid verification\n", f"{sum(c_[1] for c_ in CHECKS)} of {len(CHECKS)} checks pass.\n", "| Result | Check | Evidence |", "|-|-|-|"]
    lines += [f"| {'PASS' if b else '**FAIL**'} | {a} | {d} |" for a, b, d in CHECKS]
    (EVID / "verification.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"\n{sum(c_[1] for c_ in CHECKS)}/{len(CHECKS)} checks pass")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
