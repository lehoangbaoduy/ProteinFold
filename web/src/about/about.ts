// About: short explainers (PRD FR-X1; PFOLD-DOM-016). Plain text built with textContent.
import { el } from "../views/dom";

const REPO = "https://github.com/lehoangbaoduy/ProteinFold";
const SHMYGELSKA_2005 = "https://doi.org/10.1186/1471-2105-6-30";
const MIRJALILI_2014 = "https://doi.org/10.1016/j.advengsoft.2013.12.007";
const CAMACHO_2020 = "https://doi.org/10.1007/978-3-030-60376-2_10";
const THACHUK_2007 = "https://doi.org/10.1186/1471-2105-8-342";

function section(title: string, ...paragraphs: (string | Node)[][]): HTMLElement {
  return el("section", { class: "pf-about-section" }, [el("h2", {}, [title]), ...paragraphs.map((p) => el("p", {}, p))]);
}

const link = (href: string, text: string): HTMLAnchorElement => el("a", { href, rel: "noopener noreferrer" }, [text]);

export function renderAbout(): HTMLElement {
  return el("div", { class: "pf-about" }, [
    el("div", { class: "pf-intro" }, [
      el("h1", {}, ["About"]),
      el("p", { class: "pf-lead" }, [
        "ProteinFold compares three nature-inspired search algorithms on the HP lattice model of protein folding. It is a graduate course project for EECS 6180 at the University of Toledo.",
      ]),
    ]),
    section(
      "This is search, not training",
      [
        "Nothing on this site was learned in advance and nothing is stored. Each run starts from scratch on the sequence you type: the algorithm proposes folds, scores them, and uses the scores to propose better ones until its evaluation budget is spent. The browser runs the same Python package that produced the paper's results, through Pyodide; with the same seed it gives exactly the same result as on a desktop.",
      ],
    ),
    section(
      "The HP model",
      [
        "A protein is reduced to a string of H (hydrophobic) and P (polar) residues. A fold places the chain on a square (2D) or cubic (3D) lattice: each residue sits next to the previous one and no two share a site. Every pair of H residues that touch on the lattice without being neighbours in the chain adds −1 to the energy, so lower is better. Finding the lowest-energy fold is NP-hard, which is why heuristic search is used.",
      ],
    ),
    section(
      "The algorithms",
      ["Genetic algorithm (GA): a population of move strings evolves by tournament selection, two-point crossover, mutation and elitism; invalid offspring are repaired into self-avoiding folds."],
      ["Ant colony optimisation (ACO): ants build folds residue by residue, choosing each move by pheromone (what worked before) and a heuristic that favours new H–H contacts; pheromone is kept within MAX–MIN bounds."],
      ["Particle swarm (probability-based PSO): each particle keeps a probability for every move at every position and is pulled toward its own best fold and the swarm's best fold."],
      [
        "Grey wolf (GWO; in the live solver only, not part of the paper's experiments, standard settings, not tuned): a discrete adaptation of ",
        link(MIRJALILI_2014, "Mirjalili et al. (2014)"),
        ". The three best folds found so far (alpha, beta, delta) lead the pack; for each move a wolf copies a leader, keeps its own move, or early in the run moves away from the leader to explore. Its novelty is disputed: ",
        link(CAMACHO_2020, "Camacho Villalón, Stützle & Dorigo (2020)"),
        " argue that it re-describes ideas from particle swarm optimisation.",
      ],
    ),
    section(
      "How the comparison is kept fair",
      [
        "Every algorithm gets the same number of fitness evaluations on a sequence: max(10,000, 20·n²) in the paper. Each one was tuned with the same effort on separate sequences, and each benchmark is run with 30 seeds. Results are compared with rank tests (Holm-corrected) and the Vargha–Delaney effect size. A run that never finds a valid fold is reported as NA, never as an energy of 0.",
      ],
    ),
    section(
      "Differences from the original ACO paper",
      [
        "The ACO here follows the idea of ",
        link(SHMYGELSKA_2005, "Shmygelska & Hoos (2005)"),
        " but is not a reimplementation: our ants grow the chain in one direction only, and our ACO has no local-search phase, which the original uses.",
      ],
    ),
    section(
      "Data and code",
      [
        "Benchmark sequences and best-known energies are taken from ",
        link(THACHUK_2007, "Thachuk, Shmygelska & Hoos (2007)"),
        ", cross-checked against Shmygelska & Hoos (2005). The code, the experiment configurations and every raw result are in the ",
        link(REPO, "ProteinFold repository"),
        "; every figure and table in the paper is generated from those files by script.",
      ],
    ),
  ]);
}
