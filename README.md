# clinical-triage-ui

**Clinical Triage & Safety Dashboard** for specialist physicians. A clinician enters a patient ID, diagnosis and proposed prescription; the app runs a multi-agent medication-safety evaluation and shows a verdict (Approved/Rejected), the rendered clinical summary and any contraindication warnings.

This repo is also the **home of the system documentation** for all five components:

- [`public/architecture.html`](public/architecture.html) — application/service architecture, Tanzu Platform on VCF stack and request flow (served at `/architecture.html`)
- [`public/deployment-guide.html`](public/deployment-guide.html) — ordered deployment guide with troubleshooting (served at `/deployment-guide.html`)

## Stack

React 19, Vite, Tailwind CSS v4. Submits a job to `POST /api/triage/jobs` and polls `GET /api/triage/jobs/{id}` every 2 s (up to 5 min) to stay under the router's 60 s limit. The model's markdown table output is rendered by a small built-in parser.

## Architecture

This service is one component of the **Multi-Agent Clinical Triage System**. The full application and platform-stack diagrams live in the Clinical Triage UI repo:

- [`architecture.html`](https://github.com/jigsheth57/clinical-triage-ui/blob/main/public/architecture.html) — app/service diagram, Tanzu Platform on VCF stack, request flow (also served by the UI at `/architecture.html`)
- [`deployment-guide.html`](https://github.com/jigsheth57/clinical-triage-ui/blob/main/public/deployment-guide.html) — ordered, step-by-step deployment of all components (also served at `/deployment-guide.html`)

```
Browser ─SSO─> clinical-triage-sso-gateway ─> clinical-triage-ui ─> triage-orchestrator-agent
                (p-identity)                    (React + nginx)       │ A2A (JSON-RPC)
                                                                      v
                                                               pharmacist-agent ─MCP─> mcp-gateway ─> ehr-mcp-server ─> Postgres
                                                                      │
                                                               clinical-llm (ai-models, OpenAI-compatible)
```

The pharmacist reaches EHR tools only via the MCP Gateway (no direct network policy to ehr-mcp). All service-to-service traffic uses internal `*.apps.internal` routes (container-to-container), each hop allowed by an explicit `cf add-network-policy`. Only the SSO gateway has a public route.

**Role here:** presentation tier. Served by nginx at `clinical-triage-ui.apps.internal`; nginx proxies `/api/` to `https://triage-orchestrator-agent.apps.internal:61443`. Users reach it only through `clinical-triage-sso-gateway`.

## Develop

```bash
npm ci
npm run dev
```

## Deploy to Tanzu Platform (Cloud Foundry)

```bash
npm ci
./scripts/stage.sh     # builds, then stages dist/ + nginx/nginx.conf + nginx/mime.types into ./deploy
cf push                # manifest.yaml (nginx_buildpack, internal route)
cf add-network-policy clinical-triage-ui triage-orchestrator-agent --protocol tcp --port 61443
```
