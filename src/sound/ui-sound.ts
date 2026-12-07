/**
 * ui-sound: a small, restrained sound layer.
 *
 * Ported from the owner's Trawl engine (themes/dither/client/ui-sound.ts). The same shape: one AudioContext, created
 * on the first trusted click; sprites fetched and decoded only after that click; one gain bus; cooldowns; a mute
 * preference in localStorage; behaviour from data attributes; never throws when Web Audio, fetch, matchMedia or
 * localStorage are missing. What changed for this site:
 *
 *   - two sprites: the first one ("eager") is fetched right after the first click, the others only when one of
 *     their sounds is first asked for (the request is remembered for 2.5 s and plays when the file has arrived);
 *   - play(name, { rate, gain, when }) for scene sounds and ticks; `when` is a time on the AudioContext clock,
 *     so notes can be scheduled sample-accurately; every family has a voice limit and a cooldown;
 *   - the voices are sources made per sound instead of two fixed ones;
 *   - no prefers-reduced-motion coupling: sound is not motion, the visitor has the switch;
 *   - the mute switch says "sound on" / "sound off".
 *
 * Sound names: a name with a numeric suffix is a variant of its family (tick_1, tick_2 ... are the family "tick");
 * voices and cooldowns belong to the family. Three families are the interface roles: "tick" (hover), "select" and
 * "toggle". A tick played by code (play('tick_2')) keeps only its family's cooldown; a hover tick also keeps the
 * per-element and per-region cooldowns. Every tick is detuned a little at random.
 *
 *   data-sound="hover"    a tactile element: one tick on a trusted mouse pointerenter (fine hover only)
 *   data-sound="select"   a control whose activation is a small click (links, buttons)
 *   data-sound="toggle"   a control that flips a state (a small switch)
 *                         (roles combine: data-sound="hover select")
 *   data-sound-group      optional, on a container: the hover region whose 110 ms cooldown its tiles share
 *   data-sound-toggle     the mute switch (aria-pressed, label "sound on" / "sound off", hidden when unavailable)
 */

export type Role = 'hover' | 'select' | 'toggle';
export type Slice = readonly number[]; // [offset_ms, duration_ms]
export type SpriteMap = Readonly<Record<string, Slice>>;

export interface SoundDef {
  /** key of the sprite that holds the slice */
  sprite: string;
  /** [offset_ms, duration_ms] in the decoded sprite */
  slice: Slice;
  /** linear gain, before the master level */
  gain: number;
  /** most voices at once (variants share their family's voices). Default 1. */
  voices?: number;
  /** minimum ms between two starts that are not scheduled with `when`. Default 0. */
  cooldownMs?: number;
}

export interface UiSoundOptions {
  /** sprite key -> URL (a file every browser decodes) */
  sprites: Readonly<Record<string, string>>;
  /** sound name -> where it is and how loud. Variants of a family are named tick_1, tick_2 ... */
  sounds: Readonly<Record<string, SoundDef>>;
  /** sprites fetched after the first click (the others when needed). Default: none. */
  eager?: readonly string[];
  /** the bus level. Default 1. */
  master?: number;
  /** localStorage key, per origin. Default "sound". */
  storageKey?: string;
  /** random tick detune, +- cents. Default 18; 0 turns it off. */
  detune?: number;
  /** toggle labels. Default ["sound on", "sound off"]. */
  labels?: readonly [string, string];
  /** the window to use (tests); default: the global one when there is one */
  window?: Window | undefined;
}

export interface PlayOptions {
  /** playbackRate: 2 is an octave up. Default 1. */
  rate?: number;
  /** extra linear gain on top of the sound's own. Default 1. */
  gain?: number;
  /** AudioContext time (seconds) to start at; past or missing means now. A scheduled hit skips the cooldown. */
  when?: number;
  /** the element a hover belongs to (cooldown per element) */
  el?: Element | null;
  /** internal: a tick from the pointer, which keeps the hover cooldowns */
  hover?: boolean;
}

export interface UiSound {
  /** wire the data attributes inside root (default: document). Returns an unbind function. */
  bind(root?: Document | Element): () => void;
  /** play a sound if sound is allowed, ready, out of cooldown and under its voice limit. Returns whether it started. */
  play(name: string, opts?: PlayOptions): boolean;
  /** AudioContext.currentTime, or null before the first click or without Web Audio */
  now(): number | null;
  /** fetch the sprite that holds a sound, if audio is unlocked and it is not there yet */
  prepare(name: string): void;
  setEnabled(on: boolean): void;
  /** the visitor's preference (true until they switch it off), not a promise that audio is running */
  isEnabled(): boolean;
  dispose(): void;
}

export const HOVER_ELEMENT_MS = 250;
export const HOVER_REGION_MS = 110;
export const ACTION_MS = 150;
export const PENDING_MS = 2500;
/** the family of sounds each interface role plays */
export const ROLE_FAMILY: Readonly<Record<Role, string>> = { hover: 'tick', select: 'select', toggle: 'toggle' };
const ROLES = Object.keys(ROLE_FAMILY) as Role[];
const noop = (): void => {};

/* ------------------------------------------------------------------ pure parts (unit-tested) */

/** a variant index in [0, n), uniformly among all but `last` (no immediate repeat when n > 1) */
export function pickVariant(n: number, last: number, rnd: () => number = Math.random): number {
  if (n <= 1) return 0;
  const skip = last >= 0 && last < n;
  const m = skip ? n - 1 : n;
  let i = Math.min(m - 1, Math.floor(rnd() * m));
  if (skip && i >= last) i++;
  return i;
}

/** cooldowns: hover per element and per region (a missing region is one page-wide region), actions global */
export function createCooldowns(elementMs = HOVER_ELEMENT_MS, regionMs = HOVER_REGION_MS, actionMs = ACTION_MS) {
  const el = new WeakMap<object, number>();
  const region = new WeakMap<object, number>();
  const page = {};
  let action = -Infinity;
  const ago = (t: number | undefined, now: number) => now - (t ?? -Infinity);
  return {
    canHover: (e: object | null | undefined, r: object | null | undefined, now: number): boolean =>
      (!e || ago(el.get(e), now) >= elementMs) && ago(region.get(r || page), now) >= regionMs,
    didHover(e: object | null | undefined, r: object | null | undefined, now: number): void {
      if (e) el.set(e, now);
      region.set(r || page, now);
    },
    canAct: (now: number): boolean => now - action >= actionMs,
    didAct(now: number): void {
      action = now;
    },
  };
}

/** the stored preference: on unless "off" was stored; storage that is missing or throws reads as on */
export function readPref(store: Pick<Storage, 'getItem'> | null | undefined, key: string): boolean {
  try {
    return store?.getItem(key) !== 'off';
  } catch {
    return true;
  }
}

export function writePref(store: Pick<Storage, 'setItem'> | null | undefined, key: string, on: boolean): void {
  try {
    store?.setItem(key, on ? 'on' : 'off');
  } catch {
    /* private mode, blocked storage: the choice lasts for this page only */
  }
}

/** the family of a sound name: tick_2 -> tick; piano -> piano */
export function familyOf(name: string): string {
  return name.replace(/_\d+$/, '');
}

/** the interface role of a sound name: tick_1 -> hover, select -> select; other names (piano, bell) have none */
export function roleOf(name: string): Role | undefined {
  const family = familyOf(name);
  return ROLES.find((r) => ROLE_FAMILY[r] === family);
}

/** group sound names into role variants: tick_1, tick_2 ... -> hover: ['tick_1', 'tick_2', ...] */
export function variantsByRole(names: readonly string[]): Partial<Record<Role, string[]>> {
  const out: Partial<Record<Role, string[]>> = {};
  for (const name of [...names].sort()) {
    const role = roleOf(name);
    if (role) (out[role] ??= []).push(name);
  }
  return out;
}

/** a cooldown table for named sounds that are not roles: may this one start now? */
export function createGate() {
  const last = new Map<string, number>();
  return {
    can: (name: string, now: number, ms: number): boolean => ms <= 0 || now - (last.get(name) ?? -Infinity) >= ms,
    did: (name: string, now: number): void => void last.set(name, now),
  };
}

/* ------------------------------------------------------------------ the engine */

type AnyWindow = Window & typeof globalThis & { webkitAudioContext?: typeof AudioContext };
type Pending = { name: string; opts: PlayOptions; at: number };

export function createUiSound(o: UiSoundOptions): UiSound {
  const w = ('window' in o ? o.window : typeof window !== 'undefined' ? window : undefined) as AnyWindow | undefined;
  const doc = w?.document;
  const now = (): number => (w?.performance ? w.performance.now() : Date.now());
  const mq = (q: string): MediaQueryList | undefined => {
    try {
      return w?.matchMedia?.(q);
    } catch {
      return undefined;
    }
  };
  let store: Storage | null = null;
  try {
    store = w?.localStorage ?? null;
  } catch {
    /* access itself can throw */
  }
  const key = o.storageKey || 'sound';
  const [onLabel, offLabel] = o.labels || ['sound on', 'sound off'];
  const detune = o.detune ?? 18;
  const master = o.master ?? 1;
  const variants = variantsByRole(Object.keys(o.sounds));
  const fine = mq('(hover: hover) and (pointer: fine)');
  const AC = w && (w.AudioContext || w.webkitAudioContext);
  const cd = createCooldowns();
  const gate = createGate();
  const last: Partial<Record<Role, number>> = {};
  const active = new Map<string, number>();
  const buffers = new Map<string, AudioBuffer>();
  const loading = new Map<string, number>(); // sprite -> time of the request; deleted when it ends
  const failed = new Map<string, number>();
  const roots = new Set<Document | Element>();
  const eager = o.eager ?? [];
  let enabled = readPref(store, key);
  let ctx: AudioContext | undefined;
  let bus: GainNode | undefined;
  let pending: Pending | undefined;
  let lastTouch = -Infinity;

  const available = (): boolean => !!AC;
  const allowed = (): boolean => enabled && available();
  const audible = (): boolean => allowed() && !doc?.hidden;

  function fade(): void {
    if (!ctx || !bus) return;
    try {
      const t = ctx.currentTime;
      bus.gain.cancelScheduledValues(t);
      bus.gain.setTargetAtTime(audible() ? master : 0, t, 0.005);
    } catch {
      /* closed context */
    }
  }

  /** fetch and decode one sprite, once; a failure may be retried after 10 s */
  function load(id: string): void {
    const c = ctx;
    const url = o.sprites[id];
    if (!c || !url || c.state !== 'running' || buffers.has(id) || loading.has(id)) return;
    if (now() - (failed.get(id) ?? -Infinity) < 10_000) return;
    loading.set(id, now());
    let request: Promise<Response>;
    try {
      request = fetch(url);
    } catch {
      loading.delete(id);
      failed.set(id, now());
      return;
    }
    request
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.arrayBuffer();
      })
      .then(
        (bytes) =>
          new Promise<AudioBuffer>((res, rej) => {
            const p = c.decodeAudioData(bytes, res, rej) as Promise<AudioBuffer> | undefined;
            p?.catch?.(noop);
          }),
      )
      .then(
        (b) => {
          buffers.set(id, b);
          loading.delete(id);
          const p = pending;
          if (p && o.sounds[p.name]?.sprite === id) {
            pending = undefined;
            if (now() - p.at < PENDING_MS) start(p.name, { ...p.opts, when: undefined });
          }
        },
        () => {
          loading.delete(id);
          failed.set(id, now());
        },
      );
  }

  /** a trusted click: create the context, resume it, then fetch the eager sprites once */
  function unlock(e: Event): void {
    if (!e.isTrusted || !allowed()) return;
    if (ctx?.state === 'running' && eager.every((id) => buffers.has(id))) return;
    const ua = (typeof navigator !== 'undefined' ? navigator : undefined) as
      | (Navigator & { userActivation?: { isActive: boolean } })
      | undefined;
    if (ua?.userActivation && !ua.userActivation.isActive) return; // not an activating gesture: wait for the next one
    try {
      if (!ctx && AC) {
        const c = new AC({ latencyHint: 'interactive' });
        const b = c.createGain();
        b.gain.value = audible() ? master : 0;
        b.connect(c.destination);
        ctx = c;
        bus = b;
      }
      if (!ctx) return;
      const c = ctx;
      const go = (): void => {
        eager.forEach(load);
        if (pending) load(o.sounds[pending.name]?.sprite ?? '');
      };
      if (c.state === 'running') go();
      else c.resume().then(go, noop);
    } catch {
      /* the page goes on silently */
    }
  }

  function start(name: string, opts: PlayOptions = {}): boolean {
    try {
      const def = o.sounds[name];
      const c = ctx;
      if (!def || !audible() || !c || !bus) return false;
      const buf = buffers.get(def.sprite);
      if (!buf || c.state !== 'running') {
        // a scene sprite that is not there yet: ask for it, and play once if it arrives soon. Interface cues and
        // scheduled notes never wait: a late click or a late note is worse than none.
        if (opts.when === undefined && !roleOf(name) && eager.indexOf(def.sprite) < 0) {
          pending = { name, opts, at: now() };
          load(def.sprite);
        }
        return false;
      }
      const t = now();
      const role = roleOf(name);
      const group = familyOf(name); // variants share their family's voices and cooldown
      const scheduled = opts.when !== undefined;
      const hover = role === 'hover' && opts.hover === true;
      const tick = role === 'hover';
      const region = hover && opts.el ? opts.el.closest('[data-sound-group]') : null;
      if (hover) {
        if (!cd.canHover(opts.el, region, t)) return false;
      } else if (role && !tick) {
        if (!cd.canAct(t)) return false;
      } else if (!scheduled && !gate.can(group, t, def.cooldownMs ?? 0)) return false;
      const limit = (o.sounds[group] ?? def).voices ?? 1;
      if ((active.get(group) ?? 0) >= limit) return false;

      const [off = 0, dur = 0] = def.slice;
      const s = c.createBufferSource();
      const g = c.createGain();
      s.buffer = buf;
      const rate = (opts.rate && opts.rate > 0 ? opts.rate : 1) * (tick && detune ? Math.pow(2, ((Math.random() * 2 - 1) * detune) / 1200) : 1);
      s.playbackRate.value = rate;
      g.gain.value = def.gain * (opts.gain === undefined || !(opts.gain >= 0) ? 1 : opts.gain);
      s.connect(g);
      g.connect(bus);
      active.set(group, (active.get(group) ?? 0) + 1);
      s.onended = () => {
        active.set(group, Math.max(0, (active.get(group) ?? 1) - 1));
        try {
          s.disconnect();
          g.disconnect();
        } catch {
          /* already */
        }
      };
      s.start(scheduled ? Math.max(opts.when ?? 0, c.currentTime) : 0, off / 1000, dur / 1000);
      if (hover) cd.didHover(opts.el, region, t);
      else if (role && !tick) cd.didAct(t);
      else if (!scheduled) gate.did(group, t);
      return true;
    } catch {
      return false;
    }
  }

  /** a role is a name or one of its variants; hover and the others pick a variant, no immediate repeat */
  function startRole(role: Role, el?: Element | null): boolean {
    const names = variants[role];
    if (!names || !names.length) return false;
    const i = pickVariant(names.length, last[role] ?? -1);
    const name = names[i];
    if (!name) return false;
    const ok = start(name, { el, hover: role === 'hover' });
    if (ok) last[role] = i;
    return ok;
  }

  function reflect(): void {
    roots.forEach((root) => {
      root.querySelectorAll('[data-sound-toggle]').forEach((el) => {
        const on = allowed();
        const text = on ? onLabel : offLabel;
        (el as HTMLElement).hidden = !available();
        el.setAttribute('aria-pressed', String(on));
        el.setAttribute('data-sound-state', on ? 'on' : 'off');
        const label = el.querySelector('[data-sound-label]');
        if (label) label.textContent = text;
        else if (!el.children.length) el.textContent = text;
        else el.setAttribute('aria-label', text);
      });
    });
  }

  function setEnabled(on: boolean): void {
    enabled = on;
    writePref(store, key, on);
    if (!on) pending = undefined;
    fade();
    reflect();
  }

  /* listeners */

  function onEnter(e: Event): void {
    const p = e as PointerEvent;
    const el = p.target as Element | null;
    if (!el || !el.matches || !el.matches('[data-sound~="hover"]')) return;
    if (!p.isTrusted || p.pointerType !== 'mouse' || p.buttons || !fine?.matches) return;
    if (now() - lastTouch < 1000) return; // compatibility events after a touch
    startRole('hover', el);
  }

  function onClick(e: Event): void {
    if (!e.isTrusted) return;
    const t = e.target as Element | null;
    const el = t && t.closest ? t.closest('[data-sound~="select"],[data-sound~="toggle"],[data-sound-toggle]') : null;
    if (!el) return;
    if (el.hasAttribute('data-sound-toggle')) {
      setEnabled(!enabled);
      if (enabled) {
        unlock(e);
        startRole('toggle', el);
      }
      return;
    }
    if (/^(INPUT|SELECT)$/.test(el.tagName)) return; // form controls speak on change
    if (el.matches(':disabled,[aria-disabled="true"]')) return;
    startRole(el.matches('[data-sound~="toggle"]') ? 'toggle' : 'select', el);
  }

  function onChange(e: Event): void {
    const el = e.target as Element | null;
    if (!e.isTrusted || !el || !el.matches) return;
    if (el.matches('[data-sound~="toggle"]')) startRole('toggle', el);
    else if (el.matches('[data-sound~="select"]')) startRole('select', el);
  }

  function onTouch(e: Event): void {
    const p = e as PointerEvent;
    if (e.type === 'touchstart' || (p.pointerType && p.pointerType !== 'mouse')) lastTouch = now();
  }

  // A click and nothing else: a key press or a pointer going down (a scroll, a text selection, a Tab) must not
  // create the audio context or fetch a sprite. A control activated from the keyboard arrives as a click too.
  // The listener stays: a later click also resumes a context the system has suspended.
  function gestures(on: boolean): void {
    if (!doc) return;
    if (on) doc.addEventListener('click', unlock, true);
    else doc.removeEventListener('click', unlock, true);
  }

  const onVisible = (): void => fade();

  if (doc) {
    gestures(true);
    doc.addEventListener('visibilitychange', onVisible);
    doc.addEventListener('pointerdown', onTouch, true);
    doc.addEventListener('touchstart', onTouch, { capture: true, passive: true });
  }

  return {
    bind(root?: Document | Element): () => void {
      const r = root || doc;
      if (!r) return noop;
      roots.add(r);
      r.addEventListener('pointerenter', onEnter, true);
      r.addEventListener('click', onClick, true);
      r.addEventListener('change', onChange, true);
      reflect();
      return () => {
        roots.delete(r);
        r.removeEventListener('pointerenter', onEnter, true);
        r.removeEventListener('click', onClick, true);
        r.removeEventListener('change', onChange, true);
      };
    },
    play: (name, opts) => start(name, opts),
    prepare(name: string): void {
      const sprite = o.sounds[name]?.sprite;
      if (sprite && ctx?.state === 'running' && allowed()) load(sprite);
    },
    now: () => {
      try {
        return ctx ? ctx.currentTime : null;
      } catch {
        return null;
      }
    },
    setEnabled,
    isEnabled: () => enabled,
    dispose(): void {
      if (doc) {
        gestures(false);
        doc.removeEventListener('visibilitychange', onVisible);
        doc.removeEventListener('pointerdown', onTouch, true);
        doc.removeEventListener('touchstart', onTouch, true);
      }
      roots.forEach((r) => {
        r.removeEventListener('pointerenter', onEnter, true);
        r.removeEventListener('click', onClick, true);
        r.removeEventListener('change', onChange, true);
      });
      roots.clear();
      pending = undefined;
      ctx?.close().catch(noop);
      ctx = undefined;
      bus = undefined;
      buffers.clear();
      loading.clear();
      active.clear();
    },
  };
}
