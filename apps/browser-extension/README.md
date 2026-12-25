# Beam Reader

Use this optional unpacked extension to share signed-in HTTPS pages with Beam AI on macOS or Windows. Public page reading works without installing anything.

## Local setup

1. Use a Beam build with **Settings → Beam AI → Web Pages**. Install Node.js 24 and a working Rust toolchain with `rustc` available in your terminal.
2. From the Beam repository root, run `node apps/browser-extension/install.mjs`. This compiles the native messaging helper and registers it for Chrome and Edge for the current user.
3. Open **Settings → Beam AI → Web Pages** and choose **Refresh**, or restart Beam.
4. Open `chrome://extensions` or `edge://extensions`, enable **Developer mode**, choose **Load unpacked** and select the `apps/browser-extension` directory. Keep this folder in place.
5. In a regular browser window, open the page you want to share. Select **Beam Reader** in the extensions menu, choose **Allow** for this site and grant the browser permission. Refresh Beam’s Web Pages settings and check that the site appears.

## Read a page

Keep the tab open. Copy the entire address, including the query and fragment, into a Beam AI message and send it. Beam shows the site, title and model. Choose **Share page** to send the current text and save it in this chat. **Skip** excludes the page text. The URL remains in your message either way.

Beam checks the exact URL and browser document again after approval. If the tab has navigated, the permission is missing or the extension is offline, Beam continues without the page. For these approved sites it never tries a public download. Open the exact page in the same profile and resend the URL to try again. After restarting Beam, allow up to a minute for reconnection.

The reader saves visible HTTPS links, including menu items outside the article. Ask to visit a link by name or expand the link list beside the source in chat. Select the title to open a destination in your browser. For an approved site, leave the destination tab open and choose **Read in chat** to share it separately. When updating the unpacked extension, reload it from the browser’s Extensions page and resend the original URL to capture links.

The reader uses the main document’s rendered text. Frames, canvas content, PDFs and unloaded sections of long documents may be missing. It does not export browser cookies or passwords. Check the page for sensitive text before sharing. Existing snapshots stay in the chat for follow-ups.

## Remove access

Choose **Remove** beside a site in **Settings → Beam AI → Web Pages** to restore public reading for that site. Check the browser’s site permissions too, especially if the browser was offline.

To uninstall, remove the extension in the browser, quit Beam and run `node apps/browser-extension/install.mjs --uninstall` from the repository root. The installer uses `~/.beam-reader` under your user home directory. On macOS it registers manifests under each browser’s NativeMessagingHosts directory. On Windows it uses the current user’s registry. Uninstalling leaves the approved site list in `sites.json` so any remaining private sites stay protected against public requests. Delete saved snapshots by deleting the corresponding chats in Beam.
