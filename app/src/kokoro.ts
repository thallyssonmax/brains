import {plainCardText} from '../shared/card-format.js';
import {defaultStudyVoice, type StudyVoiceStyle} from './study-voice';
import type {Side} from './model';
import {speechText} from './voice';

type Clip = {samples: Float32Array<ArrayBuffer>; sampleRate: number};
const voices = {
  us: {feminineWarm: 'af_heart', feminineFirm: 'af_bella', masculineWarm: 'am_michael', masculineFirm: 'am_fenrir'},
  uk: {feminineWarm: 'bf_emma', feminineFirm: 'bf_isabella', masculineWarm: 'bm_fable', masculineFirm: 'bm_george'},
} as const;
export type KokoroVoice = typeof voices[keyof typeof voices][StudyVoiceStyle];
const cacheName = 'brains-kokoro-1.2.1-v1';
const pending = new Map<string, Promise<Clip>>();
const recent = new Map<string, Clip>();
let worker: Worker | undefined;
let sequence = 0;
let context: AudioContext | undefined;

export function kokoroVoice(language: string, style = defaultStudyVoice): KokoroVoice | undefined {
  const locale = language.toLowerCase().replace('_', '-');
  if (locale.split('-')[0] !== 'en') return;
  return voices[locale === 'en-gb' ? 'uk' : 'us'][style];
}

export function unlockKokoroAudio() {
  if (context?.state === 'closed' || String(context?.state) === 'interrupted') resetKokoroAudio();
  context ??= new AudioContext();
  const audio = context;
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    audio.resume().then(() => {
      if (audio.state !== 'running') throw Error('Audio context unavailable');
      return audio;
    }),
    new Promise<never>((_, reject) => {timer = setTimeout(() => reject(Error('Audio resume timed out')), 2000)}),
  ]).finally(() => clearTimeout(timer));
}

export function resetKokoroAudio() {
  const audio = context;
  context = undefined;
  if (audio && audio.state !== 'closed') void audio.close().catch(() => {});
}

export function canPrepareKokoro() {
  const connection = (navigator as Navigator & {connection?: {saveData?: boolean; effectiveType?: string}}).connection;
  return document.visibilityState === 'visible' && !connection?.saveData && !['slow-2g','2g'].includes(connection?.effectiveType ?? '');
}

export async function prepareKokoroSide(side: Side, language: string, style?: StudyVoiceStyle, isBack = false) {
  const voice = kokoroVoice(language, style);
  if (!voice || side.mode !== 'reference') return;
  const content = plainCardText(side.pronunciationText?.trim() || side.text.trim());
  if (!content) return;
  try {
    const text = isBack ? (await import('./language')).studyPronunciation(content, language, side.language) : content;
    if (text) await loadKokoroClip(text, voice);
  } catch (error) {
    // Prefetch is best effort. The player can fall back to the device voice.
    if (import.meta.env.DEV) console.warn('Kokoro preparation:', error);
  }
}

function synthesize(text: string, voice: KokoroVoice, speed: number): Promise<Clip> {
  const engine = worker ??= new Worker(new URL('./kokoro.worker.ts', import.meta.url), {type: 'module'});
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timeout);
      engine.removeEventListener('message', receive);
      engine.removeEventListener('error', fail);
    };
    const fail = (event?: ErrorEvent) => {
      cleanup();
      if(worker===engine){engine.terminate();worker=undefined}
      reject(new Error(event?.message || 'Kokoro audio unavailable'));
    };
    const receive = ({data}: MessageEvent<Partial<Clip> & {id: number; error?:string}>) => {
      if (data.id !== id) return;
      cleanup();
      if (data.samples?.length && data.sampleRate) resolve({samples: data.samples, sampleRate: data.sampleRate});
      else reject(new Error(data.error || 'Kokoro audio unavailable'));
    };
    const timeout = setTimeout(()=>fail(), 60_000);
    engine.addEventListener('message', receive);
    engine.addEventListener('error', fail);
    engine.postMessage({id, text, voice, speed});
  });
}

export function loadKokoroClip(text: string, voice: KokoroVoice, speed = 1): Promise<Clip> {
  text = speechText(text);
  if (!text) return Promise.reject(new Error('No words to pronounce'));
  const key = speed === 1 ? `${voice}:${text}` : `${voice}:${speed}:${text}`;
  const ready = recent.get(key);
  if (ready) return Promise.resolve(ready);
  const existing = pending.get(key);
  if (existing) return existing;
  const request = (async () => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
    const hash = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
    const url = new URL(`/.brains-audio/${hash}`, location.origin);
    const cache = await globalThis.caches?.open(cacheName).catch(() => undefined);
    const stored = await cache?.match(url).catch(() => undefined);
    if (stored) {
      const sampleRate = Number(stored.headers.get('X-Audio-Sample-Rate'));
      const samples = new Float32Array(await stored.arrayBuffer());
      if (sampleRate && samples.length) return {samples, sampleRate};
    }
    const clip = await synthesize(text, voice, speed);
    if (cache) void (async () => {
      try {
        await cache.put(url, new Response(clip.samples, {headers: {'X-Audio-Sample-Rate': String(clip.sampleRate)}}));
        const keys = await cache.keys();
        await Promise.all(keys.slice(0, Math.max(0, keys.length - 128)).map(entry => cache.delete(entry)));
      } catch {
        // Storage limits must not prevent playback.
      }
    })();
    return clip;
  })().then(clip => {
    recent.set(key, clip);
    if (recent.size > 4) {
      const oldest = recent.keys().next().value;
      if (oldest !== undefined) recent.delete(oldest);
    }
    return clip;
  }).finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}
