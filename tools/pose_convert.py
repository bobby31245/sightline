import json, math, sys
data = json.load(open(sys.argv[1])); out = sys.argv[2]
BODY = {'m': dict(s=1, torso=30, shW=9.6, upper=17, fore=15, thigh=24, shin=23, head=7.1),
        'f': dict(s=.94, torso=29, shW=8.3, upper=16.5, fore=14.5, thigh=24.5, shin=23.5, head=6.9)}
def ang(v): return math.degrees(math.atan2(v[0], v[1]))
def sub(a, b): return (a[0]-b[0], a[1]-b[1])
def mid(a, b): return ((a[0]+b[0])/2, (a[1]+b[1])/2)
def L(v): return math.hypot(*v)
def wrap(a):
    while a > 180: a -= 360
    while a <= -180: a += 360
    return a
def r1(v): return round(v, 1)
KEY = [11, 12, 23, 24, 13, 14, 15, 16, 25, 26, 27, 28]
def convert(P, W, H, g, scale=None):
    pt = [(p[0]*W, p[1]*H) for p in P]; z = [p[2]*W for p in P]; vis = [p[3] for p in P]
    if min(vis[i] for i in [11, 12, 23, 24]) < .6 or min(vis[i] for i in KEY) < .35: return None
    if pt[11][0] < pt[12][0]: return None  # back to the camera
    B = BODY[g]; s = B['s']
    pel, sh = mid(pt[23], pt[24]), mid(pt[11], pt[12])
    tl = L(sub(sh, pel))
    if tl < 8: return None
    k = scale or (B['torso'] - 2.6) * s / tl
    T = ang(sub(sh, pel))
    if abs(wrap(T - 180)) > 45: return None
    up = (math.sin(math.radians(T)), math.cos(math.radians(T))); perp = (-up[1], up[0])
    pa = math.degrees(math.atan2(perp[1], perp[0]))
    # picture-left = person's right (12) when facing the camera
    sL, sR, eL, eR, wL, wR = 12, 11, 14, 13, 16, 15
    hL, hR, kL, kR, aL, aR, fL, fR = 24, 23, 26, 25, 28, 27, 32, 31
    if pt[24][0] > pt[23][0]: hL, hR, kL, kR, aL, aR, fL, fR = 23, 24, 25, 26, 27, 28, 31, 32
    def limb(a, b, c, l1, l2, tip=None):
        u, v = sub(pt[b], pt[a]), sub(pt[c], pt[b])
        f1, f2 = L(u)*k/(l1*s), L(v)*k/(l2*s)
        res = [r1(ang(u)), r1(ang(v)), round(min(1.05, max(.4, f1)), 2), round(min(1.05, max(.35, f2)), 2)]
        behind = 1 if (z[c] - z[a]) > 0.22 * tl and (z[b] - z[a]) > 0.1 * tl else 0
        if tip is not None and vis[tip] > .4: res += [behind, r1(ang(sub(pt[tip], pt[c])))]
        elif behind: res += [1]
        return res
    la, ra = limb(sL, eL, wL, B['upper'], B['fore']), limb(sR, eR, wR, B['upper'], B['fore'])
    ll, rl = limb(hL, kL, aL, B['thigh'], B['shin'], fL), limb(hR, kR, aR, B['thigh'], B['shin'], fR)
    # turn from shoulder width and depth
    wr = L(sub(pt[11], pt[12]))*k / (2*B['shW']*s*0.95)
    c = max(-1, min(1, (min(1, wr) - .42) / .58))
    tn = math.acos(c) / (.42*math.pi)
    zd = z[sL] - z[sR]
    tn = -tn if zd > 0 else tn
    if abs(tn) < .15: tn = 0
    # head
    head = mid(pt[7], pt[8]) if min(vis[7], vis[8]) > .3 else pt[0]
    h = wrap(ang(sub(head, sh)) - T)
    shl = wrap(math.degrees(math.atan2(*reversed(sub(pt[sR], pt[sL])))) - pa)
    hpl = wrap(math.degrees(math.atan2(*reversed(sub(pt[hR], pt[hL])))) - pa)
    fig = dict(g=g, t=r1(T), h=r1(max(-40, min(40, h))), sh=r1(max(-14, min(14, shl))), hip=r1(max(-14, min(14, hpl))),
               turn=round(tn, 2), la=la, ra=ra, ll=ll, rl=rl)
    # features for naming
    def near(a, b, d): return L(sub(pt[a], pt[b])) < d
    feats = []
    thighs = [abs(wrap(ll[0])) , abs(wrap(rl[0]))]
    sitting = (ll[2] < .62 or abs(ll[0]) > 50) and (rl[2] < .62 or abs(rl[0]) > 50)
    if sitting: feats.append('sit')
    for w, e, s_ in [(wL, eL, sL), (wR, eR, sR)]:
        if pt[w][1] < pt[s_][1] and L(sub(pt[w], head)) < tl * .7: feats.append('head')
        elif not sitting and (near(w, 23, tl*.35) or near(w, 24, tl*.35)):
            feats.append('hip' if L(sub(pt[e], pel)) > tl*.75 else 'pocket')
    if pt[wL][0] > pt[wR][0] and pt[wL][1] < pel[1] and pt[wR][1] < pel[1]: feats.append('cross')
    if (pt[aL][0] > pt[aR][0]) and not sitting: feats.append('legcross')
    if not sitting and abs(pt[aL][0]-pt[aR][0]) > tl*.7: feats.append('step')
    if abs(tn) > .45: feats.append('turn')
    return fig, pel, k, feats, sitting
NAMES = {'head': 'Hand in hair', 'hip': 'Hand on hip', 'pocket': 'Hand in pocket', 'cross': 'Arms crossed', 'legcross': 'Crossed legs', 'step': 'Mid-step', 'sit': 'Seated', 'turn': 'Three-quarter'}
def name(feats):
    f = list(dict.fromkeys(feats))
    if not f: return 'Natural stand'
    if 'sit' in f and len(f) > 1: f.remove('sit'); return 'Seated, ' + NAMES[f[0]].lower()
    return NAMES[f[0]] + (', ' + NAMES[f[1]].lower() if len(f) > 1 else '')
def place(figs_pts):
    # figs_pts: list of (fig, pelvis_img, k); lay them out in the 100x133 box, feet on the ground
    k = figs_pts[0][2]
    pts = []
    for fig, pel, _, extra in figs_pts:
        pts.append((pel[0]*k, pel[1]*k))
    # bounding estimate: pelvis +- body; compute lowest foot & highest head via forward kinematics roughly
    return pts
results = {'women': [], 'men': [], 'couples': []}
for key, v in data.items():
    cat = key.split('/')[0].replace('poses_', '')
    W, H, people = v['w'], v['h'], v['people']
    if cat in ('women', 'men'):
        if len(people) != 1: continue
        r = convert(people[0], W, H, 'f' if cat == 'women' else 'm')
        if not r: continue
        fig, pel, k, feats, sitting = r
        results[cat].append(dict(src=key, figs=[fig], feats=feats, sitting=sitting, rel=[(0, 0)]))
    else:
        if len(people) != 2: continue
        # the person with the longer torso is drawn as the man
        tls = []
        for P in people:
            sh = mid((P[11][0]*W, P[11][1]*H), (P[12][0]*W, P[12][1]*H)); pel = mid((P[23][0]*W, P[23][1]*H), (P[24][0]*W, P[24][1]*H))
            tls.append(L(sub(sh, pel)))
        order = [0, 1] if tls[0] >= tls[1] else [1, 0]
        km = (BODY['m']['torso'] - 2.6) / max(tls[order[0]], 1) * .95
        rs = []
        for i, g in zip(order, ['m', 'f']):
            r = convert(people[i], W, H, g, scale=km * (BODY[g]['s'] / .95 if g == 'f' else 1) * (.95 if g == 'f' else 1) / BODY[g]['s'] * BODY[g]['s'])
            rs.append(r)
        if not all(rs): continue
        figs = []
        p0 = rs[0][1]
        for (fig, pel, k, feats, sitting), g in zip(rs, ['m', 'f']):
            fig['s'] = .95 if g == 'm' else .92
            figs.append((fig, (pel[0]-p0[0])*km, (pel[1]-p0[1])*km))
        if abs(figs[1][1]) > 60 or abs(figs[1][1]) < 13: continue  # too far apart, or drawn on top of each other
        results['couples'].append(dict(src=key, figs=[f for f, _, _ in figs], rel=[(dx, dy) for _, dx, dy in figs], feats=rs[0][3] + rs[1][3], sitting=rs[0][4] and rs[1][4]))
def vec(p):
    v = []
    for f in p['figs']:
        v += [f['t'], f['h'], f['turn']*40] + [x for L_ in (f['la'], f['ra'], f['ll'], f['rl']) for x in L_[:2]] + [L_[2]*40 for L_ in (f['la'], f['ra'], f['ll'], f['rl'])]
    return v
def dist(a, b):
    return math.sqrt(sum(min(abs(x-y), 360-abs(x-y))**2 for x, y in zip(a, b)) / len(a))
picked = {}
for cat, lst in results.items():
    chosen = []
    for p in lst:
        v = vec(p)
        if all(dist(v, vec(q)) > 22 for q in chosen): chosen.append(p)
    picked[cat] = chosen[:30 if cat != 'couples' else 20]
    print(cat, 'usable', len(lst), 'picked', len(picked[cat]))
json.dump({c: [dict(src=p['src'], figs=p['figs'], rel=p['rel'], name=name(p['feats']), sitting=p['sitting']) for p in l] for c, l in picked.items()}, open(out, 'w'))
