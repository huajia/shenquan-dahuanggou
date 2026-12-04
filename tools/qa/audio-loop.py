"""Search compatible musical loop regions; measured candidates plus repeated audition, not automatic musical approval."""
from pathlib import Path
import argparse, importlib.util, json, math, wave
import numpy as np
_spec=importlib.util.spec_from_file_location('audio_cuts',Path(__file__).with_name('audio-cuts.py'));audio=importlib.util.module_from_spec(_spec);_spec.loader.exec_module(audio)

def feature(x,rate):
    mono=x.mean(axis=1);n=2048;frames=[]
    for start in np.linspace(0,max(0,len(mono)-n),4).astype(int):
        part=mono[start:start+n];part=np.pad(part,(0,max(0,n-len(part))));frames.append(abs(np.fft.rfft(part*np.hanning(n)))**2)
    power=np.mean(frames,axis=0);hz=np.fft.rfftfreq(n,1/rate);valid=(hz>=65)&(hz<=4000);notes=np.rint(69+12*np.log2(np.maximum(hz,1)/440)).astype(int)%12
    chroma=np.bincount(notes[valid],weights=power[valid],minlength=12);chroma/=max(np.linalg.norm(chroma),1e-12)
    bands=np.array([power[(hz>=lo)&(hz<hi)].sum() for lo,hi in zip([0,120,250,500,1000,2000],[120,250,500,1000,2000,5500])]);bands/=max(bands.sum(),1e-12)
    return chroma,bands,float(np.sqrt(np.mean(x*x)))

def search(x,rate,options):
    low=float(options.get('minSeconds',4));high=float(options.get('maxSeconds',16));cross=float(options.get('crossfadeMs',80))/1000
    bpm=options.get('bpm');beats=float(options.get('beatsPerBar',4));bars=options.get('bars',[2,4,8]);n=len(x)
    if not 0<cross<=.2 or not 1<=low<=high<=120 or n/rate<low+cross: raise ValueError('Invalid loop duration/crossfade/search range')
    if bpm is not None and (not isinstance(bpm,(int,float)) or not 30<=bpm<=300): raise ValueError('Invalid BPM')
    if not 1<=beats<=12 or any(not isinstance(b,(int,float)) or b<=0 for b in bars): raise ValueError('Invalid bar count')
    # Fixed phase grid when tempo is supplied; otherwise only similarity, no invented beat certainty.
    step=60/bpm if bpm else .25;durations=[b*beats*60/bpm for b in bars if low<=b*beats*60/bpm<=high] if bpm else np.arange(low,high+.01,.5)
    if not len(durations): raise ValueError('No permitted musical duration in range')
    starts=np.arange(0,n/rate-low-cross,step)
    if len(starts)*len(durations)>60000: raise ValueError('Narrow search range; maximum 60000 coarse pairs')
    span=round(.2*rate);cache={};rows=[]
    def features(at):
        key=round(at*rate)
        if key not in cache: cache[key]=feature(x[key:key+span],rate)
        return cache[key]
    for start in starts:
        for duration in durations:
            end=start+duration+cross
            if end+span/rate>n/rate: continue
            a,sa,ea=features(start);b,sb,eb=features(end-cross)
            if min(ea,eb)<.002: continue
            pitch=1-float(a@b);spectrum=float(abs(sa-sb).sum()/2);energy=abs(math.log(max(ea,1e-9)/max(eb,1e-9)))
            rows.append({'start':float(start),'end':float(end),'effectiveSeconds':float(duration),'pitchClassDistance':pitch,'spectrumDistance':spectrum,'levelDifferenceDb':abs(20*math.log10(ea/eb)),'score':pitch*2+spectrum+min(energy,3)*.4})
    rows.sort(key=lambda r:r['score']);selected=[]
    for row in rows[:80]:
        # Fine alignment of both stereo channels around the candidate seam; no pitch shifting/time stretching.
        a=round(row['start']*rate);e=round(row['end']*rate);length=round(cross*rate);head=x[a:a+length];best=None
        for offset in range(-round(.008*rate),round(.008*rate)+1):
            tail=x[e-length+offset:e+offset]
            if len(tail)!=length: continue
            mismatch=float(np.mean((head-tail)**2)/max(np.mean(head**2+tail**2),1e-9))
            score=row['score']+mismatch*.3
            if best is None or score<best[0]: best=(score,offset,mismatch)
        if best:
            score,offset,mismatch=best;selected.append({**row,'end':row['end']+offset/rate,'effectiveSeconds':row['effectiveSeconds']+offset/rate,'alignmentOffsetMs':offset/rate*1000,'waveformMismatch':mismatch,'score':score})
    selected.sort(key=lambda r:r['score']);unique=[]
    for row in selected:
        if all(abs(row['start']-r['start'])>.5 or abs(row['end']-r['end'])>.5 for r in unique): unique.append(row)
        if len(unique)>=options.get('candidates',3): break
    if not unique: raise ValueError('No audible compatible candidate in search range')
    return unique

def produce(root,plan,out):
    root=Path(root).resolve();out=audio.contained(root,out);config=json.loads(audio.contained(root,plan).read_text(encoding='utf-8'));source=audio.contained(root,config['source']);ff,probe=audio.binaries();info=audio.probe_file(source,probe)
    start=float(config.get('searchStart',0));end=float(config.get('searchEnd',min(info['duration'],180)))
    if not 0<=start<end<=info['duration']+.01 or end-start>600: raise ValueError('Search window must be inside source and at most 600 seconds')
    if not isinstance(config.get('candidates',3),int) or not 1<=config.get('candidates',3)<=5: raise ValueError('Choose one to five candidates')
    rate=11025
    raw=audio.run([ff,'-v','error','-ss',start,'-i',source,'-t',end-start,'-map','0:a:0','-vn','-ar',rate,'-ac','2','-f','f32le','pipe:1']);x=np.frombuffer(raw,dtype='<f4').reshape(-1,2)
    candidates=search(x,rate,config);out.mkdir(parents=True,exist_ok=True)
    # Cuts read the original time range, without duplicating a long source master.
    clips=[{'id':'loop-'+str(i+1),'source':config['source'],'start':r['start']+start,'end':r['end']+start,'loop':True,'crossfadeMs':config.get('crossfadeMs',80),'format':config.get('format','m4a'),'bitrate':config.get('bitrate','96k')} for i,r in enumerate(candidates)]
    cuts=out/'selected-cuts.json';cuts.write_text(json.dumps({'clips':clips}),encoding='utf-8');encoded=audio.produce(root,str(cuts.relative_to(root)),str((out/'clips').relative_to(root)))
    for row,clip in zip(candidates,encoded['clips']):
        row.update(sourceStart=row['start']+start,sourceEnd=row['end']+start,output=clip['output'],decodedQc=clip['afterEncoding'],auditionStatus='not-auditioned')
        decoded=audio.decode(root/clip['output'],ff,44100);repeat=np.tile(decoded,(3,1));audition=out/(clip['id']+'-three-loops.wav')
        with wave.open(str(audition),'wb') as f: f.setnchannels(2);f.setsampwidth(2);f.setframerate(44100);f.writeframes((np.clip(repeat,-1,1)*32767).astype('<i2').tobytes())
        row['audition']=str(audition.relative_to(root));row['seamTimesSeconds']=[len(decoded)/44100,len(decoded)*2/44100]
    report={'passed':encoded['passed'],'source':config['source'],'sourceSha256':info['sha256'],'searchWindow':[start,end],'bpm':config.get('bpm'),'beatBasis':'provided BPM/bar lengths; fine seam alignment may shift length by up to 8 ms' if config.get('bpm') else 'unknown: similarity search only, no claim of beat/bar alignment','candidates':candidates,'auditionStatus':'not-auditioned','scope':'FFT pitch-class/spectral envelope, level and stereo waveform similarity rank candidates. Same pitch class does not prove same harmony/phrase or exact fundamental; listen to three encoded/decoded cycles for beat, chord, tail and codec padding. No automatic approval.'}
    (out/'loop-report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8');return report

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--project',required=True);p.add_argument('--plan',required=True);p.add_argument('--out',required=True);args=p.parse_args();q=produce(args.project,args.plan,args.out);print(json.dumps({'passed':q['passed'],'candidates':len(q['candidates']),'report':str(Path(args.project)/args.out/'loop-report.json'),'auditionStatus':q['auditionStatus']},ensure_ascii=False))
