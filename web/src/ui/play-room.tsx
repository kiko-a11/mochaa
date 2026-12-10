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

export function CreatureFace() {
  return <span className="creature-face" aria-hidden="true"><span className="creature-mouth" /></span>;
}

function Creature({ id, autonomous, paused, cancelTouch }: {
  id: number;
  autonomous: boolean;
  paused: boolean;
  cancelTouch: number;
}) {
  const reducedMotion = useReducedMotion();
  const [action, setAction] = useState<(typeof actions)[number]>("idle");
  const [touch, setTouch] = useState<{ tick: number; phrase: string; generation: number }>();
  const currentTouch = !paused && touch?.generation === cancelTouch ? touch : undefined;
  const touchTick = useRef(0);
  const x = useMotionValue(0);

  useEffect(() => {
    if (!autonomous || paused || currentTouch || reducedMotion) return;
    const target = action === "left" ? -6 : action === "right" ? 6 : undefined;
    if (target === undefined) return;
    const movement = animate(x, target, { duration: .6 });
    return () => movement.stop();
  }, [action, autonomous, currentTouch, paused, reducedMotion, x]);

  useEffect(() => {
    if (!autonomous || paused || currentTouch || reducedMotion) return;
    const timer = window.setInterval(() => {
      setAction(actions[Math.floor(Math.random() * actions.length)]);
    }, 1650 + (id % 5) * 219);
    return () => window.clearInterval(timer);
  }, [autonomous, paused, currentTouch, id, reducedMotion]);

  useEffect(() => {
    if (!currentTouch) return;
    const timer = window.setTimeout(() => {
      setTouch((latest) => latest?.tick === currentTouch.tick ? undefined : latest);
    }, 850);
    return () => window.clearTimeout(timer);
  }, [currentTouch]);

  const pose = reducedMotion || paused ? poses.idle : currentTouch ? poses.happy
    : autonomous ? poses[action] : poses.idle;

  return (
    <div className="creature-place">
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
        style={{ x }}
        animate={pose}
        transition={{ duration: reducedMotion || paused ? 0 : autonomous && !currentTouch ? .65 : .24 }}
      >
        <CreatureFace />
      </motion.button>
    </div>
  );
}

export function PlayRoom({ autonomous, landscape, compact, cancelTouch }: {
  autonomous: boolean;
  landscape: boolean;
  compact: boolean;
  cancelTouch: number;
}) {
  const [ids, setIds] = useState([1]);
  const nextId = useRef(2);
  const reducedMotion = useReducedMotion();
  const canChange = autonomous && !landscape;

  useEffect(() => {
    if (!canChange) return;
    const timer = window.setInterval(() => {
      const add = Math.random() < .65;
      const newId = nextId.current++;
      setIds((current) => {
        if (current.length === 1 || (add && current.length < 5)) return [...current, newId];
        return current.slice(0, -1);
      });
    }, 4900);
    return () => window.clearInterval(timer);
  }, [canChange]);

  return (
    <section className={`play-room${compact ? " compact" : ""}`} aria-label="もちゃーのお部屋">
      {landscape ? (
        <div className="garden-notice">
          <p>たてにして あそぼう！</p>
          <motion.span
            className="garden-roll"
            animate={reducedMotion ? undefined : { rotate: [0, 360], x: [-20, 50] }}
            transition={{ duration: 2.2, repeat: Infinity }}
          ><CreatureFace /></motion.span>
        </div>
      ) : <>
        <span className="garden-window" aria-hidden="true"><span /></span>
        <span className="garden-cushion" aria-hidden="true" />
        <div className="creature-floor">
          <AnimatePresence initial={false}>
            {ids.map((id) => (
              <motion.div
                className="creature-slot"
                key={id}
                initial={reducedMotion ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: reducedMotion ? 0 : .25 }}
              >
                <Creature id={id} autonomous={autonomous} paused={landscape} cancelTouch={cancelTouch} />
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      </>}
    </section>
  );
}
