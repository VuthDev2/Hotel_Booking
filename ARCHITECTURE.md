# Staywise architecture

The app is organized around domain features and App Router route groups.

```text
app/
  (workspaces)/        Role entry routes: /guest, /operator, /finance, /admin
  page.tsx             Authentication entry and role redirect
features/
  workspace/           Role workspace composition
components/
  hotel/               Reusable hotel product UI
  ui/                  Generic, design-system UI primitives
lib/
  workspace/roles.ts   Canonical roles, routes, access and landing sections
```

Add a new page by placing its screen in the relevant feature, then adding a thin route under `app/(workspaces)/<role>/`. Keep page-specific state close to the feature, reusable UI in `components`, and shared permissions/routes in `lib/workspace/roles.ts`.

Server-side authorization must be added when a real authentication provider and API are connected. The current role selection is a local preview only.
