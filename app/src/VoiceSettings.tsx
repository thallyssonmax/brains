import {CardSurface} from './components/ui/card';
import {Select, SelectOption} from './components/ui/select';
import {ReferenceAudio} from './Media';
import {StudyVoiceContext, isStudyVoiceStyle, studyVoiceStyles, type StudyVoiceStyle} from './study-voice';
import type {T} from './i18n';

export default function VoiceSettings({value, onChange, t}: {
  value: StudyVoiceStyle;
  onChange: (style: StudyVoiceStyle) => void;
  t: T;
}) {
  return <CardSurface aria-labelledby="study-voice-heading">
    <h2 id="study-voice-heading">{t('studyVoice')}</h2>
    <label htmlFor="study-voice">{t('voiceStyle')}</label>
    <Select id="study-voice" value={value} aria-describedby="study-voice-help" onValueChange={style => {
      if (isStudyVoiceStyle(style)) onChange(style);
    }}>
      {studyVoiceStyles.map(style => <SelectOption key={style} value={style}>{t(style)}</SelectOption>)}
    </Select>
    <p id="study-voice-help" className="small">{t('studyVoiceHelp')}</p>
    <StudyVoiceContext.Provider value={value}>
      <ReferenceAudio key={value} text="I’m trying to figure out how this works." language="en-US" t={t} sample/>
    </StudyVoiceContext.Provider>
  </CardSurface>;
}
