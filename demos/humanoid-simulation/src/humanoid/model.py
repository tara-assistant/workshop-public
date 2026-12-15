"""Procedural humanoid MJCF (original work, no third-party model).

Units: metres, kilograms, seconds, radians, newton-metres.
Frame: x forward, y left, z up. Positive rotation about +y moves a hanging limb BACKWARD,
so hip flexion (thigh forward) is a negative hip_pitch and knee flexion is a positive knee angle.
"""
from __future__ import annotations

import mujoco

TIMESTEP = 0.002
GRAVITY = (0.0, 0.0, -9.81)

# geometry
THIGH = 0.42
SHIN = 0.42
ANKLE_H = 0.07          # ankle joint height above the sole
HIP_Y = 0.09            # hip joint lateral offset from the pelvis centre
HIP_DROP = 0.06         # hip joint below the pelvis origin
SOLE_CENTRE_X = 0.05    # sole centre ahead of the ankle axis
PELVIS_Z0 = 0.86        # standing pelvis height (knees bent)

LEG_JOINTS = ["hip_yaw", "hip_roll", "hip_pitch", "knee", "ankle_pitch", "ankle_roll"]
ARM_JOINTS = ["shoulder_pitch", "shoulder_roll", "elbow"]

# (kp N*m/rad, kv N*m*s/rad, torque limit N*m, range lo, range hi)
LEG_GAINS = {
    "hip_yaw": (1200, 60, 150, -0.7, 0.7),
    "hip_roll": (1500, 60, 250, -0.6, 0.6),
    "hip_pitch": (2000, 80, 300, -1.9, 0.9),
    "knee": (2000, 80, 300, 0.0, 2.4),
    "ankle_pitch": (3500, 150, 220, -0.9, 0.9),
    "ankle_roll": (3500, 150, 180, -0.5, 0.5),
}
ARM_GAINS = {
    "shoulder_pitch": (60, 6, 40, -2.0, 2.0),
    "shoulder_roll": (60, 6, 40, -1.5, 1.5),
    "elbow": (60, 6, 40, -2.2, 0.1),
}


def _leg(side: str, s: float) -> str:
    """side 'L'/'R', s = +1 left / -1 right."""
    j = []
    for name, ax in zip(LEG_JOINTS[:3], ["0 0 1", "1 0 0", "0 1 0"]):
        kp, kv, fr, lo, hi = LEG_GAINS[name]
        j.append(f'<joint name="{name}_{side}" type="hinge" axis="{ax}" range="{lo} {hi}" damping="0.5" armature="0.04"/>')
    joints_hip = "\n          ".join(j)
    kp, kv, fr, lo, hi = LEG_GAINS["knee"]
    knee = f'<joint name="knee_{side}" type="hinge" axis="0 1 0" range="{lo} {hi}" damping="0.5" armature="0.04"/>'
    kp, kv, fr, lo, hi = LEG_GAINS["ankle_pitch"]
    ap = f'<joint name="ankle_pitch_{side}" type="hinge" axis="0 1 0" range="{lo} {hi}" damping="0.3" armature="0.02"/>'
    kp, kv, fr, lo, hi = LEG_GAINS["ankle_roll"]
    ar = f'<joint name="ankle_roll_{side}" type="hinge" axis="1 0 0" range="{lo} {hi}" damping="0.3" armature="0.02"/>'
    return f'''
      <body name="thigh_{side}" pos="0 {s * HIP_Y} {-HIP_DROP}">
          {joints_hip}
          <geom name="thigh_{side}" type="capsule" fromto="0 0 0 0 0 {-THIGH}" size="0.06" mass="5" class="body"/>
        <body name="shin_{side}" pos="0 0 {-THIGH}">
          {knee}
          <geom name="shin_{side}" type="capsule" fromto="0 0 0 0 0 {-SHIN}" size="0.05" mass="2.5" class="body"/>
          <body name="foot_{side}" pos="0 0 {-SHIN}">
            {ap}
            {ar}
            <geom name="foot_{side}" type="box" size="0.12 0.05 0.02" pos="{SOLE_CENTRE_X} 0 {-ANKLE_H + 0.02}" mass="1.4" class="foot"/>
            <site name="sole_{side}" pos="{SOLE_CENTRE_X} 0 {-ANKLE_H}" size="0.01"/>
          </body>
        </body>
      </body>'''


def _arm(side: str, s: float) -> str:
    jn = []
    for name, ax in zip(ARM_JOINTS, ["0 1 0", "1 0 0", "0 1 0"]):
        kp, kv, fr, lo, hi = ARM_GAINS[name]
        jn.append(name)
    kp, kv, fr, lo, hi = ARM_GAINS["shoulder_pitch"]
    sp = f'<joint name="shoulder_pitch_{side}" type="hinge" axis="0 1 0" range="{lo} {hi}" damping="0.3" armature="0.01"/>'
    kp, kv, fr, lo, hi = ARM_GAINS["shoulder_roll"]
    sr = f'<joint name="shoulder_roll_{side}" type="hinge" axis="1 0 0" range="{lo} {hi}" damping="0.3" armature="0.01"/>'
    kp, kv, fr, lo, hi = ARM_GAINS["elbow"]
    el = f'<joint name="elbow_{side}" type="hinge" axis="0 1 0" range="{lo} {hi}" damping="0.3" armature="0.01"/>'
    return f'''
      <body name="upper_arm_{side}" pos="0 {s * 0.20} 0.50">
        {sp}
        {sr}
        <geom name="upper_arm_{side}" type="capsule" fromto="0 0 0 0 0 -0.28" size="0.04" mass="2" class="body"/>
        <body name="forearm_{side}" pos="0 0 -0.28">
          {el}
          <geom name="forearm_{side}" type="capsule" fromto="0 0 0 0 0 -0.26" size="0.035" mass="1.5" class="body"/>
        </body>
      </body>'''


def build_xml() -> str:
    act = []
    for side in ("L", "R"):
        for name in LEG_JOINTS:
            kp, kv, fr, lo, hi = LEG_GAINS[name]
            act.append(f'<position name="{name}_{side}" joint="{name}_{side}" kp="{kp}" kv="{kv}" forcerange="{-fr} {fr}" ctrlrange="{lo} {hi}"/>')
    for side in ("L", "R"):
        for name in ARM_JOINTS:
            kp, kv, fr, lo, hi = ARM_GAINS[name]
            act.append(f'<position name="{name}_{side}" joint="{name}_{side}" kp="{kp}" kv="{kv}" forcerange="{-fr} {fr}" ctrlrange="{lo} {hi}"/>')
    actuators = "\n    ".join(act)
    return f'''<mujoco model="humanoid_walker">
  <compiler angle="radian" autolimits="true"/>
  <option timestep="{TIMESTEP}" gravity="{GRAVITY[0]} {GRAVITY[1]} {GRAVITY[2]}" integrator="implicitfast" cone="elliptic" impratio="10"/>
  <default>
    <default class="body"><geom contype="2" conaffinity="1" friction="0.9 0.01 0.001" rgba="0.78 0.82 0.9 1"/></default>
    <default class="foot"><geom contype="2" conaffinity="1" condim="6" friction="1.0 0.05 0.005" rgba="0.95 0.7 0.25 1"/></default>
  </default>
  <worldbody>
    <geom name="floor" type="plane" size="30 30 0.1" contype="1" conaffinity="2" condim="6" friction="1.0 0.05 0.005" rgba="0.12 0.15 0.2 1"/>
    <body name="pelvis" pos="0 0 {PELVIS_Z0}">
      <freejoint name="root"/>
      <geom name="pelvis" type="box" size="0.07 0.13 0.06" pos="0 0 0" mass="10" class="body"/>
      <geom name="torso" type="box" size="0.09 0.16 0.25" pos="0 0 0.31" mass="25" class="body"/>
      <geom name="head" type="sphere" size="0.10" pos="0 0 0.66" mass="5" class="body"/>
      <site name="imu" pos="0 0 0.1" size="0.01"/>{_leg('L', 1.0)}{_leg('R', -1.0)}{_arm('L', 1.0)}{_arm('R', -1.0)}
    </body>
  </worldbody>
  <actuator>
    {actuators}
  </actuator>
</mujoco>'''


def load(xml: str | None = None) -> mujoco.MjModel:
    return mujoco.MjModel.from_xml_string(xml or build_xml())


if __name__ == "__main__":
    m = load()
    print(f"nq={m.nq} nv={m.nv} nu={m.nu} mass={sum(m.body_mass):.1f} kg")
