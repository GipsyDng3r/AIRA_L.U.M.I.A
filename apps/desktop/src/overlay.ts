import type { Bridge } from "./shared/types";

const { oria } = window as unknown as { oria: Bridge };
const shown = document.getElementById(location.hash.slice(1))!;
shown.hidden = false;
if (shown.id === "bandeau") shown.querySelector("button")!.addEventListener("click", () => void oria.call("stop"));
else
  // Quelques éclats au hasard, le long des quatre bords.
  for (let i = 0; i < 36; i++) {
    const spark = document.createElement("b");
    const [along, off] = [`${Math.random() * 100}%`, `${4 + Math.random() * 14}px`];
    spark.style.setProperty(["top", "bottom", "left", "right"][i % 4]!, off);
    spark.style.setProperty(i % 4 < 2 ? "left" : "top", along);
    spark.style.animationDelay = `${-Math.random() * 2.4}s`;
    shown.append(spark);
  }
