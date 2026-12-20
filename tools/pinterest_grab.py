import urllib.request, urllib.parse, re, os, sys, time, hashlib
UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
root = sys.argv[1]
sets = {
 'poses_women': ["woman photo pose ideas", "women standing pose photography", "girl leaning wall pose", "woman sitting pose photoshoot", "woman street style pose", "woman walking pose photo", "woman beach pose photo", "woman city pose instagram", "woman ledge sitting pose", "woman railing pose photo", "woman stairs pose", "woman candid pose ideas", "woman travel photo pose", "woman summer pose ideas"],
 'poses_men': ["men photo pose ideas", "male model standing pose", "men leaning wall pose", "men sitting pose photography", "men street style pose", "men walking pose photo", "men travel photo pose", "men city pose instagram", "men railing pose", "men stairs pose photo", "guy candid pose ideas", "men beach pose photo"],
 'poses_couples': ["couple photo pose ideas", "couple standing pose", "couple leaning wall pose", "couple sitting pose photography", "couple walking pose photo", "couple travel photo pose", "couple city pose", "couple beach pose photo", "couple candid pose", "engagement photo pose ideas", "couple stairs pose", "couple railing pose"],
 'scenery': ["travel photography scenery", "street photography composition", "landscape photography composition", "minimalist photography", "architecture photography details", "coastal photography", "mountain landscape photography", "city at night photography", "golden hour photography", "alley photography europe", "seaside town photography", "nature details photography", "what i see vs what i take photography", "iphone photography ideas", "travel photo spots", "photo spot ideas city"],
}
for name, qs in sets.items():
    d = os.path.join(root, name); os.makedirs(d, exist_ok=True)
    seen = set(os.listdir(d))
    for q in qs:
        if len(os.listdir(d)) >= (1000 if name == 'scenery' else 340): break
        try:
            req = urllib.request.Request("https://www.pinterest.com/search/pins/?q=" + urllib.parse.quote(q), headers={"User-Agent": UA})
            html = urllib.request.urlopen(req, timeout=30).read().decode('utf8', 'ignore')
        except Exception as e:
            print('search fail', q, e, flush=True); continue
        urls = sorted(set(re.findall(r'https://i\.pinimg\.com/236x/[0-9a-f/]+\.jpg', html)))
        n = 0
        for u in urls:
            fn = hashlib.md5(u.encode()).hexdigest()[:16] + '.jpg'
            if fn in seen: continue
            try:
                data = urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": UA}), timeout=20).read()
                if len(data) > 3000:
                    open(os.path.join(d, fn), 'wb').write(data); seen.add(fn); n += 1
            except Exception: pass
        print(name, q, len(urls), 'new', n, 'total', len(os.listdir(d)), flush=True)
        time.sleep(1.5)
print('done', flush=True)
