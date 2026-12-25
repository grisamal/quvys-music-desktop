import { setupSleeve } from './sleeve.js';
import { translate as uiText } from './i18n.js';
const $ = id => document.getElementById(id);

export function setupPlayer({state, getAudio, playIndex, previous, next, toggle, time, seekTo, timeline, isPaused}) {
  const stage = $("stage"), sleeve = $("sleeve");
  const seek = $("stage-seek"), list = $("stage-queue"), open = $("expand-player");
  function setText(node,value) {
    if (node.textContent !== value) node.textContent = value;
  }
  let displayed, seeking = false;
  let listedQueue, currentRow;
  const covers = setupSleeve(sleeve, $('stage-glow'), direction => {
    if (direction > 0) return next();
    return previous();
  }, () => stage.close());
  function goForward() { covers.move(1); }
  function goBack() { covers.move(-1); }
  function queue() {
    if (list.hidden) return;
    if (listedQueue !== state.queue) {
      listedQueue = state.queue;
      currentRow = null;
      list.replaceChildren();
    }
    // A wave or liked playlist can grow during playback. Append only new
    // entries and preserve the scroll position when the selection didn't move.
    for (let i=list.childElementCount; i<state.queue.length; i++) {
      const track = state.queue[i];
      const row = document.createElement("button");
      const title = document.createElement("strong"), artist = document.createElement("small");
      title.textContent = track.title;
      artist.textContent = track.artist;
      row.append(title,artist);
      row.setAttribute("aria-current",'false');
      row.onclick = () => {
        showQueue(false);
        if (i !== state.current) void playIndex(i);
      };
      list.append(row);
    }
    const current = list.children[state.current];
    if (current === currentRow) return;
    currentRow?.setAttribute('aria-current','false');
    currentRow = current;
    current?.setAttribute('aria-current','true');
    if (current) list.scrollTop = current.offsetTop - list.clientHeight / 3;
  }
  function showQueue(show) {
    covers.reset();
    list.hidden = !show;
    sleeve.hidden = show;
    $("stage-list").setAttribute("aria-expanded",String(show));
    if (show) queue();
    else {
      currentRow = listedQueue = null;
      list.replaceChildren();
      if (stage.open) upNext();
    }
  }
  function upNext() {
    if (!stage.open) return;
    const moreLikes = state.queueIsLikes && state.queueOffset < state.queueLikes.length;
    const track = state.queue[state.current+1] || (!state.wave && !moreLikes ? state.queue[0] : null);
    if (!sleeve.hidden) {
      const {queue,current}=state;
      const nearby=navigator.connection?.saveData ? [] : [2,-2,3,4].map(delta=>{
        const i=current+delta;
        return queue[i] || (!state.wave && !moreLikes && i>=queue.length ? queue[i%queue.length] : null);
      });
      covers.show(queue[current-1],queue[current],track,nearby);
    }
    setText($("stage-upnext").querySelector("strong"), track
      ? [track.title, track.artist].filter(Boolean).join(" · ") : state.wave ? uiText("Моя волна") : uiText("Мне нравится"));
    queue();
  }
  function progress() {
    if (!stage.open || seeking) return;
    const {duration,position}=timeline();
    seek.disabled = !duration;
    seek.max = duration || 1;
    seek.value = position;
    paintTime();
  }
  function paintTime() {
    const elapsed = time(Number(seek.value)), total = seek.disabled ? "0:00" : time(Number(seek.max));
    setText($("stage-elapsed"),elapsed);
    setText($("stage-duration"),total);
    seek.setAttribute("aria-valuetext",elapsed + uiText(" из ") + total);
    seek.style.setProperty("--progress", (100 * seek.value / seek.max) + "%");
  }
  function controls() {
    const paused = isPaused();
    const waveActive = state.wave && !paused && !getAudio().ended;
    setText($("wave").firstElementChild, waveActive ? "pause" : "play_arrow");
    $("wave").setAttribute("aria-label", waveActive ? uiText("Приостановить мою волну") : uiText("Моя волна"));
    open.disabled = !state.queue[state.current];
    if (!stage.open) return;
    setText($('stage-source'),state.wave ? uiText('Моя волна') : state.queueTitle || uiText('Сейчас играет'));
    setText($("stage-play").firstElementChild, paused ? "play_arrow" : "pause");
    $("stage-play").ariaLabel = paused ? uiText("Воспроизвести") : uiText("Пауза");
    $("stage-play").disabled = $("play").disabled;
    setText($("stage-artist"),$("now-artist").textContent);
    for (const id of ["like","dislike"]) {
      const target = $("stage-"+id);
      target.disabled = $(id).disabled;
      target.setAttribute("aria-pressed",$(id).getAttribute("aria-pressed") || "false");
      target.title = target.ariaLabel = $(id).title;
    }
  }
  function render() {
    const track = state.queue[state.current];
    if (!track && stage.open) stage.close();
    controls();
    if (!stage.open || !track) return;
    if (displayed !== track) {
      seeking = false;
      $("stage-title").textContent = track.title;
      displayed = track;
    }
    upNext();
  }
  open.onclick = () => {
    if (!state.queue[state.current] || document.body.classList.contains("compact")) return;
    stage.showModal();
    render();
    progress();
  };
  stage.onclose = () => {
    displayed = null;
    seeking = false;
    showQueue(false);
    $("stage-status").hidden = true;
    open.focus({preventScroll:true});
  };
  $("stage-close").onclick = () => stage.close();
  $("stage-list").onclick = () => showQueue(list.hidden);
  $("stage-upnext").onclick = $("stage-next").onclick = goForward;
  $("stage-previous").onclick = goBack;
  $("stage-play").onclick = () => void toggle();
  for (const name of ["like","dislike","lyrics"]) {
    const target = $("stage-"+name);
    target.append($(name).querySelector("svg").cloneNode(true));
    target.onclick = () => $(name).click();
  }
  seek.oninput = () => { seeking = true; paintTime(); };
  seek.onchange = () => {
    seeking = false;
    seekTo(Number(seek.value));
  };
  seek.onpointercancel = seek.onblur = () => { seeking = false; progress(); };
  stage.addEventListener("keydown",event => {
    if (event.target.matches('input[type=range]') || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "ArrowRight") goForward();
    else if (event.key === "ArrowLeft") goBack();
    else if (event.key === "Escape" && !list.hidden) showQueue(false);
    else return;
    event.preventDefault();
  });
  const observer = new MutationObserver(controls);
  for (const id of ["like","dislike","play"]) observer.observe($(id),{attributes:true,attributeFilter:["aria-pressed","disabled","title"]});
  observer.observe($("now-artist"),{childList:true});
  return {render, progress, controls, upNext};
}
