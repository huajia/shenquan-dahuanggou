"""Deterministic lossless RGBA pages, extruded edges, no trim/rotate/rescale.
Output must be a new directory. Original artwork is never overwritten.
"""
import hashlib,json,sys,re,os,shutil
from pathlib import Path
from PIL import Image, __version__ as pillow_version

def inside(root, name):
    p=(root/name).resolve()
    if not p.is_relative_to(root) or p==root: raise ValueError('Path escapes project')
    return p

def build(plan_file, output):
    if pillow_version!='13.0.0': raise ValueError('Atlas builder requires Pillow 13.0.0; use the configured QA_PYTHON environment')
    plan=json.loads(Path(plan_file).read_text('utf-8-sig'))
    root=Path(plan['root']).resolve();out=Path(output).resolve()
    if not out.is_relative_to(root) or out==root or out.exists(): raise ValueError('Atlas output must be a new project directory')
    side=plan.get('maxSide',2048);pad=plan.get('padding',2);limit=plan.get('maxTextureBytes',32*1024*1024);max_pages=plan.get('maxPages',8)
    if any(type(v)!=int for v in [side,pad,limit,max_pages]) or not 8<=side<=4096 or not 1<=pad<=8 or limit<4 or not 1<=max_pages<=32: raise ValueError('Invalid atlas budget')
    rows=plan.get('images');items=[];ids=set();input_bytes=0;profile=None;profile_set=False
    if not isinstance(rows,list) or not 1<=len(rows)<=4096: raise ValueError('Invalid atlas inputs')
    for row in rows:
        ident=row['id']
        if not isinstance(ident,str) or not re.fullmatch(r'[A-Za-z0-9_-]+',ident) or ident in ids: raise ValueError('Invalid or duplicate frame ID')
        ids.add(ident);source=inside(root,row['source'])
        with Image.open(source) as im:
            if getattr(im,'n_frames',1)!=1: raise ValueError('Animated images are not atlas inputs')
            current_profile=im.info.get('icc_profile')
            if profile_set and current_profile!=profile: raise ValueError('Mixed color profiles require separate atlases')
            if im.info.get('gamma') not in (None,0.45455): raise ValueError('Nonstandard PNG gamma requires explicit source review')
            profile=current_profile;profile_set=True
            if im.width+pad*2>side or im.height+pad*2>side: raise ValueError('Image exceeds atlas side: '+ident)
            input_bytes+=im.width*im.height*4
            if input_bytes>limit: raise ValueError('Images exceed atlas memory budget')
            im.load();image=im.convert('RGBA')
        items.append(dict(id=ident,image=image,w=image.width+pad*2,h=image.height+pad*2,sha256=hashlib.sha256(source.read_bytes()).hexdigest()))
    items.sort(key=lambda r:(-r['h'],-r['w'],r['id']))
    pages=[];frames={}
    for item in items:
        selected=None
        for pi,page in enumerate(pages):
            for shelf in page['shelves']:
                if item['h']<=shelf['h'] and shelf['x']+item['w']<=side:
                    selected=(pi,shelf);break
            if selected: break
            y=sum(s['h'] for s in page['shelves'])
            if y+item['h']<=side:
                shelf=dict(x=0,y=y,h=item['h']);page['shelves'].append(shelf);selected=(pi,shelf);break
        if selected is None:
            if len(pages)>=max_pages: raise ValueError('Atlas page budget exceeded')
            shelf=dict(x=0,y=0,h=item['h']);pages.append(dict(shelves=[shelf],items=[]));selected=(len(pages)-1,shelf)
        pi,shelf=selected;x=shelf['x'];y=shelf['y'];shelf['x']+=item['w'];pages[pi]['items'].append((x,y,item))
        frames[item['id']]=dict(page=pi,x=x+pad,y=y+pad,width=item['image'].width,height=item['image'].height)
    dimensions=[(max(x+i['w'] for x,y,i in p['items']),max(y+i['h'] for x,y,i in p['items'])) for p in pages]
    total=sum(w*h*4 for w,h in dimensions)
    if total>limit: raise ValueError('Atlas decoded memory budget exceeded')
    stage=out.with_name(out.name+'.building-'+str(os.getpid()))
    if stage.exists(): raise ValueError('Atlas staging directory already exists')
    stage.mkdir(parents=True)
    try:
        manifest=dict(schema=1,padding=pad,pages=[],frames={k:frames[k] for k in sorted(frames)})
        for pi,(page,(w,h)) in enumerate(zip(pages,dimensions)):
            canvas=Image.new('RGBA',(w,h))
            for x,y,item in page['items']:
                im=item['image'];iw,ih=im.size;ox=x+pad;oy=y+pad
                canvas.paste(im,(ox,oy))
                for strip,box in [(im.crop((0,0,1,ih)),(x,oy,ox,oy+ih)),(im.crop((iw-1,0,iw,ih)),(ox+iw,oy,ox+iw+pad,oy+ih)),(im.crop((0,0,iw,1)),(ox,y,ox+iw,oy)),(im.crop((0,ih-1,iw,ih)),(ox,oy+ih,ox+iw,oy+ih+pad))]:
                    canvas.paste(strip.resize((box[2]-box[0],box[3]-box[1]),Image.Resampling.NEAREST),box)
                for cx,cy,bx,by in [(0,0,x,y),(iw-1,0,ox+iw,y),(0,ih-1,x,oy+ih),(iw-1,ih-1,ox+iw,oy+ih)]:
                    canvas.paste(im.getpixel((cx,cy)),(bx,by,bx+pad,by+pad))
                if canvas.crop((ox,oy,ox+iw,oy+ih)).tobytes()!=im.tobytes(): raise ValueError('Atlas round trip differs')
            name=f'page-{pi}.png';target=stage/name;canvas.save(target,compress_level=9,icc_profile=profile)
            with Image.open(target) as check:
                check.load()
                if check.tobytes()!=canvas.tobytes(): raise ValueError('PNG round trip differs')
            manifest['pages'].append(dict(file=name,width=w,height=h))
        (stage/'atlas.json').write_text(json.dumps(manifest,ensure_ascii=False,separators=(',',':'))+'\n','utf-8')
        stage.rename(out)
    finally:
        if stage.exists():
            if stage.is_symlink() or not stage.resolve().is_relative_to(root): raise ValueError('Unsafe atlas cleanup target')
            shutil.rmtree(stage)
    return dict(frames=len(frames),pages=len(pages),decodedBytes=total,output=str(out),sourceSha256={i['id']:i['sha256'] for i in items})

if __name__=='__main__':
    print(json.dumps(build(sys.argv[1],sys.argv[2]),ensure_ascii=False))
