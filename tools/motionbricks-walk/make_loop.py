"""make_walk.py の動きから 1 周を選んでループにし、VRM の正規化した骨の JSON（ani_よじ上る と同じ形）にする。"""
import argparse, json, struct
from pathlib import Path
import numpy as np
from scipy.spatial.transform import Rotation as R
from make_walk import world_rot

MAP = {"hips": ("Hips", None), "spine": ("Spine1", "hips"), "chest": ("Spine2", "spine"), "upperChest": ("Chest", "chest"),
       "neck": ("Neck1", "upperChest"), "head": ("Head", "neck")}
for s, S in (("left", "Left"), ("right", "Right")):
    MAP |= {f"{s}Shoulder": (f"{S}Shoulder", "upperChest"), f"{s}UpperArm": (f"{S}Arm", f"{s}Shoulder"),
            f"{s}LowerArm": (f"{S}ForeArm", f"{s}UpperArm"), f"{s}Hand": (f"{S}Hand", f"{s}LowerArm"),
            f"{s}UpperLeg": (f"{S}Leg", "hips"), f"{s}LowerLeg": (f"{S}Shin", f"{s}UpperLeg"), f"{s}Foot": (f"{S}Foot", f"{s}LowerLeg")}


def vrm_rest(path):
    b = open(path, "rb").read(); n = struct.unpack("<I", b[12:16])[0]; j = json.loads(b[20:20 + n]); N = j["nodes"]
    par = {c: i for i, x in enumerate(N) for c in x.get("children", [])}
    def w(i):
        x = N[i]; t = np.eye(4)
        t[:3, :3] = R.from_quat(x.get("rotation", [0, 0, 0, 1])).as_matrix() * np.array(x.get("scale", [1, 1, 1])); t[:3, 3] = x.get("translation", [0, 0, 0])
        return w(par[i]) @ t if i in par else t
    return {k: w(v["node"])[:3, 3] for k, v in j["extensions"]["VRMC_vrm"]["humanoid"]["humanBones"].items()}


def nemu_feet(W, rest):
    """体の腰を原点にした、NEMU. の足首・つま先の位置。W は正規化した骨の世界の回転"""
    o = {}
    for s in ("left", "right"):
        p = W["hips"].apply(rest[f"{s}UpperLeg"] - rest["hips"])
        p = p + W[f"{s}UpperLeg"].apply(rest[f"{s}LowerLeg"] - rest[f"{s}UpperLeg"])
        p = p + W[f"{s}LowerLeg"].apply(rest[f"{s}Foot"] - rest[f"{s}LowerLeg"])
        o[s] = p
        o[s + "Toe"] = p + W[f"{s}Foot"].apply(rest[f"{s}Toes"] - rest[f"{s}Foot"])
    return o


def slide(root_z, feet, dt_frames=1.2):
    """slide.py と同じ：40 ms ごと、低いほうの足（足首）が前後に動いた量 ÷ 体の移動"""
    n = len(root_z); t = np.arange(0, n - 1 + 1e-6, dt_frames)
    f = lambda a: np.interp(t, np.arange(n), a)
    out = []
    for suf in ("", "Toe"):
        lz, rz = f(feet["left" + suf][:, 2] + root_z), f(feet["right" + suf][:, 2] + root_z)
        ly, ry = f(feet["left" + suf][:, 1]), f(feet["right" + suf][:, 1])
        low = ly[:-1] < ry[:-1]
        out.append(np.where(low, abs(np.diff(lz)), abs(np.diff(rz))).sum() / abs(f(root_z)[-1] - f(root_z)[0]))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default="slow-walk.npz")
    ap.add_argument("--vrm", required=True, help="NEMU. の VRM（app/public/models/nemu.vrm）")
    ap.add_argument("--speed", type=float, default=0.79)
    ap.add_argument("--out", default="slow-walk.json")
    a = ap.parse_args()
    z = np.load(a.src); names = [str(x) for x in z["joint_names"]]; par = z["parents"]; J = names.index
    rrot, rpos = world_rot(par, z["reference"][None].astype(float))
    rest = vrm_rest(a.vrm)
    ln = lambda d, x, y: np.linalg.norm(d[x] - d[y])
    nleg = ln(rest, "leftUpperLeg", "leftLowerLeg") + ln(rest, "leftLowerLeg", "leftFoot")
    sp = {n: rpos[0, i] for i, n in enumerate(names)}
    sleg = ln(sp, "LeftLeg", "LeftShin") + ln(sp, "LeftShin", "LeftFoot")
    k = nleg / sleg; hk = rest["hips"][1] / sp["Hips"][1]
    print(f"leg NEMU {nleg:.3f} SOMA {sleg:.3f} ratio {k:.3f}; hips {rest['hips'][1]:.3f}/{sp['Hips'][1]:.3f} ratio {hk:.3f}")
    cands = []; cache = {}
    for key in sorted(x[:-6] for x in z.files if x.endswith("_poses")):
        P = z[key + "_poses"].astype(float); rot, pos = world_rot(par, P)
        W = {b: rot[J(j)] * rrot[J(j)][0].inv() for b, (j, _) in MAP.items()}
        cache[key] = (W, pos[:, 0], P)
        M = np.stack([W[b].as_matrix().reshape(len(P), 9) for b in MAP], 1)
        hip = pos[:, 0]
        wt = np.array([2.0 if ("Leg" in b or "Foot" in b) else 1.0 for b in MAP])[None, :, None]
        F = M * wt; V = np.gradient(F, axis=0) * 5
        feat = np.concatenate([F.reshape(len(P), -1), V.reshape(len(P), -1), hip[:, 1:2] * 10, np.gradient(hip, axis=0) * 50], 1)
        sep = pos[:, J("LeftFoot"), 2] - pos[:, J("RightFoot"), 2]
        for T in range(24, 46):
            e = ((feat[90 + T:] - feat[90:-T]) ** 2).sum(1)
            v = (hip[90 + T:, 2] - hip[90:-T, 2]) / T * 30 * k
            for i in np.where(abs(v / a.speed - 1) < 0.03)[0]:
                # 1 周に左右 1 回ずつの、足が入れかわるところから始める
                i0 = i + 90; s = sep[i0:i0 + T]
                if not (s[0] < 0 <= s[1]) or (np.diff(np.sign(s)) > 0).sum() != 1: continue
                cands.append((e[i] + 6 * abs(s.max() + s.min()), float(e[i]), key, i0, T, float(v[i]), float(s.max()), float(s.min())))
    cands.sort()
    best = []
    for c in cands[:250]:
        _, e, key, i0, T, v, s1, s2 = c
        W, hip, _ = cache[key]; w = {b: W[b][i0:i0 + T + 1] for b in W}
        zz = hip[i0:i0 + T + 1, 2] * k; sl = slide(zz, nemu_feet(w, rest))
        d = hip[i0 + T] - hip[i0]; hd = np.arctan2(d[0], d[2])
        mt = lambda b: w[b].as_matrix()[:-1, :, 0].mean(0)
        bias = [abs(np.degrees(np.arctan2(-mt(b)[2], mt(b)[0]) - hd)) for b in ("hips", "upperChest")]
        best.append(((c[0] + 3 * e + 0.05 * sum(bias),) + c[1:], sl, bias))
    best.sort(key=lambda x: x[0][0] + 5 * sum(x[1]))
    for c, sl, bias in best[:12]: print(f"bias {bias[0]:.1f}/{bias[1]:.1f} "+f"{c[0]:.2f} err {c[1]:.2f} {c[2]} i={c[3]} T={c[4]} v={c[5]:.3f} step {c[6]:.2f}/{c[7]:.2f} slide {sl[0]*100:.0f}%/{sl[1]*100:.0f}%")
    c = best[0][0]
    _, e, key, i0, T, v, s1, s2 = c
    print("chosen", c)
    W, hip, _ = cache[key]
    sl_ = slice(i0, i0 + T + 1); u = np.arange(T + 1) / T
    # 進む向きのずれ（1 周の移動の向き）を取る
    d = hip[i0 + T] - hip[i0]; head = R.from_euler("y", -np.arctan2(d[0], d[2]))
    w = {b: head * W[b][sl_] for b in W}; h = head.apply(hip[sl_] - np.array([hip[i0, 0], 0, hip[i0, 2]]))
    # つなぎ目：終わりのコマとのずれを 1 周に広げて消す
    gap = {}
    for b in w:
        r = (w[b][0] * w[b][T].inv()).as_rotvec(); gap[b] = np.degrees(np.linalg.norm(r))
        w[b] = R.from_rotvec(u[:, None] * r) * w[b]
    dist = h[T, 2]; sway = h - np.outer(u, h[T] - h[0]); sway[:, 1] = h[:, 1] - u * (h[T, 1] - h[0, 1])
    sway[:, [0, 2]] -= sway[:-1, [0, 2]].mean(0)
    print("seam before fix: max %.2f deg (%s), height %.4f m" % (max(gap.values()), max(gap, key=gap.get), h[T, 1] - h[0, 1]))
    # 腰の yaw を抜く（脚・背骨の世界の向きはそのまま）
    q = w["hips"].as_quat(); yaw = 2 * np.arctan2(q[:, 1], q[:, 3]); yaw = (yaw + np.pi) % (2 * np.pi) - np.pi
    print("hips yaw sway removed: %.1f..%.1f deg" % (np.degrees(yaw.min()), np.degrees(yaw.max())))
    w["hips"] = R.from_euler("y", -yaw[:, None]) * w["hips"]
    cm = {}
    bones = {}
    for b, (_, p) in MAP.items():
        qq = (w[b] if p is None else w[p].inv() * w[b]).as_quat()
        qq[0] *= np.sign(qq[0, 3]) or 1
        for i in range(1, len(qq)):
            if qq[i] @ qq[i - 1] < 0: qq[i] *= -1
        qq = np.round(qq, 4); qq[-1] = qq[0]; bones[b] = [float(x) for x in qq.ravel()]
    # NEMU. の体で確かめる
    W2 = {}
    for b, (_, p) in MAP.items():
        l = R.from_quat(np.array(bones[b]).reshape(-1, 4)); W2[b] = l if p is None else W2[p] * l
    feet = nemu_feet(W2, rest); rep = 4
    nd = dist * k
    rz = u * nd + sway[:, 2] * hk; hy = sway[:, 1] * hk
    roll = lambda x: np.concatenate([x[:-1]] * rep + [x[-1:]])
    feet_r = {s: roll(f) for s, f in feet.items()}; hyr = roll(hy)
    rzr = np.concatenate([rz[:-1] + nd * i for i in range(rep)] + [[rz[-1] + nd * (rep - 1)]])
    for f in feet_r.values(): f[:, 1] += hyr
    sl = slide(rzr, feet_r)
    # 床についているあいだ（足首かつま先が床から 2 cm 以内）の、つま先の床の上の動き
    ys = np.minimum(feet["leftToe"][:, 1], feet["rightToe"][:, 1]) + hy
    floor0 = rest["leftToes"][1]
    per = []
    for s in ("left", "right"):
        tz = rzr + feet_r[s + "Toe"][:, 2]; ty = feet_r[s + "Toe"][:, 1]; on = ty < ty.min() + 0.015
        on2 = on[:-1] & on[1:]
        per.append(np.abs(np.diff(tz))[on2].sum() / rep / nd)
    stride = [float((feet["left"] - feet["right"])[:, 2].max()), float(-(feet["left"] - feet["right"])[:, 2].min())]
    both = {s: (feet[s + "Toe"][:-1, 1] + hy[:-1] < feet[s + "Toe"][:, 1].min() + hy.mean() + 0.02).mean() for s in ("left", "right")}
    # つなぎ目の速さのとび
    jump = {}
    for b in bones:
        r = R.from_quat(np.array(bones[b]).reshape(-1, 4)); sv = (r[:-1].inv() * r[1:]).as_rotvec() * np.degrees(1) * 30
        acc = np.linalg.norm(np.diff(np.vstack([sv, sv[:1]]), axis=0), axis=1); jump[b] = (acc[-1], np.median(acc), acc.max())
    info = dict(key=key, start=int(i0), frames=T + 1, duration=T / 30, speed=nd / (T / 30), px=220 * nd / (T / 30), distanceNemu=nd, distanceSoma=dist, stride=stride,
                slideAnkle=sl[0], slideToe=sl[1], toeContactSlide=per, minToe=float(ys.min() - floor0), maxLowToe=float(ys.max() - floor0), seamGapDeg=max(gap.values()), seamHeight=float(h[T, 1] - h[0, 1]),
                seamAcc={b: [round(float(x), 1) for x in jump[b]] for b in ("leftUpperLeg", "rightLowerLeg", "leftFoot", "rightFoot", "spine", "leftUpperArm", "head")})
    print(json.dumps(info, indent=1))
    rd = lambda x, n=2: [round(float(v), n) + 0.0 for v in x]
    def cyc(x): x = rd(x); x[-1] = x[0]; return x
    data = dict(source="MotionBricks: slow walk", duration=round(T / 30, 4), hipsRest=round(float(sp["Hips"][1]) * 100, 2), frames=T + 1,
                hips=cyc(sway[:, 1] * 100), hipsX=cyc(sway[:, 0] * 100), hipsZ=cyc(sway[:, 2] * 100), distance=round(float(nd), 4), leg=round(float(nleg), 3), bones=bones)
    Path(a.out).write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")
    Path(a.out).with_name("slow-walk-info.json").write_text(json.dumps(info, indent=1))
    print("bytes", Path(a.out).stat().st_size)
    # 棒人間
    import PIL.Image as I, PIL.ImageDraw as D
    off = {b: rest[b] - rest[p] for b, (_, p) in MAP.items() if p}; ims = []
    for f in list(range(T)) * 2:
        ps = {"hips": np.array([sway[f, 0] * hk, hy[f], sway[f, 2] * hk])}
        for b, (_, p) in MAP.items():
            if p: ps[b] = ps[p] + W2[p][f].apply(off[b])
        for s in ("left", "right"): ps[s + "Toes"] = ps[s + "Foot"] + W2[s + "Foot"][f].apply(rest[s + "Toes"] - rest[s + "Foot"])
        im = I.new("RGB", (900, 420), "white"); dr = D.Draw(im)
        for x0, ax in ((150, (2, 1)), (450, (0, 1)), (750, None)):
            def pt(v):
                if ax is None: hx = v[2] * np.sin(1.1) + v[0] * np.cos(1.1)
                else: hx = v[ax[0]]
                return (x0 + hx * 340, 400 - v[1] * 340)
            dr.line([(x0 - 140, 400), (x0 + 140, 400)], fill="gray")
            for b, p in [(b, p) for b, (_, p) in MAP.items() if p] + [("leftToes", "leftFoot"), ("rightToes", "rightFoot")]:
                dr.line([pt(ps[p]), pt(ps[b])], fill="red" if "left" in b else "blue" if "right" in b else "black", width=4)
        ims.append(im)
    ims[0].save(Path(a.out).with_name("slow-walk-sticks.gif"), save_all=True, append_images=ims[1:], duration=33, loop=0)
    sheet = I.new("RGB", (1800, 1680))
    for n in range(8): sheet.paste(ims[n * T // 8], ((n % 2) * 900, (n // 2) * 420))
    sheet.save(Path(a.out).with_name("slow-walk-sheet.png"))


if __name__ == "__main__":
    main()
