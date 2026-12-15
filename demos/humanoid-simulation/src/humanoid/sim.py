"""Scenario runner: builds the plan, steps MuJoCo, logs state, contacts, effort and resets.

Only mj_step advances the state. The initial condition is written once before the first step. There is no mocap,
no equality constraint, no applied external force and no reset after t = 0; the log records these facts.
"""
from __future__ import annotations

import csv
import json
import time
from dataclasses import dataclass, field
from pathlib import Path

import mujoco
import numpy as np

from . import gait as G
from . import model as M
from .controller import Feedback, Walker

STATURE_M = 1.73             # standing height with straight legs; "body length" in the brief
LOG_HZ = 100
FRAME_HZ = 50

WALK1_STEPS = 15            # 15 x 0.30 m planned; measured pelvis travel must be >= 2 body lengths (3.46 m)
TURN_STEPS = 6               # 6 x 15 deg = 90 deg
TURN_STEP_LEN = 0.10
WALK2_STEPS = 8             # 8 x 0.30 m planned; measured pelvis travel must be >= 1 body length (1.73 m)
STEP_LEN = 0.30
GAIT_KW: dict = {}           # overrides for GaitParams (step_time, ds_margin, lift, width ...)


@dataclass
class Variation:
    name: str
    seed: int = 0
    dx: float = 0.0           # pelvis offset (m)
    dy: float = 0.0
    dz: float = 0.0
    dyaw_deg: float = 0.0
    joint_noise: float = 0.0  # rad, uniform on leg joints


VARIATIONS = [
    Variation("nominal", 0),
    Variation("var1", 1, dx=0.010, dy=-0.008, dz=0.004, dyaw_deg=2.0, joint_noise=0.01),
    Variation("var2", 2, dx=-0.012, dy=0.010, dz=-0.002, dyaw_deg=-2.5, joint_noise=0.015),
    Variation("var3", 3, dx=0.006, dy=0.012, dz=0.006, dyaw_deg=1.5, joint_noise=0.02),
]


def disable_actuation(model: mujoco.MjModel) -> None:
    """Remove all actuator force: a position actuator makes gain*ctrl + bias0 + bias1*q + bias2*qdot."""
    model.actuator_gainprm[:, 0] = 0.0
    model.actuator_biasprm[:, 0:3] = 0.0


def scenario_segments() -> list[G.Segment]:
    return [
        G.Segment(WALK1_STEPS, STEP_LEN, 0.0),
        G.Segment(TURN_STEPS, TURN_STEP_LEN, np.radians(15.0)),
        G.Segment(WALK2_STEPS, STEP_LEN, 0.0),
    ]


def build(fb: Feedback | None = None):
    model = M.load()
    probe = G.make_plan([], G.GaitParams(com_height=1.0), None)
    z = Walker(model, probe).com_z0
    params = G.GaitParams(com_height=z, **GAIT_KW)
    plan = G.make_plan(scenario_segments(), params, None)
    return model, plan


def phase_name(plan: G.Plan, t: float) -> str:
    b = plan.seg_bounds()
    if t < b[1]:
        return "init"
    k = int((t - b[1]) // plan.p.step_time)
    if k >= plan.n:
        return "stop"
    if k < WALK1_STEPS:
        return "walk1"
    if k < WALK1_STEPS + TURN_STEPS:
        return "turn"
    if k < WALK1_STEPS + TURN_STEPS + WALK2_STEPS:
        return "walk2"
    return "stop"


def quat_yaw(q) -> float:
    w, x, y, z = q
    return float(np.arctan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z)))


def foot_contacts(model, data, ids):
    """Normal force on each foot from floor contacts; plus whether any NON-foot geom touches the floor."""
    floor = ids["floor"]
    f6 = np.zeros(6)
    n = {"L": 0.0, "R": 0.0}
    cnt = {"L": 0, "R": 0}
    other = False
    for i in range(data.ncon):
        c = data.contact[i]
        g1, g2 = int(c.geom1), int(c.geom2)
        if floor not in (g1, g2):
            continue
        g = g2 if g1 == floor else g1
        if g == ids["foot_L"] or g == ids["foot_R"]:
            s = "L" if g == ids["foot_L"] else "R"
            mujoco.mj_contactForce(model, data, i, f6)
            n[s] += float(f6[0])
            cnt[s] += 1
        else:
            other = True
    return n, cnt, other


def run(var: Variation, out_dir: Path, disable_at: float | None = None, fb: Feedback | None = None,
        t_extra: float = 1.0, frames: bool = True, label: str | None = None) -> dict:
    label = label or var.name
    out_dir.mkdir(parents=True, exist_ok=True)
    model, plan = build(fb)
    walker = Walker(model, plan, fb)
    data = mujoco.MjData(model)
    qpos0 = walker.initial_qpos()
    rng = np.random.default_rng(var.seed)
    # initial state variation: pelvis offset/yaw and leg joint noise, then forward kinematics once
    qpos0[0] += var.dx
    qpos0[1] += var.dy
    qpos0[2] += var.dz
    yaw0 = np.radians(var.dyaw_deg)
    from .ik import quat_from_yaw_tilt
    qpos0[3:7] = quat_from_yaw_tilt(plan.psi0 + yaw0)
    for s in ("L", "R"):
        qpos0[walker.ik.qadr[s]] += rng.uniform(-var.joint_noise, var.joint_noise, 6)
    data.qpos[:] = qpos0
    mujoco.mj_forward(model, data)
    ids = {"floor": model.geom("floor").id, "foot_L": model.geom("foot_L").id, "foot_R": model.geom("foot_R").id}
    pelvis_id = model.body("pelvis").id
    act_names = [model.actuator(i).name for i in range(model.nu)]
    jnt_names = [model.joint(int(model.actuator_trnid[i, 0])).name for i in range(model.nu)]
    jadr = [int(model.jnt_qposadr[model.actuator_trnid[i, 0]]) for i in range(model.nu)]
    vadr = [int(model.jnt_dofadr[model.actuator_trnid[i, 0]]) for i in range(model.nu)]
    dt = model.opt.timestep
    t_end = plan.t_end + t_extra
    n_steps = int(round(t_end / dt))
    log_every = int(round(1.0 / (LOG_HZ * dt)))
    frame_every = int(round(1.0 / (FRAME_HZ * dt)))
    body_ids = [i for i in range(1, model.nbody)]
    cols = ["t", "phase", "actuation_on", "base_x", "base_y", "base_z", "qw", "qx", "qy", "qz", "yaw_deg", "pitch_deg", "roll_deg",
            "vx", "vy", "vz", "com_x", "com_y", "com_z", "cref_x", "cref_y", "zmp_ref_x", "zmp_ref_y",
            "N_left", "N_right", "n_contacts_left", "n_contacts_right", "nonfoot_floor_contact", "max_xfrc_applied", "mocap_bodies", "resets",
            "sum_abs_effort", "max_abs_effort",
            "footL_x", "footL_y", "footL_z", "footL_yaw", "footR_x", "footR_y", "footR_z", "footR_yaw",
            "refL_x", "refL_y", "refL_yaw", "refR_x", "refR_y", "refR_yaw"]
    cols += [f"q_{n}" for n in jnt_names] + [f"ctrl_{n}" for n in act_names] + [f"tau_{n}" for n in act_names]
    rows = []
    frame_list = []
    cut_done = False
    fell_at = None
    max_xfrc = 0.0
    t_wall = time.time()
    for i in range(n_steps):
        t = data.time
        if disable_at is not None and not cut_done and t >= disable_at:
            disable_actuation(model)
            cut_done = True
        ctrl, ref = walker.control(data, t)
        data.ctrl[:] = ctrl
        mujoco.mj_step(model, data)
        max_xfrc = max(max_xfrc, float(np.max(np.abs(data.xfrc_applied))))
        if fell_at is None and (data.qpos[2] < 0.5):
            fell_at = float(data.time)
        if i % log_every == 0:
            R = data.xmat[pelvis_id].reshape(3, 3)
            yaw = quat_yaw(data.qpos[3:7])
            n, cnt, other = foot_contacts(model, data, ids)
            com = data.subtree_com[1]
            tau = data.actuator_force
            rows.append([round(float(data.time), 4), phase_name(plan, data.time), int(not cut_done), *data.qpos[0:3], *data.qpos[3:7],
                         np.degrees(yaw), np.degrees(np.arctan2(-R[2, 0], R[2, 2])), np.degrees(np.arctan2(R[2, 1], R[2, 2])),
                         *data.qvel[0:3], *com, ref["c"][0], ref["c"][1], ref["zmp"][0], ref["zmp"][1],
                         n["L"], n["R"], cnt["L"], cnt["R"], int(other), max_xfrc, int(model.nmocap), 0,
                         float(np.sum(np.abs(tau))), float(np.max(np.abs(tau))),
                         *data.geom_xpos[ids["foot_L"]], float(np.degrees(np.arctan2(data.geom_xmat[ids["foot_L"]][3], data.geom_xmat[ids["foot_L"]][0]))),
                         *data.geom_xpos[ids["foot_R"]], float(np.degrees(np.arctan2(data.geom_xmat[ids["foot_R"]][3], data.geom_xmat[ids["foot_R"]][0]))),
                         ref["left"][0], ref["left"][1], float(np.degrees(ref["left_yaw"])), ref["right"][0], ref["right"][1], float(np.degrees(ref["right_yaw"])),
                         *[data.qpos[a] for a in jadr], *ctrl, *tau])
        if frames and i % frame_every == 0:
            frame_list.append([round(float(data.time), 3)] + [round(float(v), 4) for b in body_ids for v in (*data.xpos[b], *data.xquat[b])])
        if fell_at is not None and data.time > fell_at + 2.0:
            break
    wall = time.time() - t_wall
    # write
    csv_path = out_dir / f"{label}.csv"
    with open(csv_path, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(cols)
        for r in rows:
            w.writerow([f"{v:.5g}" if isinstance(v, float) else v for v in r])
    if frames:
        (out_dir / f"{label}.frames.json").write_text(json.dumps({"fps": FRAME_HZ, "bodies": [model.body(b).name for b in body_ids], "frames": frame_list}, separators=(",", ":")), encoding="utf-8")
    return {"label": label, "csv": str(csv_path), "rows": len(rows), "wall_s": round(wall, 2), "sim_s": round(float(data.time), 3),
            "fell_at": fell_at, "disable_at": disable_at, "max_xfrc_applied": max_xfrc, "nmocap": int(model.nmocap), "neq": int(model.neq),
            "plan": {"t_end": plan.t_end, "steps": plan.n, "step_time": plan.p.step_time}}
