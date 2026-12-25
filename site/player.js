import { setupSleeve } from './sleeve.js';
import { translate as uiText } from './i18n.js';
const $ = id => document.getElementById(id);

export function setupPlayer({state, getAudio, playIndex, previous, next, toggle, time, seekTo}) {
  const stage = $("stage"), sleeve = $("sleeve");
  const seek = $("stage-seek"), list = $("stage-queue"), open = $("expand-player");
  let displayed, seeking = false;
  const covers = setupSleeve(sleeve, $('stage-glow'), direction => {
    if (direction > 0) return next();
    if (state.current > 0) return playIndex(state.current - 1);
    return previous();
  }, () => stage.close());
  function goForward() { covers.move(1); }
  function goBack() { covers.move(-1); }
  function queue() {
    if (list.hidden) return;
    list.replaceChildren(...state.queue.map((track,i) => {
      const row = document.createElement("button");
      const title = document.createElement("strong"), artist = document.createElement("small");
      title.textContent = track.title;
      artist.textContent = track.artist;
      row.append(title,artist);
      row.setAttribute("aria-current",String(i === state.current));
      row.onclick = () => {
        showQueue(false);
        if (i !== state.current) void playIndex(i);
      };
      return row;
    }));
    const current = list.children[state.current];
    if (current) list.scrollTop = current.offsetTop - list.clientHeight / 3;
  }
  function showQueue(show) {
    covers.reset();
    list.hidden = !show;
    sleeve.hidden = show;
    $("stage-list").setAttribute("aria-expanded",String(show));
    if (show) queue();
    else {
      list.replaceChildren();
      if (stage.open) upNext();
    }
  }
  function upNext() {
    if (!stage.open) return;
    const moreLikes = state.queueIsLikes && state.queueOffset < state.queueLikes.length;
    const track = state.queue[state.current+1] || (!state.wave && !moreLikes ? state.queue[0] : null);
    if (!sleeve.hidden) covers.show(state.queue[state.current-1],state.queue[state.current],track);
    $("stage-upnext").querySelector("strong").textContent = track
      ? [track.title, track.artist].filter(Boolean).join(" · ") : state.wave ? uiText("Моя волна") : uiText("Мне нравится");
    queue();
  }
  function progress() {
    if (!stage.open || seeking) return;
    const a = getAudio();
    const loaded=Number.isFinite(a.duration) && a.duration>0;
    const length = loaded ? a.duration : state.queue[state.current]?.duration || 0;
    seek.disabled = !length || (!loaded && a.hasAttribute('src'));
    seek.max = length || 1;
    seek.value = a.currentTime || state.resumeAt || 0;
    paintTime();
  }
  function paintTime() {
    const elapsed = time(Number(seek.value)), total = seek.disabled ? "0:00" : time(Number(seek.max));
    $("stage-elapsed").textContent = elapsed;
    $("stage-duration").textContent = total;
    seek.setAttribute("aria-valuetext",elapsed + uiText(" из ") + total);
    seek.style.setProperty("--progress", (100 * seek.value / seek.max) + "%");
  }
  function controls() {
    const paused = getAudio().paused;
    const waveActive = state.wave && !paused && !getAudio().ended;
    $("wave").firstElementChild.textContent = waveActive ? "pause" : "play_arrow";
    $("wave").setAttribute("aria-label", waveActive ? uiText("Приостановить мою волну") : uiText("Моя волна"));
    open.disabled = !state.queue[state.current];
    if (!stage.open) return;
    $('stage-source').textContent = state.wave ? uiText('Моя волна') : state.queueTitle || uiText('Сейчас играет');
    $("stage-play").firstElementChild.textContent = paused ? "play_arrow" : "pause";
    $("stage-play").ariaLabel = paused ? uiText("Воспроизвести") : uiText("Пауза");
    $("stage-play").disabled = $("play").disabled;
    $("stage-artist").textContent = $("now-artist").textContent;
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
    progress();
  }
  open.onclick = () => {
    if (!state.queue[state.current] || document.body.classList.contains("compact")) return;
    stage.showModal();
    render();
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
    if (event.target === seek || event.metaKey || event.ctrlKey || event.altKey) return;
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
