// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LandmarkOnboarding from '@/components/home/LandmarkOnboarding';

class Recognition {
  static instances: Recognition[] = [];
  lang = '';
  interimResults = false;
  continuous = false;
  onstart: (()=>void) | null = null;
  onresult: ((event:{results:{transcript:string}[][]})=>void) | null = null;
  onerror = null;
  onend: (()=>void) | null = null;
  constructor(){ Recognition.instances.push(this); }
  start(){ this.onstart?.(); }
  stop(){ this.onend?.(); }
  finish(transcript:string){ this.onresult?.({results:[[{transcript}]]}); this.onend?.(); }
}
const setup = () => {
  const request = vi.fn();
  const onComplete = vi.fn();
  const speak = vi.fn((_text:string,_language?:string,done?:()=>void)=>done?.());
  const stopSpeaking = vi.fn();
  const view = render(<LandmarkOnboarding open preview language="English" request={request} speak={speak} stopSpeaking={stopSpeaking} onComplete={onComplete}/>);
  return { request,onComplete,speak,stopSpeaking,...view };
};

describe('landmark correction and isolated developer preview',()=>{
  beforeEach(()=>{
    vi.stubGlobal('React',React);
    vi.stubGlobal('SpeechRecognition',Recognition);
    Recognition.instances=[];
  });
  afterEach(()=>{cleanup();vi.unstubAllGlobals();});
  it('clears one name and captures its replacement without changing other fields',()=>{
    setup();
    fireEvent.change(screen.getByLabelText('Landmark 1'),{target:{value:'Wrong landmark'}});
    fireEvent.change(screen.getByLabelText('Landmark 2'),{target:{value:'ITPL'}});
    fireEvent.click(screen.getByRole('button',{name:'Clear landmark: Landmark 1'}));
    expect((screen.getByLabelText('Landmark 1') as HTMLInputElement).value).toBe('');
    fireEvent.click(screen.getByRole('button',{name:'Speak landmark: Landmark 1'}));
    act(()=>Recognition.instances[0].finish('Hope Farm'));
    expect((screen.getByLabelText('Landmark 1') as HTMLInputElement).value).toBe('Hope Farm');
    expect((screen.getByLabelText('Landmark 2') as HTMLInputElement).value).toBe('ITPL');
    expect(Recognition.instances).toHaveLength(1);
  });
  it('starts preview voice only on request and never calls the preference API on completion',()=>{
    const {request,onComplete,speak}=setup();
    expect(Recognition.instances).toHaveLength(0);
    expect(speak).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'Speak your landmarks'}));
    act(()=>Recognition.instances[0].finish('Hope Farm'));
    fireEvent.change(screen.getByLabelText('Landmark 2'),{target:{value:'ITPL'}});
    fireEvent.change(screen.getByLabelText('Landmark 3'),{target:{value:'Brookefield'}});
    fireEvent.click(screen.getByRole('button',{name:'Done — preview only'}));
    expect(request).not.toHaveBeenCalled();
    expect(onComplete).toHaveBeenCalledWith([]);
  });
  it('ignores a late recognition result after a field is cleared',()=>{
    setup();
    fireEvent.change(screen.getByLabelText('Landmark 1'),{target:{value:'Old value'}});
    fireEvent.click(screen.getByRole('button',{name:'Speak landmark: Landmark 1'}));
    const late=Recognition.instances[0].onresult;
    fireEvent.click(screen.getByRole('button',{name:'Clear landmark: Landmark 1'}));
    act(()=>late?.({results:[[{transcript:'Stale result'}]]}));
    expect((screen.getByLabelText('Landmark 1') as HTMLInputElement).value).toBe('');
  });
});
