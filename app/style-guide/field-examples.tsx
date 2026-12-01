import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Input } from '../src/components/ui/input';
import { Select, SelectOption } from '../src/components/ui/select';
import '../src/components/ui/ui.css';

function FieldExamples() {
  const [area, setArea] = useState('english');

  return (
    <>
      <label htmlFor="guide-email">E-mail</label>
      <Input id="guide-email" type="email" placeholder="nome@exemplo.com" />
      <label htmlFor="guide-area">Área</label>
      <Select id="guide-area" value={area} onValueChange={setArea}>
        <SelectOption value="english">Inglês</SelectOption>
        <SelectOption value="spanish">Espanhol</SelectOption>
      </Select>
    </>
  );
}

const examples = document.getElementById('guide-field-examples');
if (examples) createRoot(examples).render(<FieldExamples />);
