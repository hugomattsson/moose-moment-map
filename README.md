# Moose Moment Map

Use Lovable Cloud as the backend (database, storage, auth, realtime).

This project was built with [Lovable](https://lovable.dev).

**Live app**: https://moose-moment-map.lovable.app

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/cba52bdf-179f-4bfb-bb67-970474369041).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Run all services locally (Camera Onboarding API on `:8000`, MegaDetector V6 API on `:8001`, and the Web app) with one command:

```sh
./start.sh
```

Useful options:
- `./start.sh --no-detector` — start only `backend/` and `web/`
- `./start.sh setup` — install virtualenvs and npm dependencies without starting
- `./start.sh status` / `./start.sh stop` — check health or stop services

Or run only the web app manually (requires Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating)):

```sh
git clone <this-repository-url>
cd <repository-name>/web
npm i
npm run dev
```
