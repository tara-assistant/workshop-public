"""Walking controller: plan -> pelvis/foot targets -> IK -> joint position targets for PD actuators.

The controller reads measured simulator state (base pose, velocity, centre of mass) for feedback and writes
only data.ctrl. It never writes qpos/qvel/xfrc_applied.
"""
from __future__ import annotations

from dataclasses import dataclass

import mujoco
import numpy as np

from . import gait as G
from . import model as M
from .ik import LegIK, quat_from_yaw_tilt, rot_z


@dataclass
class Feedback:
    k_tilt_pitch: float = 0.0      # pelvis pitch command from measured pelvis pitch
    k_tilt_roll: float = 0.0
    k_com_p: float = 0.0           # virtual ZMP shift from CoM position error (m of zmp per m)
    k_com_d: float = 0.0           # ... from CoM velocity error (m of zmp per m/s)
    k_pos: float = 0.0             # pelvis command shifted by -k_pos * (measured CoM - planned CoM)
    k_vel: float = 0.0             # ... and by -k_vel * (measured CoM velocity - planned velocity)
    k_swing: float = 0.0           # 1 = the swing leg is solved against the measured pelvis pose, so the foot lands on the planned spot
    k_swing_pos: float = 0.0
    k_swing_tilt: float = 0.0
    vel_ff: float = 1.0            # add kv/kp * planned joint velocity to the position target (cancels the actuator damping lag)
    ff_mode: int = 2               # 1 = gravity + CoM acceleration feedforward; 2 = full inverse dynamics incl. swing-leg motion
    k_yaw: float = 1.0             # 1 = use measured pelvis/foot yaw so yaw error does not accumulate step to step
    arm_swing: float = 1.2         # rad of shoulder pitch per metre of foot advance


class Walker:
    def __init__(self, model: mujoco.MjModel, plan: G.Plan, fb: Feedback | None = None):
        self.m = model
        self.plan = plan
        self.fb = fb or Feedback()
        self.ik = LegIK(model)
        self.act = {model.actuator(i).name: i for i in range(model.nu)}
        self.q = {s: np.array([0.0, 0.0, -0.45, 0.9, -0.45, 0.0]) for s in ("L", "R")}
        self.off = np.zeros(2)
        self.last_ik_err = 0.0
        # virtual LIPM for CoM feedback
        self.vc = None
        self.vv = None
        self.zshift = np.zeros(2)
        self.t_prev = None
        self.mass = float(np.sum(model.body_mass))
        self.use_ff = True
        self.kp = np.array([model.actuator_gainprm[i, 0] for i in range(model.nu)])
        self.dof_of_act = np.array([model.jnt_dofadr[model.actuator_trnid[i, 0]] for i in range(model.nu)])
        self.tau_ff = np.zeros(model.nu)
        self.jq_adr = np.array([model.jnt_qposadr[model.actuator_trnid[i, 0]] for i in range(model.nu)])
        self.hist = []
        self.h_dt = 0.01
        self.qd_est = np.zeros(model.nu)
        self.qdd_est = np.zeros(model.nu)
        self.kv = np.array([-model.actuator_biasprm[i, 2] for i in range(model.nu)])
        self._init_nominal()

    # ------------------------------------------------------------------ nominal pose
    def _foot_R(self, yaw: float) -> np.ndarray:
        return rot_z(yaw)

    def _targets(self, ref: dict):
        arm = {}
        psi = ref["psi"]
        # foot advance along the heading (for arm swing)
        R = rot_z(psi)[:2, :2]
        cxy = ref["c"]
        fl = R.T @ (ref["left"][:2] - cxy)[:2]
        fr = R.T @ (ref["right"][:2] - cxy)[:2]
        k = self.fb.arm_swing
        arm["L"] = np.array([-k * fr[0], 0.10, -0.35])
        arm["R"] = np.array([-k * fl[0], -0.10, -0.35])
        return arm

    def _init_nominal(self):
        ref = G.reference(self.plan, 0.0)
        arm = self._targets(ref)
        pelvis_xy = ref["c"].copy()
        for _ in range(6):
            self._solve_all(ref, pelvis_xy, arm, tilt=(0.0, 0.0), iters=30)
            com = self.ik.com_xy({s: arm[s] for s in arm})
            self.off = com[:2] - pelvis_xy
            pelvis_xy = ref["c"] - self.off
        self.pelvis0 = np.array([pelvis_xy[0], pelvis_xy[1], M.PELVIS_Z0])
        self.arm_q0 = arm
        self.q0 = {s: self.q[s].copy() for s in self.q}
        self.com_z0 = float(self.ik.com_xy()[2])

    def _gravity_ff(self, ref, arm):
        """Feedforward joint torque that holds the desired pose against gravity with the body weight carried by the feet."""
        m, d = self.ik.m, self.ik.d
        R = rot_z(ref["psi"])[:2, :2]
        yl = (R.T @ ref["left"][:2])[1]
        yr = (R.T @ ref["right"][:2])[1]
        cy = (R.T @ ref["c"])[1]
        if ref["swing_side"] > 0:
            wl = 0.0
        elif ref["swing_side"] < 0:
            wl = 1.0
        else:
            wl = float(np.clip((cy - yr) / max(yl - yr, 1e-6), 0.0, 1.0))
        d.qvel[:] = 0.0
        d.qacc[:] = 0.0
        d.qfrc_applied[:] = 0.0
        mujoco.mj_kinematics(m, d)
        mujoco.mj_comPos(m, d)
        for side, w, yawk in (("L", wl, "left_yaw"), ("R", 1.0 - wl, "right_yaw")):
            if w <= 0.0:
                continue
            sid = self.ik.site[side]
            pt = d.site_xpos[sid] + rot_z(ref[yawk]) @ np.array([self.plan.p.zmp_dx, 0.0, 0.0])
            body = m.site_bodyid[sid]
            acc = self.plan.omega ** 2 * (ref["c"] - ref["zmp"])
            mujoco.mj_applyFT(m, d, np.array([self.mass * acc[0] * w, self.mass * acc[1] * w, self.mass * 9.81 * w]), np.zeros(3), pt, int(body), d.qfrc_applied)
        mujoco.mj_inverse(m, d)
        tau = (d.qfrc_inverse - d.qfrc_applied)[self.dof_of_act].copy()
        return tau

    def _update_hist(self, t):
        qa = self.ik.d.qpos[self.jq_adr].copy()
        self.hist.append((t, qa))
        self.hist = self.hist[-12:]
        n = int(round(self.h_dt / self.m.opt.timestep))
        if len(self.hist) >= 2 * n + 1:
            t0, q0 = self.hist[-1]
            t1, q1 = self.hist[-1 - n]
            t2, q2 = self.hist[-1 - 2 * n]
            h = t0 - t1
            self.qd_est = (q0 - q1) / h
            self.qdd_est = (q0 - 2 * q1 + q2) / (h * h)
        elif len(self.hist) > n:
            self.qd_est = (self.hist[-1][1] - self.hist[-1 - n][1]) / (self.hist[-1][0] - self.hist[-1 - n][0])

    def _inverse_dynamics_ff(self, ref, arm, t):
        """Joint torques for the planned motion: mj_inverse at the planned pose with planned velocities and accelerations
        (base from the CoM plan, joints from finite differences of the IK solutions); the ground wrench that the model
        needs at the root is applied at the stance foot/feet and taken out again, leaving the actuator torque."""
        m, d = self.ik.m, self.ik.d
        qd, qdd = self.qd_est, self.qdd_est
        d.qvel[:] = 0.0
        d.qacc[:] = 0.0
        d.qfrc_applied[:] = 0.0
        acc = self.plan.omega ** 2 * (ref["c"] - ref["zmp"])
        d.qvel[0:2] = ref["v"]
        d.qacc[0:2] = acc
        d.qvel[self.dof_of_act] = qd
        d.qacc[self.dof_of_act] = qdd
        mujoco.mj_kinematics(m, d)
        mujoco.mj_comPos(m, d)
        mujoco.mj_inverse(m, d)
        need = d.qfrc_inverse.copy()
        # support weights (left foot share)
        R = rot_z(ref["psi"])[:2, :2]
        yl = (R.T @ ref["left"][:2])[1]
        yr = (R.T @ ref["right"][:2])[1]
        cy = (R.T @ ref["c"])[1]
        if ref["swing_side"] > 0:
            wl = 0.0
        elif ref["swing_side"] < 0:
            wl = 1.0
        else:
            wl = float(np.clip((cy - yr) / max(yl - yr, 1e-6), 0.0, 1.0))
        feet = []
        for side, w, yawk in (("L", wl, "left_yaw"), ("R", 1.0 - wl, "right_yaw")):
            if w > 0.0:
                sid = self.ik.site[side]
                pt = d.site_xpos[sid] + rot_z(ref[yawk]) @ np.array([self.plan.p.zmp_dx, 0.0, 0.0])
                feet.append((w, pt, int(m.site_bodyid[sid])))
        P = sum(w * pt for w, pt, _ in feet)
        body0 = feet[0][2]
        A = np.zeros((6, 6))
        tmp = np.zeros(m.nv)
        for j in range(6):
            f = np.zeros(3)
            tq = np.zeros(3)
            (f if j < 3 else tq)[j % 3] = 1.0
            tmp[:] = 0.0
            mujoco.mj_applyFT(m, d, f, tq, P, body0, tmp)
            A[:, j] = tmp[0:6]
        W = np.linalg.solve(A, need[0:6])
        F, T = W[0:3], W[3:6]
        d.qfrc_applied[:] = 0.0
        for w, pt, body in feet:
            mujoco.mj_applyFT(m, d, w * F, w * T, pt, body, d.qfrc_applied)
        self.last_wrench = W
        return (need - d.qfrc_applied)[self.dof_of_act].copy()

    def initial_qpos(self) -> np.ndarray:
        qp = np.zeros(self.m.nq)
        qp[0:3] = self.pelvis0
        qp[3:7] = quat_from_yaw_tilt(self.plan.psi0)
        for s in ("L", "R"):
            qp[self.ik.qadr[s]] = self.q0[s]
            qp[self.ik.arm_adr[s]] = self.arm_q0[s]
        return qp

    # ------------------------------------------------------------------ per tick
    def _solve_all(self, ref, pelvis_xy, arm, tilt, iters=6, meas=None):
        pelvis = np.array([pelvis_xy[0], pelvis_xy[1], M.PELVIS_Z0])
        err = 0.0
        for s, key, yk in (("L", "left", "left_yaw"), ("R", "right", "right_yaw")):
            w = 0.0 if meas is None else meas["w"][s]
            psi = ref["psi"] + w * meas["dyaw"] if w else ref["psi"]
            roll = tilt[0] + w * (meas["roll"] - tilt[0]) if w else tilt[0]
            pitch = tilt[1] + w * (meas["pitch"] - tilt[1]) if w else tilt[1]
            pel = pelvis + w * (meas["pos"] - pelvis) if w else pelvis
            quat = quat_from_yaw_tilt(psi, roll=roll, pitch=pitch)
            q, e = self.ik.solve(s, pel, quat, ref[key], self._foot_R(ref[yk]), self.q[s], iters=iters)
            self.q[s] = q
            err = max(err, e)
        self.last_ik_err = err

    def _swing_weight(self, ref, t):
        """1 while a foot is in the air, ramped over the double-support margin so the targets never jump."""
        w = {"L": 0.0, "R": 0.0}
        i = ref["seg"]
        if 1 <= i <= self.plan.n:
            p = self.plan.p
            k = i - 1
            tau = t - self.plan.seg_bounds()[i]
            a, b = p.ds_margin, p.step_time - p.ds_margin
            if tau < a:
                x = tau / a
            elif tau > b:
                x = (p.step_time - tau) / (p.step_time - b)
            else:
                x = 1.0
            x = float(np.clip(x, 0.0, 1.0))
            x = x * x * (3 - 2 * x)
            land = "L" if -self.plan.stance_side[k] > 0 else "R"
            w[land] = x
        return w

    def control(self, data: mujoco.MjData, t: float):
        ref = G.reference(self.plan, t)
        arm = self._targets(ref)
        fb = self.fb
        c_ref = ref["c"]
        # CoM feedback through a virtual pendulum driven by a shifted ZMP
        if fb.k_com_p or fb.k_com_d:
            com = data.subtree_com[1][:2]
            vel = data.subtree_linvel[1][:2] if hasattr(data, "subtree_linvel") else np.zeros(2)
            dt = self.m.opt.timestep if self.t_prev is None else t - self.t_prev
            if self.vc is None:
                self.vc, self.vv = c_ref.copy(), ref["v"].copy()
            zmp_cmd = ref["zmp"] + fb.k_com_p * (com - self.vc) + fb.k_com_d * (vel - self.vv)
            w = self.plan.omega
            acc = w * w * (self.vc - zmp_cmd)
            self.vv = self.vv + acc * dt
            self.vc = self.vc + self.vv * dt
            c_ref = self.vc
            self.zshift = zmp_cmd - ref["zmp"]
        self.t_prev = t
        # pelvis tilt command from measured pelvis orientation
        R = data.xmat[self.m.body("pelvis").id].reshape(3, 3)
        Rh = rot_z(ref["psi"]).T @ R
        pitch = float(np.arctan2(-Rh[2, 0], Rh[2, 2]))
        roll = float(np.arctan2(Rh[2, 1], Rh[2, 2]))
        tilt = (-fb.k_tilt_roll * roll, -fb.k_tilt_pitch * pitch)
        pelvis_xy = c_ref - self.off
        if fb.k_pos or fb.k_vel:
            mujoco.mj_subtreeVel(self.m, data)
            corr = fb.k_pos * (data.subtree_com[1][:2] - c_ref) + fb.k_vel * (data.subtree_linvel[1][:2] - ref["v"])
            n = float(np.linalg.norm(corr))
            if n > 0.08:
                corr *= 0.08 / n
            pelvis_xy = pelvis_xy - corr
        meas = None
        if fb.k_swing:
            yaw_m = float(np.arctan2(R[1, 0], R[0, 0]))
            dyaw = (yaw_m - ref["psi"] + np.pi) % (2 * np.pi) - np.pi
            cmd = np.array([pelvis_xy[0], pelvis_xy[1], M.PELVIS_Z0])
            meas = {"pos": cmd + fb.k_swing_pos * (data.qpos[0:3] - cmd), "dyaw": dyaw,
                    "roll": tilt[0] + fb.k_swing_tilt * (roll - tilt[0]), "pitch": tilt[1] + fb.k_swing_tilt * (pitch - tilt[1]),
                    "w": self._swing_weight(ref, t)}
        self._solve_all(ref, pelvis_xy, arm, tilt, meas=meas)
        com = self.ik.com_xy({s: arm[s] for s in arm})
        self.off = com[:2] - pelvis_xy
        ctrl = np.zeros(self.m.nu)
        self.tau_ff = (self._inverse_dynamics_ff(ref, arm, t) if fb.ff_mode == 2 else self._gravity_ff(ref, arm)) if self.use_ff else np.zeros(self.m.nu)
        for s in ("L", "R"):
            for j, name in enumerate(M.LEG_JOINTS):
                ctrl[self.act[f"{name}_{s}"]] = self.q[s][j]
            for j, name in enumerate(M.ARM_JOINTS):
                ctrl[self.act[f"{name}_{s}"]] = arm[s][j]
        self._update_hist(t)
        ctrl = ctrl + self.tau_ff / self.kp + (self.kv / self.kp) * self.qd_est * fb.vel_ff
        return ctrl, ref
