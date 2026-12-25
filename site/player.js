import { translate as uiText } from './i18n.js';
const $ = id => document.getElementById(id);
const reduced = matchMedia("(prefers-reduced-motion: reduce)");

export function setupPlayer({state, getAudio, playIndex, previous, next, toggle, time, seekTo}) {
  const stage = $("stage"), art = $("stage-art"), sleeve = $("sleeve");
  const seek = $("stage-seek"), list = $("stage-queue"), open = $("expand-player");
  let displayed, drag, seeking = false, direction = 1;
  function goForward() { direction = 1; void next(); }
  function goBack() {
    direction = -1;
    if (state.current > 0) void playIndex(state.current - 1);
    else previous();
  }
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
    list.hidden = !show;
    sleeve.hidden = show;
    $("stage-list").setAttribute("aria-expanded",String(show));
    if (show) queue();
    else list.replaceChildren();
  }
  function upNext() {
    if (!stage.open) return;
    const track = state.queue[state.current+1] || (!state.wave && !state.queueIsLikes ? state.queue[0] : null);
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
      $("stage-source").textContent = state.wave ? uiText("Моя волна") : state.queueTitle || uiText("Сейчас играет");
      const small = track.art || "";
      const large = small.replace(/\/100x100(?=\/|\?|$)/, "/600x600");
      art.hidden = !large;
      $("stage-glow").hidden = !large;
      if (large) {
        art.onerror = () => {
          if (art.getAttribute("src") === large && large !== small) art.src = small;
          else art.hidden = true;
        };
        art.src = large;
        $("stage-glow").src = small;
      } else {
        art.removeAttribute("src");
        $("stage-glow").removeAttribute("src");
      }
      if (displayed && !reduced.matches && !sleeve.hidden) {
        sleeve.animate([{opacity:.4, transform:"translateX("+direction*38+"px) scale(.96)"},{opacity:1,transform:"none"}],
          {duration:280,easing:"cubic-bezier(.18,.75,.22,1)"});
      }
      displayed = track;
      direction = 1;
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
  // Only capture the sleeve. The timeline and the scrolling queue retain native gestures.
  sleeve.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0) return;
    drag = {id:e.pointerId,x:e.clientX,y:e.clientY};
    sleeve.setPointerCapture(e.pointerId);
  };
  sleeve.onpointermove = e => {
    if (drag?.id !== e.pointerId || reduced.matches) return;
    const x = e.clientX-drag.x, y = Math.max(0,e.clientY-drag.y);
    sleeve.style.transform = "translate("+x*.42+"px,"+y*.36+"px) rotate("+x*.018+"deg)";
  };
  const cancel = () => { drag = null; sleeve.style.transform = ""; };
  sleeve.onlostpointercapture = sleeve.onpointercancel = cancel;
  sleeve.onpointerup = e => {
    if (drag?.id !== e.pointerId) return;
    const x = e.clientX-drag.x, y = e.clientY-drag.y;
    cancel();
    if (y > 66 && y > Math.abs(x) * 1.2) stage.close();
    else if (Math.abs(x) > Math.max(42,sleeve.clientWidth*.14) && Math.abs(x) > Math.abs(y)*1.2)
      x < 0 ? goForward() : goBack();
  };
  const observer = new MutationObserver(controls);
  for (const id of ["like","dislike","play"]) observer.observe($(id),{attributes:true,attributeFilter:["aria-pressed","disabled","title"]});
  observer.observe($("now-artist"),{childList:true});
  return {render, progress, controls, upNext};
}
