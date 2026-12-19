# Chiseled progress

## Completed through Stage 5.1

The client-only editor imports ZIP projects into an in-memory filesystem with an immutable original snapshot. It supports isolated static previews, local assets, viewport presets, full canvas, themes, and resizable panels.

### Stage 4

Hover and select elements in the canvas. The Elements panel shows the HTML hierarchy with expandable branches and synchronized selection. The inspector displays the tag, ID and classes. Escape or Deselect clears selection.

### Stage 5

The inspector edits typography, colors, dimensions, spacing, borders, layout and effects. Each field shows its computed value and editable source. Choose an inline style or a matching stylesheet rule. Changes update the actual HTML or CSS in the virtual filesystem and refresh the preview. Modified files and properties are marked. Reset a property or element, or use Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z for history.

PostCSS parses declarations and preserves unrelated source. parse5 maps HTML elements and style blocks back to source locations. Selector specificity, declaration priority and source order guide the default rule choice. Rule edits affect every element matching that rule. The source selector allows an explicit choice.

History groups consecutive edits to the same property within 900 ms. It keeps up to 60 steps and approximately 32 MB of snapshots, retaining at least the latest step.

### Stage 5.1 — Inline Text Editing & Visual CSS Studio

Double-click text on the canvas to edit its existing text run. Enter commits single-line text, multiline elements accept Enter, Shift+Enter inserts a break, Escape cancels, and clicking away commits. Nested formatting remains in place. The text tool also enables click-to-edit.

The inspector now includes a linked or independent box model, local background images and expanded layout, typography, border and effect controls. Canvas handles resize supported authored numeric dimensions and move positioned elements with authored top and left values. Drags retain the authored unit and commit as one history step. Spacing is adjusted through the box model.

CSS edits patch the sanitized preview in place. Text commits and history navigation rebuild the preview while preserving selection and scroll. All edits use the same source history and virtual filesystem. Export downloads the current files as a ZIP; Original ZIP downloads the immutable imported contents. ZIPs preserve file contents, not original archive metadata or compression.

PostCSS updates declarations in their source rules, including longhands overridden by later shorthands. parse5 maps text runs and preserves surrounding markup. Editing rejects invalid UTF-8 rather than rewriting undecodable bytes. Responsive rules are selected using the current viewport and labeled in the source picker. Tablet and mobile presets use 768 and 390 CSS pixels respectively, with scrolling when the workspace is narrower.

## Security

The preview remains opaque-origin and has no `allow-same-origin` permission. With the approved change, its sandbox permits scripts solely for Chiseled's generated bridge. A fresh CSP nonce authorizes the bridge. Imported scripts and event handlers are sanitized away, and external requests, frames and forms remain blocked.

The bridge reports selection, hierarchy, computed values and scrolling. It never writes project source. The parent checks message source, opaque origin, session token, schema, size limits and known IDs. Source changes happen in the parent. Imported originals remain untouched. This is a targeted security design and browser test, not an independent security audit.

## Limitations

- CSS layers, shorthands and incomplete rule matching can prevent confident automatic source selection. The inspector defaults to inline styles in those cases. Use the source selector and the important checkbox when needed.
- Complex imported qualifiers, CSS nesting, unsupported selectors and pseudo-elements may lack editable source mappings. Inherited rules are labeled as ancestors.
- The hierarchy is limited to 5,000 elements. Rule matching has time and count limits and reports when incomplete.
- Source editing requires valid UTF-8. Text editing operates on one direct text run at a time; sanitized or otherwise unmappable content cannot be edited safely. SVG text and generated pseudo-element content are not inline editable. Resize handles require explicit supported numeric units; transformed elements and normal-flow repositioning are excluded. Spacing uses the box model. Editing a shared rule affects all its matches. A rule may be overridden by another declaration, so compare the computed value with the editable value.
- Static preview restrictions and SVG sanitization can still change appearance. Projects are lost on refresh, so export before closing the editor. Original/modified comparison remains future work.

## Verification

Run `npm test`, `npm run lint` and `npm run build`. Automated tests cover source mapping, specificity, text runs, nested formatting, escaping, responsive declarations, box-model properties, shorthand ordering, reset, history, ZIP export, invalid UTF-8, archive handling and bridge validation.

For manual testing, ZIP the contents of `tests/fixtures/editor`, import them using `npm run dev`, and select the heading or layout in the canvas or Elements panel. Edit a property, switch viewport and entry point, then reset or undo. Check the Files panel for modifications.

Browser verification covered canvas and hierarchy selection, nested branch toggling, color, font size, padding, margin, flex direction, border radius, viewport and entry switching, resets, undo/redo and production-build bridge execution. The test script did not execute and no external requests were observed.

Stage 5.1 production-browser checks covered double-click editing, nested text, multiline commit, Escape, undo/redo, resize dragging, box-model padding, live CSS without iframe reload, responsive presets, full canvas and ZIP export. The exported HTML and CSS were inspected. A malicious fixture did not execute its script or event handler, and no external requests were observed. Sandbox remained allow-scripts without same-origin permission. These checks used Chromium.

## Next stage

Stage 5.1 is ready for approval. Further stages have not been started.
