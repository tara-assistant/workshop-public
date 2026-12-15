"""Numeric leg inverse kinematics using MuJoCo Jacobians (damped least squares).

It runs on a private MjData copy (kinematics only). The real simulation never reads or writes it.
"""
from __future__ import annotations

import mujoco
import numpy as np

from . import model as M


def quat_from_yaw_tilt(yaw: float, roll: float = 0.0, pitch: float = 0.0) -> np.ndarray:
    q = np.zeros(4)
    R = rot_z(yaw) @ rot_y(pitch) @ rot_x(roll)
    mujoco.mju_mat2Quat(q, R.reshape(9))
    return q


def rot_z(a: float) -> np.ndarray:
    c, s = np.cos(a), np.sin(a)
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1.0]])


def rot_y(a: float) -> np.ndarray:
    c, s = np.cos(a), np.sin(a)
    return np.array([[c, 0, s], [0, 1.0, 0], [-s, 0, c]])


def rot_x(a: float) -> np.ndarray:
    c, s = np.cos(a), np.sin(a)
    return np.array([[1.0, 0, 0], [0, c, -s], [0, s, c]])


def rot_err(R_target: np.ndarray, R_cur: np.ndarray) -> np.ndarray:
    E = R_target @ R_cur.T
    v = 0.5 * np.array([E[2, 1] - E[1, 2], E[0, 2] - E[2, 0], E[1, 0] - E[0, 1]])
    return v


class LegIK:
    def __init__(self, model: mujoco.MjModel):
        # private copy of the same model with contacts and actuators off: kinematics and statics only
        self.m = M.load()
        self.m.opt.disableflags |= int(mujoco.mjtDisableBit.mjDSBL_CONTACT) | int(mujoco.mjtDisableBit.mjDSBL_ACTUATION)
        model = self.m
        self.d = mujoco.MjData(model)
        self.cols = {}
        self.qadr = {}
        self.site = {}
        self.lo = {}
        self.hi = {}
        for side in ("L", "R"):
            ids = [model.joint(f"{n}_{side}").id for n in M.LEG_JOINTS]
            self.cols[side] = np.array([model.jnt_dofadr[i] for i in ids])
            self.qadr[side] = np.array([model.jnt_qposadr[i] for i in ids])
            self.site[side] = model.site(f"sole_{side}").id
            self.lo[side] = np.array([model.jnt_range[i][0] for i in ids])
            self.hi[side] = np.array([model.jnt_range[i][1] for i in ids])
        self.arm_adr = {}
        for side in ("L", "R"):
            self.arm_adr[side] = np.array([model.jnt_qposadr[model.joint(f"{n}_{side}").id] for n in M.ARM_JOINTS])
        self.jp = np.zeros((3, model.nv))
        self.jr = np.zeros((3, model.nv))

    def set_pelvis(self, pos, quat):
        self.d.qpos[0:3] = pos
        self.d.qpos[3:7] = quat

    def solve(self, side: str, pelvis_pos, pelvis_quat, foot_pos, foot_R, q0, iters: int = 6):
        d, m = self.d, self.m
        d.qpos[0:3] = pelvis_pos
        d.qpos[3:7] = pelvis_quat
        q = np.array(q0, dtype=float)
        adr, cols, sid = self.qadr[side], self.cols[side], self.site[side]
        for _ in range(iters):
            d.qpos[adr] = q
            mujoco.mj_kinematics(m, d)
            mujoco.mj_comPos(m, d)
            cur_p = d.site_xpos[sid]
            cur_R = d.site_xmat[sid].reshape(3, 3)
            e = np.concatenate([foot_pos - cur_p, rot_err(foot_R, cur_R)])
            if np.max(np.abs(e)) < 1e-6:
                break
            mujoco.mj_jacSite(m, d, self.jp, self.jr, sid)
            J = np.vstack([self.jp[:, cols], self.jr[:, cols]])
            dq = J.T @ np.linalg.solve(J @ J.T + 1e-6 * np.eye(6), e)
            q = np.clip(q + dq, self.lo[side], self.hi[side])
        d.qpos[adr] = q
        return q, float(np.max(np.abs(e)))

    def com_xy(self, arm_q: dict | None = None):
        """Whole-body CoM (world) of the IK copy at its current joint values."""
        d, m = self.d, self.m
        if arm_q:
            for side, v in arm_q.items():
                d.qpos[self.arm_adr[side]] = v
        mujoco.mj_kinematics(m, d)
        mujoco.mj_comPos(m, d)
        return d.subtree_com[1].copy()
