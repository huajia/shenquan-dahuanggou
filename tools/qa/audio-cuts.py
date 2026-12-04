"""Timecode cuts + decoded QC. Never submits generation jobs or overwrites masters.

Run: python audio-cuts.py --project ./project --plan work/cues.json --out work/cuts
FFMPEG/FFPROBE may point to existing binaries; all outputs stay in the project.
"""
from pathlib import Path
import argparse,hashlib,json,math,os,shutil,subprocess
import numpy as np

def binaries():
    ff=os.environ.get('QA_FFMPEG') or os.environ.get('FFMPEG') or shutil.which('ffmpeg')
    probe=os.environ.get('QA_FFPROBE') or os.environ.get('FFPROBE') or shutil.which('ffprobe')
    # Reuse the installed machine tool; do not copy a binary into each project.
    if not ff or not probe: raise RuntimeError('Set QA_FFMPEG and QA_FFPROBE to installed binaries, or add ffmpeg/ffprobe to PATH')
    return ff,probe

def run(args,data=None):
    result=subprocess.run(list(map(str,args)),input=data,capture_output=True,timeout=120)
    if result.returncode: raise RuntimeError(result.stderr.decode('utf-8',errors='replace')[-2400:])
    return result.stdout

def probe_file(file,probe):
    q=json.loads(run([probe,'-v','error','-show_streams','-show_format','-of','json',file]))
    streams=[s for s in q['streams'] if s['codec_type']=='audio']
    if not streams: raise ValueError('No audio stream: '+str(file))
    stream=streams[0]
    with file.open('rb') as handle: digest=hashlib.file_digest(handle,'sha256').hexdigest()
    return {'codec':stream['codec_name'],'profile':stream.get('profile'),'sampleRate':int(stream['sample_rate']),'channels':stream['channels'],'duration':float(q['format']['duration']),'bytes':file.stat().st_size,'sha256':digest}

def decode(file,ff,rate=16000,start=None,end=None):
    seek=['-ss',start] if start is not None else []
    duration=['-t',end-start] if start is not None and end is not None else []
    return np.frombuffer(run([ff,'-v','error',*seek,'-i',file,*duration,'-map','0:a:0','-vn','-ar',rate,'-ac','2','-f','f32le','pipe:1']),dtype='<f4').reshape(-1,2)

def db(v): return round(20*math.log10(max(float(v),1e-9)),2)

def analyse(x,rate,loop=False):
    if not len(x) or not np.isfinite(x).all(): raise ValueError('Empty/nonfinite audio')
    peak=float(np.max(np.abs(x)));hop=max(1,round(rate*.01));count=len(x)//hop
    windows=np.sqrt(np.mean(x[:count*hop].reshape(count,hop,2)**2,axis=(1,2))) if count else np.array([0.])
    silent=windows<10**(-48/20);active=np.flatnonzero(~silent)
    longest=0;current=0
    for value in silent:
        current=current+1 if value else 0;longest=max(longest,current)
    changes=np.max(np.abs(np.diff(x,axis=0)),axis=1) if len(x)>1 else np.array([0.])
    joint=float(np.max(np.abs(x[-1]-x[0])))
    baseline=float(np.quantile(changes,.995))
    stats={'peakDbFS':db(peak),'rmsDbFS':db(np.sqrt(np.mean(x*x))),'clippedFraction':float(np.mean(np.abs(x)>=.999)),'silenceFraction':float(np.mean(silent)),'longestSilenceMs':longest*10,'leadingSilenceMs':int(active[0])*10 if len(active) else len(x)/rate*1000,'trailingSilenceMs':(len(windows)-1-int(active[-1]))*10 if len(active) else len(x)/rate*1000,'largestAdjacentStep':float(changes.max()),'loopBoundaryStep':joint,'internalStepP995':baseline}
    findings=[]
    def add(code,detail): findings.append({'code':code,'severity':'review','detail':detail})
    if stats['silenceFraction']>.98: add('AUDIO_SILENT','Nearly all decoded audio is silent')
    if stats['clippedFraction']>.0001: add('AUDIO_CLIPPING','Decoded samples reach full scale; inspect distortion')
    if stats['leadingSilenceMs']>300: add('AUDIO_LATE_ATTACK','Sound starts over 300 ms after trigger')
    if stats['trailingSilenceMs']>500: add('AUDIO_LONG_TAIL','Over 500 ms of trailing silence may waste download/decode space')
    if peak>0 and stats['rmsDbFS']<-38: add('AUDIO_QUIET','Very low average level; audition in the intended mix')
    if stats['largestAdjacentStep']>max(.5,baseline*8): add('AUDIO_CLICK_CANDIDATE','Isolated abrupt waveform step needs listening review')
    if loop and joint>max(.08,baseline*3): add('AUDIO_LOOP_SEAM','Loop boundary is much sharper than typical internal steps')
    return stats,findings

def contained(root,relative):
    target=(root/relative).resolve()
    if target==root or not target.is_relative_to(root): raise ValueError('Path leaves project: '+str(relative))
    return target

def produce(root,plan,out):
    root=Path(root).resolve();out=contained(root,out);plan_path=contained(root,plan)
    config=json.loads(plan_path.read_text(encoding='utf-8'));ff,probe=binaries();out.mkdir(parents=True,exist_ok=True)
    result={'schema':1,'sourcePlan':str(plan_path.relative_to(root)),'planSha256':hashlib.sha256(plan_path.read_bytes()).hexdigest(),'ffmpegVersion':run([ff,'-version']).decode().splitlines()[0],'clips':[],'auditionStatus':'not-auditioned','scope':'Decoded numerical QC only; no proof of musical quality, emotion, instrumentation, or absence of speech.'}
    sources={};seen=set();masters={contained(root,cue['source']) for cue in config['clips']}
    for cue in config['clips']:
        name=cue['id']
        if not name or any(c not in 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_' for c in name) or name in seen: raise ValueError('Invalid/duplicate cue id')
        seen.add(name);source=contained(root,cue['source']);source_info=probe_file(source,probe)
        start,end=cue['start'],cue['end']
        if not all(isinstance(v,(int,float)) and math.isfinite(v) for v in [start,end]) or start<0 or end<=start or end>source_info['duration']+.02: raise ValueError('Cue time outside source: '+name)
        if end-start>600: raise ValueError('Each cut is limited to 600 seconds; use explicit time windows for long sources')
        format=cue.get('format','m4a')
        if format not in ['m4a','mp3','wav']: raise ValueError('Unsupported platform audio format: '+format)
        rate=44100
        if source_info['duration']>600:
            sources.clear();x=decode(source,ff,rate,start,end).copy()
        elif source not in sources:
            sources.clear()  # One decoded master at a time, not the whole library.
            sources[source]=decode(source,ff,rate)
        if source_info['duration']<=600: x=sources[source][round(start*rate):round(end*rate)].copy()
        loop=cue.get('loop',False);cross_ms=cue.get('crossfadeMs',0)
        if not isinstance(cross_ms,(int,float)) or not 0<=cross_ms<=200: raise ValueError('Invalid crossfade')
        if cross_ms and not loop: raise ValueError('Crossfade is reserved for loops')
        n=round(rate*cross_ms/1000)
        if n:
            if len(x)<=n*4: raise ValueError('Crossfade too long for clip')
            mix=np.linspace(0,1,n,dtype=np.float32)[:,None]
            x=np.concatenate([x[n:-n],x[-n:]*(1-mix)+x[:n]*mix])
        fade_ms=cue.get('fadeMs',0 if loop else 3)
        if not isinstance(fade_ms,(int,float)) or not 0<=fade_ms<=200: raise ValueError('Invalid fade')
        n=min(round(rate*fade_ms/1000),len(x)//4)
        if n:
            fade=np.linspace(0,1,n,dtype=np.float32)[:,None];x[:n]*=fade;x[-n:]*=fade[::-1]
        before,pre_findings=analyse(x,rate,loop)
        target=out/(name+'.'+format)
        if target.resolve() in masters: raise ValueError('Refusing to overwrite a source master')
        pending=out/(name+'.pending.'+format)
        codec=['-c:a','aac','-profile:a','aac_low','-b:a',str(cue.get('bitrate','64k')),'-movflags','+faststart'] if format=='m4a' else ['-c:a','libmp3lame','-b:a',str(cue.get('bitrate','96k'))] if format=='mp3' else ['-c:a','pcm_s16le']
        run([ff,'-v','error','-y','-f','f32le','-ar',rate,'-ac','2','-i','pipe:0',*codec,pending],x.astype('<f4').tobytes())
        actual=probe_file(pending,probe)
        if format=='m4a' and (actual['codec']!='aac' or actual['profile']!='LC'): raise ValueError('Expected real AAC-LC, not a renamed extension')
        decoded=decode(pending,ff,rate);after,findings=analyse(decoded,rate,loop)
        if abs(actual['duration']-len(x)/rate)>.12: findings.append({'code':'AUDIO_DURATION_MISMATCH','severity':'error','detail':'Encoded duration differs from planned cut'})
        pending.replace(target)
        result['clips'].append({'id':name,'source':str(source.relative_to(root)),'sourceSha256':source_info['sha256'],'requestedTime':[start,end],'crossfadeMs':cross_ms,'fadeMs':fade_ms,'effectivePcmSeconds':len(x)/rate,'output':str(target.relative_to(root)),**actual,'beforeEncoding':before,'afterEncoding':after,'findings':findings,'preEncodingFindings':pre_findings,'auditionStatus':'not-auditioned'})
        # Write after every complete clip so a later bad cue cannot erase evidence.
        (out/'audio-report.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    result['passed']=not any(f['severity']=='error' for c in result['clips'] for f in c['findings'])
    (out/'audio-report.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    return result

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--project',required=True);parser.add_argument('--plan',required=True);parser.add_argument('--out',required=True)
    args=parser.parse_args();result=produce(args.project,args.plan,args.out);print(json.dumps({'passed':result['passed'],'clips':len(result['clips']),'report':str(Path(args.project)/args.out/'audio-report.json'),'auditionStatus':result['auditionStatus']},ensure_ascii=False))
    if not result['passed']: raise SystemExit(1)
