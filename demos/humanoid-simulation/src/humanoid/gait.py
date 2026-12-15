"""Footstep plan and divergent-component-of-motion (DCM) centre-of-mass plan for a linear inverted pendulum.

Pure functions of time. Nothing here touches the simulator.

Units and frame as model.py. Heading psi is rotation about +z (counter-clockwise = left turn).
"""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

G = 9.81


def _R(psi: float) -> np.ndarray:
    c, s = np.cos(psi), np.sin(psi)
    return np.array([[c, -s], [s, c]])


def min_jerk(s: float) -> float:
    s = min(max(s, 0.0), 1.0)
    return 10 * s**3 - 15 * s**4 + 6 * s**5


@dataclass
class GaitParams:
    step_time: float = 0.55
    ds_margin: float = 0.07       # both feet down this long around every support exchange
    lift: float = 0.07
    width: float = 0.19           # lateral distance between sole centres
    init_time: float = 0.9
    final_time: float = 1.2
    com_height: float = 1.0
    swing_sink: float = 0.004     # target sole this far below the floor at touchdown so the foot loads
    zmp_dx: float = -0.04         # support reference point in the foot frame (sole centre is 5 cm ahead of the ankle axis)


@dataclass
class Segment:
    steps: int
    length: float = 0.3           # midpoint advance per step
    dpsi: float = 0.0             # heading change per step (rad)


@dataclass
class Plan:
    p: GaitParams
    omega: float
    mid0: np.ndarray
    psi0: float
    c0: np.ndarray
    # per step k: stance foot xy, landing xy, yaw at landing, previous swing start xy/yaw, stance side (+1 left)
    stance_xy: list = field(default_factory=list)
    stance_zmp: list = field(default_factory=list)
    land_zmp: list = field(default_factory=list)
    land_xy: list = field(default_factory=list)
    land_yaw: list = field(default_factory=list)
    swing_start_xy: list = field(default_factory=list)
    swing_start_yaw: list = field(default_factory=list)
    stance_yaw: list = field(default_factory=list)
    stance_side: list = field(default_factory=list)
    mid_psi: list = field(default_factory=list)   # heading of the midpoint at the START of step k, plus the final one
    xi_start: list = field(default_factory=list)
    zmp_init: np.ndarray = None
    zmp_final: np.ndarray = None
    n: int = 0
    t_end: float = 0.0
    # derived: CoM state at the start of each segment (init, steps..., final)
    seg_c: list = field(default_factory=list)
    seg_v: list = field(default_factory=list)
    seg_xi: list = field(default_factory=list)

    def seg_bounds(self):
        p = self.p
        b = [0.0, p.init_time]
        for _ in range(self.n):
            b.append(b[-1] + p.step_time)
        b.append(b[-1] + p.final_time)
        return b


def make_plan(segments: list[Segment], p: GaitParams, c0_xy, mid0=(0.0, 0.0), psi0: float = 0.0) -> Plan:
    omega = np.sqrt(G / p.com_height)
    mid = np.array(mid0, dtype=float)
    psi = psi0
    dx = np.array([p.zmp_dx, 0.0])
    if c0_xy is None:
        c0_xy = mid + 0.0
        c0_xy = mid + _R(psi) @ dx
    c0 = np.array(c0_xy, dtype=float)
    plan = Plan(p, omega, mid.copy(), psi0, c0)
    # initial feet
    left = mid + _R(psi) @ np.array([0.0, p.width / 2])
    right = mid + _R(psi) @ np.array([0.0, -p.width / 2])
    stance = right.copy()           # first stance is the right foot, the left swings first
    stance_yaw = psi0
    swing_prev, swing_prev_yaw = left.copy(), psi0
    # step list (append a closing step with zero length so the feet end side by side)
    seq = []
    for seg in segments:
        seq += [(seg.length, seg.dpsi)] * seg.steps
    seq.append((0.0, 0.0))
    plan.mid_psi.append(psi)
    for k, (L, dpsi) in enumerate(seq):
        sigma = 1.0 if k % 2 == 0 else -1.0      # side of the LANDING foot: left on even k
        plan.stance_side.append(-sigma)
        plan.stance_xy.append(stance.copy())
        plan.stance_zmp.append(stance + _R(stance_yaw) @ dx)
        plan.stance_yaw.append(stance_yaw)
        plan.swing_start_xy.append(swing_prev.copy())
        plan.swing_start_yaw.append(swing_prev_yaw)
        mid = mid + _R(psi) @ np.array([L, 0.0])
        psi_new = psi + dpsi
        land = mid + _R(psi_new) @ np.array([0.0, sigma * p.width / 2])
        plan.land_xy.append(land.copy())
        plan.land_zmp.append(land + _R(psi_new) @ dx)
        plan.land_yaw.append(psi_new)
        # next step: the landed foot becomes the stance foot, the old stance foot swings
        swing_prev, swing_prev_yaw = stance.copy(), stance_yaw
        stance, stance_yaw = land.copy(), psi_new
        psi = psi_new
        plan.mid_psi.append(psi)
    plan.n = len(seq)
    plan.zmp_final = 0.5 * (plan.stance_zmp[-1] + plan.land_zmp[-1])
    # DCM backward recursion
    eT = np.exp(-omega * p.step_time)
    xi_end = plan.zmp_final.copy()
    xs = [None] * plan.n
    for k in range(plan.n - 1, -1, -1):
        zk = plan.stance_zmp[k]
        xi_start = zk + (xi_end - zk) * eT
        xs[k] = xi_start
        xi_end = xi_start
    plan.xi_start = xs
    # initial ZMP so that the DCM goes from c0 (at rest) to xi_start[0] during init_time
    e = np.exp(omega * p.init_time)
    plan.zmp_init = (xs[0] - c0 * e) / (1.0 - e)
    plan.t_end = plan.seg_bounds()[-1]
    # forward integration of the CoM at every segment start
    # The CoM is integrated from the DCM, which is stable (c' = omega (xi - c)); integrating the unstable
    # pendulum forward instead amplifies round-off by exp(omega t) and the plan diverges after about 11 s.
    plan.seg_xi = [c0.copy()] + [x.copy() for x in xs] + [plan.zmp_final.copy()]
    c = c0.copy()
    plan.seg_c.append(c.copy())
    b = plan.seg_bounds()
    for i in range(len(b) - 1):
        c, _ = _com_dcm(plan, i, b[i + 1] - b[i], c)
        plan.seg_c.append(c.copy())
    return plan


def _com_dcm(plan: Plan, i: int, tau: float, c_start: np.ndarray):
    """CoM and velocity inside segment i, tau seconds after its start, from the DCM at the start of the segment."""
    w = plan.omega
    z = _seg_zmp(plan, i)
    xi0 = plan.seg_xi[i]
    c = z + (c_start - z) * np.exp(-w * tau) + (xi0 - z) * np.sinh(w * tau)
    xi = z + (xi0 - z) * np.exp(w * tau)
    return c, w * (xi - c)


def _seg_zmp(plan: Plan, i: int) -> np.ndarray:
    if i == 0:
        return plan.zmp_init
    if i == plan.n + 1:
        return plan.zmp_final
    return plan.stance_zmp[i - 1]


def _lipm(c, v, z, w, dt):
    ch, sh = np.cosh(w * dt), np.sinh(w * dt)
    cn = z + (c - z) * ch + (v / w) * sh
    vn = w * (c - z) * sh + v * ch
    return cn, vn


def segment_index(plan: Plan, t: float) -> int:
    b = plan.seg_bounds()
    if t >= b[-1]:
        return len(b) - 2
    for i in range(len(b) - 1):
        if t < b[i + 1]:
            return i
    return len(b) - 2


def reference(plan: Plan, t: float) -> dict:
    """Open-loop reference at time t."""
    p, w = plan.p, plan.omega
    b = plan.seg_bounds()
    t = min(t, b[-1] - 1e-9)
    i = segment_index(plan, t)
    tau = t - b[i]
    z = _seg_zmp(plan, i)
    c, v = _com_dcm(plan, i, tau, plan.seg_c[i])
    # feet
    if i == 0:
        stance_k = 0
    elif i == plan.n + 1:
        stance_k = plan.n - 1
    else:
        stance_k = i - 1
    # default: both feet planted
    k = i - 1 if 1 <= i <= plan.n else None
    # Foot poses: left/right. Start from the initial feet and apply landed steps.
    left_xy, left_yaw, right_xy, right_yaw = _feet_at(plan, t)
    phase = 0.0
    swing_side = 0
    if 1 <= i <= plan.n:
        k = i - 1
        a, bb = p.ds_margin, p.step_time - p.ds_margin
        s = (tau - a) / (bb - a)
        if 0.0 < s < 1.0:
            phase = s
            sigma = -plan.stance_side[k]              # landing side
            swing_side = int(sigma)
    # pelvis heading: smooth between mid headings
    if i == 0:
        psi = plan.mid_psi[0]
    elif i == plan.n + 1:
        psi = plan.mid_psi[plan.n]
    else:
        k = i - 1
        u = tau / p.step_time
        psi = plan.mid_psi[k] + (plan.mid_psi[k + 1] - plan.mid_psi[k]) * (3 * u * u - 2 * u**3)
    zl = zr = 0.0
    if swing_side != 0:
        lift = p.lift * np.sin(np.pi * phase) ** 2
        sink = -p.swing_sink * min_jerk(phase)
        if swing_side > 0:
            zl = lift + sink
        else:
            zr = lift + sink
    return dict(t=t, seg=i, c=c, v=v, zmp=z, xi=c + v / w, psi=psi,
                left=np.array([left_xy[0], left_xy[1], zl]), left_yaw=left_yaw,
                right=np.array([right_xy[0], right_xy[1], zr]), right_yaw=right_yaw,
                swing_side=swing_side, phase=phase,
                stance_side=(plan.stance_side[stance_k] if plan.n else 0))


def _feet_at(plan: Plan, t: float):
    p = plan.p
    b = plan.seg_bounds()
    mid0, psi0 = plan.mid0, plan.psi0
    left = mid0 + _R(psi0) @ np.array([0.0, p.width / 2]); lyaw = psi0
    right = mid0 + _R(psi0) @ np.array([0.0, -p.width / 2]); ryaw = psi0
    for k in range(plan.n):
        t0 = b[1 + k]
        a = t0 + p.ds_margin
        e = t0 + p.step_time - p.ds_margin
        sigma = -plan.stance_side[k]            # landing foot side
        s = 0.0 if t <= a else (1.0 if t >= e else (t - a) / (e - a))
        sj = min_jerk(s)
        xy = plan.swing_start_xy[k] + sj * (plan.land_xy[k] - plan.swing_start_xy[k])
        yaw = plan.swing_start_yaw[k] + sj * (plan.land_yaw[k] - plan.swing_start_yaw[k])
        if s <= 0.0 and t < a:
            if t < t0:
                break
            # not yet started: the swinging foot is at its start pose (already in left/right)
            break
        if sigma > 0:
            left, lyaw = xy, yaw
        else:
            right, ryaw = xy, yaw
        if s < 1.0:
            break
    return left, lyaw, right, ryaw
