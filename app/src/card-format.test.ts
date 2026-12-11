import {expect,it} from 'vitest';
import {cardRuns,plainCardText} from '../shared/card-format.js';
import {normalize} from './model';

it('preserves inline highlights and line breaks without rendering HTML',()=>{
 const input='**Purê de batata**\nWould you like *some* ~~old~~ **mashed potatoes**?';
 expect(plainCardText(input)).toBe('Purê de batata\nWould you like some old mashed potatoes?');
 expect(cardRuns(input).filter(run=>run.marks.length).map(run=>run.marks)).toEqual([['bold'],['italic'],['strike'],['bold']]);
 expect(plainCardText('<script>test</script>')).toBe('<script>test</script>');
});
it('keeps formatted and unformatted card fronts equivalent for duplicates',()=>{
 expect(normalize('**Mashed** potatoes')).toBe(normalize('Mashed potatoes'));
 expect(plainCardText('***baked*** potatoes')).toBe('baked potatoes');
 expect(plainCardText('**bold *italic***')).toBe('bold italic');
});
