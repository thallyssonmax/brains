import {createContext} from 'react';

export const studyVoiceStyles = ['feminineWarm', 'feminineFirm', 'masculineWarm', 'masculineFirm'] as const;
export type StudyVoiceStyle = typeof studyVoiceStyles[number];
export const defaultStudyVoice: StudyVoiceStyle = 'feminineWarm';
export const StudyVoiceContext = createContext<StudyVoiceStyle>(defaultStudyVoice);

export function isStudyVoiceStyle(value: unknown): value is StudyVoiceStyle {
  return studyVoiceStyles.some(style => style === value);
}
