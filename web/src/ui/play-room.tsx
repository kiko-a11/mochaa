"use client";

import { animate, AnimatePresence, motion, useMotionValue, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";

const actions = ["left", "right", "idle", "roll", "stretch", "jump"] as const;
const phrases = ["もちもち！", "わあい！", "えへへ！", "もちゃっ！"];
const poses = {
  idle: { y: 0, scaleX: 1, scaleY: 1, rotate: 0 },
  left: { y: 0, scaleX: 1, scaleY: 1, rotate: -9 },
  right: { y: 0, scaleX: 1, scaleY: 1, rotate: 9 },
  roll: { y: 0, scaleX: 1, scaleY: 1, rotate: [0, 170, 360] },
  stretch: { y: 0, scaleX: [1, 1.15, 1], scaleY: [1, .8, 1], rotate: 0 },
  jump: { y: [0, -16, 0], scaleX: 1, scaleY: 1, rotate: 0 },
  happy: { y: [0, -14, 0], scaleX: [1, .9, 1], scaleY: [1, 1.1, 1], rotate: [0, -10, 0] },
};

type Action = (typeof actions)[number];
type Expression = Action | "still" | "happy" | "surprised";

export function CreatureFace({ expression = "still" }: { expression?: Expression }) {
  return (
    <span className={`creature-face creature-face--${expression}`} aria-hidden="true">
      {expression === "surprised" && <span className="creature-mouth" />}
    </span>
  );
}

const sidewaysRoll = {
  x: ["0vw", "-2vw", "4vw", "19vw", "38vw", "68vw"],
  y: [0, -13, 0, -9, -3, 5],
  rotate: [0, -15, 35, 170, 370, 660],
  scaleX: [1, .92, 1.13, 1, 1, 1],
  scaleY: [1, 1.12, .88, 1, 1, 1],
  opacity: [1, 1, 1, 1, 1, 0],
};

function walkingBounds(element: HTMLElement, room: Element, offset: number) {
  const creature = element.getBoundingClientRect();
  const boundary = room.getBoundingClientRect();
  const inset = 10;
  return {
    min: offset + boundary.left + inset - creature.left,
    max: offset + boundary.right - inset - creature.right,
  };
}

function Creature({ id, autonomous, paused, cancelTouch, rosterSize, size }: {
  id: number;
  autonomous: boolean;
  paused: boolean;
  cancelTouch: number;
  rosterSize: number;
  size?: number;
}) {
  const reducedMotion = useReducedMotion();
  const [move, setMove] = useState<{ action: Action; target?: number; sequence: number }>({ action: "idle", sequence: 0 });
  const place = useRef<HTMLDivElement>(null);
  const [touch, setTouch] = useState<{ tick: number; phrase: string; generation: number }>();
  const currentTouch = !paused && touch?.generation === cancelTouch ? touch : undefined;
  const touchTick = useRef(0);
  const x = useMotionValue(0);

  useEffect(() => {
    const element = place.current;
    const room = element?.closest(".play-room");
    if (!element || !room) return;

    function fit() {
      if (!element || !room) return;
      const { min, max } = walkingBounds(element, room, x.get());
      x.stop();
      x.set(Math.max(min, Math.min(max, x.get())));
      setMove(previous => ({ action: "idle", sequence: previous.sequence }));
    }
    const observer = new ResizeObserver(fit);
    observer.observe(room);
    observer.observe(element);
    return () => observer.disconnect();
  }, [rosterSize, x]);

  const walkingAllowed = autonomous && !paused && !currentTouch && !reducedMotion && size === undefined;
  useEffect(() => {
    if (!walkingAllowed || move.target === undefined) return;
    const movement = animate(x, move.target, { duration: 1.36, ease: "linear" });
    return () => movement.stop();
  }, [move, walkingAllowed, x]);

  useEffect(() => {
    if (!walkingAllowed) return;
    const timer = window.setInterval(() => {
      const element = place.current;
      const room = element?.closest(".play-room");
      let action = actions[Math.floor(Math.random() * actions.length)];
      let target: number | undefined;
      if (element && room && (action === "left" || action === "right")) {
        const current = x.get();
        const { min, max } = walkingBounds(element, room, current);
        const distance = Math.max(40, Math.min(100, room.clientWidth * .2));
        const direction = action === "left" ? -1 : 1;
        if ((direction < 0 ? current - min : max - current) < 14) {
          action = direction < 0 ? "right" : "left";
        }
        target = Math.max(min, Math.min(max, current + (action === "left" ? -distance : distance)));
        if (Math.abs(target - current) < 1) {
          action = "idle";
          target = undefined;
        }
      }
      setMove(previous => ({ action, target, sequence: previous.sequence + 1 }));
    }, 1650 + (id % 5) * 219);
    return () => window.clearInterval(timer);
  }, [walkingAllowed, id, x]);

  useEffect(() => {
    if (!currentTouch) return;
    const timer = window.setTimeout(() => {
      setTouch((latest) => latest?.tick === currentTouch.tick ? undefined : latest);
    }, 850);
    return () => window.clearTimeout(timer);
  }, [currentTouch]);

  const pose = reducedMotion || paused ? poses.idle : currentTouch ? poses.happy
    : size !== undefined ? { ...poses.idle, scaleX: [1, size, size, 1], scaleY: [1, size, size, 1] }
    : autonomous ? poses[move.action] : poses.idle;

  return (
    <motion.div className="creature-place" ref={place} style={{ x }}>
      {currentTouch && <span className="creature-speech" role="status">{currentTouch.phrase}</span>}
      <motion.button
        type="button"
        aria-label={`もちゃー ${id} をなでる`}
        onClick={() => setTouch({
          tick: ++touchTick.current,
          phrase: phrases[Math.floor(Math.random() * phrases.length)],
          generation: cancelTouch,
        })}
        disabled={paused}
        className="creature-button"
        style={{ transformOrigin: "center bottom" }}
        animate={pose}
        transition={size !== undefined && !currentTouch && !paused && !reducedMotion
          ? { duration: 1.8, times: [0, .25, .65, 1] }
          : { duration: reducedMotion || paused ? 0 : autonomous && !currentTouch ? .65 : .24 }}
      >
        <CreatureFace key={move.sequence} expression={currentTouch ? "happy" : walkingAllowed ? move.action : "still"} />
      </motion.button>
    </motion.div>
  );
}

type Stack = { base: number; top: number; x: number; rise: number; scale: number };

export function PlayRoom({ autonomous, landscape, compact, cancelTouch }: {
  autonomous: boolean;
  landscape: boolean;
  compact: boolean;
  cancelTouch: number;
}) {
  const [ids, setIds] = useState([1]);
  const nextId = useRef(2);
  const floor = useRef<HTMLDivElement>(null);
  const [stack, setStack] = useState<Stack>();
  const reducedMotion = useReducedMotion();
  const canChange = autonomous && !landscape;
  const canResize = canChange && !compact && !reducedMotion;
  const canStack = canResize && ids.length > 1;
  const [resize, setResize] = useState<{ id: number; scale: number }>();
  const activeResize = canResize ? resize : undefined;
  const activeStack = canStack ? stack : undefined;

  useEffect(() => {
    if (!canStack) return;
    let landing: number | undefined;
    function tryStack() {
      const row = floor.current;
      const room = row?.closest(".play-room");
      const base = row?.querySelector(".creature-slot:nth-child(1) .creature-place");
      const top = row?.querySelector(".creature-slot:nth-child(2) .creature-place");
      if (!room || !base || !top || row?.querySelector("[data-resizing]")) return;

      const a = base.getBoundingClientRect();
      const b = top.getBoundingClientRect();
      const headroom = b.bottom - room.getBoundingClientRect().top - 12;
      const rise = Math.min(a.height * .72, headroom - b.height * .75);
      if (rise < a.height * .48) return;
      const scale = Math.min(1, (headroom - rise) / b.height);
      setStack({ base: ids[0], top: ids[1], x: a.left + (a.width - b.width) / 2 - b.left, rise, scale });
      landing = window.setTimeout(() => setStack(undefined), 2350);
    }
    const firstAttempt = window.setTimeout(tryStack, 3_000);
    const interval = window.setInterval(tryStack, 12_000);
    return () => {
      window.clearTimeout(firstAttempt);
      window.clearInterval(interval);
      window.clearTimeout(landing);
      setStack(undefined);
    };
  }, [canStack, ids]);

  useEffect(() => {
    if (!canResize) return;
    let reset: number | undefined;
    const timer = window.setInterval(() => {
      const row = floor.current;
      const room = row?.closest(".play-room");
      if (!room || !row || row.querySelector("[data-stacking]")) return;
      const slots = Array.from(row.querySelectorAll<HTMLElement>("[data-creature-id]"));
      const slot = slots[Math.floor(Math.random() * slots.length)];
      const place = slot?.querySelector(".creature-place");
      if (!place || !slot) return;

      const bounds = room.getBoundingClientRect();
      const rect = place.getBoundingClientRect();
      const space = Math.min(rect.left - bounds.left, bounds.right - rect.right) - 4;
      const maxScale = Math.min(1.4, 1 + 2 * space / rect.width, (rect.bottom - bounds.top - 4) / rect.height);
      const scale = Math.random() < .5 && maxScale >= 1.15 ? maxScale : .65;
      setResize({ id: Number(slot.dataset.creatureId), scale });
      reset = window.setTimeout(() => setResize(undefined), 1_850);
    }, 30_000);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(reset);
      setResize(undefined);
    };
  }, [canResize]);

  useEffect(() => {
    if (!canChange) return;
    const timer = window.setInterval(() => {
      const chance = Math.random();
      if (chance >= 2 / 3) return;
      const add = chance < 1 / 3;
      const newId = add ? nextId.current++ : undefined;
      setIds((current) => {
        if (newId !== undefined) return current.length < 5 ? [...current, newId] : current;
        return current.length > 1 ? current.slice(0, -1) : current;
      });
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [canChange]);

  return (
    <section className={`play-room${landscape ? " play-room--landscape" : compact ? " compact" : ""}`} aria-label="もちゃーのお部屋">
      {landscape ? (
        <div className="garden-notice">
          <p>たてにして あそぼう！</p>
          <motion.span
            className="garden-roll"
            aria-hidden="true"
            animate={reducedMotion ? undefined : sidewaysRoll}
            transition={{ duration: 1.45, times: [0, .2, .34, .58, .8, 1], ease: "linear" }}
          ><CreatureFace expression="surprised" /></motion.span>
        </div>
      ) : <>
        <span className="garden-window" aria-hidden="true"><span /></span>
        <span className="garden-cushion" aria-hidden="true" />
        <div className="creature-floor" ref={floor}>
          <AnimatePresence initial={false}>
            {ids.map((id) => (
              <motion.div
                className="creature-slot"
                key={id}
                data-creature-id={id}
                data-resizing={id === activeResize?.id ? activeResize.scale > 1 ? "grow" : "shrink" : undefined}
                initial={reducedMotion ? false : { opacity: 0 }}
                data-stacking={id === activeStack?.top ? "top" : id === activeStack?.base ? "base" : undefined}
                style={{ transformOrigin: "center bottom", zIndex: id === activeStack?.top ? 2 : id === activeStack?.base ? 1 : 0 }}
                animate={id === activeStack?.top ? {
                  opacity: 1,
                  x: [0, activeStack.x, activeStack.x, activeStack.x, 0],
                  y: [0, -activeStack.rise - 9, -activeStack.rise, -activeStack.rise, 0],
                  rotate: [0, -8, 5, -3, 0],
                  scale: [1, activeStack.scale, activeStack.scale, activeStack.scale, 1],
                } : { opacity: 1, x: 0, y: 0, rotate: 0, scale: 1 }}
                exit={{ opacity: 0 }}
                transition={id === activeStack?.top ? { duration: 2.2, times: [0, .24, .39, .72, 1] } : { duration: reducedMotion ? 0 : .25 }}
              >
                <Creature id={id} rosterSize={ids.length} size={id === activeResize?.id ? activeResize.scale : undefined} autonomous={autonomous && id !== activeStack?.base && id !== activeStack?.top} paused={landscape} cancelTouch={cancelTouch} />
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      </>}
    </section>
  );
}
