import { $, preference } from './ui.js';
import { translate } from './i18n.js';

// Some mobile browsers accept a volume assignment but leave the level at 1.
// Probe without a source, keeping both real audio elements on native playback.
function canAdjust() {
  const probe = document.createElement('audio');
  try {
    if (CSS.supports('selector(:volume-locked)') && probe.matches(':volume-locked')) return false;
    probe.volume = .5;
    return Math.abs(probe.volume - .5) < .001;
  } catch { return false; }
}

export function setupVolume(getAudio, paintRange) {
  const players = [$('audio'), $('standby')];
  const levels = document.querySelectorAll('.volume-level');
  const mutes = document.querySelectorAll('.volume-mute');
  const labels = document.querySelectorAll('.volume-percent');
  const open = $('volume-open'), panel = $('volume-panel');
  const adjustable = canAdjust();
  const saved = Number(preference.get('volume','0.8'));
  const last = saved === 0 ? Number(preference.get('volume.previous')) : saved;
  let previous = last > 0 && last <= 1 ? last : .8;

  function render() {
    const audio = getAudio();
    const level = audio.muted ? 0 : audio.volume;
    const percent = Math.round(level*100) + '%';
    const symbol = level ? 'volume_up' : 'volume_off';
    open.firstElementChild.textContent = symbol;
    for (const button of mutes) {
      button.firstElementChild.textContent = symbol;
      button.title = button.ariaLabel = translate(level ? 'Выключить звук' : 'Включить звук');
    }
    if (!adjustable) return;
    for (const range of levels) {
      if (range.valueAsNumber !== level) range.value = level;
      range.setAttribute('aria-valuetext',percent);
      paintRange(range);
    }
    for (const label of labels) label.textContent = percent;
  }

  function apply(level, muted) {
    for (const player of players) {
      if (adjustable && player.volume !== level) player.volume = level;
      if (player.muted !== muted) player.muted = muted;
    }
    render();
  }
  for (const range of levels) {
    range.hidden = !adjustable;
    range.oninput = () => apply(range.valueAsNumber,false);
    range.onchange = () => {
      // Remember the last committed level, not the last pixel before zero.
      if (range.valueAsNumber) previous = range.valueAsNumber;
      else preference.set('volume.previous',String(previous));
      preference.set('volume',range.value);
      preference.set('volume.muted','0');
    };
  }
  for (const label of labels) label.hidden = !adjustable;
  for (const hint of document.querySelectorAll('.volume-hint')) {
    hint.hidden = adjustable;
    if (!adjustable) hint.parentElement.querySelector('button').setAttribute('aria-describedby',hint.id);
  }
  for (const button of mutes) button.onclick = () => {
    const {volume,muted} = getAudio();
    apply(volume || previous, !muted && volume > 0);
    preference.set('volume.muted',getAudio().muted ? '1' : '0');
    if (!volume || !adjustable && saved === 0) preference.set('volume',String(previous));
  };
  for (const player of players) player.addEventListener('volumechange',()=>{
    if (player === getAudio()) render();
  });
  document.addEventListener('quvyslanguage',render);
  apply(saved === 0 ? 0 : previous, preference.get('volume.muted') === '1' || !adjustable && saved === 0);

  function show(visible) {
    panel.hidden = !visible;
    open.setAttribute('aria-expanded',String(visible));
  }
  open.onclick = event => {
    show(panel.hidden);
    if (!panel.hidden && !event.detail) panel.querySelector(adjustable ? 'input' : 'button').focus();
  };
  const outside = event => {
    if (!panel.hidden && !open.contains(event.target) && !panel.contains(event.target)) show(false);
  };
  document.addEventListener('pointerdown',outside);
  document.addEventListener('focusin',outside);
  document.addEventListener('keydown', event => {
    if (panel.hidden || event.key !== 'Escape') return;
    event.preventDefault();
    show(false);
    open.focus({preventScroll:true});
  });
  matchMedia('(max-width:1200px)').addEventListener('change',()=>show(false));
  return () => show(false);
}
