// Animated Vanta waves behind the whole app: slow, shaded periwinkle waves (the page colour, lit).
// Off with prefers-reduced-motion and wherever WebGL fails: #backdrop keeps its flat CSS colour.
// three.js and Vanta are served locally from node_modules (/vendor), so this works offline.

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`couldn't load ${src}`));
    document.head.append(s);
  });
}

export async function startWaves(el) {
  if (!el || matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
  try {
    if (!window.THREE) await loadScript("/vendor/three.min.js");
    if (!window.VANTA?.WAVES) await loadScript("/vendor/vanta.waves.min.js");
    const effect = window.VANTA.WAVES({
      el,
      THREE: window.THREE,
      mouseControls: false,
      touchControls: false,
      gyroControls: false,
      minHeight: 100,
      minWidth: 100,
      color: 0x9fb1ee,
      shininess: 60,
      waveHeight: 13,
      waveSpeed: 0.45,
      zoom: 0.85,
    });
    if (!effect?.renderer) { effect?.destroy?.(); return null; }
    el.classList.add("vanta-live");
    return effect;
  } catch (err) {
    console.info("Waves background off:", err.message);
    return null;
  }
}
