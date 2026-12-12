"use client";

import { animate, AnimatePresence, motion, useMotionValue, useReducedMotion } from "motion/react";
import { type PointerEvent, useEffect, useRef, useState } from "react";

const actions = ["left", "right", "idle", "roll", "stretch", "jump", "nap"] as const;
const phrases = ["もちもち！", "わあい！", "えへへ！", "もちゃっ！"];
const poses = {
  idle: { y: 0, scaleX: 1, scaleY: 1, rotate: 0 },
  left: { y: 0, scaleX: 1, scaleY: 1, rotate: -9 },
  right: { y: 0, scaleX: 1, scaleY: 1, rotate: 9 },
  roll: { y: 0, scaleX: 1, scaleY: 1, rotate: [0, 170, 360] },
  stretch: { y: 0, scaleX: [1, 1.15, 1], scaleY: [1, .8, 1], rotate: 0 },
  jump: { y: [0, -16, 0], scaleX: 1, scaleY: 1, rotate: 0 },
  nap: { y: 0, scaleX: 1.09, scaleY: .78, rotate: 0 },
  pet: { y: 0, scaleX: [1, 1.08, 1], scaleY: [1, .94, 1], rotate: [0, -8, 8, -5, 0] },
  tickle: { y: [0, -8, 0], scaleX: 1, scaleY: 1, rotate: [0, -42, 35, -20, 0] },
  happy: { y: [0, -14, 0], scaleX: [1, .9, 1], scaleY: [1, 1.1, 1], rotate: [0, -10, 0] },
};

type Action = (typeof actions)[number];
type Expression = Action | "still" | "happy" | "surprised" | "wink" | "determined" | "back";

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

function Creature({ id, autonomous, paused, cancelTouch, rosterSize, size, hidden, onReveal, cheering, sneezing, found, scenePart, onPet, jumping, posing }: {
  id: number;
  autonomous: boolean;
  paused: boolean;
  cancelTouch: number;
  rosterSize: number;
  size?: number;
  hidden: boolean;
  cheering?: "もちゃっ！" | "もちゃ？";
  onReveal: (id: number) => void;
  found?: boolean;
  scenePart?: Part;
  jumping?: boolean;
  posing?: boolean;
  onPet: (id: number) => void;
  sneezing?: boolean;
}) {
  const reducedMotion = useReducedMotion();
  const [move, setMove] = useState<{ action: Action; target?: number; sequence: number }>({ action: "idle", sequence: 0 });
  const place = useRef<HTMLDivElement>(null);
  const [touch, setTouch] = useState<{ tick: number; phrase: string; generation: number; kind: "happy" | "pet" | "tickle" }>();
  const currentTouch = !paused && touch?.generation === cancelTouch ? touch : undefined;
  const touchTick = useRef(0);
  const taps = useRef({ last: 0, count: 0, generation: cancelTouch });
  const stroke = useRef<{ pointer: number; x: number; y: number; moved: boolean }>(undefined);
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

  const walkingAllowed = autonomous && !paused && !currentTouch && !reducedMotion && size === undefined && !hidden;
  useEffect(() => {
    if (!walkingAllowed || move.target === undefined) return;
    const movement = animate(x, move.target, { duration: 1.36, ease: "linear" });
    return () => movement.stop();
  }, [move, walkingAllowed, x]);

  useEffect(() => {
    if (!walkingAllowed) return;
    const timer = window.setTimeout(() => {
      const element = place.current;
      const room = element?.closest(".play-room");
      let action = actions[Math.floor(Math.random() * actions.length)];
      if (action === "roll" && Math.random() >= .25) action = "idle";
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
    }, move.action === "nap" ? 4_500 : 1650 + (id % 5) * 219);
    return () => window.clearTimeout(timer);
  }, [walkingAllowed, id, move, x]);

  useEffect(() => {
    if (!currentTouch) return;
    const timer = window.setTimeout(() => {
      setTouch((latest) => latest?.tick === currentTouch.tick ? undefined : latest);
    }, 850);
    return () => window.clearTimeout(timer);
  }, [currentTouch]);

  const [activeCue, setActiveCue] = useState<Part>();
  useEffect(() => {
    if (!scenePart?.cue) return;
    const timer = window.setTimeout(() => setActiveCue(scenePart), scenePart.cue.at);
    return () => window.clearTimeout(timer);
  }, [scenePart]);
  const cue = scenePart === activeCue ? scenePart?.cue : undefined;
  const speech = found ? "みつかっちゃった！" : cheering ?? currentTouch?.phrase ?? cue?.line;

  function react(kind: "happy" | "pet" | "tickle", phrase: string) {
    setTouch({ tick: ++touchTick.current, phrase, generation: cancelTouch, kind });
  }

  function pet(event: PointerEvent<HTMLButtonElement>) {
    const gesture = stroke.current;
    if (!gesture || gesture.pointer !== event.pointerId || paused || hidden) return;
    if (Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) < 12) return;
    gesture.x = event.clientX;
    gesture.y = event.clientY;
    if (!gesture.moved) onPet(id);
    gesture.moved = true;
    react("pet", "なでなで うれしい！");
  }

  const pose = reducedMotion || paused ? poses.idle : currentTouch ? poses[currentTouch.kind]
    : size !== undefined ? { ...poses.idle, scaleX: [1, size, size, 1], scaleY: [1, size, size, 1] }
    : autonomous ? poses[move.action] : poses.idle;

  const playing = !!currentTouch || (walkingAllowed && ["roll", "stretch", "jump"].includes(move.action));
  return (
    <motion.div className="creature-place" ref={place} style={{ x }} data-playing={playing || undefined}>
      {posing && <span className="pose-sparkle" aria-hidden="true">✦</span>}
      {sneezing && <span className="creature-sneeze" aria-hidden="true">くしゅん！</span>}
      {speech && <span className={`creature-speech${cue && speech === cue.line ? " creature-speech--scene" : ""}`} role="status">{speech}</span>}
      <motion.button
        type="button"
        aria-label={hidden ? "かくれているもちゃーを見つける" : `もちゃー ${id} をなでる`}
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0 || hidden) return;
          stroke.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={pet}
        onPointerCancel={() => { stroke.current = undefined; }}
        onClick={(event) => {
          if (hidden) {
            onReveal(id);
            return;
          }
          const moved = stroke.current?.moved;
          stroke.current = undefined;
          if (event.detail > 0 && moved) return;
          const now = performance.now();
          const consecutive = event.detail > 0 && taps.current.generation === cancelTouch && now - taps.current.last < 420;
          const count = consecutive ? taps.current.count + 1 : 1;
          taps.current = { last: now, count: count === 3 ? 0 : count, generation: cancelTouch };
          if (count === 3) react("tickle", "きゃははっ！");
          else react("happy", phrases[Math.floor(Math.random() * phrases.length)]);
        }}
        disabled={paused}
        className={hidden ? "creature-button creature-button--hidden" : "creature-button"}
        style={{ transformOrigin: "center bottom" }}
        animate={pose}
        transition={size !== undefined && !currentTouch && !paused && !reducedMotion
          ? { duration: 1.8, times: [0, .25, .65, 1] }
          : { duration: reducedMotion || paused ? 0 : currentTouch?.kind === "tickle" ? .7 : currentTouch?.kind === "pet" ? .5 : autonomous && !currentTouch ? .65 : .24 }}
      >
        <CreatureFace key={currentTouch?.tick ?? move.sequence} expression={currentTouch ? "happy" : jumping ? "jump" : cue?.face ?? scenePart?.face ?? (walkingAllowed ? move.action : "still")} />
      </motion.button>
    </motion.div>
  );
}

type Hideout = { phase: "gathering" | "hidden" | "scattering"; foundId?: number; positions: Map<number, { x: number; y: number }> };

type Stack = { base: number; top: number; x: number; rise: number; scale: number; sneeze: boolean };

const groupGames = ["nuzzle", "chase", "cushion", "bird"] as const;
type Game = (typeof groupGames)[number] | "join" | "bump" | "pose";
type Part = {
  x: number[];
  y: number[];
  rotate: number[];
  face: Expression;
  scale?: number[];
  originX?: number;
  cue?: { at: number; face: Expression; line?: string };
};
type Scene = { game: Game; parts: Map<number, Part> };

function buildScene(game: Game, room: DOMRect, pillow: DOMRect, creatures: { id: number; rect: DOMRect; slotLeft: number }[], petId?: number): Scene {
  const parts = new Map<number, Part>();
  const first = creatures[0].rect;
  const centerOf = (rect: DOMRect) => rect.left + rect.width / 2;
  const center = centerOf(room);
  const direction = centerOf(first) < center ? 1 : -1;
  const petTarget = creatures.find(({ id }) => id === petId)?.rect;
  const participants = game === "bump" ? creatures.slice(0, 1)
    : game === "nuzzle" ? creatures.slice(0, 2) : creatures;

  participants.forEach(({ id, rect, slotLeft }, index) => {
    if (game === "join" && (!petTarget || id === petId)) return;
    const origin = centerOf(rect);
    const min = room.left + rect.width / 2 + 9;
    const max = room.right - rect.width / 2 - 9;
    const offset = (target: number) => Math.max(min, Math.min(max, target)) - origin;
    const walk = (distance: number) => distance >= 0 ? "right" : "left";
    const approach = index % 2 ? 1 : -1;
    const width = rect.width;
    let part: Part;
    if (game === "bird") {
      const spacing = Math.min(width * .4, room.width / 7);
      const halfRow = (participants.length - 1) / 2 * spacing;
      const rowCenter = Math.max(min + halfRow, Math.min(max - halfRow, centerOf(pillow)));
      const seat = offset(rowCenter + index * spacing - halfRow);
      part = {
        x: [0, seat, seat, seat, 0], y: [0, 0, -5, -5, 0],
        rotate: [0, 0, 0, 0, 0], face: walk(seat), cue: { at: 580, face: "back" },
      };
    } else if (game === "pose") {
      const spacing = (room.width - 12) / 5;
      const target = room.left + 6 + spacing * (index + .5) - origin;
      const fit = Math.min(1, spacing * .94 / width);
      const tilt = [-13, 10, 0, -10, 13][index];
      const faces: Expression[] = ["wink", "happy", "determined", "surprised", "still"];
      part = {
        x: [0, target, target, target, 0],
        y: [0, 0, -[0, 8, 14, 5, 0][index], -[0, 8, 14, 5, 0][index], 0],
        rotate: [0, 0, tilt, tilt, 0], scale: [1, fit, fit, fit, 1],
        face: "still", originX: origin - slotLeft, cue: { at: 420, face: faces[index] },
      };
    } else if (game === "nuzzle") {
      const near = offset(center + approach * width * .23);
      part = { x: [0, near, near - approach * 6, near, 0], y: [0, 0, 0, 0, 0],
        rotate: [0, 0, -approach * 18, approach * 5, 0], face: walk(near),
        cue: { at: 600, face: "wink", line: index === 0 ? "すりすり〜" : undefined } };
    } else if (game === "chase") {
      const lead = center + direction * room.width * .28;
      const stop = offset(lead - direction * index * width * .45);
      part = { x: [0, index ? 0 : stop * .65, index ? stop * .35 : stop, stop, 0], y: [0, -4, -12, 0, 0],
        rotate: [0, direction * 8, direction * 12, 0, 0], face: index ? "surprised" : walk(stop),
        cue: { at: index ? 580 : 180, face: index ? walk(stop) : "happy", line: index === 1 ? "まって〜！" : index === 0 ? "こっちだよ！" : undefined } };
    } else if (game === "cushion") {
      const seat = offset(centerOf(pillow) + approach * Math.ceil(index / 2) * width * .13);
      const lift = Math.max(0, Math.min(rect.top - room.top - 10, rect.bottom - pillow.top - 4));
      part = { x: [0, seat, offset(origin + approach * 6 + seat), seat, 0],
        y: [0, -lift, -lift, -lift, 0], rotate: [0, 0, approach * 14, -approach * 9, 0], face: walk(seat),
        cue: { at: 600, face: "determined", line: index === 0 ? "ぎゅうぎゅう！" : undefined } };
    } else if (game === "bump") {
      const wall = direction > 0 ? max : min;
      const rollback = wall - direction * 24;
      part = { x: [0, offset(wall) * .7, offset(wall), offset(rollback), 0], y: [0, 0, 0, -8, 0],
        rotate: [0, direction * 105, direction * 185, direction * 65, 0], face: "surprised" };
    } else {
      const near = offset(centerOf(petTarget ?? first) + (origin <= centerOf(petTarget ?? first) ? -1 : 1) * width * .52);
      part = { x: [0, near * .35, near, near, 0], y: [0, 0, 0, -7, 0], rotate: [0, 0, 0, 0, 0], face: walk(near) };
    }
    parts.set(id, part);
  });
  return { game, parts };
}

export function PlayRoom({ autonomous, landscape, compact, cancelTouch, populationCommand, poseCommand }: {
  autonomous: boolean;
  landscape: boolean;
  compact: boolean;
  cancelTouch: number;
  populationCommand?: { delta: 1 | -1 };
  poseCommand?: number;
}) {
  const [ids, setIds] = useState([1]);
  const nextId = useRef(2);
  const floor = useRef<HTMLDivElement>(null);
  const [stack, setStack] = useState<Stack>();
  const [stackJumping, setStackJumping] = useState(false);
  const reducedMotion = useReducedMotion();
  const [cheering, setCheering] = useState<1 | -1>();
  const atLimit = (cheering === 1 && ids.length === 5) || (cheering === -1 && ids.length === 1);
  const handledCommand = useRef<typeof populationCommand>(undefined);
  const canChange = autonomous && !landscape && !cheering;

  useEffect(() => {
    if (!populationCommand || landscape || handledCommand.current === populationCommand) return;
    handledCommand.current = populationCommand;
    setCheering(populationCommand.delta);
    const timer = window.setTimeout(() => {
      const newId = populationCommand.delta === 1 ? nextId.current++ : undefined;
      setIds((current) => {
        if (newId !== undefined) return current.length < 5 ? [...current, newId] : current;
        return current.length > 1 ? current.slice(0, -1) : current;
      });
      setCheering(undefined);
    }, 700);
    return () => {
      window.clearTimeout(timer);
      setCheering(undefined);
    };
  }, [populationCommand, landscape]);
  const canResize = canChange && !compact && !reducedMotion;
  const canStack = canResize && ids.length > 1;
  const [resize, setResize] = useState<{ id: number; scale: number }>();
  const activeResize = canResize ? resize : undefined;
  const activeStack = canStack ? stack : undefined;
  const cushion = useRef<HTMLButtonElement>(null);
  const gardenWindow = useRef<HTMLSpanElement>(null);
  const [hideout, setHideout] = useState<Hideout>();
  const hideQueued = useRef(false);
  const activeHideout = canResize ? hideout : undefined;
  const [scene, setScene] = useState<Scene>();
  const activeScene = !landscape && (canResize || scene?.game === "pose") ? scene : undefined;
  const handledPose = useRef(0);
  const fullTeam = ids.length === 5;

  useEffect(() => {
    if (!poseCommand || handledPose.current === poseCommand) return;
    if (!fullTeam || landscape) {
      handledPose.current = poseCommand;
      return;
    }
    const request = poseCommand;
    let retry: number | undefined;
    function tryPose() {
      const next = readScene("pose");
      if (!next) {
        retry = window.setTimeout(tryPose, 150);
        return;
      }
      handledPose.current = request;
      setScene(next);
    }
    retry = window.setTimeout(tryPose, 0);
    return () => window.clearTimeout(retry);
  }, [poseCommand, fullTeam, landscape]);
  const hasFriends = ids.length > 1;

  useEffect(() => {
    if (!scene) return;
    const timer = window.setTimeout(() => setScene(undefined), scene.game === "bird" ? 3300 : 2200);
    return () => window.clearTimeout(timer);
  }, [scene]);

  useEffect(() => {
    if (!canResize) return;
    let timer: number;
    function play() {
      const games = fullTeam ? [...groupGames, "pose" as const] : groupGames;
      const game = hasFriends ? games[Math.floor(Math.random() * games.length)] : Math.random() < .5 ? "bird" : "bump";
      const next = readScene(game);
      if (next) {
        setScene(next);
      }
      timer = window.setTimeout(play, hasFriends ? (next ? 12_000 : 250) : 27_000);
    }
    timer = window.setTimeout(play, hasFriends ? 5_000 : 27_000);
    return () => {
      window.clearTimeout(timer);
      setScene((current) => current?.game === "pose" ? current : undefined);
    };
  }, [canResize, hasFriends, fullTeam]);

  function readScene(game: Game, petId?: number) {
    const row = floor.current;
    const room = row?.closest(".play-room")?.getBoundingClientRect();
    const target = (game === "bird" ? gardenWindow.current : cushion.current)?.getBoundingClientRect();
    if (hideQueued.current || !row || !room || !target
      || row.querySelector("[data-stacking], [data-resizing], [data-hideout], [data-scene]")) return;
    const creatures = Array.from(row.querySelectorAll<HTMLElement>("[data-creature-id]")).flatMap((slot) => {
      const rect = slot.querySelector(".creature-place")?.getBoundingClientRect();
      return rect ? [{ id: Number(slot.dataset.creatureId), rect, slotLeft: slot.getBoundingClientRect().left }] : [];
    });
    if (game === "pose" ? creatures.length !== 5 : creatures.length < (game === "bump" || game === "bird" ? 1 : 2)) return;
    return buildScene(game, room, target, creatures, petId);
  }

  function gatherForPet(id: number) {
    if (!canResize || ids.length < 2) return;
    const next = readScene("join", id);
    if (next) setScene(next);
  }

  function scatter(foundId?: number) {
    setHideout((current) => current?.phase === "hidden" ? { ...current, phase: "scattering", foundId } : current);
  }

  useEffect(() => {
    if (!activeHideout) return;
    const { phase } = activeHideout;
    const timer = window.setTimeout(() => {
      if (phase === "gathering") {
        setHideout((current) => current === activeHideout ? { ...current, phase: "hidden" } : current);
      } else if (phase === "hidden") {
        scatter();
      } else {
        setHideout(undefined);
      }
    }, phase === "gathering" ? 530 : phase === "hidden" ? 6_000 : 700);
    return () => window.clearTimeout(timer);
  }, [activeHideout]);

  useEffect(() => {
    if (!canStack) return;
    let landing: number | undefined;
    let landOnHead: number | undefined;
    let jumpDown: number | undefined;
    function tryStack() {
      const row = floor.current;
      const room = row?.closest(".play-room");
      const base = row?.querySelector(".creature-slot:nth-child(1) .creature-place");
      const top = row?.querySelector(".creature-slot:nth-child(2) .creature-place");
      if (hideQueued.current || !room || !base || !top || row?.querySelector("[data-resizing], [data-hideout], [data-scene]")) return;

      const a = base.getBoundingClientRect();
      const b = top.getBoundingClientRect();
      const headroom = b.bottom - room.getBoundingClientRect().top - 12;
      const rise = Math.min(a.height * .72, headroom - b.height * .75);
      if (rise < a.height * .48) return;
      const scale = Math.min(1, (headroom - rise) / b.height);
      const sneeze = Math.random() < .35;
      setStackJumping(true);
      setStack({ base: ids[0], top: ids[1], x: a.left + (a.width - b.width) / 2 - b.left, rise, scale, sneeze });
      landOnHead = window.setTimeout(() => setStackJumping(false), 850);
      if (!sneeze) jumpDown = window.setTimeout(() => setStackJumping(true), 2720);
      landing = window.setTimeout(() => setStack(undefined), sneeze ? 2350 : 3550);
    }
    const firstAttempt = window.setTimeout(tryStack, 3_000);
    const interval = window.setInterval(tryStack, 12_000);
    return () => {
      window.clearTimeout(firstAttempt);
      window.clearInterval(interval);
      window.clearTimeout(landing);
      window.clearTimeout(landOnHead);
      window.clearTimeout(jumpDown);
      setStack(undefined);
    };
  }, [canStack, ids]);

  useEffect(() => {
    if (!canResize) return;
    let reset: number | undefined;
    const timer = window.setInterval(() => {
      const row = floor.current;
      const room = row?.closest(".play-room");
      if (hideQueued.current || !room || !row || row.querySelector("[data-stacking], [data-hideout], [data-scene]")) return;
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
    if (!canResize) return;
    let retry: number | undefined;
    function tryHide() {
      const row = floor.current;
      const pillow = cushion.current?.getBoundingClientRect();
      if (!row || !pillow || row.querySelector("[data-hideout]")) return;
      if (row.querySelector("[data-stacking], [data-resizing], [data-scene], [data-playing]")) {
        hideQueued.current = true;
        retry = window.setTimeout(tryHide, 150);
        return;
      }
      hideQueued.current = false;
      const slots = Array.from(row.querySelectorAll<HTMLElement>("[data-creature-id]"));
      const positions = new Map<number, { x: number; y: number }>();
      slots.forEach((slot, index) => {
        const creature = slot.querySelector(".creature-place")?.getBoundingClientRect();
        if (!creature) return;
        // Fan the antennae across the cushion while keeping everybody behind it.
        const center = pillow.left + pillow.width * (.25 + .5 * (index + .5) / slots.length);
        positions.set(Number(slot.dataset.creatureId), {
          x: center - creature.left - creature.width / 2,
          y: pillow.top - creature.top - creature.height * .15,
        });
      });
      if (positions.size > 0) setHideout({ phase: "gathering", positions });
    }
    const timer = window.setInterval(() => {
      if (Math.random() >= .5) return;
      window.clearTimeout(retry);
      tryHide();
    }, 30_000);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(retry);
      hideQueued.current = false;
      setHideout(undefined);
    };
  }, [canResize]);

  useEffect(() => {
    if (!canChange) return;
    const timer = window.setInterval(() => {
      if (hideQueued.current || floor.current?.querySelector("[data-hideout], [data-scene]")) return;
      const chance = Math.random();
      if (chance >= 2 / 3) return;
      const add = chance < 1 / 3;
      const newId = add ? nextId.current++ : undefined;
      setIds((current) => {
        if (newId !== undefined) return current.length < 5 ? [...current, newId] : current;
        return current.length > 1 ? current.slice(0, -1) : current;
      });
    }, 10_000);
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
        <span ref={gardenWindow} className="garden-window" aria-hidden="true">
          {activeScene?.game === "bird" && <span className="garden-bird" />}
        </span>
        <button
          type="button"
          ref={cushion}
          className="garden-cushion"
          aria-label="クッションをタップして、もちゃーを見つける"
          aria-hidden={activeHideout?.phase !== "hidden"}
          disabled={activeHideout?.phase !== "hidden"}
          onClick={() => scatter(ids[0])}
        />
        <div className="creature-floor" ref={floor}>
          <AnimatePresence initial={false}>
            {ids.map((id, index) => {
              const part = activeScene?.parts.get(id);
              const hiding = activeHideout?.positions.get(id);
              const scattering = hiding && activeHideout?.phase === "scattering";
              const gathering = hiding && activeHideout?.phase === "gathering";
              return (
                <motion.div
                  className="creature-slot"
                  key={id}
                  data-creature-id={id}
                  data-scene={part ? activeScene?.game : undefined}
                  data-hideout={hiding ? activeHideout?.phase : undefined}
                  data-resizing={id === activeResize?.id ? activeResize.scale > 1 ? "grow" : "shrink" : undefined}
                  initial={reducedMotion ? false : { opacity: 0 }}
                  data-stacking={id === activeStack?.top ? "top" : id === activeStack?.base ? "base" : undefined}
                  style={{ transformOrigin: part?.originX === undefined ? "center bottom" : `${part.originX}px bottom`, zIndex: id === activeStack?.top ? 2 : id === activeStack?.base ? 1 : 0 }}
                  animate={part ? (reducedMotion
                    ? { opacity: 1, x: part.x[2], y: part.y[2], rotate: part.rotate[2], scale: part.scale?.[2] ?? 1 }
                    : { opacity: 1, x: part.x, y: part.y, rotate: part.rotate, scale: part.scale ?? 1 }) : scattering ? {
                    opacity: 1, x: [null, 0], y: [null, -18 - (index % 3) * 6, 0], rotate: [0, index % 2 ? 9 : -9, 0], scale: 1,
                  } : hiding ? {
                    opacity: 1, x: hiding.x, y: hiding.y, rotate: 0, scale: 1,
                  } : id === activeStack?.top ? {
                    opacity: 1,
                    x: [0, activeStack.x, activeStack.x, activeStack.sneeze ? 0 : activeStack.x, 0],
                    y: [0, -activeStack.rise - 9, -activeStack.rise, activeStack.sneeze ? -16 : -activeStack.rise, 0],
                    rotate: activeStack.sneeze ? [0, -8, 5, 18, 0] : [0, -8, 0, 0, 0],
                    scale: [1, activeStack.scale, activeStack.scale, activeStack.scale, 1],
                  } : id === activeStack?.base && activeStack.sneeze ? {
                    opacity: 1, x: 0, y: [0, 0, 0, -14, 0], rotate: [0, 0, 0, -9, 0], scale: 1,
                  } : { opacity: 1, x: 0, y: 0, rotate: 0, scale: 1 }}
                  exit={{ opacity: 0 }}
                  transition={reducedMotion ? { duration: 0 } : part ? (activeScene?.game === "bird" ? { duration: 3.2, times: [0, .18, .33, .83, 1] } : activeScene?.game === "pose" ? { duration: 2.1, times: [0, .16, .26, .8, 1] } : { duration: 2.1, times: [0, .29, .53, .76, 1] }) : gathering ? { duration: .45, ease: "easeInOut" } : scattering ? { duration: .65 } : id === activeStack?.top && !activeStack.sneeze ? { duration: 3.4, times: [0, .16, .25, .8, 1] } : id === activeStack?.top || (id === activeStack?.base && activeStack.sneeze) ? { duration: 2.2, times: [0, .24, .39, .72, 1] } : { duration: .25 }}
                >
                  <Creature posing={!!part && activeScene?.game === "pose"} jumping={!!scattering || (id === activeStack?.top && stackJumping)} onPet={gatherForPet} scenePart={part} found={scattering && id === activeHideout?.foundId} sneezing={id === activeStack?.base && activeStack.sneeze} cheering={cheering ? (atLimit ? "もちゃ？" : "もちゃっ！") : undefined} hidden={!!hiding && activeHideout?.phase === "hidden"} onReveal={scatter} id={id} rosterSize={ids.length} size={id === activeResize?.id ? activeResize.scale : undefined} autonomous={canChange && !part && !hiding && id !== activeStack?.base && id !== activeStack?.top} paused={landscape} cancelTouch={cancelTouch} />
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      </>}
    </section>
  );
}
