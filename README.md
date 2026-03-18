# Simple Browser (Node + Express)

This is a small “web browser” UI that lets you enter a URL, fetch it on the server, and display the resulting page inside the app.

## Run

```bash
cd simple-browser
npm start
```

Then open `http://localhost:3000`.

## Notes / limitations

- Only `http://` and `https://` are allowed.
- This is a simplified proxy intended for learning. Many modern sites use CSP, require JS bundles from many origins, or rely on complex relative resource loading; those sites may not render perfectly.
- Responses are capped at ~2MB and time out after ~12 seconds to avoid hanging the server.

