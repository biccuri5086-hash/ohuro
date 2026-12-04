# Wikimedia Commons の Category:Towels 以下から、CC0・PD・CC BY の画像を一覧にし、縮小画像を取る。
# 連絡先は環境変数 WM_CONTACT から読む（スクリプトには書かない）。
import collections,hashlib,json,os,sys,time,urllib.request,urllib.parse
contact=os.environ.get("WM_CONTACT")
if not contact: raise SystemExit("WM_CONTACT が未設定です")
UA={"User-Agent":f"ohuro-dataset-research/0.1 ({contact})"}
API="https://commons.wikimedia.org/w/api.php"
OUT=sys.argv[1]; os.makedirs(OUT+"/img",exist_ok=True)
# 縮小画像の幅。Wikimedia の標準サムネイルサイズから選ぶ（標準外の幅は強い回数制限を受けるため）
WIDTH=330
# サーバーが求める待ち時間がこれより長いときは、待ち続けずに中止する（進み具合は保存済みで、再実行で続きから取る）
MAX_WAIT=300
# 一覧（ライセンスで絞り込んだ後）の保存先。あれば一覧の取得を省いて続きから取る。取り直すときは消す
LIST=f"{OUT}/list_w{WIDTH}.json"
def get(url):
    # 失敗が続いたら None を返す。待ち時間はサーバーの Retry-After があればそれに従う
    for i in range(6):
        try: return urllib.request.urlopen(urllib.request.Request(url,headers=UA),timeout=60).read()
        except Exception as e:
            ra=getattr(e,"headers",None) and e.headers.get("Retry-After")
            wait=max(int(ra) if ra and ra.isdigit() else 0,20*(i+1))
            if wait>MAX_WAIT: raise SystemExit(f"サーバーが {wait} 秒待つよう求めたため中止します。時間をおいて再実行すると続きから取ります")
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
def save(obj,path):
    # 途中で止まっても壊れたファイルが残らないように、一時ファイルに書いてから置き換える
    with open(path+".tmp","w") as f: json.dump(obj,f,ensure_ascii=False,indent=1)
    os.replace(path+".tmp",path)
def listing():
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
        d=q(action="query",prop="imageinfo",iiprop="url|extmetadata|mime",iiurlwidth=WIDTH,titles="|".join(titles[i:i+50]))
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
    # 順番を固定し、ファイル名を Commons のファイル名と幅から決める（取り直しで順番が変わっても、別の画像や別の幅と取り違えないため）
    meta.sort(key=lambda m:m["title"])
    for n,m in enumerate(meta,1):
        ext=os.path.splitext(urllib.parse.urlparse(m["thumb"]).path)[1].lower() or ".jpg"
        m["n"]=n; m["file"]="img/"+hashlib.sha1(m["title"].encode()).hexdigest()[:16]+f"_w{WIDTH}"+ext
    return meta
if os.path.exists(LIST):
    meta=json.load(open(LIST)); print("保存済みの一覧を使います:",LIST,len(meta),flush=True)
else:
    meta=listing(); save(meta,LIST)
print(len(meta),"usable-license files",flush=True)
try:
    for m in meta:
        f=f"{OUT}/{m['file']}"
        if m["thumb"] and not os.path.exists(f):
            b=get(m["thumb"])
            if b:
                with open(f+".part","wb") as fh: fh.write(b)
                os.replace(f+".part",f)
            time.sleep(2)
        m["downloaded"]=os.path.exists(f)
finally:
    # 中止したときも、その時点の台帳を書く（取れていないものは downloaded: false）
    for m in meta: m["downloaded"]=os.path.exists(f"{OUT}/{m['file']}")
    save(meta,OUT+"/meta.json")
miss=sum(not m["downloaded"] for m in meta)
print("done",len(meta),"missing",miss,flush=True)
