// A real-time 3D coin made from two photos. Drag to turn it, tap to flip it, tilt the phone to move the light.
const VS = "attribute vec2 a;varying vec2 v;void main(){v=a;gl_Position=vec4(a,0.,1.);}";
const FS = `precision highp float;
varying vec2 v; uniform mat3 R; uniform vec3 L; uniform sampler2D F,B; uniform vec3 M; uniform vec2 px; uniform float fit;
const float H=.075, S=.446; // the cut-outs leave a small margin around the coin
vec3 tex(vec2 p,bool back){ vec2 q=vec2(back?-p.x:p.x,p.y)*S+.5; return back?texture2D(B,q).rgb:texture2D(F,q).rgb; }
float lum(vec3 c){return dot(c,vec3(.3,.59,.11));}
vec4 shade(vec2 s){
  vec3 o=vec3(0.,0.,5.), d=normalize(vec3(s*1.13,-5.)); vec3 ro=o*R, rd=d*R; // v*R is the inverse turn
  float t=1e9; int hit=0; vec3 p;
  for(int i=0;i<2;i++){ float z=i==0?H:-H; float k=(z-ro.z)/rd.z; vec3 q=ro+rd*k; if(k>0.&&k<t&&dot(q.xy,q.xy)<=1.){t=k;hit=i+1;p=q;} }
  float a=dot(rd.xy,rd.xy), b=dot(ro.xy,rd.xy), c=dot(ro.xy,ro.xy)-1., D=b*b-a*c;
  if(D>0.&&a>1e-6){ float k=(-b-sqrt(D))/a; vec3 q=ro+rd*k; if(k>0.&&k<t&&abs(q.z)<=H){t=k;hit=3;p=q;} }
  if(hit==0) return vec4(0.);
  vec3 n, base, T; float gloss=.55;
  if(hit==3){ float g=atan(p.y,p.x); n=normalize(vec3(p.xy,0.)+vec3(-p.y,p.x,0.)*sin(g*130.)*.45); base=M*.8; T=vec3(0.,0.,1.); gloss=.8; }
  else { bool back=hit==2; float e=.0045, r=length(p.xy);
    base=tex(p.xy,back);
    float gx=lum(tex(p.xy+vec2(e,0.),back))-lum(tex(p.xy-vec2(e,0.),back)), gy=lum(tex(p.xy+vec2(0.,e),back))-lum(tex(p.xy-vec2(0.,e),back));
    n=vec3(-gx*1.5,-gy*1.5,1.); float rim=smoothstep(.955,1.,r); n.xy+=normalize(p.xy+1e-5)*rim*1.3; if(back)n.z=-n.z; n=normalize(n);
    T=normalize(vec3(-p.y,p.x,1e-4)); base=mix(base,M,rim*.35); }
  vec3 N=R*n, V=-d, Hf=normalize(L+V); float nl=max(dot(N,L),0.);
  float th=dot(R*T,Hf), wheel=pow(max(1.-th*th,0.),22.)*max(dot(N,V),0.)*smoothstep(0.,.55,length(p.xy)); // the turning streaks real struck metal shows
  float sp=pow(max(dot(N,Hf),0.),46.);
  vec3 metal=mix(base,M,.45)+.12;
  vec3 col=base*(.36+.82*nl)+metal*(sp*gloss+wheel*.17);
  col+=vec3(.5,.12,.18)*pow(1.-max(dot(N,V),0.),3.)*.35; // velvet reflected at the edges
  return vec4(col,1.);
}
void main(){ vec4 c=vec4(0.); vec2 q=v*fit;
  for(int i=0;i<2;i++)for(int j=0;j<2;j++) c+=shade(q+px*(vec2(float(i),float(j))-.5));
  gl_FragColor=c*.25; }`;

const calm = matchMedia("(prefers-reduced-motion: reduce)");
const tilt = { x: 0, y: 0 };
addEventListener("deviceorientation", (e) => {
  if (e.gamma == null) return;
  tilt.x += (Math.max(-1, Math.min(1, e.gamma / 35)) - tilt.x) * .15;
  tilt.y += (Math.max(-1, Math.min(1, (e.beta - 40) / 35)) - tilt.y) * .15;
});

/** Average colour of the coin, used for its edge and shine. */
function tone(c) {
  const s = document.createElement("canvas"); s.width = s.height = 12;
  const g = s.getContext("2d", { willReadFrequently: true }); g.drawImage(c, 0, 0, 12, 12);
  const d = g.getImageData(3, 3, 6, 6).data, m = [0, 0, 0];
  for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) m[k] += d[i + k] / 36 / 255;
  const top = Math.max(...m, .01); return m.map((x) => x / top * Math.min(.95, top * 1.25 + .1));
}

/** Returns {el, set(front, back), turn(side), spin(on), stop()}. Falls back to flat pictures without WebGL. */
export function coin3d({ front, back, spin = false, label = "Your coin. Tap to turn it over." } = {}) {
  const el = document.createElement("button"); el.type = "button"; el.className = "coin3d"; el.setAttribute("aria-label", label);
  const cv = document.createElement("canvas"); el.append(cv);
  let yaw = spin ? 0 : -.9, aim = 0, vel = 0, pitch = 0, drag = null, alive = true, spinning = spin, moved = 0, faces = [front, back];
  const gl = cv.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false });
  if (!gl) {
    const flat = () => { const f = faces[Math.round(aim / Math.PI) % 2 ? 1 : 0]; cv.width = cv.height = 512; const g = cv.getContext("2d"); g.beginPath(); g.arc(256, 256, 240, 0, 7); g.clip(); if (f) g.drawImage(f, 0, 0, 512, 512); };
    el.onclick = () => { aim += Math.PI; flat(); }; flat();
    return { el, set(f, b) { faces = [f, b]; flat(); }, turn() { aim += Math.PI; flat(); }, spin() {}, stop() {} };
  }
  const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(o)); return o; };
  const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr); gl.useProgram(pr);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.bindAttribLocation(pr, 0, "a"); gl.vertexAttribPointer(gl.getAttribLocation(pr, "a"), 2, gl.FLOAT, false, 0, 0);
  const u = Object.fromEntries(["R", "L", "F", "B", "M", "px", "fit"].map((k) => [k, gl.getUniformLocation(pr, k)]));
  const tx = [gl.createTexture(), gl.createTexture()];
  function load(i, src) {
    const c = document.createElement("canvas"); c.width = c.height = 512;
    if (src) c.getContext("2d").drawImage(src, 0, 0, 512, 512);
    gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, tx[i]); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, c); gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
    if (i === 0) gl.uniform3fv(u.M, tone(c));
  }
  const set = (f, b) => { load(1, b ?? f); load(0, f); };
  gl.uniform1i(u.F, 0); gl.uniform1i(u.B, 1); set(front, back);

  el.addEventListener("pointerdown", (e) => { drag = { x: e.clientX, y: e.clientY }; moved = 0; vel = 0; el.setPointerCapture(e.pointerId); });
  el.addEventListener("pointermove", (e) => { if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; moved += Math.abs(dx) + Math.abs(dy); vel = dx * .011; yaw += vel; pitch = Math.max(-.7, Math.min(.7, pitch + dy * .006)); drag = { x: e.clientX, y: e.clientY }; });
  const up = () => { if (!drag) return; drag = null; aim = Math.round((yaw + vel * 9) / Math.PI) * Math.PI; };
  el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
  el.addEventListener("click", (e) => { if (e.detail === 0 || moved < 8) aim = (Math.round(aim / Math.PI) + 1) * Math.PI; });

  let last = 0, size = 0;
  const look = new IntersectionObserver(([e]) => { seen = e.isIntersecting; }); let seen = true; look.observe(el);
  function frame(now) {
    if (!alive) return;
    requestAnimationFrame(frame);
    if (!seen || document.hidden) return;
    const dt = Math.min(.05, (now - last) / 1000 || .016); last = now;
    const s = Math.round(Math.min(el.clientWidth, 420) * Math.min(2, devicePixelRatio)); if (!s) return;
    if (s !== size) { size = cv.width = cv.height = s; gl.viewport(0, 0, s, s); }
    if (!drag) {
      if (spinning && !calm.matches) { yaw += dt * 2.1; aim = yaw; } else { yaw += (aim - yaw) * (1 - Math.exp(-dt * 5.5)); }
      pitch *= Math.exp(-dt * 4);
    }
    const t = now / 1000, still = calm.matches || spinning ? 0 : 1;
    const y = yaw + still * (Math.sin(t * .6) * .16 + tilt.x * .25), x = pitch + still * (Math.sin(t * .43) * .06 + tilt.y * .18);
    const cy = Math.cos(y), sy = Math.sin(y), cx = Math.cos(x), sx = Math.sin(x);
    gl.uniformMatrix3fv(u.R, false, [cy, sx * sy, -cx * sy, 0, cx, sx, sy, -sx * cy, cx * cy]);
    const lx = -.55 + (calm.matches ? 0 : Math.sin(t * .5) * .55) + tilt.x * .9, ly = .62 - tilt.y * .6, ll = Math.hypot(lx, ly, .8);
    gl.uniform3f(u.L, lx / ll, ly / ll, .8 / ll); gl.uniform2f(u.px, 1.12 / s, 1.12 / s); gl.uniform1f(u.fit, 1.12);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  requestAnimationFrame(frame);
  return { el, set, turn(side) { aim = (Math.round(aim / Math.PI / 2) * 2 + (side === "back" ? 1 : 0)) * Math.PI; }, spin(on) { spinning = on; if (!on) aim = Math.round(yaw / Math.PI / 2) * 2 * Math.PI; },
    stop() { alive = false; look.disconnect(); gl.getExtension("WEBGL_lose_context")?.loseContext(); } };
}

/** Esergo's own coin: a sun over the line, with the year beneath it. Drawn here, not a photo. */
export function houseCoin(year = new Date().getFullYear()) {
  const make = (draw) => {
    const c = document.createElement("canvas"); c.width = c.height = 768; const g = c.getContext("2d");
    const bg = g.createRadialGradient(384, 384, 40, 384, 384, 380); bg.addColorStop(0, "#c9a24e"); bg.addColorStop(1, "#b48a3c"); g.fillStyle = bg; g.fillRect(0, 0, 768, 768);
    g.translate(384, 384); g.fillStyle = g.strokeStyle = "#f3d98f"; g.shadowColor = "#6d4b16"; g.shadowBlur = 7; g.shadowOffsetY = 3;
    for (let i = 0; i < 84; i++) { const a = i / 84 * Math.PI * 2; g.beginPath(); g.arc(Math.cos(a) * 314, Math.sin(a) * 314, 7, 0, 7); g.fill(); }
    draw(g); return c;
  };
  const arc = (g, text, r, from, step) => { [...text].forEach((ch, i) => { g.save(); g.rotate(from + i * step); g.fillText(ch, 0, -r); g.restore(); }); };
  const front = make((g) => {
    g.textAlign = "center"; g.font = "64px Marcellus, serif"; arc(g, "ESERGO", 236, -.75, .3);
    g.save(); g.beginPath(); g.rect(-260, -190, 520, 268); g.clip();
    for (let i = 0; i <= 16; i++) { const a = Math.PI + i / 16 * Math.PI, r = i % 2 ? 158 : 184; g.beginPath(); g.moveTo(Math.cos(a - .035) * 104, 78 + Math.sin(a - .035) * 104); g.lineTo(Math.cos(a) * r, 78 + Math.sin(a) * r); g.lineTo(Math.cos(a + .035) * 104, 78 + Math.sin(a + .035) * 104); g.fill(); }
    g.beginPath(); g.arc(0, 78, 86, 0, 7); g.fill(); g.restore();
    g.fillRect(-262, 88, 524, 9); g.font = "92px Marcellus, serif"; g.fillText(year, 0, 190);
  });
  const back = make((g) => {
    g.textAlign = "center"; g.lineWidth = 9; g.beginPath(); g.arc(0, 0, 268, 0, 7); g.stroke();
    g.font = "330px Marcellus, serif"; g.fillText("I", 0, 62); g.fillRect(-248, 88, 496, 9); g.font = "54px Marcellus, serif"; g.fillText("collezione", 0, 160);
  });
  return [front, back];
}
