"""Run only against the staged lab build on loopback. All fixture data stays outside the package."""
from pathlib import Path
import os, sys, tempfile, shutil, struct, json, subprocess, http.client, time, socket
from urllib.parse import urlencode
from concurrent.futures import ThreadPoolExecutor
from PIL import Image
from build_lab import ROOT, current, digest

run, stage, manifest = current()
prefix = "/lab/liweifan/boleassets/"
samples = ROOT.parent / "0C-3D低模工坊/work"
models = ROOT.parent / "0B-3DVideo工作台/第二版/模型"


def fixtures(folder):
    folder.mkdir(parents=True)
    shutil.copyfile(models / "SM_Alpaca.glb", folder / "01-animated.glb")
    shutil.copyfile(samples / "sample.fbx", folder / "02-model.FBX")
    sub = folder / "外部 贴图"
    sub.mkdir()
    subprocess.run([shutil.which("ffmpeg") or "ffmpeg","-loglevel","error","-f","lavfi","-i",
                    "testsrc2=size=320x180:rate=15","-f","lavfi","-i","anullsrc=r=44100:cl=stereo","-t","3",
                    "-c:v","libx264","-pix_fmt","yuv420p","-c:a","aac",str(sub/"preview.mov")],check=True)
    frames=sub/"帧"
    frames.mkdir()
    for i in range(1,17):
        Image.new("RGB",(48,48),(i*10,50,80)).save(frames/f"walk_{i:04}.png")
    binary = struct.pack("<12f8f6H", -1,-1,0, 1,-1,0, 1,1,0, -1,1,0, 0,1, 1,1, 1,0, 0,0, 0,1,2,0,2,3)
    (sub / "几何.bin").write_bytes(binary)
    image = Image.new("RGB",(64,64),"#ed661b")
    image.paste("#179dcf",(0,0,32,32))
    image.save(sub/"纹理.png")
    gltf = {
        "asset":{"version":"2.0"},"scene":0,"scenes":[{"nodes":[0]}],"nodes":[{"mesh":0}],
        "buffers":[{"uri":"外部%20贴图/几何.bin","byteLength":len(binary)}],
        "bufferViews":[{"buffer":0,"byteOffset":o,"byteLength":n} for o,n in [(0,48),(48,32),(80,12)]],
        "accessors":[{"bufferView":0,"componentType":5126,"count":4,"type":"VEC3","min":[-1,-1,0],"max":[1,1,0]},
                     {"bufferView":1,"componentType":5126,"count":4,"type":"VEC2"},
                     {"bufferView":2,"componentType":5123,"count":6,"type":"SCALAR"}],
        "meshes":[{"primitives":[{"attributes":{"POSITION":0,"TEXCOORD_0":1},"indices":2,"material":0}]}],
        "materials":[{"doubleSided":True,"pbrMetallicRoughness":{"baseColorTexture":{"index":0},"metallicFactor":0}}],
        "textures":[{"source":0}],"images":[{"uri":"外部%20贴图/纹理.png"}],
    }
    (folder / "03-外部模型.gltf").write_text(json.dumps(gltf),encoding="utf8")
    shutil.copyfile(models / "05河马_03待机-河马.glb",folder / "04-20MB.glb")
    rest=[p for p in sorted(models.glob("*.glb")) if p.stat().st_size < 900000]
    rest.extend([samples/"sample.glb",samples/"sample.fbx"])
    for i in range(5,31):
        src=rest[i%len(rest)]
        shutil.copyfile(src,folder/(f"{i:02}-模型"+src.suffix))


def req(url, data=None, headers=None):
    conn=http.client.HTTPConnection("127.0.0.1",port,timeout=20)
    conn.request("GET" if data is None else "POST",prefix+url,body=data,headers={"Content-Type":"image/png",**(headers or {})})
    r=conn.getresponse()
    body=r.read()
    conn.close()
    return r.status,body


def start():
    proc=subprocess.Popen([sys.executable,"-B","app.py"],env=env,cwd=stage,stdout=log,stderr=log)
    for _ in range(150):
        if proc.poll() is not None:break
        try:
            if req("version.json")[0]==200:return proc
        except OSError:pass
        time.sleep(.1)
    proc.terminate()
    raise RuntimeError("Local app failed to start, see server.log")


def browser(phase):
    subprocess.run(["node",str(ROOT/"tools/test_lab.cjs"),f"http://127.0.0.1:{port}"+prefix,
                    str(run),phase,manifest["build"]],cwd=ROOT,check=True,timeout=360)


with tempfile.TemporaryDirectory(prefix="ba-lab-") as tmp, (run / "server.log").open("w",encoding="utf8") as log:
    root=Path(tmp)
    folder=root / "share/Share-Market/市场部/宣传视频/常用素材/01-平面素材"
    fixtures(folder)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0))
        port=sock.getsockname()[1]
    env={k:v for k,v in os.environ.items() if not k.startswith(("HUB_", "MKT_"))}
    env.update(PORT=str(port),APP_DATA_DIR=str(root/"data"),HUB_SHARE_MARKET=str(root/"share"),
               HUB_TEST_USER="tester@example.invalid",ASSET_VIEWERS="tester@example.invalid",PYTHONIOENCODING="utf-8")
    proc=start()
    try:
        status,body=req("api/session?libraryId=main&view=library")
        session=json.loads(body)
        assert status==200 and session["canView"] and session["build"]==manifest["build"]
        assert req("favicon.png")[0]==200 and req("favicon.ico")[0]==200
        common=dict(library=session["library"]["key"],libraryId="main")
        def asset(endpoint, path):
            return "api/"+endpoint+"?"+urlencode(dict(**common,path=path))
        frames=json.loads(req(asset("sequence","外部 贴图/帧/walk_0001.png"))[1])
        assert len(frames["frames"]) == 16 and frames["missing"]==0
        browser("cold")
        q="api/model-thumbnail?"+urlencode(dict(path="01-animated.glb",library=session["library"]["key"],libraryId="main",cacheVersion=4))
        status,png=req(q)
        assert status==200 and png.startswith(b"\x89PNG")
        assert req(q,png,{"X-Hub-Access":"view"})[0]==403
        assert req(q,None,{"X-Hub-Access":"view"})[0]==200
        assert req(q,None,{"X-Hub-User":"other@example.invalid"})[0]==403
        assert req(asset("model","01-animated.glb"),None,{"X-Hub-User":"other@example.invalid"})[0]==403
        mine=json.loads(req("api/collections")[1])
        assert len(mine["favorites"])==1 and len(mine["carts"][0]["items"])==1
        other=json.loads(req("api/collections",None,{"X-Hub-User":"other@example.invalid"})[1])
        assert not other["favorites"] and not other["carts"][0]["items"]
        print("PASS: 16 frames, read-only restrictions, second account, collections",flush=True)
        alternate = req(q.replace("01-animated.glb","02-model.FBX"))[1]
        assert alternate!=png and alternate.startswith(b"\x89PNG")
        with ThreadPoolExecutor(6) as pool:
            for _ in range(3):
                replies=list(pool.map(lambda n:req(q,png if n%2 else alternate),range(6)))
                assert all(c==200 for c,_ in replies),replies
        assert req(q,png)[0]==200
        assert not list((root/"data/model-thumbnails").glob("*.part"))
        assert len(list((root/"data/model-thumbnails").glob("*.png")))==30
        print("CACHE: 30 files, 3 x 6 simultaneous writes OK",flush=True)
    finally:
        proc.terminate()
        proc.wait(timeout=12)
    proc=start()
    try:
        assert req(q)==(200,png)
        assert json.loads(req("api/collections")[1])==mine
        browser("warm")
        browser("media")
    finally:
        proc.terminate()
        proc.wait(timeout=12)
current()
(run/"passed").write_text(digest(run/"manifest.json"),encoding="utf8")
print("LAB PASS",manifest["build"])
