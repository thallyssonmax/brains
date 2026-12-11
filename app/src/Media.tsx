import { Button } from './components/ui/button';
import { Input } from './components/ui/input';
import { Select, SelectOption } from './components/ui/select';
import {CardTextEditor} from './CardTextEditor';
import {FormattedCardText} from './FormattedCardText';
import {plainCardText} from '../shared/card-format.js';
import { CardSurface } from './components/ui/card';
import {PronunciationHint} from './PronunciationHint';
import {AudioControls} from './AudioControls';
import {optimizeImage,IMAGE_INPUT_LIMIT} from './image-compression';
import {studyPronunciation} from './language';
import {useStore} from './StoreContext';
import {chooseVoice,cancelSpeech,requestVoices,speechText} from './voice';
import {kokoroVoice,loadKokoroClip,unlockKokoroAudio,resetKokoroAudio} from './kokoro';
import {StudyVoiceContext} from './study-voice';
import {useContext,useEffect,useRef,useState} from 'react';
import {type Side} from './model';
import type {T} from './i18n';
export function useBlobURL(blob?:Blob){const [url,setURL]=useState('');useEffect(()=>{if(!blob){setURL('');return}const value=URL.createObjectURL(blob);setURL(value);return()=>URL.revokeObjectURL(value)},[blob]);return url}
export function ImageView({blob,alt}:{blob?:Blob;alt:string}){const url=useBlobURL(blob);return url?<img className="card-image" src={url} alt={alt}/>:null}
export function AudioView({blob,onError,t}:{blob?:Blob;onError?:()=>void;t:T}){
 const url=useBlobURL(blob),audio=useRef<HTMLAudioElement>(null);
 const [rate,setRate]=useState(1),[playing,setPlaying]=useState(false),[position,setPosition]=useState(0),[duration,setDuration]=useState(0);
 useEffect(()=>{setPlaying(false);setPosition(0);setDuration(0)},[url]);
 useEffect(()=>{if(audio.current){audio.current.preservesPitch=true;audio.current.playbackRate=rate}},[rate,url]);
 useEffect(()=>{const stop=()=>{audio.current?.pause();setPlaying(false)};window.addEventListener('brains:audio-play',stop);return()=>{window.removeEventListener('brains:audio-play',stop);audio.current?.pause()}},[]);
 return url?<div className="recorded-audio"><AudioControls rate={rate} onRate={setRate} playing={playing} onPlay={()=>{window.dispatchEvent(new Event('brains:audio-play'));cancelSpeech();const element=audio.current;if(element){element.playbackRate=rate;void element.play().catch(()=>{setPlaying(false);onError?.()})}}} onStop={()=>{if(audio.current){audio.current.pause();audio.current.currentTime=0;setPosition(0)}}} t={t}/><audio ref={audio} src={url} onLoadedMetadata={()=>setDuration(Number.isFinite(audio.current?.duration)?audio.current!.duration:0)} onTimeUpdate={()=>setPosition(audio.current?.currentTime??0)} onPlay={()=>setPlaying(true)} onPause={()=>setPlaying(false)} onEnded={()=>setPlaying(false)} onError={()=>{setPlaying(false);onError?.()}}/>{duration>0&&<Input className="audio-seek" type="range" min={0} max={duration} step={.1} value={position} aria-label={t('audioPosition')} onChange={e=>{const value=Number(e.target.value);if(audio.current)audio.current.currentTime=value;setPosition(value)}}/>}</div>:null
}
export function speak(text:string,lang:string,t:T,onError:(text:string)=>void,rate=1,onFinish=()=>{}){
 text=speechText(text);
 const fail=(message:string)=>{onError(message);onFinish()};
 if(!text.trim()){fail(t('recordTextRequired'));return}
 const synth=window.speechSynthesis;if(!synth){fail(t('voiceUnavailable'));return}
 onError('');requestVoices(synth,voices=>{
  const voice=chooseVoice(voices,lang);if(!voice){fail(t('voiceUnavailable'));return}
  const utterance=new SpeechSynthesisUtterance(text);utterance.lang=lang;utterance.voice=voice;utterance.rate=rate;
  utterance.onend=onFinish;
  utterance.onerror=e=>{if(!['canceled','interrupted'].includes(e.error))onError(t('voiceUnavailable'));onFinish()};
  synth.speak(utterance)
 })
}

export function ReferenceAudio({text,language,t,sample=false}:{sample?:boolean;text:string;language:string;t:T}){
 const studyVoice=useContext(StudyVoiceContext);
 const [error,setError]=useState('');const [rate,setRate]=useState(1);const [playing,setPlaying]=useState(false);const generation=useRef(0);
 const source=useRef<AudioBufferSourceNode|null>(null);
 const [preparing,setPreparing]=useState(false);
 const [voiceEngine,setVoiceEngine]=useState<'kokoro'|'device'>();
 function stopClip(){
  generation.current++;
  source.current?.stop();
  source.current=null;
 }
 const stop=()=>{stopClip();cancelSpeech();setPlaying(false);setPreparing(false)};
 useEffect(()=>{
  const stopped=()=>{stopClip();setPlaying(false);setPreparing(false)};
  const suspend=()=>{stopped();cancelSpeech();resetKokoroAudio()};
  const visibility=()=>{if(document.hidden)suspend()};
  window.addEventListener('brains:audio-play',stopped);
  window.addEventListener('pagehide',suspend);
  document.addEventListener('visibilitychange',visibility);
  return()=>{
   stopClip();cancelSpeech();
   window.removeEventListener('brains:audio-play',stopped);
   window.removeEventListener('pagehide',suspend);
   document.removeEventListener('visibilitychange',visibility);
  };
 },[]);
 useEffect(()=>{setError('');stop()},[text,language,studyVoice]);
 async function play(speed=rate){
  window.dispatchEvent(new Event('brains:audio-play'));
  cancelSpeech();
  const token=++generation.current;
  setError('');
  setVoiceEngine(undefined);
  setPlaying(true);
  const voice=kokoroVoice(language,studyVoice);
  if(voice){
   setPreparing(true);
   let waitLimit: ReturnType<typeof setTimeout> | undefined;
   try {
    const [audio,clip]=await Promise.race([
     Promise.all([unlockKokoroAudio(),loadKokoroClip(text.trim(),voice,speed)]),
     new Promise<never>((_,reject)=>{waitLimit=setTimeout(()=>reject(Error('Audio preparation timed out')),8000)}),
    ]);
    if(generation.current!==token)return;
    if(audio.state!=='running')throw Error('Audio was interrupted');
    const buffer=audio.createBuffer(1,clip.samples.length,clip.sampleRate);
    buffer.copyToChannel(clip.samples,0);
    const node=audio.createBufferSource();
    node.buffer=buffer;
    node.connect(audio.destination);
    node.onended=()=>{node.disconnect();if(generation.current===token){source.current=null;setPlaying(false)}};
    node.start();
    source.current=node;
    setVoiceEngine('kokoro');
    setPreparing(false);
    return;
   } catch (error) {
    if(generation.current!==token)return;
    if(import.meta.env.DEV)console.warn('Kokoro playback:',error);
    setPreparing(false);
   } finally {
    clearTimeout(waitLimit);
   }
  }
  if(sample){setError(t('voiceUnavailable'));setPlaying(false);return}
  setVoiceEngine('device');
  speak(text,language,t,message=>{if(generation.current===token)setError(message)},speed,()=>{if(generation.current===token)setPlaying(false)});
 }
 return <div className="reference-audio" data-voice-engine={voiceEngine}><AudioControls sample={sample} loading={preparing} rate={rate} onRate={value=>{setRate(value);if(playing)play(value)}} playing={playing} onPlay={()=>play()} onStop={stop} disabled={!text.trim()} t={t}/>

 {error&&<p role="alert" className="error">{error}</p>}</div>
}
export function StoredMedia({blob,path,pending,kind,alt='',t}:{blob?:Blob;path?:string;pending?:boolean;kind:'image'|'audio';alt?:string;t:T}){
 const store=useStore();const [loaded,setLoaded]=useState<{path:string;blob:Blob}|null>(null);const [error,setError]=useState(false);const [attempt,setAttempt]=useState(0);
 useEffect(()=>{let live=true;setError(false);if(!blob&&path)void store.download(path).then(value=>{if(live)setLoaded({path,blob:value})}).catch(()=>{if(live)setError(true)});return()=>{live=false}},[store,blob,path,pending,attempt]);
 const value=blob??(loaded?.path===path?loaded?.blob:undefined);
 if(!blob&&!path)return null;
 return <>{value?(kind==='image'?<ImageView blob={value} alt={alt}/>:<AudioView blob={value} t={t} onError={()=>setError(true)}/>):!error?<p className="small">{t('loadingMedia')}</p>:null}{pending&&<p className="small">{t('mediaPending')}</p>}{error&&<p className="small" role="status">{t(pending?'mediaRetryHelp':'mediaError')} <Button type="button" className="text-btn" onClick={()=>setAttempt(n=>n+1)}>{t('retry')}</Button></p>}</>;
}
function referenceText(side:Side,studyLanguage?:string){
 const text=plainCardText(side.pronunciationText?.trim()||side.text.trim());
 return speechText(studyLanguage?studyPronunciation(text,studyLanguage,side.language):text);
}
export function SideView({side,t,studyLanguage,showPronunciation=false}:{side:Side;t:T;studyLanguage?:string;showPronunciation?:boolean}){const [error,setError]=useState('');useEffect(()=>{setError('');return()=>cancelSpeech()},[side]);const speech=referenceText(side,studyLanguage);return <><h1><FormattedCardText text={side.text}/></h1><StoredMedia blob={side.image} path={side.imagePath} pending={side.imagePending} kind="image" alt={side.text} t={t}/>{side.mode==='reference'?(speech&&<ReferenceAudio text={speech} language={studyLanguage??side.language} t={t}/>):side.mode!=='none'?<StoredMedia blob={side.audio} path={side.audioPath} pending={side.audioPending} kind="audio" t={t}/>:null}{showPronunciation&&side.mode!=='none'&&<PronunciationHint text={plainCardText(side.pronunciationText?.trim()||side.text)} language={side.language} t={t}/>} {error&&<p role="alert" className="error">{error}</p>}</>}
export function SideEditor({side,onChange,t,id,onBusy,mediaOnly=false,ai,studyLanguage}:{mediaOnly?:boolean;studyLanguage?:string;side:Side;onChange:(side:Side)=>void;t:T;id:string;onBusy:(busy:boolean)=>void;ai?:{front:string;remaining:{sentence:number;image:number};busy:'sentence'|'image'|null;onGenerate:(kind:'sentence'|'image')=>Promise<void>}}){
 const cameraInput=useRef<HTMLInputElement>(null);const photoInput=useRef<HTMLInputElement>(null);const [state,setState]=useState<'idle'|'asking'|'recording'|'processing'>('idle');const [error,setError]=useState('');const rec=useRef<MediaRecorder|null>(null);const media=useRef<MediaStream|null>(null);const timer=useRef<ReturnType<typeof setTimeout> | undefined>(undefined);const alive=useRef(true);const latest=useRef(side);latest.current=side;const callback=useRef(onChange);callback.current=onChange;const busyCallback=useRef(onBusy);busyCallback.current=onBusy;
 useEffect(()=>{alive.current=true;window.speechSynthesis?.getVoices();return()=>{alive.current=false;clearTimeout(timer.current);if(rec.current?.state==='recording')rec.current.stop();media.current?.getTracks().forEach(track=>track.stop());cancelSpeech();busyCallback.current(false)}},[]);
 useEffect(()=>{cancelSpeech();setError('');return cancelSpeech},[side.text,side.language,side.mode]);
 function transition(next:typeof state){if(alive.current){setState(next);busyCallback.current(next!=='idle')}}
 async function record(){if(rec.current?.state==='recording'){transition('processing');rec.current.stop();return}if(!side.text.trim()){setError(t('recordTextRequired'));return}if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder||!window.isSecureContext){setError(t('micUnsupported'));return}setError('');transition('asking');try{const stream=await navigator.mediaDevices.getUserMedia({audio:true});if(!alive.current){stream.getTracks().forEach(tr=>tr.stop());return}media.current=stream;const mime=['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus'].find(type=>MediaRecorder.isTypeSupported(type));const recorder=new MediaRecorder(stream,mime?{mimeType:mime}:undefined);rec.current=recorder;const chunks:Blob[]=[];const recordedFor=latest.current.text;let failed=false;recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};recorder.onerror=()=>{failed=true;stream.getTracks().forEach(tr=>tr.stop());if(alive.current){setError(t('micError'));transition('idle')}};recorder.onstop=()=>{clearTimeout(timer.current);stream.getTracks().forEach(tr=>tr.stop());if(!alive.current)return;const audio=new Blob(chunks,{type:recorder.mimeType||'audio/webm'});if(!failed&&audio.size&&audio.size<=5*1024*1024)callback.current({...latest.current,audio,audioPath:undefined,audioPending:undefined,recordedFor});else setError(t('audioLimit'));transition('idle')};cancelSpeech();recorder.start();transition('recording');timer.current=setTimeout(()=>{if(recorder.state==='recording'){transition('processing');recorder.stop()}},30000)}catch{media.current?.getTracks().forEach(tr=>tr.stop());if(alive.current){setError(t('micError'));transition('idle')}}}
 async function load(file:File|undefined,kind:'image'|'audio'){if(!file)return;setError('');const valid=kind==='image'?/^image\/(jpeg|png|webp|gif)$/.test(file.type):file.type.startsWith('audio/');if(!valid||file.size>(kind==='image'?IMAGE_INPUT_LIMIT:5*1024*1024)||!file.size){setError(t(kind==='image'?'imageInputLimit':'audioLimit'));return}transition('processing');const url=URL.createObjectURL(file);try{await new Promise<void>((resolve,reject)=>{const element=kind==='image'?new Image():new Audio();const timeout=setTimeout(()=>reject(Error()),5000);element.onload=()=>{clearTimeout(timeout);resolve()};if(element instanceof HTMLAudioElement){element.onloadedmetadata=()=>{clearTimeout(timeout);resolve()};element.preload='metadata'}element.onerror=()=>{clearTimeout(timeout);reject(Error())};element.src=url});const optimized=kind==='image'?await optimizeImage(file):file;if(alive.current)onChange({...latest.current,[kind]:optimized,[kind+'Path']:undefined,[kind+'Pending']:undefined,...(kind==='audio'?{recordedFor:latest.current.text}:{})})}catch(e){if(alive.current)setError(t(e instanceof Error&&e.message==='imageOutputLimit'?'imageOutputLimit':'mediaError'))}finally{URL.revokeObjectURL(url);transition('idle')}}
 const speech=referenceText(side,studyLanguage);
 const busy=state!=='idle';const mismatch=!!(side.audio||side.audioPath)&&side.recordedFor!==undefined&&side.recordedFor!==(side.text)&&['recording','file'].includes(side.mode);
 return <CardSurface><h2>{t(mediaOnly?'media':id==='front'?'front':'answer')}</h2><fieldset disabled={busy}>{!mediaOnly&&<><label id={`${id}-text-label`} htmlFor={`${id}-text`}>{t(id==='front'?'question':'response')}</label><CardTextEditor id={`${id}-text`} maxLength={2000} value={side.text} disabled={busy} onChange={text=>onChange({...side,text})}/></>}{id!=='front'&&<>{ai&&<div className="actions ai-actions"><Button type="button" className="secondary" disabled={!ai.front.trim()||ai.remaining.sentence===0||!!ai.busy} onClick={()=>void ai.onGenerate('sentence')}>{ai.busy==='sentence'?t('aiGenerating'):t('generateSentence')}<small>{ai.remaining.sentence}/3</small></Button><Button type="button" className="secondary" disabled={!ai.front.trim()||!side.text.trim()||ai.remaining.image===0||!!ai.busy} onClick={()=>void ai.onGenerate('image')}>{ai.busy==='image'?t('aiGenerating'):t('generateImage')}<small>{ai.remaining.image}/3</small></Button></div>}<label>{t('image')}</label>{!ai&&<div className="actions"><Button type="button" className="secondary" onClick={()=>cameraInput.current?.click()}>{t('takePhoto')}</Button><Button type="button" className="secondary" onClick={()=>photoInput.current?.click()}>{t('addPhoto')}</Button></div>}{!ai&&<><Input ref={cameraInput} hidden aria-label={t('takePhoto')} type="file" accept="image/*" capture="environment" onChange={e=>{void load(e.target.files?.[0],'image');e.target.value=''}}/><Input ref={photoInput} hidden aria-label={t('addPhoto')} type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={e=>{void load(e.target.files?.[0],'image');e.target.value=''}}/></>}{!ai&&<p className="small">{t('imageCompressionHelp')}</p>}{state==='processing'&&<p className="small" role="status">{t('processingImage')}</p>}{(side.image||side.imagePath)&&<><StoredMedia blob={side.image} path={side.imagePath} pending={side.imagePending} kind="image" alt={side.text} t={t}/><Button type="button" className="text-btn" onClick={()=>onChange({...side,image:undefined,imagePath:undefined,imagePending:undefined})}>{t('removeImage')}</Button></>}</>}{<><label htmlFor={`${id}-mode`}>{t('audio')}</label><Select id={`${id}-mode`} value={side.mode} onValueChange={value=>onChange({...side,mode:value as Side['mode']})}><SelectOption value="reference">{t('reference')}</SelectOption><SelectOption value="recording">{t('recording')}</SelectOption><SelectOption value="file">{t('file')}</SelectOption><SelectOption value="none">{t('none')}</SelectOption></Select>{side.mode!=='none'&&<>{id==='front'&&side.mode==='reference'&&<><label htmlFor="front-pronunciation">{t('pronunciationText')}</label><Input id="front-pronunciation" maxLength={2000} value={side.pronunciationText??''} aria-describedby="front-pronunciation-help" onChange={event=>onChange({...side,pronunciationText:event.target.value||undefined})}/><p id="front-pronunciation-help" className="small">{t('pronunciationTextHelp')}</p></>}{speech&&<ReferenceAudio text={speech} language={studyLanguage??side.language} t={t}/>}{id==='front'&&<PronunciationHint text={plainCardText(side.pronunciationText?.trim()||side.text)} language={side.language} t={t}/>}</>}{side.mode==='file'&&<><label htmlFor={`${id}-audio`}>{t('file')}</label><Input id={`${id}-audio`} type="file" accept="audio/*" onChange={e=>{void load(e.target.files?.[0],'audio');e.target.value=''}}/><p className="small">{t('audioHelp')}</p></>}</>}</fieldset>{side.mode==='recording'&&<><Button type="button" className="primary wide spaced" onClick={()=>void record()} disabled={state==='asking'||state==='processing'}>{state==='recording'?`■ ${t('stop')}`:`● ${t(side.audio?'again':'record')}`}</Button><p className="small" role="status">{state==='recording'?t('recordingNow'):state==='processing'?t('processing'):t('notAssessed')}</p></>}{side.mode!=='none'&&side.mode!=='reference'&&(side.audio||side.audioPath)&&<><StoredMedia blob={side.audio} path={side.audioPath} pending={side.audioPending} kind="audio" t={t}/><Button type="button" className="text-btn" disabled={busy} onClick={()=>onChange({...side,audio:undefined,audioPath:undefined,audioPending:undefined,recordedFor:undefined})}>{t('removeAudio')}</Button></>}{mismatch&&<div className="feedback feedback-warning" role="status"><p>{t('changedAudio')}</p><Button className="text-btn" type="button" onClick={()=>onChange({...side,recordedFor:side.text})}>{t('keepAudio')}</Button></div>}{error&&<p className="error" role="alert">{error}</p>}</CardSurface>
}


