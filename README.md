# Chiseled

Chiseled is a client-side visual editor for static websites. Import a ZIP, edit text and CSS directly on the canvas, and export the modified project with its original files preserved.

## Features

- Isolated website previews with local assets and responsive viewport presets
- Element selection and an HTML hierarchy
- Inline text editing that preserves surrounding markup
- A CSS inspector and box model for typography, spacing, layout, borders and effects
- Canvas resize handles for supported dimensions and positioning
- Undo, redo, modified-file tracking and ZIP export
- Original ZIP contents available for recovery

## Getting started

Use Node.js 22.12 or newer.

~~~bash
npm ci
npm run dev
~~~

Open the local URL printed by Vite. Choose **Import** and select a ZIP containing HTML and its assets. Select an element to edit its styles, or double-click text to edit it on the canvas. Choose **Export** to download the modified files.

## Checks

~~~bash
npm test
npm run lint
npm run build
~~~

## Project notes

Chiseled uses React, TypeScript and Vite. Imported files stay in browser memory, so export your work before refreshing or closing the page.

Imported JavaScript and external resource requests are blocked in the preview. Editing requires UTF-8 source. Complex CSS cascades, generated content and some layouts have limited editing support. See [PROGRESS.md](PROGRESS.md) for implementation details and remaining limitations.

## Credits

Developed with assistance from OpenAI Codex.
