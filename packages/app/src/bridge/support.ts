import { $ } from '../game';

export const tcs = () => new $.TaskCompletionSource();
export const log = (...a: any[]) => console.debug('[bridge]', ...a);
export const safeGet = <T,>(f: () => T, d: T) => { try { return f(); } catch { return d; } };
export const TR = { Linear: 0, Sine: 1, Quint: 2, Quad: 4, Expo: 5, Cubic: 7, Back: 10 }, EZ = { In: 0, Out: 1, InOut: 2 };
/** Run a tween on a view's fx object, repainting it each frame (the view's component sets `paint`). */
export function play(view: { paint?: () => void }, t: any) { $.onFrame(() => { view.paint?.(); return t.IsValid(); }); t.whenFinished(() => view.paint?.()); return t; }
export const NDebugAudio = () => $.ext('MegaCrit.Sts2.Core.Audio.Debug.NDebugAudioManager').Instance;

/** Rule delegates that a room or overlay owns until its scene exits. */
export class SceneSubscriptions {
  private releases: (() => void)[] = [];
  on(model: any, event: string, handler: (...args: any[]) => any) {
    model[event] = $.dcombine(model[event], handler);
    this.releases.push(() => { model[event] = $.dremove(model[event], handler); });
  }
  clear() {
    for (const release of this.releases.splice(0)) release();
  }
}

/** A dismissed scene can cancel a generated Task awaited by a browser event handler. */
export const canceled = (error: unknown) => error instanceof $.ext('System.OperationCanceledException');
