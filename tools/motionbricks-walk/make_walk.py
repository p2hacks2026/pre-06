"""NEMU. ゆっくり歩く（#382）：NVIDIA のサンプル BVH を使わずに、歩きつづける動きを MotionBricks で作る。

お手本（target）は、骨格の T ポーズから腕だけ下ろした立ち姿を、決めた速さで前へ動かした 4 コマだけ（＝速さの指示だけ）。
始め（context）も同じ立ち姿。BVH は読まない。モデルの空間のまま（Y が上、+z が正面）で作る。
"""
import argparse
from pathlib import Path
import numpy as np
import warp as wp
from scipy.spatial.transform import Rotation as R
from motionbricks.inference.builder import TensorRTBuildOptions
from motionbricks.io.usd import load_skeleton_from_usd
from motionbricks.io.utils import SOMA_SKELETON_PRIM_PATH, get_asset_file
from motionbricks.model.config import MotionBricksInferenceConfig
from motionbricks.model.soma.contract import SOMA_N1_FP16_ONNX_PATH
from motionbricks.model.soma.engine import MotionBricksSOMAEngine


def world_rot(parents, poses):
    rot, pos = [], []
    for j, p in enumerate(parents):
        lr = R.from_quat(poses[:, j, 3:7]); lp = poses[:, j, :3]
        rot.append(lr if p < 0 else rot[p] * lr)
        pos.append(lp if p < 0 else pos[p] + rot[p].apply(lp))
    return rot, np.stack(pos, 1)


def standing(sk):
    """T ポーズから腕を下ろした立ち姿（手で決めた角度）。"""
    names = list(sk.joint_names); par = sk._np_parent_indices
    p = sk.reference_local_transforms.numpy().astype(np.float64).copy()
    def turn(name, r):  # 世界の向きで r だけ回す
        rot, _ = world_rot(par, p[None])
        j = names.index(name)
        pr = rot[par[j]][0]
        p[j, 3:7] = (pr.inv() * r * rot[j][0]).as_quat()
    for s, k in (("Left", -1), ("Right", 1)):
        turn(s + "Arm", R.from_euler("z", k * 72, degrees=True))
        turn(s + "ForeArm", R.from_euler("x", -12, degrees=True))
    return p


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--speeds", default="1.0,1.2,1.34,1.5")
    ap.add_argument("--leads", default="1.0,1.5,2.0,2.5")
    ap.add_argument("--early", default="4,10,20")
    ap.add_argument("--tokens", default="6-16,10-16")
    ap.add_argument("--seconds", type=float, default=16)
    ap.add_argument("--out", default="slow-walk.npz")
    a = ap.parse_args()
    wp.init(); wp.set_device("cuda:0")
    sk = load_skeleton_from_usd(get_asset_file("human", "soma_base_skel_minimal_no_root.usd"), SOMA_SKELETON_PRIM_PATH)
    names = list(sk.joint_names); par = sk._np_parent_indices
    st = standing(sk)
    out = {"joint_names": np.array(names), "parents": par, "reference": sk.reference_local_transforms.numpy(), "standing": st}

    def at(z, v):
        q = np.repeat(st[None], 4, 0)
        q[:, 0, 2] += z + np.arange(4) / 30 * v
        return wp.array(q.astype(np.float32), dtype=wp.transform)

    with MotionBricksSOMAEngine(SOMA_N1_FP16_ONNX_PATH, build_options=TensorRTBuildOptions(enable_fp16=True)) as e, wp.ScopedStream(e.stream):
        c, t, o = e.create_input(sk), e.create_input(sk), e.create_output(sk)
        for tk in a.tokens.split(","):
            lo, hi = map(int, tk.split("-"))
            cfg = MotionBricksInferenceConfig(allowed_token_counts=tuple(range(lo, hi + 1)))
            for v in map(float, a.speeds.split(",")):
                for lead in map(float, a.leads.split(",")):
                    for early in map(int, a.early.split(",")):
                        ctx = at(0.0, 0.0); P, C, lens, n_tot = [], [], [], 0
                        z = 0.0
                        while n_tot < a.seconds * 30:
                            c.update_from_poses(ctx, stream=e.stream)
                            t.update_from_poses(at(z + lead, v), stream=e.stream)
                            e.generate_animation(c, t, o, config=cfg); e.synchronize()
                            n = o.num_frames; use = max(n - early, 8)
                            p = o.poses[:use].numpy(); k = o.foot_contacts[:use].numpy()
                            s = 1 if P else 0
                            P.append(p[s:]); C.append(k[s:]); lens.append(int(n)); n_tot += use - s
                            ctx = wp.clone(o.poses[use - 4:use]); z = float(p[-1, 0, 2])
                        P = np.concatenate(P); C = np.concatenate(C)
                        _, w = world_rot(par, P)
                        m = slice(90, None)
                        f = [names.index(x) for x in ("LeftFoot", "RightFoot")]
                        z = w[m, 0, 2]; sp = (z[-1] - z[0]) / ((len(z) - 1) / 30)
                        sep = w[m][:, f[0], 2] - w[m][:, f[1], 2]
                        zc = np.where((sep[:-1] < 0) & (sep[1:] >= 0))[0]
                        y = np.minimum(w[m][:, f[0], 1], w[m][:, f[1], 1])
                        low = np.where(w[m][:, f[0], 1] < w[m][:, f[1], 1], 0, 1)
                        fz = w[m][:, f, 2]; d = np.abs(np.diff(fz, axis=0))
                        slide = d[np.arange(len(d)), low[:-1]].sum() / abs(z[-1] - z[0])
                        key = f"t{tk}_v{v}_l{lead}_e{early}"
                        out[key + "_poses"] = P; out[key + "_contacts"] = C
                        print(f"{key:28s} gen={len(lens)} len={sorted(set(lens))} speed={sp:.2f} cycles={len(zc)} step={sep.max():.2f}/{sep.min():.2f} slide={slide*100:.0f}% x={w[-1,0,0]:.2f}", flush=True)
    Path(a.out).parent.mkdir(exist_ok=True); np.savez_compressed(a.out, **out)


if __name__ == "__main__":
    main()
