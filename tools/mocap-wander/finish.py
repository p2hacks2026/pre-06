# stage1（つないだ動き）を、ずれ直し・なめらかに・足を床に固定・立った形からの出入りを付けて、アプリ用の JSON にする
import os, sys, json, numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fk import fk, SK, PAR, ORDER
from scipy.spatial.transform import Rotation as R, Slerp
from scipy.ndimage import gaussian_filter1d
st = json.load(open(sys.argv[1])); out_path = sys.argv[2]
FPS = st['fps']; HIPS_Y = SK['hips'][1]
Q = {k: np.array(v) for k, v in st['q'].items()}; HP = np.array(st['hp']); n = len(HP); join = st['join']
BONES = list(Q.keys())
def nrm(v): return v / np.linalg.norm(v, axis=-1, keepdims=True)
def smooth_q(a, s):
    a = a.copy()
    for i in range(1, len(a)):
        if np.dot(a[i], a[i - 1]) < 0: a[i] = -a[i]
    return nrm(gaussian_filter1d(a, s, axis=0, mode='nearest'))
def ease(t): t = np.clip(t, 0, 1); return t * t * (3 - 2 * t)

# ---- ずれ直し：戻りの区間で、足を運んでいるコマに、最後の位置のずれ（xz）を割りふる
L = {k: R.from_quat(v) for k, v in Q.items()}
W, P = fk(L, HP)
spd = sum(np.r_[0, np.linalg.norm(np.diff(P[f'{s}Foot'][:, [0, 2]], axis=0), axis=1)] for s in ('left', 'right'))
spd = gaussian_filter1d(spd, 3)
wgt = np.zeros(n); wgt[join:] = spd[join:]
cum = np.cumsum(wgt) / wgt.sum()
res = HP[-1, [0, 2]].copy()
HP[:, 0] -= res[0] * cum; HP[:, 2] -= res[1] * cum
# ---- なめらかに（スマホの動画から作った動きの細かいふるえを取る）
SIG = float(sys.argv[3]) if len(sys.argv) > 3 else 1.5
for k in BONES: Q[k] = smooth_q(Q[k], SIG if 'Foot' not in k else SIG * 1.3)
HP = gaussian_filter1d(HP, SIG, axis=0, mode='nearest')
# ---- 立った形（NEMU. の待機の形：腕を下ろした T ポーズ）からの出入り
REST = {k: np.array([0, 0, 0, 1.]) for k in BONES}
REST['leftUpperArm'] = R.from_euler('XYZ', [0, 0, -1.2]).as_quat(); REST['rightUpperArm'] = R.from_euler('XYZ', [0, 0, 1.2]).as_quat()
REST_HP = np.array([0, HIPS_Y, 0])
TIN, TOUT = int(0.9 * FPS), int(1.1 * FPS)
def blend_rest(qend, hpend, m, reverse):
    """立った形 → qend を m コマで（reverse なら qend → 立った形）"""
    w = ease(np.arange(m) / (m - 1)); w = w[::-1] if reverse else w
    q = {}
    for k in BONES:
        a = R.from_quat([REST[k], qend[k]]); s = Slerp([0, 1], a); q[k] = s(w).as_quat()
    hp = REST_HP[None] * (1 - w)[:, None] + hpend[None] * w[:, None]
    return q, hp
qi, hi = blend_rest({k: Q[k][0] for k in BONES}, HP[0], TIN, False)
qo, ho = blend_rest({k: Q[k][-1] for k in BONES}, HP[-1], TOUT, True)
for k in BONES: Q[k] = np.concatenate([qi[k], Q[k], qo[k]])
HP = np.concatenate([hi, HP, ho]); n = len(HP); join += TIN
L = {k: R.from_quat(v) for k, v in Q.items()}
W, P = fk(L, HP)
# ---- 足の行き先：床についている間は動かさない。出入りでは、足を上げて運ぶ
TGT = {}
for s in ('left', 'right'):
    a = P[f'{s}Foot'].copy(); t = P[f'{s}Toes']
    low = np.minimum(a[:, 1] - SK[f'{s}Foot'][1], t[:, 1] - SK[f'{s}Toes'][1])
    v = np.r_[0, np.linalg.norm(np.diff(a[:, [0, 2]], axis=0), axis=1)] * FPS
    v = gaussian_filter1d(v, 1)
    planted = (v < 0.10) & (low < 0.03)
    planted[:TIN] = False; planted[n - TOUT:] = False
    tg = a.copy()
    # 床にもぐらない
    tg[:, 1] += np.maximum(0, -low)
    i = 0
    runs = []
    while i < n:
        if planted[i]:
            j = i
            while j < n and planted[j]: j += 1
            runs.append((i, j)); i = j
        else: i += 1
    for i, j in runs:
        if j - i < 3: continue
        c = np.median(a[i:j, [0, 2]], axis=0)
        tg[i:j, 0] = c[0]; tg[i:j, 2] = c[1]
        tg[i:j, 1] = a[i:j, 1] - low[i:j]  # 床にちょうどつける
        # 前後の運んでいるコマへ、なめらかにつなぐ
        for k in range(1, 6):
            wk = ease(1 - k / 6)
            if i - k >= 0 and not planted[i - k]: tg[i - k, [0, 2]] = tg[i - k, [0, 2]] * (1 - wk) + c * wk
            if j - 1 + k < n and not planted[j - 1 + k]: tg[j - 1 + k, [0, 2]] = tg[j - 1 + k, [0, 2]] * (1 - wk) + c * wk
    TGT[s] = (tg, planted, runs)
# 出入り：足の位置を立った位置（腰の真下）と動きの端の位置のあいだで運ぶ（ずれが大きい足から 1 歩ずつ）
def steps(fr, to_clip):
    idx = np.arange(fr, fr + (TIN if to_clip else TOUT))
    m = len(idx)
    edge = (fr + m) if to_clip else (fr - 1)
    order = sorted(('left', 'right'), key=lambda s: -np.linalg.norm(TGT[s][0][edge, [0, 2]] - SK[f'{s}Foot'][[0, 2]] - (HP[edge if not to_clip else edge] * [1, 0, 1])[[0, 2]] * 0))
    for s in ('left', 'right'):
        rest = SK[f'{s}Foot'].copy()
        home = rest + (HP[idx[0] if to_clip else idx[-1]] - REST_HP) * [1, 0, 1]
        clipp = TGT[s][0][edge].copy()
        k = order.index(s)
        t = (np.arange(m) / (m - 1))
        if not to_clip: t = 1 - t
        # 1 歩目は前半、2 歩目は後半
        lo, hi = (0.1, 0.55) if k == 0 else (0.45, 0.9)
        if not to_clip: lo, hi = 1 - hi, 1 - lo
        u = ease((t - lo) / (hi - lo))
        far = np.linalg.norm(clipp[[0, 2]] - home[[0, 2]])
        p = home[None] * (1 - u)[:, None] + clipp[None] * u[:, None]
        if far > 0.03: p[:, 1] += np.sin(np.pi * u) * min(0.05, 0.25 * far)
        TGT[s][0][idx] = p
steps(0, True); steps(n - TOUT, False)
# ---- 2 本の骨の IK で、足首を行き先へ
q = {k: R.from_quat(v) for k, v in Q.items()}
Wn, Pn = fk(q, HP)
newq = {k: Q[k].copy() for k in BONES}
for s in ('left', 'right'):
    U, K, F = f'{s}UpperLeg', f'{s}LowerLeg', f'{s}Foot'
    l1 = np.linalg.norm(SK[K] - SK[U]); l2 = np.linalg.norm(SK[F] - SK[K])
    tg = TGT[s][0]
    for i in range(n):
        a = Pn[U][i]; k = Pn[K][i]; f = Pn[F][i]; T = tg[i]
        Wt = Wn[U][i]; Wk = Wn[K][i]; Wf = Wn[F][i]
        d = min(np.linalg.norm(T - a), (l1 + l2) * 0.999)
        u1 = (k - a) / l1; u2 = (f - k) / l2
        hinge = np.cross(u1, u2)
        if np.linalg.norm(hinge) < 1e-4: hinge = Wn['hips'][i].apply([1, 0, 0])
        hinge = hinge / np.linalg.norm(hinge)
        cur = np.arccos(np.clip(np.dot(u1, u2), -1, 1))
        want = np.arccos(np.clip((d * d - l1 * l1 - l2 * l2) / (2 * l1 * l2), -1, 1))
        rk = R.from_rotvec(hinge * (want - cur))
        Wk2 = rk * Wk
        f2 = k + rk.apply(f - k)
        v1 = nrm(f2 - a); v2 = nrm(T - a)
        ax = np.cross(v1, v2); sn = np.linalg.norm(ax)
        rs = R.from_rotvec(ax / sn * np.arctan2(sn, np.dot(v1, v2))) if sn > 1e-8 else R.identity()
        Wt3 = rs * Wt; Wk3 = rs * Wk2
        Wh = Wn['hips'][i]
        newq[U][i] = (Wh.inv() * Wt3).as_quat()
        newq[K][i] = (Wt3.inv() * Wk3).as_quat()
        newq[F][i] = (Wk3.inv() * Wf).as_quat()  # 足の向きはそのまま
q2 = {k: R.from_quat(v) for k, v in newq.items()}
W2, P2 = fk(q2, HP)
for s in ('left', 'right'):
    a = P2[f'{s}Foot']; t = P2[f'{s}Toes']
    low = np.minimum(a[:, 1] - SK[f'{s}Foot'][1], t[:, 1] - SK[f'{s}Toes'][1])
    pl = TGT[s][1]
    v = np.linalg.norm(np.diff(a[:, [0, 2]], axis=0), axis=1) * FPS
    err = np.linalg.norm(a - TGT[s][0], axis=1)
    print(s, 'IK err max %.4f' % err.max(), 'floor min %.3f' % low.min(), 'planted slide mean %.4f max %.3f' % (v[pl[:-1] & pl[1:]].mean(), v[pl[:-1] & pl[1:]].max()), 'runs', len(TGT[s][2]), file=sys.stderr)
ORDER_OUT = ['hips', 'spine', 'chest', 'neck', 'head', 'leftShoulder', 'leftUpperArm', 'leftLowerArm', 'leftHand', 'rightShoulder', 'rightUpperArm', 'rightLowerArm', 'rightHand', 'leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'rightUpperLeg', 'rightLowerLeg', 'rightFoot']
out = {'fps': FPS, 'frames': n, 'bones': ORDER_OUT,
       'hips': np.round((HP - REST_HP) / HIPS_Y, 4).tolist(),
       'rotations': [[np.round(newq[b][i], 4).tolist() for b in ORDER_OUT] for i in range(n)]}
json.dump(out, open(out_path, 'w'), separators=(',', ':'))
print('frames', n, 'seconds %.2f' % (n / FPS), file=sys.stderr)
