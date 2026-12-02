import {KokoroTTS} from 'kokoro-js';
import type {KokoroVoice} from './kokoro';

let model: ReturnType<typeof KokoroTTS.from_pretrained> | undefined;
let queue = Promise.resolve();

self.onmessage = ({data}: MessageEvent<{id: number; text: string; voice: KokoroVoice}>) => {
  const {id, text, voice} = data;
  queue = queue.then(async () => {
    try {
      model ??= KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', {
        device: 'wasm',
        dtype: 'q8',
      }).catch(error => {
        model = undefined;
        throw error;
      });
      const audio = await (await model).generate(text, {voice});
      const samples = Float32Array.from(audio.audio);
      self.postMessage({id, samples, sampleRate: audio.sampling_rate}, {transfer: [samples.buffer]});
    } catch {
      self.postMessage({id});
    }
  });
};
