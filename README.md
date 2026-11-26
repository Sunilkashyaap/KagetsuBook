# Kagetsu Book

An interactive Three.js 3D book library and reader with realistic page curls, double-sided printing, dynamic shadows, custom image uploads, configurable page counts, and seamless two-page landscape spreads.

## Features

- **Personal 3D Book Library**: Single-page homepage where you can view all your books, create new books for different purposes (`Artbook`, `Portfolio`, `Photo Album`, `Zine`, `Lookbook`, `Sketchbook`, `Catalog`, `Storybook`), open any book in 3D, or delete books.
- **Persistent Local Storage**: Books, custom page counts, and uploaded page images are saved locally in IndexedDB (`src/library.js`) so your library persists across reloads.
- **Custom Page Count & Image Uploads**:
  - Set any even number of pages (`2`–`100`) on book creation or live inside the **Pages & Settings** panel.
  - Replace individual left/right pages, click any page thumbnail in the grid to swap its image, append new pages (`+ Add Pages`), or replace an entire book (`Replace All`).
  - Uploaded images are cover-fit onto a `1024 × 1410` (`1 : 1.377`) page canvas so any aspect ratio renders cleanly without stretching.
- **Seamless 2-Page Landscape Spreads**:
  - **Spread Here (2P)** maps a landscape image seamlessly across the currently open left and right pages.
  - **+ Add Spread (2P)** appends a new facing two-page spread and opens directly to it.
- **Realistic 3D Page Turning**:
  - Cylindrical paper curl in a rotated fold coordinate system with finite-difference normals and matching depth-shader shadows.
  - Drag-to-turn, click-to-turn, hold for continuous flipping, corner hover lift, velocity-aware release animations, and keyboard navigation.

## Getting Started

Install Node.js 22.12+ (or a newer LTS release), then run:

```sh
git clone https://github.com/Sunilkashyaap/KagetsuBook.git
cd KagetsuBook
npm ci
npm run dev
```

Open the local URL printed by Vite, usually [http://127.0.0.1:5173](http://127.0.0.1:5173).

To build and preview the production version:

```sh
npm run build
npm run preview
```

To run the animation tests:

```sh
npm test
```

## Controls

- **Homepage**: Click **+ New Book** to create a book with a title, purpose, page count, and optional initial images. Click any book card to open it, or **Delete** to remove it.
- **Turn Pages**:
  - Drag the right page to the left to move forward; drag the left page to the right to go back.
  - Click a page to turn it, or hold down to flip through several pages.
  - Hover over a page to lift its corner slightly. Upper and lower corners produce different fold directions.
  - Use the **←** / **→** arrow keys to turn pages, or **Home** to reset to the opening spread.
- **Pages & Settings (`Pages ⊞`)**:
  - Adjust **Total Pages**, replace individual pages, add seamless 2-page landscape spreads, or bulk-upload images.
  - Tune **Page curl**, **Turn speed**, **Show wireframe**, or **Reset Book ↺** inside the panel.
- **Autoplay**: Toggle **Autoplay ▷** in the footer to flip through pages automatically.

## How It Works

Each sheet is a subdivided plane (`64 × 88`). A vertex shader bends it along a cylindrical arc in a rotated fold coordinate system, then rotates it around the spine. Finite differences recalculate the deformed normals, and a matching depth shader keeps cast shadows aligned with the curling paper.

Front and back textures stay attached to the same sheet throughout a turn. Resting sheets remain ordered in their left/right piles so an old printed page never passes through a newly landed page, and release animations carry drag velocity into a smooth landing.

## Project Structure

| Path | Purpose |
| --- | --- |
| `index.html` | Single-page library homepage, 3D reader view, create-book modal, and Pages & Settings panel |
| `src/library.js` | IndexedDB persistence for creating, listing, updating, and deleting books |
| `src/main.js` | Library UI, image/spread canvas processing, and 3D viewer controls |
| `src/book.js` | Three.js scene, dynamic paper stack, pointer interaction, and turn animations |
| `src/paper-material.js` | Vertex shader deformation, finite-difference normals, double-sided printing, and shadow shader |
| `src/style.css` | Editorial paper layout and responsive styling |
| `tests/page-stack.test.js` | Forward, backward, and consecutive-turn stack tests |
