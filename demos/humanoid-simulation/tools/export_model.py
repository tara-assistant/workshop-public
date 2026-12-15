"""Export the MuJoCo model's geometry (per-body geoms, sizes, local poses) for the viewer."""
import json, sys
from pathlib import Path
import mujoco
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from humanoid import model as M
m = M.load()
T = {int(mujoco.mjtGeom.mjGEOM_PLANE): "plane", int(mujoco.mjtGeom.mjGEOM_SPHERE): "sphere", int(mujoco.mjtGeom.mjGEOM_CAPSULE): "capsule", int(mujoco.mjtGeom.mjGEOM_BOX): "box"}
geoms = []
for g in range(m.ngeom):
    geoms.append(dict(name=m.geom(g).name, body=m.body(int(m.geom_bodyid[g])).name, type=T.get(int(m.geom_type[g]), "other"),
                      size=[round(float(v), 4) for v in m.geom_size[g]], pos=[round(float(v), 4) for v in m.geom_pos[g]],
                      quat=[round(float(v), 5) for v in m.geom_quat[g]], rgba=[round(float(v), 3) for v in m.geom_rgba[g]]))
out = dict(mass_kg=round(float(sum(m.body_mass)), 2), nbody=int(m.nbody), njnt=int(m.njnt), nu=int(m.nu), geoms=geoms,
           actuators=[dict(name=m.actuator(i).name, limit=float(m.actuator_forcerange[i, 1])) for i in range(m.nu)])
(ROOT / "evidence" / "model_geoms.json").write_text(json.dumps(out, indent=1), encoding="utf-8")
print(len(geoms), "geoms,", out["mass_kg"], "kg")
