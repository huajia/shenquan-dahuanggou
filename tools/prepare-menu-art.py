"""Measured native-alpha menu components. No chroma key, guessed grid or repaint."""
import argparse,hashlib,json,math
from pathlib import Path
from PIL import Image,ImageDraw,ImageOps

def digest(path):return hashlib.sha256(path.read_bytes()).hexdigest()
def resolve_inside(root,name):
    p=(root/name).resolve()
    if p==root or not p.is_relative_to(root):raise ValueError('Output escapes project: '+str(name))
    return p
def prepare(plan_path,out):
    plan_path=Path(plan_path).resolve();plan=json.loads(plan_path.read_text(encoding='utf-8'))
    root=Path(plan['root']).resolve();out=Path(out).resolve()
    if not out.is_relative_to(root) or out==root:raise ValueError('Output must be inside the project')
    if out.exists() and any(out.iterdir()):raise ValueError('Refusing to overwrite existing reviewed output')
    source=resolve_inside(Path(plan.get('sourceRoot',root)).resolve(),plan['source'])
    if digest(source)!=plan['sourceSha256']:raise ValueError('Source hash changed')
    with Image.open(source) as original:
        if original.mode!='RGBA':raise ValueError('Native RGBA input required; RGB is not transparent')
        im=original.copy()
    if not isinstance(plan.get('components'),list) or not plan['components']:raise ValueError('At least one measured component is required')
    staged=[];names=set()
    for spec in plan['components']:
        name=spec['id']
        if not isinstance(name,str) or not name or any(c not in 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_' for c in name) or name in names:raise ValueError('Invalid or duplicate component ID')
        names.add(name);box=spec['crop']
        if len(box)!=4 or any(not isinstance(v,int) or isinstance(v,bool) for v in box) or not (0<=box[0]<box[2]<=im.width and 0<=box[1]<box[3]<=im.height):raise ValueError('Measured crop outside source')
        part=im.crop(box);a=part.getchannel('A');threshold=spec.get('reviewAlphaThreshold',8)
        if not isinstance(threshold,int) or not 0<=threshold<255:raise ValueError('Invalid review threshold')
        body=a.point(lambda value:255 if value>threshold else 0).getbbox()
        if not body:raise ValueError('Component contains no visible body')
        edge=min(body[0],body[1],part.width-body[2],part.height-body[3]);minimum=spec.get('minimumMargin',2)
        if not isinstance(minimum,int) or minimum<0 or edge<minimum:raise ValueError('Visible body meets crop edge: '+name)
        limit=spec.get('maxSide',max(part.size))
        if not isinstance(limit,int) or limit<1:raise ValueError('Invalid resize limit')
        scale=min(1,limit/max(part.size));size=tuple(max(1,round(v*scale)) for v in part.size)
        native_size=part.size
        if size!=native_size:part=part.resize(size,Image.Resampling.LANCZOS)
        compression=spec.get('compression','lossless');quality=spec.get('quality',92)
        if compression not in ['lossless','lossy-rgb'] or not isinstance(quality,int) or not 1<=quality<=100:raise ValueError('Invalid WebP compression')
        if compression=='lossy-rgb' and spec.get('role')!='paper':raise ValueError('Lossy RGB is opt-in for paper only')
        geometry={}
        for key in ['slice','contentInsets']:
            if key in spec:
                values=spec[key]
                if not isinstance(values,list) or len(values)!=4 or any(not isinstance(v,(int,float)) or not math.isfinite(v) or v<0 for v in values) or values[1]+values[3]>=native_size[0] or values[0]+values[2]>=native_size[1]:raise ValueError('Invalid measured '+key)
                geometry[key]=[v*size[1 if i%2==0 else 0]/native_size[1 if i%2==0 else 0] for i,v in enumerate(values)]
        staged.append((spec,box,body,edge,part,geometry,native_size))
    out.mkdir(parents=True,exist_ok=True);entries=[];review=Image.new('RGB',(720,max(1,len(staged))*240),'#e7dfcc');draw=ImageDraw.Draw(review)
    for row,(spec,box,body,edge,part,geometry,native_size) in enumerate(staged):
        dest=resolve_inside(out,spec['id']+'.webp');lossless=spec.get('compression','lossless')=='lossless'
        part.save(dest,'WEBP',lossless=lossless,quality=spec.get('quality',92),alpha_quality=100,exact=True,method=6)
        with Image.open(dest) as decoded:
            decoded=decoded.convert('RGBA');exact_alpha=decoded.getchannel('A').tobytes()==part.getchannel('A').tobytes();exact_rgba=decoded.tobytes()==part.tobytes()
            if not exact_alpha or lossless and not exact_rgba:raise ValueError('Encoding roundtrip changed native pixels')
            thumb=ImageOps.contain(decoded,(218,200))
            for column,color in enumerate(['#e7dfcc','#173b4b','#ffffff']):
                x=column*240;y=row*240+24;tile=Image.new('RGBA',(232,210),color);tile.alpha_composite(thumb,((232-thumb.width)//2,(210-thumb.height)//2));review.paste(tile.convert('RGB'),(x,y))
        draw.text((8,row*240+4),spec['id'],fill='#243b44')
        entries.append({'id':spec['id'],'file':dest.name,'role':spec.get('role'),'crop':box,'sourceCropSize':native_size,'size':part.size,'bodyBBoxAtReviewThreshold':body,'minimumBodyMargin':edge,'reviewAlphaThreshold':spec.get('reviewAlphaThreshold',8),'reviewThresholdDoesNotAlterAlpha':True,'nativeAlphaRoundtripExact':exact_alpha,'exactRgbaRoundtrip':exact_rgba,'compression':spec.get('compression','lossless'),'sha256':digest(dest),'bytes':dest.stat().st_size,**geometry})
    review.save(out/'composite-review.png');report={'schema':1,'source':str(source),'sourceSha256':digest(source),'planSha256':digest(plan_path),'nativeRGBA':True,'alphaRepainted':False,'entries':entries,'review':'not-reviewed','notes':['Explicit measured crops; review threshold measures edges only and never removes faint retained pixels.','Slices and contentInsets are independent measured geometry; nonrectangular content safety still needs layout review.','Composite sheet is for visual review on paper/dark/white, not automatic artistic approval.']}
    (out/'art-report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8');return report
if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--plan',required=True);parser.add_argument('--out',required=True);args=parser.parse_args()
    report=prepare(args.plan,args.out);print(json.dumps({'components':len(report['entries']),'bytes':sum(e['bytes'] for e in report['entries']),'report':str(Path(args.out)/'art-report.json'),'review':report['review']}))
