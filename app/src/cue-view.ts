import { listen } from "@tauri-apps/api/event";
import { Bubble } from "./bubble";
import type { CuePose } from "./cue-board";

const REVEAL_MS = 620;
const FLIP_MS = 280;
const READ_MS = 12000;

export class CueView {
  private topics: string[] = [];
  private next = 0;
  private ready = false;
  private held: { topic: string; raised: boolean; startedAt: number; expiresAt: number } | undefined;
  private flip: { startedAt: number; applied: boolean } | undefined;
  private queuedFlips = 0;
  private readonly bubble: Bubble;
  private readonly reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  constructor(readonly mark: HTMLButtonElement, readonly card: HTMLButtonElement) {
    this.bubble = new Bubble(mark);
    mark.addEventListener("click", () => {
      if (this.ready && this.topics.length) this.open(Math.random() < 0.1);
    });
    card.addEventListener("click", () => {
      if (!this.held || this.topics.length < 2) return;
      const now = performance.now();
      this.held.expiresAt = now + READ_MS;
      if (this.reducedMotion.matches) this.advance();
      else if (this.flip) this.queuedFlips++;
      else this.flip = { startedAt: now, applied: false };
    });
  }

  async connect() {
    await listen<string[] | null>("cue-topics", ({ payload }) => {
      if (payload?.length && !this.topics.length) this.topics = payload;
      this.ready = Boolean(payload?.length);
      this.updateMark();
    });
    await listen("cue-status", () => this.stop());
  }

  stop() {
    this.ready = false;
    this.topics = [];
    this.next = 0;
    this.close();
  }

  preview(topics: string[], raised: boolean) {
    this.stop();
    this.topics = topics;
    this.open(raised);
  }

  pose(now: number): CuePose | null {
    const held = this.held;
    if (!held) return null;
    if (now >= held.expiresAt) {
      this.close();
      return null;
    }

    const raw = Math.max(0, Math.min(1, (now - held.startedAt) / REVEAL_MS));
    const progress = this.reducedMotion.matches ? 1 : 1 - (1 - raw) ** 3;
    let flipProgress = 0;
    if (this.flip) {
      flipProgress = Math.max(0, Math.min(1, (now - this.flip.startedAt) / FLIP_MS));
      if (flipProgress >= 0.5 && !this.flip.applied) {
        this.advance();
        this.flip.applied = true;
      }
      if (flipProgress === 1) {
        this.flip = this.queuedFlips > 0 ? { startedAt: now, applied: false } : undefined;
        this.queuedFlips = Math.max(0, this.queuedFlips - 1);
      }
    }
    return { progress, raised: held.raised, topic: held.topic, flip: flipProgress };
  }

  place(x: number, headY: number, bounds: { left: number; top: number; width: number; height: number } | null) {
    this.bubble.place(x, headY - 12);
    this.card.hidden = !bounds || !this.held;
    if (!bounds || this.card.hidden) return;
    this.card.style.transform = `translate(${bounds.left}px, ${bounds.top}px)`;
    this.card.style.width = `${bounds.width}px`;
    this.card.style.height = `${bounds.height}px`;
  }

  private open(raised: boolean) {
    const now = performance.now();
    this.held = { topic: "", raised, startedAt: now, expiresAt: now + READ_MS };
    this.ready = false;
    this.advance();
    this.updateMark();
  }

  private advance() {
    if (!this.held) return;
    this.held.topic = this.topics[this.next];
    this.next = (this.next + 1) % this.topics.length;
    this.card.setAttribute("aria-label", `${this.held.topic}　クリックで次のお題`);
  }

  private close() {
    this.held = undefined;
    this.flip = undefined;
    this.queuedFlips = 0;
    this.card.hidden = true;
    this.updateMark();
  }

  private updateMark() {
    this.mark.hidden = !this.ready || Boolean(this.held);
  }
}
