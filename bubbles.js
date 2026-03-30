// bubbles.js — animations bulles flottantes YouTube
(() => {
  // Injecter les keyframes via stylesheet externe (interdit en inline par CSP)
  const style = document.createElement("style");
  style.textContent = [
    "@keyframes floatUp{0%{transform:translateY(0) rotate(-5deg) scale(.8);opacity:0}12%{opacity:.7}85%{opacity:.4}100%{transform:translateY(-480px) rotate(15deg) scale(1.05);opacity:0}}",
    "@keyframes floatUpWiggle{0%{transform:translateY(0) rotate(5deg) scale(.8);opacity:0}10%{opacity:.7}30%{transform:translateY(-120px) rotate(-10deg) scale(.95)}60%{transform:translateY(-260px) rotate(12deg)}85%{opacity:.4}100%{transform:translateY(-480px) rotate(-6deg) scale(1.05);opacity:0}}",
    "@keyframes floatUpSway{0%{transform:translateY(0) scale(.75);opacity:0}10%{opacity:.6}50%{transform:translateY(-210px) rotate(-12deg) scale(.9)}85%{opacity:.35}100%{transform:translateY(-480px) rotate(8deg) scale(1);opacity:0}}",
  ].join("");
  document.head.appendChild(style);

  const EMOJIS = ["▶", "💬", "❤️", "👍", "🔔"];
  const ANIMS = ["floatUp", "floatUpWiggle", "floatUpSway"];

  function rand(a, b) {
    return Math.random() * (b - a) + a;
  }
  function pick(a) {
    return a[Math.floor(Math.random() * a.length)];
  }

  function spawn() {
    const p = document.getElementById("panel-logs");
    if (!p?.classList.contains("active")) return;
    const sz = Math.round(rand(12, 28));
    const x = rand(3, 88);
    const dur = rand(9, 20);
    const delay = rand(0, 1);
    const el = document.createElement("div");
    el.textContent = pick(EMOJIS);
    el.style.cssText = [
      "position:absolute",
      `left:${x}%`,
      "bottom:-50px",
      `font-size:${sz}px`,
      "pointer-events:none",
      "z-index:1",
      "opacity:0",
      `animation-name:${pick(ANIMS)}`,
      `animation-duration:${dur.toFixed(1)}s`,
      `animation-delay:${delay.toFixed(1)}s`,
      "animation-timing-function:ease-in-out",
      "animation-fill-mode:both",
    ].join(";");
    p.appendChild(el);
    setTimeout(
      () => {
        el.remove();
      },
      (dur + delay + 0.5) * 1000,
    );
  }

  function loop() {
    spawn();
    setTimeout(loop, rand(1600, 3400));
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      setTimeout(loop, 400);
    });
  } else {
    setTimeout(loop, 400);
  }
})();
