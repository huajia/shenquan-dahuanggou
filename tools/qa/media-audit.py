"""Inspect actual bytes and fully decode packaged media; development/release gate only."""
from pathlib import Path
import argparse, concurrent.futures, hashlib, json, os
from PIL import Image, ImageFile
from fontTools.ttLib import TTFont
import importlib.util
_spec=importlib.util.spec_from_file_location('audio_cuts',Path(__file__).with_name('audio-cuts.py'));_audio=importlib.util.module_from_spec(_spec);_spec.loader.exec_module(_audio)
binaries,run=_audio.binaries,_audio.run

ImageFile.LOAD_TRUNCATED_IMAGES = False
TEXT={'.html','.js','.mjs','.css','.svg','.json','.txt','.xml'}
PICTURES={'.png':'PNG','.jpg':'JPEG','.jpeg':'JPEG','.webp':'WEBP','.gif':'GIF'}

def inspect(file,root,ff,probe):
    row={'file':file.relative_to(root).as_posix(),'bytes':file.stat().st_size,'sha256':hashlib.sha256(file.read_bytes()).hexdigest(),'findings':[]}
    def fail(code,detail,severity='error'): row['findings'].append({'code':code,'severity':severity,'detail':detail,'evidence':{'file':row['file']}})
    try:
        ext=file.suffix.lower()
        if ext in TEXT:
            value=file.read_text(encoding='utf-8-sig');row['actual']='UTF-8'
            if '\0' in value: raise ValueError('NUL in text file')
            if ext=='.json': json.loads(value)
            if ext in {'.svg','.xml'}:
                import xml.etree.ElementTree as ET
                element=ET.fromstring(value)
                if ext=='.svg' and element.tag.split('}')[-1]!='svg': raise ValueError('SVG root expected')
        elif ext in PICTURES:
            with Image.open(file) as image:
                row.update(actual=image.format,width=image.width,height=image.height,frames=getattr(image,'n_frames',1))
                if image.format!=PICTURES[ext]: raise ValueError('Actual '+str(image.format)+' disagrees with '+ext)
                image.verify()
            with Image.open(file) as image:
                for frame in range(getattr(image,'n_frames',1)): image.seek(frame);image.load()
            row['decoded']=True
        elif ext in {'.woff','.woff2'}:
            with TTFont(file,lazy=False) as font:
                row['actual']=font.flavor
                if font.flavor!=ext[1:]: raise ValueError('Font compression differs from suffix')
                for tag in font.keys():
                    if tag!='GlyphOrder': font.getTableData(tag)
            row['decoded']=True
        elif ext in {'.m4a','.mp4','.mp3','.wav'}:
            q=json.loads(run([probe,'-v','error','-show_streams','-show_format','-of','json',file]))
            streams=q.get('streams',[]);audio=[s for s in streams if s['codec_type']=='audio'];video=[s for s in streams if s['codec_type']=='video' and not s.get('disposition',{}).get('attached_pic')]
            container=q['format']['format_name'].split(',');row['actual']={'container':container,'streams':[{k:s[k] for k in ('codec_type','codec_name','profile','sample_rate','channels','pix_fmt') if k in s} for s in streams]}
            if ext=='.mp3' and ('mp3' not in container or not audio or any(s['codec_name']!='mp3' for s in audio)): raise ValueError('MP3 container and Layer III audio required')
            if ext=='.wav' and ('wav' not in container or not audio): raise ValueError('Actual RIFF/WAVE audio required')
            if ext in {'.mp4','.m4a'} and 'mp4' not in container: raise ValueError('Actual ISO MP4 container required')
            if ext=='.m4a' and (not audio or video or any(s['codec_name'] not in {'aac','alac'} for s in audio)): raise ValueError('M4A requires audio-only AAC/ALAC, not video or arbitrary MP4 contents')
            if ext=='.mp4' and not video: raise ValueError('MP4 video asset has no video stream; use M4A for audio-only')
            if ext=='.m4a' and any(s['codec_name']!='aac' or s.get('profile')!='LC' for s in audio): fail('MEDIA_COMPATIBILITY','Valid M4A but outside project AAC-LC baseline','review')
            if ext=='.mp4' and (any(s['codec_name']!='h264' or s.get('pix_fmt')!='yuv420p' for s in video) or any(s['codec_name']!='aac' for s in audio)): fail('MEDIA_COMPATIBILITY','Valid MP4 but outside project H.264 yuv420p/AAC baseline','review')
            run([ff,'-v','error','-xerror','-threads','1','-i',file,'-map','0:v?','-map','0:a?','-f','null','-']);row['decoded']=True
        else: raise ValueError('No decoder/encoding inspector for '+ext)
    except Exception as error: fail('FILE_ENCODING_MISMATCH',str(error))
    row['passed']=not any(f['severity']=='error' for f in row['findings']);return row

def audit(root,out):
    root=Path(root).resolve();out=Path(out).resolve()
    if out==root or out.is_relative_to(root): raise ValueError('Report must be outside runtime')
    ff,probe=binaries();files=[]
    def walk(folder):
        for entry in sorted(folder.iterdir()):
            if entry.is_symlink() or entry.is_junction(): raise ValueError('Linked runtime path: '+str(entry))
            if entry.is_dir(): walk(entry)
            elif entry.is_file(): files.append(entry)
    walk(root)
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool: rows=list(pool.map(lambda file:inspect(file,root,ff,probe),files))
    report={'schema':1,'root':str(root),'passed':all(r['passed'] for r in rows),'files':rows,'findings':[f for r in rows for f in r['findings']],'scope':'Every upload file: UTF-8 text; image frames/font tables decoded; audio/video container, streams and full decode. JS/CSS semantics and native browser playback are separate checks. No license directory is excluded.'}
    out.parent.mkdir(parents=True,exist_ok=True);out.write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8');return report

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--runtime',required=True);p.add_argument('--out',required=True);args=p.parse_args();q=audit(args.runtime,args.out);print(json.dumps({'passed':q['passed'],'files':len(q['files']),'findings':q['findings'],'report':args.out},ensure_ascii=False));raise SystemExit(0 if q['passed'] else 1)
