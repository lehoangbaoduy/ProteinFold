.PHONY: test cov lint sec audit check experiments web merged figures tables paper-numbers talk paper paper-bundle web-data web-runtime paper-screenshots

# Core package (src/hpfold) must stay >= 90% covered (PRD §6); the suite is the gate.
COV_MIN := 90

test:
	uv run pytest

cov:
	uv run pytest -q --cov=src/hpfold --cov-report=term-missing --cov-fail-under=$(COV_MIN)

# Style / correctness lint (ruff) — separate from the security scan.
lint:
	uv run ruff check src tests

# SAST: Bandit security scan of the source packages.
sec:
	uv run bandit -q -r src

# SCA: audit the locked dependency set (needs network access).
audit:
	uv export --no-emit-project --quiet | uv run pip-audit -r /dev/stdin

check: test lint sec audit

# Every study, in the order the paper depends on them (penalty/repair -> tuning -> main, 3D,
# sensitivity, hybrid). Resumable: finished (variant, sequence, seed) rows are skipped, so on a
# complete results/ this only re-checks. WORKERS=<n> sets the process count.
STUDIES := penalty_repair tuning main_2d ext_3d sensitivity tuning_hybrid hybrid_2d tuning_gwo gwo_2d gwo_3d sensitivity_gwo
WORKERS ?= 8
experiments:
	for s in $(STUDIES); do uv run python -m hpfold_tools.experiments configs/$$s.toml --workers $(WORKERS) || exit 1; done

# Experiments run under the same protocol, merged for one comparison (spec PFOLD-DATA-004):
# ACO-LS (hybrid_2d) next to GA/ACO/PSO (main_2d).
merged:
	uv run python -m hpfold_tools.merge main_2d_ls results/main_2d.csv results/hybrid_2d.csv
	uv run python -m hpfold_tools.merge study_2d results/main_2d.csv results/gwo_2d.csv
	uv run python -m hpfold_tools.merge study_3d results/ext_3d.csv results/gwo_3d.csv
	uv run python -m hpfold_tools.merge sensitivity_all results/sensitivity.csv results/sensitivity_gwo.csv

# Paper figures for every experiment CSV in results/ (PRD FR-A3..A5).
figures: merged
	for f in results/*.csv; do [ -e "$$f" ] || continue; uv run python -m hpfold_tools.figures "$$f" || exit 1; done
	uv run python -m hpfold_tools.figures results/study_2d.csv --folds S1-7 --wide
	uv run python -m hpfold_tools.figures results/study_2d.csv --panels S1-3 S1-7 S1-9 S1-10
	uv run python -m hpfold_tools.figures results/study_3d.csv --folds S2-1 --wide

# LaTeX tables for every experiment CSV in results/ (PRD FR-A7).
tables: merged
	for f in results/*.csv; do [ -e "$$f" ] || continue; \
	  case "$$f" in */sensitivity*.csv) flag=--sensitivity ;; *) flag= ;; esac; \
	  uv run python -m hpfold_tools.tables "$$f" $$flag || exit 1; done

# Every number quoted in the paper prose, as \pf{key} (spec PFOLD-DOM-018).
paper-numbers: merged
	uv run python -m hpfold_tools.paper_numbers

# Talk slides: numbers and fold pictures from results/ (spec PFOLD-DOM-019); open paper/talk/slides.html.
talk: paper-numbers
	uv run python -m hpfold_tools.talk --figures

# Everything the paper reads from results/, then the PDF (needs a LaTeX install with latexmk).
paper: figures tables paper-numbers
	cd paper && latexmk -pdf -interaction=nonstopmode main.tex

# Self-contained paper sources for Overleaf (main.tex at the zip root, figures/ flat): build/paper-overleaf.zip
# Only what main.tex uses: GA/ACO/PSO studies (ACO-LS is not in the paper, D53).
PAPER_TABLES := study_2d study_3d sensitivity_all
PAPER_FIGURES := study_2d study_3d penalty_repair
PAPER_SHOTS := web_live_race.png web_results_overview.png
paper-bundle: figures tables paper-numbers
	rm -rf build/paper-bundle
	mkdir -p build/paper-bundle/tables build/paper-bundle/figures
	cp -r paper/main.tex paper/refs.bib paper/generated build/paper-bundle/
	for t in $(PAPER_TABLES); do cp -r paper/tables/$$t build/paper-bundle/tables/ || exit 1; done
	for f in $(PAPER_FIGURES); do cp -r results/figures/$$f build/paper-bundle/figures/ || exit 1; done
	for s in $(PAPER_SHOTS); do cp paper/figures/$$s build/paper-bundle/figures/ || exit 1; done
	rm -f build/paper-overleaf.zip
	cd build/paper-bundle && uv run --project ../.. python -m zipfile -c ../paper-overleaf.zip main.tex refs.bib generated tables figures
	@echo "upload build/paper-overleaf.zip to Overleaf (New project -> Upload project) and compile main.tex"

# Screenshots of the real web page for the paper (web/scripts/paper-screenshots.mjs): builds the
# site, serves it on port 4175 and captures the live race (GA/ACO/PSO/GWO on S1-7) and the
# Paper results overview into paper/figures/.
paper-screenshots:
	npm --prefix web run build
	cd web && (node node_modules/vite/bin/vite.js preview --port 4175 --strictPort & echo $$! > .preview.pid; sleep 3; \
	  node scripts/paper-screenshots.mjs http://localhost:4175/ ../paper/figures; status=$$?; \
	  kill $$(cat .preview.pid); rm -f .preview.pid; exit $$status)

# Static JSON for the web page (PRD FR-E6, FR-T1/T2): defaults, benchmarks, summaries, replay traces.
# Paper results show GA, ACO and PSO (ACO-LS removed, D53); GWO is in the live solver only, with
# standard settings (D54, D55).
web-data: merged
	uv run python -m hpfold_tools.export_web --config configs/main_2d.toml --config configs/ext_3d.toml \
	  --config configs/gwo_2d.toml --config configs/gwo_3d.toml --defaults-from configs/gwo_2d.toml \
	  --summary-csv results/study_2d.csv --summary-csv results/study_3d.csv
	uv run python -m hpfold_tools.site_assets   # link-preview image from the real best fold (PFOLD-DOM-025)

# Self-hosted Pyodide + numpy wheel (sha256-checked) + hpfold.zip into web/public/ (T5.2).
# WHEEL_DIR=<dir> uses a local numpy wheel instead of downloading it.
web-runtime:
	uv run python -m hpfold_tools.web_runtime $(if $(WHEEL_DIR),--wheel-dir $(WHEEL_DIR))

# Production build of the static site into web/dist (needs web-runtime and web-data once).
web:
	npm --prefix web ci
	npm --prefix web run build
