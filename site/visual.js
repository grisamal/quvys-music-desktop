// Sweep two translucent sheets through the same field. Their edges travel out
// of phase so each fold has a moving highlight, including without Web Audio.
export function animateWave(canvas, getAudio, level) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const sin = Math.sin, cos = Math.cos, pi = Math.PI;
  let visible = false, frame = 0, last = 0, phase = 0, energy = 0;
  let width, height, ink, light;
  const bloom = document.createElement('canvas');
  const glow = bloom.getContext('2d');
  const strips = 42, points = 88;
  const lines = Array.from({length: strips + 1}, () => new Float32Array(points + 1));
  function gradient(colors) {
    const g = ctx.createLinearGradient(0, 0, width, 0);
    colors.forEach((v, i) => g.addColorStop(i / (colors.length - 1), v));
    return g;
  }
  function resize() {
    const {clientWidth:w, clientHeight:h} = canvas;
    if (!w || !h) return;
    const dpr = Math.min(devicePixelRatio || 1, 1.75, 1600 / w);
    canvas.width = width = Math.round(w * dpr);
    canvas.height = height = Math.round(h * dpr);
    ink = gradient(['#4e3e01','#826507','#f8bb01','#ffee53','#ffa900','#ffcf04','#ffdf22','#b47800','#fff29c']);
    light = gradient(['#a77500','#ffbe00','#ffed54','#fff495','#ffda20','#ffffa7','#fff047','#ffe600','#fff3ba']);
    bloom.width = Math.max(12, Math.round(width / 28));
    bloom.height = Math.max(8, Math.round(height / 28));
    paint();
    schedule();
  }
  function path(line, reverse) {
    for (let j = 0; j <= points; j++) {
      const i = reverse ? points-j : j;
      ctx.lineTo(i * width / points, line[i]);
    }
  }
  function sheet(back) {
    const t = phase * (back ? -.72 : 1);
    const amplitude = .95 + .19 * energy;
    for (let i=0; i<=points; i++) {
      const x = i / points, k = x * pi * 2;
      const center = .50 + amplitude * (
        .183*sin(1.34*k - .81 + .81*sin(t*.71) + (back ? 2.45 : 0)) +
        .078*cos(2.16*k + t*.54 + .67) + .043*sin(3.0*k + t*.83));
      const twist = 1.73*k + .89*cos(t*.81) + t*.43 + (back ? 1.96 : .2);
      const bend = .11*cos(1.16*k - t*.87 + .53);
      const depth = (.155 + .067*cos(k*2.37-t)) * amplitude;
      const edge = depth * sin(twist);
      const arc = depth * cos(twist) * .79;
      for (let j=0; j<=strips; j++) {
        const s = j / strips * 2 - 1;
        lines[j][i] = height * (center + s*edge + (1-s*s)*(arc+bend) + .022*s*s*s);
      }
    }
    const opacity = back ? .36 : .96;
    ctx.globalCompositeOperation = "lighter";
    ctx.fillStyle = ink;
    for (let j=0; j<strips; j++) {
      const v = (j+.5)/strips;
      ctx.beginPath();
      path(lines[j], false);
      path(lines[j+1], true);
      ctx.closePath();
      ctx.globalAlpha = opacity * (.11 + .75*v*v + .46*(1-v)**8);
      ctx.fill();
    }
    for (const j of [0, strips]) {
      ctx.beginPath();
      path(lines[j], false);
      for (const [size,alpha,style] of [[.013,.16,ink],[.0033,.72,light]]) {
        ctx.lineWidth = Math.max(1,height*size);
        ctx.strokeStyle = style;
        ctx.globalAlpha = opacity * alpha * (j ? 1 : .65);
        ctx.stroke();
      }
    }
  }
  function paint() {
    if (!width) return;
    ctx.clearRect(0,0,width,height);
    ctx.lineJoin = "round";
    sheet(true);
    sheet(false);
    // Downsample the actual folds for a smooth halo without a full-frame blur.
    glow.clearRect(0,0,bloom.width,bloom.height);
    glow.imageSmoothingQuality = "high";
    glow.drawImage(canvas,0,0,bloom.width,bloom.height);
    ctx.globalAlpha = .68;
    ctx.drawImage(bloom,0,0,width,height);
    ctx.globalAlpha = 1;
  }
  function tick(now) {
    frame = 0;
    const playing = !getAudio().paused;
    if (now - last >= (playing ? 33 : 100)) {
      const dt = Math.min(80,now-last) / 1000;
      last = now;
      energy += ((playing ? level() : 0) - energy) * .22;
      phase += dt * (playing ? .85 + energy*.6 : .32);
      paint();
    }
    schedule();
  }
  function schedule() {
    const run = visible && !document.hidden && !reduced.matches && !document.querySelector("dialog[open]");
    if (run && !frame) frame = requestAnimationFrame(tick);
    if (!run && frame) { cancelAnimationFrame(frame); frame = 0; }
  }
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; schedule(); }).observe(canvas);
  new ResizeObserver(resize).observe(canvas);
  const observer = new MutationObserver(schedule);
  for (const dialog of document.querySelectorAll("dialog")) observer.observe(dialog, {attributes:true, attributeFilter:["open"]});
  document.addEventListener("visibilitychange", schedule);
  reduced.addEventListener("change", schedule);
  resize();
}
