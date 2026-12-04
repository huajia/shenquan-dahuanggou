"""Cached conventional DEFLATE only. No asset edits or custom unzip runtime."""
from pathlib import Path
import sys,json,zlib,hashlib,concurrent.futures,time,os
ENGINE=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ENGINE/'work/strong-zip-deps'))
VERSION='zopfli-0.4.3-i5'
def job(args):
 import zopfli,zopfli.zlib
 if zopfli.__version__!='0.4.3':raise ValueError('Pinned Zopfli version required')
 root,cache,row=args;p=Path(root)/row['path'];raw=p.read_bytes();sha=hashlib.sha256(raw).hexdigest()
 if sha!=row['sha256'] or len(raw)!=row['bytes']:raise ValueError('Runtime changed before compression: '+row['path'])
 target=Path(cache)/(VERSION+'-'+sha+'.deflate')
 if p.suffix.lower() not in {'.json','.js','.css','.html','.svg','.xml','.txt'}:return dict(path=row['path'],tested=False)
 if target.exists():data=target.read_bytes();cached=True
 else:
  data=zopfli.zlib.compress(raw,numiterations=5)[2:-4];cached=False
  if zlib.decompress(data,-15)!=raw:raise ValueError('Strong round trip failed')
  temporary=target.with_name(target.name+'.'+str(os.getpid())+'.tmp');temporary.write_bytes(data);temporary.replace(target)
 if zlib.decompress(data,-15)!=raw:raise ValueError('Strong cache corrupt: '+row['path'])
 return dict(path=row['path'],tested=True,cached=cached,compressedBytes=len(data),sha256=sha)
if __name__=='__main__':
 request=json.loads(Path(sys.argv[1]).read_text('utf8'));cache=Path(request['cache']);cache.mkdir(parents=True,exist_ok=True);started=time.monotonic();rows=[]
 with concurrent.futures.ProcessPoolExecutor(max_workers=2) as pool:
  for row in pool.map(job,[(request['root'],str(cache),r)for r in request['files']]):rows.append(row)
 result=dict(encoder=VERSION,methods=[0,8],seconds=time.monotonic()-started,files=rows,contentUnchanged=True)
 Path(request['report']).write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf8')
 print(json.dumps(dict(encoder=VERSION,files=len(rows),tested=sum(r['tested']for r in rows),seconds=result['seconds'])),flush=True)
