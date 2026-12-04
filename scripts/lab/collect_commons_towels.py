# Wikimedia Commons の Category:Towels 以下から、CC0・PD・CC BY の画像を一覧にし、縮小画像を取る。
# 連絡先は環境変数 WM_CONTACT から読む（スクリプトには書かない）。
import collections,hashlib,json,os,sys,time,urllib.request,urllib.parse
contact=os.environ.get("WM_CONTACT")
if not contact: raise SystemExit("WM_CONTACT が未設定です")
UA={"User-Agent":f"ohuro-dataset-research/0.1 ({contact})"}
API="https://commons.wikimedia.org/w/api.php"
OUT=sys.argv[1]; os.makedirs(OUT+"/img",exist_ok=True)
def get(url):
    # 失敗が続いたら None を返す。待ち時間はサーバーの Retry-After があればそれに従う
    for i in range(6):
        try: return urllib.request.urlopen(urllib.request.Request(url,headers=UA),timeout=60).read()
        except Exception as e:
            ra=getattr(e,"headers",None) and e.headers.get("Retry-After")
            wait=max(int(ra) if ra and ra.isdigit() else 0,20*(i+1))
            print("retry",i,e,"wait",wait,flush=True); time.sleep(wait)
    return None
def q(**p):
    # API の取得に失敗したら止める（カテゴリを黙って飛ばし、欠けた台帳を作らないため）。
    # HTTP は成功でも本文に error があるとき・query がないときも失敗として扱う。
    # 一時的な error（maxlag・ratelimited）だけは待って取り直す
    p.update(format="json"); what=p.get("cmtitle",p.get("titles","")[:80])
    for i in range(4):
        b=get(API+"?"+urllib.parse.urlencode(p))
        if b is None: raise SystemExit("API の取得に失敗したため中止します: "+what)
        d=json.loads(b); err=d.get("error")
        if not err and "query" in d: return d
        code=(err or {}).get("code","no-query")
        if code in ("maxlag","ratelimited") and i<3:
            print("api-error",code,"wait",30*(i+1),flush=True); time.sleep(30*(i+1)); continue
        raise SystemExit(f"API がエラーを返したため中止します: {code} {what}")
# 幅優先で探索する（同じカテゴリに複数の経路があっても、最も浅い深さで先に訪れ、深さ 2 までの子を取りこぼさないため）
seen=set();files={};todo=collections.deque([("Category:Towels",0)])
while todo:
    c,dep=todo.popleft()
    if c in seen: continue
    seen.add(c); cont={}
    while True:
        d=q(action="query",list="categorymembers",cmtitle=c,cmtype="subcat|file",cmlimit=500,**cont)
        for m in d.get("query",{}).get("categorymembers",[]):
            if m["ns"]==14 and dep<2: todo.append((m["title"],dep+1))
            elif m["ns"]==6: files.setdefault(m["title"],c)
        if "continue" not in d: break
        cont=d["continue"]; time.sleep(1)
    time.sleep(1)
print(len(seen),"categories",len(files),"files",flush=True)
ok=("cc0","public domain","pd","cc by 1.0","cc by 2.0","cc by 2.5","cc by 3.0","cc by 4.0","cc-by")
meta=[];titles=[t for t in files if t.lower().endswith((".jpg",".jpeg",".png",".webp"))]
for i in range(0,len(titles),50):
    d=q(action="query",prop="imageinfo",iiprop="url|extmetadata|mime",iiurlwidth=384,titles="|".join(titles[i:i+50]))
    for p in d.get("query",{}).get("pages",{}).values():
        ii=(p.get("imageinfo") or [{}])[0]; em=ii.get("extmetadata",{})
        lic=em.get("LicenseShortName",{}).get("value","")
        l=lic.lower()
        if "sa" in l.replace("cc by","").split() or "-sa" in l or "by-sa" in l or "nc" in l.split(): continue
        if not any(l.startswith(k) or l==k for k in ok): continue
        meta.append({"title":p["title"],"category":files.get(p["title"]),"license":lic,
          "license_url":em.get("LicenseUrl",{}).get("value",""),"artist":em.get("Artist",{}).get("value",""),
          "page":ii.get("descriptionurl",""),"thumb":ii.get("thumburl","")})
    time.sleep(1)
print(len(meta),"usable-license files",flush=True)
for n,m in enumerate(meta,1):
    # ファイル名は Commons のファイル名から決める（取り直しで順番が変わっても、別の画像と取り違えないため）
    ext=os.path.splitext(urllib.parse.urlparse(m["thumb"]).path)[1].lower() or ".jpg"
    m["n"]=n; m["file"]="img/"+hashlib.sha1(m["title"].encode()).hexdigest()[:16]+ext; f=f"{OUT}/{m['file']}"
    if m["thumb"] and not os.path.exists(f):
        b=get(m["thumb"])
        if b: open(f,"wb").write(b)
        time.sleep(0.5)
    m["downloaded"]=os.path.exists(f)
json.dump(meta,open(OUT+"/meta.json","w"),ensure_ascii=False,indent=1)
miss=sum(not m["downloaded"] for m in meta)
print("done",len(meta),"missing",miss,flush=True)
