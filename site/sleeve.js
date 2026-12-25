// The rail tracks the finger. The front sleeve tilts away while the next one
// moves a shorter distance from behind it. The touch surface stays still.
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
  let x = 0, y = 0, width = 0, frame = 0, front = 0;
  const rearTravel = .36;
  const layers = [];
  const translate = (x,y) => `translate3d(${x}px,${y}px,0)`;
  let projection;

  // Some WebKit renderers keep the projected bounds centred. Measure once on
  // the first visible layout, never in a drag frame or on every track change.
  function measureProjection() {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:absolute;inset:0 auto auto 0;width:100px;height:100px;visibility:hidden;transform:perspective(200px) rotateY(45deg)';
    host.append(probe);
    const box = probe.getBoundingClientRect(), left = host.getBoundingClientRect().left;
    probe.remove();
    return Math.abs((box.left+box.right)/2 - left - 50) > 2 ? .072 : 0;
  }

  // Both values stay invariant when show() renumbers the slots. Preserve the
  // stacking order until the outgoing cover has completely left the screen.
  function pose(slot, position) {
    const offset = slot + (width ? position/width : 0);
    const rear = (slot-front)*offset > 0;
    const p = Math.max(-1, Math.min(1, offset)), d = Math.abs(p);
    const roll = p * (rear ? 5 : 11);
    const yaw = p * (rear ? -13 : -29);
    const scale = rear ? 1-.20*d : 1-.08*d*d;
    const lift = width * (rear ? .065*d : .065*d*d-.026*Math.sin(Math.PI*d));
    // Counter the small horizontal shift caused by projecting the tilted face.
    const center = width * projection * Math.sin(yaw*Math.PI/180);
    const shift = center - (rear ? p * width * (1-rearTravel) : 0);
    const opacity = rear ? (1-.35*d)*Math.min(1,(1-d)*5) : Math.min(1,(1-d)*4);
    return {
      transform: `${translate(shift,lift)} perspective(${Math.max(1,width*3.2)}px) rotateY(${yaw}deg) rotateZ(${roll}deg) scale(${scale})`,
      opacity
    };
  }

  function put(slot, track) {
    const old = faces.get(slot);
    if (old?.track === track) return;
    old?.node.remove();
    faces.delete(slot);
    if (!track) return;
    const node = template.cloneNode(true), image = node.querySelector('img');
    node.style.left = slot * 100 + '%';
    node.style.zIndex = String(100-Math.abs(slot-front));
    image.decoding = 'async';
    if (track.art) {
      image.hidden = false;
      image.onload = () => node.classList.add('has-art');
      image.onerror = () => { image.hidden = true; node.classList.remove('has-art'); };
      image.src = track.art;
    }
    if (!slot) image.id = 'stage-art';
    faces.set(slot,{track,node,image});
    rail.append(node);
  }

  // Only the centre needs a full-size image. Keep the decoded thumbnail in
  // place until the upgrade is ready, even on a slow or failed request.
  function upgrade(face) {
    if (!face.full || drag || pending || animation || faces.get(0) !== face) return;
    face.image.src = face.full.src;
    face.image.hidden = false;
    face.full = null;
  }
  function settled() {
    const current = faces.get(0);
    if (!current || pending || drag || animation) return;
    for (const slot of faces.keys()) if (Math.abs(slot)>1) put(slot,null);
    put(-1,before);
    put(1,after);
    if (front) {
      front = 0;
      for (const [slot,face] of faces) face.node.style.zIndex = String(100-Math.abs(slot));
    }
    paint(0);
    const small = current.track.art;
    glow.hidden = !small;
    if (!small) { glow.removeAttribute('src'); return; }
    if (glow.getAttribute('src') !== small) glow.src = small;
    const large = small.replace(/\/100x100(?=\/|\?|$)/,'/600x600');
    if (small === large || current.requested) return upgrade(current);
    const full = new Image();
    current.requested = true;
    full.src = large;
    full.decode().then(() => {
      if (!current.node.isConnected) return;
      current.full = full;
      upgrade(current);
    }).catch(() => { /* Keep the thumbnail or the record fallback. */ });
  }

  function paint(dx,dy=0) {
    x=dx; y=dy;
    rail.style.transform = translate(x,y);
    for (const [slot,{node}] of faces) {
      if (slot && Math.abs(slot*width+dx) >= width) {
        if (node.style.opacity !== '0') node.style.opacity = '0';
      } else if (!dx && !dy) {
        node.style.transform = 'none';
        node.style.opacity = '1';
      } else Object.assign(node.style,pose(slot,dx));
    }
  }

  function stopMotion() {
    animation?.cancel();
    animation = null;
    for (const layer of layers) layer.cancel();
    layers.length = 0;
  }

  // Read the displayed position only when interrupting a transition. A new
  // gesture can pick it up halfway instead of jumping to either endpoint.
  function interrupt() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    if (!animation) return;
    const position = new DOMMatrixReadOnly(getComputedStyle(rail).transform);
    stopMotion();
    paint(position.m41,position.m42);
  }

  function glide(target=0) {
    const distance = Math.hypot(x-target,y);
    const start = x, from = translate(x,y);
    paint(target);
    if (!width || reduced.matches || distance < 1 || host.hidden) return settled();
    const timing = {duration:Math.min(265,120 + 145 * distance/width), easing:'cubic-bezier(.2,.72,.24,1)'};
    const motion = rail.animate([{transform:from},{transform:translate(target,0)}],timing);
    animation = motion;
    // Sample the same geometry as the drag. All animations start in the same
    // frame and use only compositor transforms and opacity during release.
    const steps = Math.max(2,Math.ceil(12*Math.abs(start-target)/width));
    for (const [slot,{node}] of faces) {
      const a = slot*width+start, b = slot*width+target;
      if (Math.min(a,b)>=width || Math.max(a,b)<=-width) continue;
      const keys = Array.from({length:steps+1},(_,i)=>pose(slot,start+(target-start)*i/steps));
      layers.push(node.animate(keys,timing));
    }
    motion.onfinish = () => {
      if (animation !== motion) return;
      stopMotion();
      settled();
    };
  }

  function show(previous,track,next) {
    projection ??= measureProjection();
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
      // If several skips land in one frame, collapse a fully hidden slot
      // between the outgoing layers and the current cover. Keep the actual
      // previous track available for an immediate reversal.
      const collapse = x*direction >= 2*width;
      if (!collapse) x += direction * width;
      if (!collapse || front*direction >= 0) front -= direction;
      const old = [...faces];
      faces.clear();
      for (const [slot, face] of old) {
        if (collapse && slot === -direction) { face.node.remove(); continue; }
        const offset = collapse && slot*direction < 0 ? slot : slot - direction;
        // Keep both neighbours and any outgoing cover still visible at x.
        // Interrupted swipes may never reach settled() between track changes.
        if (Math.abs(offset)>1 && Math.sign(offset)*x >= (1-Math.abs(offset))*width) {
          face.node.remove();
          continue;
        }
        face.node.style.left = offset * 100 + '%';
        if (!offset) face.image.id = 'stage-art';
        else face.image.removeAttribute('id');
        faces.set(offset,face);
      }
      if (!faces.has(front)) front = -Math.sign(x);
      for (const [slot,face] of faces) face.node.style.zIndex = String(100-Math.abs(slot-front));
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

  // Positions in the rail and its keyframes use pixels. Keep the same fraction
  // of the sleeve exposed when the viewport changes, including during a glide.
  function resize(size) {
    if (!size || size === width) return;
    const ratio = width ? size/width : 1, moving = Boolean(animation);
    if (moving) interrupt();
    width = size;
    if (pending?.target) pending.target *= ratio;
    if (drag) {
      drag.x *= ratio;
      drag.origin = drag.origin*ratio + (drag.dx || 0)*(1-ratio);
    }
    if (x) paint(x*ratio,y);
    if (moving) glide(pending?.target);
  }

  host.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0) return;
    interrupt();
    if (!width) resize(rail.getBoundingClientRect().width);
    drag = {id:event.pointerId, startX:event.clientX, startY:event.clientY, x,y,origin:0};
    host.setPointerCapture(event.pointerId);
  };
  function follow(event) {
    if (drag?.id !== event.pointerId || reduced.matches) return;
    const dx = event.clientX-drag.startX, dy = event.clientY-drag.startY;
    if (!drag.axis && Math.max(Math.abs(dx),Math.abs(dy))>5) {
      drag.axis = Math.abs(dx)>Math.abs(dy) ? 'x' : 'y';
      // Continuing a skip grabs the incoming sleeve. Reversing it pulls the
      // outgoing one back, so that cover must travel at full finger speed.
      drag.rear = front*drag.x < 0 && drag.x*dx < 0;
    }
    if (!drag.axis) return;
    drag.dx = dx;
    drag.dy = dy;
    return true;
  }
  host.onpointermove = event => {
    if (follow(event) && !frame) frame = requestAnimationFrame(drawDrag);
  };
  function drawDrag() {
    frame = 0;
    if (drag.axis === 'y') return paint(drag.x,drag.y+Math.max(0,drag.dy)*.5);
    const visual = drag.x*(drag.rear ? rearTravel : 1) + drag.dx - drag.origin;
    const factor = drag.rear && front*visual < 0 ? rearTravel : 1;
    const delta = visual/factor;
    const side = -Math.sign(delta);
    const limit = width * (faces.has(side*3) ? 3 : faces.has(side*2) ? 2 : faces.has(side) ? 1 : .16);
    const bounded = Math.max(-limit,Math.min(limit,delta));
    // Don't make the finger travel back through the overshoot at either end.
    drag.origin += (delta-bounded)*factor;
    const drift = Math.max(-12,Math.min(16,drag.dy*.22));
    paint(bounded,drag.y+drift);
  }
  host.onpointercancel = host.onlostpointercapture = event => {
    if (drag?.id !== event.pointerId) return;
    drag = null;
    interrupt();
    glide(pending?.target);
  };
  host.onpointerup = event => {
    if (drag?.id !== event.pointerId) return;
    const dx = event.clientX-drag.startX, dy = event.clientY-drag.startY;
    const changed = drag.dx !== dx || drag.dy !== dy;
    if (frame || changed) {
      cancelAnimationFrame(frame);
      frame = 0;
      if (follow(event)) drawDrag();
    }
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
    stopMotion();
    drag = pending = before = after = null;
    front = frame = width = 0;
    paint(0);
    faces.clear();rail.replaceChildren();
  }
  new ResizeObserver(([entry]) => resize(entry.contentRect.width)).observe(rail);
  return {show, move, reset};
}
