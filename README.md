# STMP. — Starter

A responsive, installable stamp-collection web app. The current starter includes:
- responsive collection grid and stamp detail view
- image upload, drag-to-position, zoom and rotation
- scalloped stamp silhouette rendered into a real transparent PNG
- warm white / cream / white paper, black-and-white treatment
- IndexedDB storage on the current device
- PNG export and basic PWA service worker

## Run locally
Serve this folder over HTTP (not `file://`), for example with `python -m http.server 8000`, then open `http://localhost:8000`.

## Deploy to GitHub Pages
1. Create a repository and add these files to its root.
2. In repository Settings → Pages, select GitHub Actions or deploy from the `main` branch.
3. For a root project site, these relative paths work as-is. For a project subpath, the manifest and service-worker scope are relative.

## Current storage limitation
This starter stores stamp PNGs and metadata in IndexedDB on the device. It does **not** yet write to GitHub. Browser-only GitHub write access would require a credential in the client, which is not safe. The next integration step is a small server-side GitHub OAuth/API bridge (for example a Cloudflare Worker) that keeps its GitHub client secret on the server and writes files to a chosen repository. Do not put a GitHub PAT, OAuth client secret, or private key in `app.js`, HTML, or repository files.

## Public visibility
GitHub Pages is a public website. A public repository also makes uploaded source photos, stamp PNGs, and JSON metadata public. Do not upload sensitive images or personal location data under this hosting choice.
