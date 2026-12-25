import {test} from 'node:test';
import assert from 'node:assert/strict';
import {dynamics,moodHint} from '../site/mood.js';

function spectrum(rate,bass,mid,high) {
  return Uint8Array.from({length:1024},(_,i)=>{
    const hz=i*rate/2048;
    return hz<180 ? bass : hz<2700 ? mid : high;
  });
}
function simulate({fps=60,rate=48000,pulsed=false,bright=false}={}) {
  const update=dynamics(),hint=moodHint();
  const low=spectrum(rate,bright?40:155,98,bright?190:16);
  const hit=spectrum(rate,242,180,bright?220:65);
  let state;
  for(let i=0;i<fps*12;i++)state=update(1/fps,true,pulsed && i%(fps/2)<fps/9?hit:low,rate,hint);
  return state;
}
test('tone and sustained rhythm affect separate dimensions of the palette',()=>{
  const dark=simulate(),bright=simulate({bright:true}),beat=simulate({pulsed:true});
  assert.ok(bright.light>dark.light+.4);
  assert.ok(beat.drive>dark.drive+.3);
  assert.ok(bright.air>dark.air && dark.bass>bright.bass);
});
test('similar response across sample rates and frame intervals',()=>{
  const reference=simulate({pulsed:true});
  for(const fps of [30,60,120])for(const rate of [32000,44100,48000,96000]) {
    const state=simulate({fps,rate,pulsed:true});
    assert.ok(Math.abs(reference.drive-state.drive)<.06);
    assert.ok(Math.abs(reference.light-state.light)<.06);
  }
});
test('short attacks change the shape immediately; colour fades in and pause returns to idle',()=>{
  const update=dynamics(),hint=moodHint('calm'),bass=spectrum(44100,240,16,0);
  const first=update(1/60,true,bass,44100,hint);
  assert.ok(first.beat>.3 && first.beat<.6 && first.active<.025);
  for(let i=0;i<3;i++)update(1/60,true,bass,44100,hint);
  assert.ok(first.beat>.72);
  for(let i=0;i<600;i++)update(1/60,false,null,null,hint);
  assert.ok(first.active<.01 && first.bass<.01 && first.beat<.01);
});
test('a gradual attack is detected at high refresh rates without retriggering on held bass',()=>{
  for(const fps of [60,120,180,240]) {
    const update=dynamics(),hint=moodHint();
    let beats=0,previous=0;
    for(let i=0;i<fps*2;i++) {
      const bass=45+Math.min(1,Math.max(0,(i/fps-.5)/.09))*143;
      const state=update(1/fps,true,spectrum(48000,bass,184,12),48000,hint);
      if(i>fps/2 && state.beat>.45 && previous<=.45)beats++;
      previous=state.beat;
    }
    assert.equal(beats,1);
  }
});
test('no spectrum: manual mood takes priority; no false pulses from silence',()=>{
  const hint=moodHint('sad','dance');
  assert.equal(hint,moodHint('sad'));
  assert.equal(moodHint(null,'ambient'),moodHint('calm'));
  assert.ok(moodHint('',undefined,154)[0]>moodHint('',undefined,78)[0]);
  const update=dynamics(),silence=new Uint8Array(1024);
  let state;
  for(let i=0;i<720;i++)state=update(1/60,true,i%2?silence:null,48000,hint);
  assert.equal(state.beat,0);
  assert.ok(Math.abs(state.light-hint[1])<.01 && Math.abs(state.drive-hint[0])<.01);
});
