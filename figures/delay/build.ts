// The Delay module as hardware: a tape echo standing on its deck. Two reels on the lid carry a loop
// of tape past three playback heads; the sound (an Audio, a ball) rides the tape, and each head
// answers as it passes, every answer smaller than the last by the module's Feedback.
// Built on the design library's anatomy kit; it shows how a figure is drawn and checked from here:
//   npx ps-anatomy run figures/delay/build.ts --preview
//   npx ps-anatomy check figures/delay
// Writes delay-dark.svg, delay-light.svg and delay.json beside this script.
import { buildFigures, flat, G, k, stage, trackAt, type Figure, type Stage, type Vec3 } from "plantasia.space-design/anatomy/build";

// True numbers (src/audio/modules/audio-effects/delay/v1/manifest.ts): Feedback rests at 35 %, so
// each repeat comes back at 0.35 of the one before it.
const FEEDBACK = 0.35;
const ECHOES = [1, FEEDBACK, FEEDBACK ** 2];

const WIDTH = 420, HEIGHT = 300;
const BOX = { x: -62, y: -34, w: 124, d: 68, r: 5 }, TOP = 24;
const REEL = 17, REEL_X = 32, TAPE_Z = TOP + 4.2;

// a reel drawn `frames` times across one spoke, so the page can turn it by swapping frames
function reel(T: Stage, x: number, name: string, frames = 4) {
  T.put([x, 0, TOP], T.S(k.cylinder(x, 0, REEL + 1.5, TOP, 1.2, T.P, 48, 0.3), { tone: "mid" }), 0.1);
  const one = (f: number) => {
    const F = G.frameOf([x, 0, TOP + 1.2], [0, 0, 1], [1, 0, 0], [0, 1, 0]);
    const spokes = G.spokesOf(F, 3, REEL * 0.36, REEL - 0.3, 3, T.P, { phase: (f / frames) * ((Math.PI * 2) / 3) });
    return T.S(G.disc(0, 3, REEL, F, T.P, { steps: 64 }), { tone: "hi", crease: "lo", inner: T.L(spokes, { tone: "lo" }) })
      + T.L(G.circleOf(F, 3, REEL * 0.36, T.P), { tone: "lo" });
  };
  const all = Array.from({ length: frames }, (_, f) => `<g data-f="${f}"${f ? ' style="display:none"' : ""}>${one(f)}</g>`).join("");
  T.put([x, 0, TOP + 1.2], all, 0.3, { part: name });
  T.part(name, "frames", { count: frames });
  T.put([x, 0, TOP + 4.2], T.S(k.cylinder(x, 0, 2.6, TOP + 4.2, 1.6, T.P, 18, 0.3), { tone: "mid" }) + T.D([T.at([x, 0, TOP + 5.8])], { size: 0.5 }), 0.4);
}

function delay(): Figure {
  const T = stage(WIDTH, HEIGHT, [[-96, -96, -10], [96, 96, -10], [-96, 96, -10], [96, -96, -10], [0, 0, TOP + 16]], { pad: 14 });
  T.island(0, 0, 96);
  // the cabinet, with a seam round its middle; it is keyed far back, so all that stands on its lid paints after it
  T.put([0, 0, 0], T.S(k.slabOf(BOX, 0, TOP, T.P, 6, 1.2), { tone: "mid", crease: "lo", inner: T.L(k.sideSeam(BOX, TOP / 2, T.P, 6), { tone: "faint" }) }), -200);
  T.put([0, 0, TOP], T.L(k.planOutline(k.insetPlan(BOX, 5), TOP, T.P, 5), { tone: "faint" }), -199);
  // the tape: a loop round both reels, its front run passing the heads
  const loop: Vec3[] = [];
  for (let i = 0; i <= 24; i++) { const a = -Math.PI / 2 + (i / 24) * Math.PI; loop.push([REEL_X + REEL * Math.cos(a), REEL * Math.sin(a), TAPE_Z]); }
  for (let i = 0; i <= 24; i++) { const a = Math.PI / 2 + (i / 24) * Math.PI; loop.push([-REEL_X + REEL * Math.cos(a), REEL * Math.sin(a), TAPE_Z]); }
  T.tube([...loop, loop[0]], 0.7, { tone: "hi", closed: true, max: 12 });
  reel(T, -REEL_X, "reelA");
  reel(T, REEL_X, "reelB");
  // three playback heads along the front run, each answering smaller than the last
  const heads = [-16, 0, 16];
  heads.forEach((x, i) => {
    const y = REEL + 3.6;
    T.put([x, y, TOP], T.S(k.slabOf({ x: x - 3.4, y: y - 2.2, w: 6.8, d: 4.4, r: 0.8 }, TOP, 6, T.P, 2, 0.3), { tone: "hi", crease: "lo" }) + T.D([T.at([x, y - 2.2, TOP + 4])], { size: 0.45 }), 0.6, { part: "head" + i });
    T.part("head" + i, "dip", { amp: -2.4 * ECHOES[i] });
  });
  // the one lit thing: the sound, riding the tape
  const tracks = { tape: { pts: flat(loop.map(([x, y, z]) => [x, y, z + 1.8])), period: 6, closed: true } };
  const rest = trackAt(tracks.tape, 1.2);
  T.ball(rest, "sound", 6, 2.6);
  // where along the loop the front run passes each head
  const along = (x: number) => { let best = 0, bd = Infinity; loop.forEach((p, i) => { const d = Math.hypot(p[0] - x, p[1] - (REEL + 0.5)); if (d < bd) { bd = d; best = i; } }); return (best / loop.length) * 6; };
  const events = heads.map((x, i) => ({ track: "tape", at: along(x), part: "head" + i, dur: 0.9 }));
  const spin = [{ part: "reelA", period: 1.2 }, { part: "reelB", period: 1.2 }];
  return { name: "delay", width: WIDTH, height: HEIGHT, T, data: { rest: 1.2, tracks, movers: [{ name: "sound", track: "tape", offset: 0, rest, bias: 6 }], events, spin } };
}

buildFigures(import.meta.url, [delay]);
