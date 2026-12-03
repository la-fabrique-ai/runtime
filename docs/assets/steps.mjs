// Génère le schéma animé du README, steps.svg (anglais) et steps.fr.svg, à côté
// de ce fichier : `node docs/assets/steps.mjs`. Le schéma fixe, architecture.svg,
// est écrit à la main : une boîte ou un flux qui change se change dans les deux.
// Pour relire une étape sans attendre l'animation, une image figée :
// `node docs/assets/steps.mjs <en|fr> <sortie.svg> <étape 1..13>`.
import { writeFileSync } from "node:fs";

const here = (name) => new URL(name, import.meta.url);
const [langArg, outArg, frameArg] = process.argv.slice(2);
if (langArg) generate(langArg, outArg, Number(frameArg) || 0);
else { generate("en", here("steps.svg"), 0); generate("fr", here("steps.fr.svg"), 0); }

function generate(lang, out, frame) {
const N = 13;
const STEP = 4; // secondes par étape
const TOTAL = N * STEP;

const captions = {
  en: {
    phases: ["INSTALL", "DEVELOP"],
    rest: "Your machine, the host and the isolated containers",
    steps: [
      "forge init checks your tools and offers to install what is missing",
      "You choose the host: a VM on your machine, or a remote one",
      "Ansible provisions and hardens the host, over SSH",
      "The host mirrors your repositories; your key stays on your machine",
      "The team starts: a control container and its executors",
      "You deposit a first brief, and the Pilot reads it",
      "With you, the Pilot turns the brief into tickets, specs and sub-tasks",
      "The orchestrator hands each ready sub-task to a free executor",
      "Executors read the mirror and commit on their own branch",
      "QA: an executor tests the stack, and each defect becomes a fix",
      "You fetch the ticket's stack into your clone and review it",
      "You ship: your machine signs the stack and opens the pull requests",
      "You merge on GitHub, and the ticket is done",
    ],
  },
  fr: {
    phases: ["INSTALLER", "DÉVELOPPER"],
    rest: "Votre machine, l'hôte et les containers isolés",
    steps: [
      "forge init vérifie vos outils et propose d'installer ce qui manque",
      "Vous choisissez l'hôte : une VM sur votre machine, ou une machine distante",
      "Ansible installe et durcit l'hôte, par SSH",
      "L'hôte clone vos dépôts ; votre clé reste sur votre machine",
      "L'équipe démarre : un container de contrôle et ses exécuteurs",
      "Vous déposez un premier brief, et le Pilote le lit",
      "Avec vous, le Pilote tire du brief des tickets, des specs et des sous-tâches",
      "L'orchestrateur confie chaque sous-tâche prête à un exécuteur libre",
      "Les exécuteurs lisent le miroir et commitent sur leur branche",
      "QA : un exécuteur teste la pile, et chaque défaut devient un correctif",
      "Vous ramenez la pile du ticket dans votre clone et la relisez",
      "Vous livrez : votre machine signe la pile et ouvre les pull requests",
      "Vous mergez sur GitHub, et le ticket est terminé",
    ],
  },
}[lang];

// Ce qui s'allume à chaque étape.
const lit = {
  machine: [1, 11, 12], hostzone: [2], incus: [3], f1: [3], f2: [4], mirrors: [4, 9],
  f3: [5], executors: [5, 9, 10], control: [5], mt: [6, 7], tickets: [6, 7], pilot: [6, 7],
  term: [7], orch: [8, 10], f4: [8, 10], f5: [9], br: [9, 10], f6: [11], f7: [12], github: [12, 13],
};

const css = [];
const seen = new Set();
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
// Une classe dont l'opacité vaut 1 pendant les étapes données, `off` sinon.
function during(name, steps, off = 0, extra = "") {
  if (seen.has(name)) return name;
  seen.add(name);
  const v = (i) => (steps.includes(i) ? 1 : off);
  if (frame) { css.push(`.${name}{opacity:${v(frame)}}`); return name; }
  const pts = [`0%{opacity:${v(N)}}`];
  for (let i = 1; i <= N; i++) {
    const a = ((i - 1) / N) * 100 + 0.8, b = (i / N) * 100;
    pts.push(`${a.toFixed(2)}%,${b.toFixed(2)}%{opacity:${v(i)}}`);
  }
  css.push(`@keyframes ${name}{${pts.join("")}}`);
  css.push(`.${name}{animation:${name} ${TOTAL}s linear infinite${extra}}`);
  return name;
}
const from = (k) => during(`ap${k}`, range(k, N));
const hl = (id) => during(`hl-${id}`, lit[id]);
const hlFlow = (id) => during(`hf-${id}`, lit[id], 0, frame ? "" : ",dash .9s linear infinite");

const box = (id, x, y, w, h, rx) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" class="glow ${hl(id)}"/>`;
// Un flux : le trait, sa version allumée, puis sa pastille par-dessus.
const flow = (id, d, opts, pill) =>
  `<path d="${d}" class="l"${opts.dashed ? ' stroke-dasharray="8 6"' : ""}${opts.both ? ' marker-start="url(#a)"' : ""} marker-end="url(#a)"/>` +
  `<path d="${d}" class="run ${hlFlow(id)}"/>` + pill;
const pill = (x, y, w, n, label) => n
  ? `<rect x="${x}" y="${y - 22}" width="${w}" height="44" rx="22" class="p"/><circle cx="${x + 26}" cy="${y}" r="14" class="c"/><text x="${x + 26}" y="${y + 6}" class="ct">${n}</text><text x="${x + 50}" y="${y + 6}" class="pt">${label}</text>`
  : `<rect x="${x}" y="${y - 22}" width="${w}" height="44" rx="22" class="p"/><text x="${x + w / 2}" y="${y + 6}" class="pt" text-anchor="middle">${label}</text>`;

const g = (k, body) => `<g class="${from(k)}">${body}</g>`;

const body = `
  <rect width="1760" height="1090" rx="28" fill="#0f172a"/>

  <!-- Votre machine, là dès le début -->
  <rect x="40" y="200" width="400" height="660" rx="24" fill="#111f3f" stroke="#2f5bb7" stroke-width="2"/>
  <text x="76" y="244" class="z" fill="#60a5fa">YOUR MACHINE</text>
  <rect x="80" y="290" width="320" height="530" rx="18" class="box"/>
  <text x="240" y="372" class="h">Herdr App</text>
  <text x="240" y="408" class="s">your console: tickets, review</text>
  <text x="240" y="436" class="s">a terminal in every container</text>
  <rect x="115" y="480" width="250" height="110" rx="14" fill="#151c2c" stroke="#3a4663" stroke-width="1.5"/>
  <text x="240" y="528" text-anchor="middle" fill="#e2e8f0" font-size="22" font-weight="700">forge CLI</text>
  <text x="240" y="560" class="s">works on your clones</text>
  <rect x="120" y="640" width="240" height="50" rx="25" fill="#1e3a8a" stroke="#3b82f6" stroke-width="1.5"/>
  <text x="240" y="672" text-anchor="middle" fill="#bfdbfe" font-size="19" font-weight="700">SSH agent · your key</text>
  <text x="240" y="736" class="s">signs your commits</text>
  <text x="240" y="764" class="s">and never leaves</text>
  ${box("machine", 80, 290, 320, 530, 18)}

  ${g(2, `<rect x="620" y="200" width="480" height="660" rx="24" fill="#161d2e" stroke="#475569" stroke-width="2"/>
  <text x="656" y="244" class="z" fill="#cbd5e1">HOST · VM</text>
  <text x="656" y="268" class="n">hardened Ubuntu</text>
  ${box("hostzone", 620, 200, 480, 660, 24)}`)}

  ${g(3, `<rect x="660" y="500" width="400" height="120" rx="18" class="box"/>
  <text x="860" y="552" class="h">forge · Incus</text>
  <text x="860" y="586" class="s">mission API · Claude token</text>
  ${box("incus", 660, 500, 400, 120, 18)}
  ${flow("f1", "M400 560H656", {}, pill(456, 560, 148, 1, "provision"))}
  <text x="530" y="606" class="n" text-anchor="middle">Ansible, over SSH</text>`)}

  ${g(4, `<rect x="720" y="40" width="280" height="72" rx="36" fill="#f8fafc"/>
  <text x="860" y="86" text-anchor="middle" fill="#0f172a" font-size="28" font-weight="700">GitHub</text>
  ${box("github", 720, 40, 280, 72, 36)}
  <rect x="660" y="290" width="400" height="130" rx="18" class="box"/>
  <text x="860" y="338" class="h">Git mirrors</text>
  <text x="860" y="370" class="s">origin: read-only for the agents</text>
  <text x="860" y="396" class="s">the agents' branches</text>
  ${box("mirrors", 660, 290, 400, 130, 18)}
  ${flow("f2", "M860 112V286", {}, pill(768, 172, 184, 2, "clone · fetch"))}
  <text x="972" y="166" class="n">with your forwarded SSH agent,</text>
  <text x="972" y="188" class="n">or a read-only deploy key</text>`)}

  ${g(5, `<rect x="1280" y="200" width="440" height="660" rx="24" fill="#10292b" stroke="#12805c" stroke-width="2"/>
  <text x="1316" y="244" class="z" fill="#34d399">ISOLATED CONTAINERS</text>
  <text x="1316" y="268" class="n" fill="#6ee7b7">no SSH key · no GitHub credential</text>
  <rect x="1320" y="290" width="360" height="110" rx="18" class="box"/>
  <text x="1500" y="338" class="h">Executors 1…n</text>
  <text x="1500" y="372" class="s">Claude Code · one branch each</text>
  ${box("executors", 1320, 290, 360, 110, 18)}
  <rect x="1320" y="500" width="360" height="330" rx="18" fill="#152b33" stroke="#2c5a55" stroke-width="1.5"/>
  <text x="1346" y="534" class="z" fill="#94a3b8" font-size="15">CONTROL</text>
  ${box("control", 1320, 500, 360, 330, 18)}
  <rect x="1350" y="552" width="300" height="100" rx="14" class="box"/>
  <text x="1500" y="596" class="h">Pilot</text>
  <text x="1500" y="628" class="s">Claude Code · specs with you</text>
  ${box("pilot", 1350, 552, 300, 100, 14)}
  <rect x="1350" y="690" width="300" height="110" rx="14" class="box"/>
  <text x="1500" y="738" class="h">Orchestrator</text>
  <text x="1500" y="770" class="s">code · hands out the missions</text>
  ${box("orch", 1350, 690, 300, 110, 14)}
  ${flow("f3", "M1060 560H1316", {}, pill(1130, 560, 116, 3, "start"))}
  ${flow("term", "M240 820V890q0 20 20 20H1480q20 0 20-20V834", { dashed: true }, pill(700, 910, 320, 0, "terminals · through the host"))}`)}

  ${g(6, `<rect x="660" y="710" width="400" height="110" rx="18" class="box"/>
  <text x="860" y="758" class="h">Tickets · briefs</text>
  <text x="860" y="792" class="s">files on the host</text>
  ${box("tickets", 660, 710, 400, 110, 18)}
  ${flow("mt", "M1060 760H1346", { both: true }, pill(1128, 760, 120, 0, "mounted"))}`)}

  ${g(8, flow("f4", "M1500 500V404", {}, pill(1340, 450, 320, 4, "missions · via the host API")))}

  ${g(9, flow("f5", "M1060 325H1316", {}, pill(1136, 325, 108, 5, "read")) +
    flow("br", "M1320 378H1064", { dashed: true }, pill(1126, 378, 128, 0, "branches")))}

  ${g(11, flow("f6", "M660 330H404", { dashed: true }, pill(434, 330, 192, 6, "fetch · review")))}

  ${g(12, `<path d="M340 290V96q0-20 20-20H716" fill="none" stroke="#f97316" stroke-width="3" marker-end="url(#o)"/>
  <path d="M340 290V96q0-20 20-20H716" class="run ${hlFlow("f7")}" stroke="#fed7aa"/>
  <rect x="400" y="53" width="256" height="46" rx="23" fill="#27170b" stroke="#f97316" stroke-width="2"/>
  <circle cx="427" cy="76" r="15" fill="#f97316"/><text x="427" y="82" class="ct">7</text>
  <text x="452" y="82" fill="#fdba74" font-size="18" font-weight="700">ship · signed PRs</text>
  <text x="528" y="134" text-anchor="middle" fill="#fb923c" font-size="17" font-style="italic">the only write path to GitHub</text>`)}

  <!-- La légende : la phase, l'avancement, l'étape -->
  ${range(1, N).map((i) => {
    const w = 118, x = 60 + (i - 1) * (w + 8.5);
    return `<rect x="${x.toFixed(1)}" y="968" width="${w}" height="5" rx="2.5" fill="#1e293b"/>` +
      `<rect x="${x.toFixed(1)}" y="968" width="${w}" height="5" rx="2.5" fill="${i <= 6 ? "#60a5fa" : "#34d399"}" class="hid ${during(`pg${i}`, range(i, N))}"/>`;
  }).join("")}
  <text x="60" y="1036" class="z hid ${during("ph1", range(1, 6))}" fill="#60a5fa" font-size="18">${captions.phases[0]}</text>
  <text x="60" y="1036" class="z hid ${during("ph2", range(7, N))}" fill="#34d399" font-size="18">${captions.phases[1]}</text>
  ${captions.steps.map((t, i) => `<text x="270" y="1038" class="cap hid ${during(`c${i + 1}`, [i + 1])}">${i + 1}. ${t}</text>`).join("\n  ")}
  <text x="60" y="1038" class="cap rest">${captions.rest}</text>
`;

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1760 1090" role="img" aria-labelledby="t d" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif">
  <title id="t">${lang === "fr" ? "Runtime, étape par étape" : "Runtime, step by step"}</title>
  <desc id="d">${captions.steps.map((t, i) => `${i + 1}. ${t}.`).join(" ")}</desc>
  <defs>
    <marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" fill="#94a3b8"/></marker>
    <marker id="o" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" fill="#f97316"/></marker>
    <style>
      .box{fill:#1b2336;stroke:#2c3650;stroke-width:1.5}
      .h{fill:#f8fafc;font-size:27px;font-weight:700;text-anchor:middle}
      .s{fill:#94a3b8;font-size:18px;text-anchor:middle}
      .z{font-size:17px;font-weight:700;letter-spacing:3px}
      .n{fill:#94a3b8;font-size:16px;font-style:italic}
      .l{stroke:#94a3b8;stroke-width:2;fill:none}
      .p{fill:#0f172a;stroke:#64748b;stroke-width:1.5}
      .pt{fill:#f1f5f9;font-size:18px;font-weight:600}
      .c{fill:#f1f5f9}
      .ct{fill:#0f172a;font-size:16px;font-weight:700;text-anchor:middle}
      .cap{fill:#f8fafc;font-size:27px;font-weight:600}
      .glow{fill:#38bdf8;fill-opacity:.07;stroke:#38bdf8;stroke-width:3;opacity:0}
      .run{fill:none;stroke:#38bdf8;stroke-width:4;stroke-linecap:round;stroke-dasharray:12 12;opacity:0}
      .hid,.rest{opacity:0}
      @keyframes dash{to{stroke-dashoffset:-24}}
      ${css.join("\n      ")}
      /* Sans animation : le schéma entier, sans rien d'allumé. */
      @media (prefers-reduced-motion:reduce){*{animation:none!important}.rest{opacity:1}}
    </style>
  </defs>
${body}</svg>
`;
writeFileSync(out, svg);
}
