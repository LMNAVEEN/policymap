# PolicyMap: live visual editor for Azure AD B2C custom policies

## Goal
Upload policy files, see everything as an interactive map, change any detail, and see at once
what breaks, why, and how to fix it. The guide is part of the map, not a chat box in a corner.

## Rules
- The XML is the source of truth. An edit changes only the lines it must. Comments, order and
  formatting survive. Opening and saving without edits gives identical files.
- Breakage is detected by code, never by the AI. The AI explains and proposes fixes.
- A proposed fix is shown as a diff, re-validated, and applied only when the user accepts it.
- Parsing and validation run in the browser. Nothing is sent to an AI without consent, and
  secrets, tenant names and URLs are removed first. Support a local model (Ollama).
- Free tools and libraries only. Develop with Microsoft's public starter pack.

## Stack
React, TypeScript, Vite, React Flow (graph), ELK.js (layout), Monaco (XML view), Web Worker
(parsing and validation), Vitest, Playwright. No backend in phases 1 to 4.

## Model
Parse all files into one dependency graph with inheritance resolved. Nodes: policy, journey,
sub journey, orchestration step, precondition, claims exchange, technical profile, claims
transformation, claim, content definition. Every node knows its file and line range.

## Experience
- Zoom levels: policies > journeys > steps > technical profiles > claims. Never draw
  everything at once. Search jumps to any item.
- Animate the path a user takes through a journey. Choosing values (new user, social login)
  shows which steps are skipped.
- Add, edit, delete, reorder any item. Undo and redo.
- Before a delete, show everything that depends on the item.
- On a breaking edit, affected nodes turn red along the dependency path, and a guide card opens
  beside the node: what broke, why, affected journeys, suggested fix, Apply or Undo.

## Checks
Missing references, missing base policy, duplicate IDs, step order gaps, broken exchange
targets, claims read before anything sets them (warning), IDs differing only by letter case
(warning), unused items (information), XML schema validity.

## Performance
10,000 lines load in under 2 seconds. An edit is validated in under 200 ms. 60 fps panning.

## Build order
After each phase: run tests, explain the code to me in simple words, wait for approval.
1. Parser, dependency graph, round trip test on all starter pack folders
2. Validator, with a test that plants each error type and expects it to be caught
3. Interactive map with zoom levels and search
4. Editing, undo, live impact highlighting
5. Guide agent: explain, propose a diff, re-validate
6. Journey animation, export, guided demo

## Limit to state in the UI
These checks cannot prove a policy runs. Test in a B2C tenant before release.

## Design
- Calm and modern: graphite background, soft white text, one ice-blue accent, red only for
  breakage, amber only for warnings. No gradients or rainbow node colours.
- Two views of the same model:
  - 3D overview (react-force-graph-3d, three.js): policies and journeys in space, the camera
    flies to a selected item, a break sends a red pulse along its dependencies.
  - 2D editor (React Flow, ELK.js layout): all editing happens here, flat and readable.
- Motion library for transitions. Animate only to show change, flow or impact.
- 3D is built after the 2D editor works. Offer a reduced motion setting and a 2D fallback.
- Keep 3D smooth by showing journeys first and loading details on focus.