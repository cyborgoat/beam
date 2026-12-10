# UI and UX

Beam’s default Dark theme draws from the [app icon](../src-tauri/icons/icon.png). Light uses cool white panels and blue accents. System follows the OS appearance. Spot blue identifies focus, selection, and primary actions. The search field uses a soft diagonal gradient inspired by the logo. The rest of the app uses matte surfaces.

## Design tokens

The [stylesheet](../src/styles.css) is the source for theme values. The [native window](../src-tauri/tauri.conf.json) is transparent. The search bar and dropdown provide their own surfaces and shadows.

| Dark theme role | Color |
| --- | --- |
| Dropdown | `#101522` |
| Panel | `#161F30` |
| Raised surface | `#1C2940` |
| Primary text | `#EDF4FF` |
| Secondary text | `#A7B8D2` |
| Accent | `#8DBBFF` |
| Keyboard focus | `#B2D4FF` |
| Selected row | `#233654` |

Use the system sans-serif stack and Lucide icons. Use 6 px radii for keycaps, 9 px for controls and icon tiles, 10 px for rows, and 14 px for panels and the search field. The 696 px-wide window fits the visible content up to 472 px tall. Let long result and folder lists scroll within their panels. Truncate long paths visually and keep the full path available in the tooltip.

## Views and states

- **Search** shows a standalone bar when the query is empty or contains only whitespace. The app logo anchors the left edge, and the Indexed folders button opens Preferences at Indexing. A query opens the dropdown with All, Apps, and Files filters and keyboard actions. A blue leading edge and colored fill identify the current result.
- **Result icons** use the native app or folder artwork, or the default opener’s icon for a file. Show a question mark when artwork is unavailable. Icons are decorative, and their asynchronous loading leaves row dimensions and keyboard focus stable.
- **Preferences** opens from the menu bar or tray. Hotkeys contains the global shortcut recorder, reset control, and shortcut reference. Appearance offers Dark, Light, and System. Indexing contains the folder list, Add folder, Refresh index, and Remove.
- **Actions** is a non-modal menu anchored above the footer. It acts on the path captured when it opens. A reindex that removes the item from the results dismisses the menu.
- **Feedback** distinguishes indexing, searching, empty results, and errors. Show errors above the footer in panels or as a compact alert in the collapsed bar. Give disabled controls a distinct style and respect reduced motion for progress indicators.

## Keyboard and focus

| Input | Behavior |
| --- | --- |
| Global shortcut | Summon Beam and select the current search text |
| ↑ / ↓ or Ctrl+P / Ctrl+N | Move the highlight with focus in the search field |
| Enter | Open the highlighted result |
| ⌘K / Ctrl+K | Toggle the highlighted result's Actions menu |
| Escape | Close Actions, clear the query, hide Beam, or cancel shortcut recording |
| Click / double-click on a row | Highlight / open the result |

The search input exposes its expansion state, listbox, and active option to assistive technology. Keep the keyboard focus treatment distinct from a selected row. Return focus to the search input after dismissing Actions. Keep index status and errors available to assistive technology.

Use [Base UI Menu](https://base-ui.com/react/components/menu) for menu semantics and keyboard navigation. The [coss UI Command examples](https://coss.com/ui/docs/components/command) informed the compact layout and shortcut treatment.
