import sys, os, json, glob
import mediapipe as mp
from mediapipe.tasks import python as mpt
from mediapipe.tasks.python import vision
root, model, out = sys.argv[1], sys.argv[2], sys.argv[3]
opts = vision.PoseLandmarkerOptions(base_options=mpt.BaseOptions(model_asset_path=model), num_poses=2, min_pose_detection_confidence=0.5)
det = vision.PoseLandmarker.create_from_options(opts)
res = {}
for cat in ['poses_women', 'poses_men', 'poses_couples']:
    for f in sorted(glob.glob(os.path.join(root, cat, '*.jpg'))):
        try:
            img = mp.Image.create_from_file(f)
        except Exception:
            continue
        r = det.detect(img)
        people = []
        for lm in r.pose_landmarks:
            people.append([[round(p.x, 4), round(p.y, 4), round(p.z, 4), round(p.visibility or 0, 3)] for p in lm])
        if people:
            res[cat + '/' + os.path.basename(f)] = {'w': img.width, 'h': img.height, 'people': people}
json.dump(res, open(out, 'w'))
print('images with people', len(res))
