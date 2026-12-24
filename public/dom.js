export const $ = (id) => document.getElementById(id);

/** h("button.row", { onclick }, child, ...) builds an element. Strings become text, never markup. */
export function h(tag, props, ...children) {
  const [name, ...classes] = tag.split(".");
  const el = document.createElement(name);
  el.className = classes.join(" ");
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null) continue;
    if (k in el && !k.includes("-")) el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

const PATHS = {
  queue: "M4 6h16M4 12h10M4 18h7M17 13v7l4-3.5z",
  user: "M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8M4 20c1-4 4-5.5 8-5.5s7 1.5 8 5.5",
  heart: "M12 20C5 15 3.500 11.500 3.500 8.500A4.500 4.500 0 0 1 12 6.500a4.500 4.500 0 0 1 8.500 2C20.500 11.500 19 15 12 20z",
  more: "M6 12h.01M12 12h.01M18 12h.01",
  plus: "M12 5v14M5 12h14",
  play: "M7 5v14l12-7z",
  github: "M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12",
  pause: "M8 5v14M16 5v14",
  shuffle: "M3 7h3c4 0 5 10 9 10h5M3 17h3c1.600 0 2.600-1.800 3.400-4.500M20 7h-5c-.8 0-1.600.4-2.400 1.500M18 4l3 3-3 3M18 14l3 3-3 3",
};

export function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", `icon ${name}`);
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", PATHS[name]);
  svg.append(path);
  return svg;
}

let hideToast = 0;
export function toast(message) {
  $("toast").textContent = message;
  $("toast").classList.add("show");
  clearTimeout(hideToast);
  hideToast = setTimeout(() => $("toast").classList.remove("show"), 3000);
}

// Songs from other services bring the address of their cover instead of an id.
const artUrl = (art, size) => (/^(https?|data|blob):/.test(art) ? art : `/art/${art}-${size}.jpg`);
export { artUrl };

/** Cover image, or a tile in the title's own colour when there is none. */
export function cover(art, text, size = 112, className = "thumb") {
  const el = h(`span.${className}`, { ariaHidden: "true" });
  if (art) {
    el.append(h("img", { loading: "lazy", alt: "", src: artUrl(art, size) }));
  } else {
    const hue = [...text].reduce((acc, c) => (acc * 31 + c.charCodeAt(0)) >>> 0, 7) % 360;
    el.style.background = `linear-gradient(135deg, hsl(${hue} 45% 45%), hsl(${(hue + 50) % 360} 45% 25%))`;
    el.textContent = text.trim().charAt(0).toUpperCase() || "♪";
  }
  return el;
}
