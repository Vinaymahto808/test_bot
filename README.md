# Neha – Hyryder offer page bot (deploy copy)

This folder holds only Neha for the Toyota Urban Cruiser Hyryder offer page. It does not need the laptop: no `D:\` paths, no voice helper, no ffmpeg, no GT bot.

```
hyryder_deploy/
  web/     Next.js app: Neha's card, her face, the APIs, and a demo copy of the Hyryder page
  agent/   LiveKit agent: hears, thinks and speaks (pure-Indian Sarvam stack, Groq/Gemini fallback), Dockerfile for LiveKit Cloud
```

How a call works:

```
visitor's browser  --WebRTC-->  LiveKit Cloud room  <--  agent (Sarvam Saaras v4 -> Sarvam 105B -> Bulbul v4)
       |                                                   |
       +-- web app (Vercel): token, prompt, face, page  <--+ (the agent reads Neha's prompt from the web app)
```

## 1. Web app (free: Vercel Hobby, deploys on every git push)

1. Push this folder to a **private** GitHub repo. Never commit a `.env` file; `.gitignore` already blocks them.
2. Vercel → New Project → import the repo → **Root Directory = `web`**.
3. Settings → Environment Variables: every name in `web/.env.example`, with real values.
4. Deploy. Test page: `https://YOUR-APP.vercel.app/` (opens the Hyryder page with Neha).

Note: Vercel's free Hobby plan is meant for non-commercial use. For a business site, use the Pro plan or your own server (Hostinger VPS: `npm ci && npm run build && npm start`).

## 2. Agent (LiveKit Cloud agent hosting; the free Build plan includes some agent minutes)

The agent is not deployed by git push. It is deployed with LiveKit's command-line tool, from the `agent` folder:

```
lk cloud auth                      # once: log in to the LiveKit project
cd agent
lk agent create --secrets-file .env     # first time: builds the Dockerfile and starts it
lk agent deploy                    # later updates
```

The secrets are the names in `agent/.env.example`. `NEHA_APP_URL` must be the Vercel address + `/lina`. `NEHA_AGENT_KEY` must be the same value in both places.

## 3. Local test (laptop)

```
cd web   && npm ci && npm run build && npx next start -p 4097      # web/.env.local from web/.env.example
cd agent && python -m venv .venv && .venv/Scripts/pip install -r requirements.txt
            .venv/Scripts/python neha_agent.py start                # agent/.env from agent/.env.example
```

Then open http://127.0.0.1:4097/ . Only one agent named "neha" may run per LiveKit project, so stop the other one first.

## Safe by default

- Leads: `NEHA_LEAD_MODE=dry` writes nothing to the CRM. `live` needs a Bitrix webhook and the owner's yes.
- On the demo page, the website's own forms go nowhere (`/lina/api/site/form`; only field names are logged).
- Other cars and services need the GT facts bot (`GT_TOOL_URL`). Without it, Neha answers from the Hyryder page knowledge and offers a callback for the rest.

## On the real website

Instead of the demo page, the site serves the app under its own `/lina` path (a reverse proxy to the app). It adds two tags, as `web/app/api/site/page/route.ts` does:
`<script src="/lina/api/site/bubble?car=offer_hyryder" async>` and `<script src="/lina/api/site/auto" data-car="offer_hyryder" ...>`.
The page and the card must share one origin.
