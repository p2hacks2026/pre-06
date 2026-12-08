import { listen } from "@tauri-apps/api/event";

const REVEAL_MS = 460;
const READ_MS = 8000;
const EDGE = 8;

export class CueView {
  private topic: string | null = null;
  private startedAt: number | undefined;
  private reveal: Animation | undefined;

  constructor(readonly mark: HTMLButtonElement, private readonly card: HTMLElement) {
    mark.addEventListener("click", () => {
      if (!this.topic) return;
      this.hideCard();
      this.card.textContent = this.topic;
      this.setTopic(null);
      this.card.hidden = false;
      this.startedAt = performance.now();
      if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        this.reveal = this.card.animate(
          [
            { opacity: 0, translate: "-24px 32px", scale: 0.35, rotate: "-16deg" },
            { opacity: 1, translate: "-8px 8px", scale: 0.8, rotate: "5deg", offset: 0.55 },
            { opacity: 1, translate: "0 0", scale: 1, rotate: "0deg" },
          ],
          { duration: REVEAL_MS, easing: "ease-out" },
        );
      }
    });
  }

  async connect() {
    await listen<string | null>("cue-topic", ({ payload }) => this.setTopic(payload));
    await listen<string>("cue-status", ({ payload }) => {
      if (payload !== "on") this.stop();
    });
  }

  stop() {
    this.setTopic(null);
    this.hideCard();
  }

  pose(now: number) {
    if (this.startedAt === undefined) return 0;
    const elapsed = now - this.startedAt;
    if (elapsed >= READ_MS) this.hideCard();
    return elapsed >= REVEAL_MS || !this.reveal ? 0 : Math.max(0, Math.sin((elapsed / REVEAL_MS) * Math.PI));
  }

  place(x: number, headY: number, handY: number) {
    if (!this.mark.hidden) this.pin(this.mark, x, headY - this.mark.offsetHeight - 10);
    if (!this.card.hidden) this.pin(this.card, x, handY - this.card.offsetHeight / 2);
  }

  private setTopic(topic: string | null) {
    this.topic = topic;
    this.mark.hidden = !topic;
  }

  private hideCard() {
    this.reveal?.cancel();
    this.reveal = undefined;
    this.startedAt = undefined;
    this.card.hidden = true;
    this.card.textContent = "";
  }

  private pin(node: HTMLElement, center: number, top: number) {
    const x = Math.max(EDGE, Math.min(center - node.offsetWidth / 2, window.innerWidth - node.offsetWidth - EDGE));
    const y = Math.max(EDGE, Math.min(top, window.innerHeight - node.offsetHeight - EDGE));
    node.style.transform = `translate(${x}px, ${y}px)`;
  }
}
