// Keep the touch surface still. The current cover and its neighbours travel
// together, including between pointerup and the first frame of the next track.
export function setupSleeve(host, glow, advance, close) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const template = document.createElement('div');
  template.className = 'cover-face';
  template.append(...host.children);
  template.querySelector('img').removeAttribute('id');
  const clip = document.createElement('div'), rail = document.createElement('div');
  clip.className = 'cover-window';
  rail.className = 'cover-rail';
  clip.append(rail);
  host.append(clip);

  const faces = new Map();
  let before, after, drag, animation, pending;
  let x = 0, y = 0, width = 0, frame = 0;
  const translate = (x,y) => `translate3d(${x}px,${y}px,0)`;

  function put(slot, track) {
    const old = faces.get(slot);
    if (old?.track === track) return;
    old?.node.remove();
    faces.delete(slot);
    if (!track) return;
    const node = template.cloneNode(true), image = node.querySelector('img');
    node.style.left = slot * 100 + '%';
    image.decoding = 'async';
    if (track.art) {
      image.hidden = false;
      image.onerror = () => { image.hidden = true; };
      image.src = track.art;
    }
    if (!slot) image.id = 'stage-art';
    faces.set(slot,{track,node,image});
    rail.append(node);
  }

  // Only the centre needs a full-size image. Keep the decoded thumbnail in
  // place until the upgrade is ready, even on a slow or failed request.
  function settled() {
    const current = faces.get(0);
    if (!current || pending || drag || animation) return;
    for (const slot of faces.keys()) if (Math.abs(slot)>1) put(slot,null);
    put(-1,before);
    put(1,after);
    const small = current.track.art;
    glow.hidden = !small;
    if (!small) { glow.removeAttribute('src'); return; }
    if (glow.getAttribute('src') !== small) glow.src = small;
    const large = small.replace(/\/100x100(?=\/|\?|$)/,'/600x600');
    if (small === large || current.requested) return;
    const full = new Image();
    current.requested = true;
    full.src = large;
    full.decode().then(() => {
      if (current.node.isConnected) {
        current.image.src = large;
        current.image.hidden = false;
      }
    }).catch(() => { /* Keep the thumbnail or the record fallback. */ });
  }

  function paint(dx,dy=0) {
    x=dx; y=dy;
    rail.style.transform = translate(x,y);
  }

  // Read the displayed position only when interrupting a transition. A new
  // gesture can pick it up halfway instead of jumping to either endpoint.
  function interrupt() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    if (!animation) return;
    const position = new DOMMatrixReadOnly(getComputedStyle(rail).transform);
    animation.cancel();
    animation = null;
    paint(position.m41,position.m42);
  }

  function glide(target=0) {
    const distance = Math.hypot(x-target,y);
    const from = translate(x,y);
    paint(target);
    if (reduced.matches || distance < 1 || host.hidden) return settled();
    const motion = rail.animate([{transform:from},{transform:translate(target,0)}], {
      duration:Math.min(295,140 + 150 * distance/width), easing:'cubic-bezier(.2,.7,.25,1)'
    });
    animation = motion;
    motion.onfinish = () => {
      if (animation !== motion) return;
      animation = null;
      settled();
    };
  }

  function show(previous,track,next) {
    before = previous;
    after = next === track ? null : next;
    const current = faces.get(0);
    if (current && current.track === track) return settled();
    const direction = pending?.direction || (faces.get(-1)?.track === track && faces.get(1)?.track !== track ? -1 : 1);
    interrupt();
    drag = pending = null;
    if (current && !reduced.matches) {
      // Change which slot is the origin, keeping every visible pixel in the
      // same place. Retain the outgoing face until the strip comes to rest.
      width ||= rail.getBoundingClientRect().width;
      const old = [...faces];
      faces.clear();
      for (const [slot, face] of old) {
        const offset = slot - direction;
        face.node.style.left = offset * 100 + '%';
        if (!offset) face.image.id = 'stage-art';
        else face.image.removeAttribute('id');
        faces.set(offset,face);
      }
      x += direction * width;
      // Prepare the next thumbnail even if the user grabs the strip again
      // before this transition finishes.
      put(direction, direction > 0 ? after : before);
    }
    put(0,track);
    glide();
  }

  function move(direction) {
    if (host.hidden) return void advance(direction);
    interrupt();
    drag = null;
    if (pending?.direction === direction) {
      // Coalesce a repeated skip while waiting for the next wave page. Keep
      // the opposite direction and swipe-down available during that wait.
      glide(pending.target);
      return;
    }
    const request = pending = {direction};
    const started = advance(direction);
    // A buffered track renders immediately. While the stream URL is still
    // pending, slide to the neighbour without restarting the audio request.
    if (pending !== request) return;
    request.target = faces.has(direction) && !reduced.matches ? -direction*width : 0;
    glide(request.target);
    Promise.resolve(started).finally(() => {
      if (pending !== request) return;
      pending = null;
      interrupt();
      glide();
    });
  }

  host.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0) return;
    interrupt();
    width = rail.getBoundingClientRect().width;
    drag = {id:event.pointerId, startX:event.clientX, startY:event.clientY, x,y};
    host.setPointerCapture(event.pointerId);
  };
  host.onpointermove = event => {
    if (drag?.id !== event.pointerId || reduced.matches) return;
    const dx = event.clientX-drag.startX, dy = event.clientY-drag.startY;
    if (!drag.axis && Math.max(Math.abs(dx),Math.abs(dy))>5) {
      drag.axis = Math.abs(dx)>Math.abs(dy) ? 'x' : 'y';
    }
    if (!drag.axis) return;
    drag.dx = dx;
    drag.dy = dy;
    if (!frame) frame = requestAnimationFrame(() => {
      frame = 0;
      if (drag.axis === 'y') return paint(drag.x,drag.y+Math.max(0,drag.dy)*.5);
      const delta = drag.x + drag.dx;
      const limit = Math.max(Math.abs(drag.x),width * (faces.has(-Math.sign(delta)) ? 1 : .16));
      paint(Math.max(-limit,Math.min(limit,delta)),drag.y);
    });
  };
  host.onpointercancel = host.onlostpointercapture = event => {
    if (drag?.id !== event.pointerId) return;
    drag = null;
    interrupt();
    glide(pending?.target);
  };
  host.onpointerup = event => {
    if (drag?.id !== event.pointerId) return;
    const dx = event.clientX-drag.startX, dy = event.clientY-drag.startY;
    const axis = drag.axis;
    drag = null;
    interrupt();
    if (axis!=='x' && dy>66 && dy>Math.abs(dx)*1.2) return close();
    if (axis!=='y' && Math.abs(dx)>Math.max(42,width*.14) && Math.abs(dx)>Math.abs(dy)*1.2) {
      move(dx<0 ? 1 : -1);
    } else glide(pending?.target);
  };
  function reset() {
    if (frame) cancelAnimationFrame(frame);
    animation?.cancel();
    animation = drag = pending = before = after = null;
    frame = width = 0;
    paint(0);
    faces.clear();rail.replaceChildren();
  }
  new ResizeObserver(([entry]) => {
    if (entry.contentRect.width) width = entry.contentRect.width;
  }).observe(rail);
  return {show, move, reset};
}
